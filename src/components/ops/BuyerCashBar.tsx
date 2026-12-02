'use client';

import React, { useState } from 'react';
import {
  Wallet,
  CreditCard,
  Navigation,
  CheckCircle2,
  Printer,
  AlertTriangle,
  MapPin,
  ShoppingCart,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';

export type BuyerSortMode = 'route' | 'alerts' | 'alpha';

export interface NextRouteTaskInfo {
  id: string;
  productName: string;
  accountingId?: number | string | null;
  pendingQty: number;
  unit: string;
  warehouseLocation?: string | null;
  puesto?: string | null;
  hasAlert?: boolean;
}

export interface BuyerCashBarProps {
  receivedCash: number;
  spentCash: number;
  creditTotal: number;
  hasActiveBudget?: boolean;
  budgetStatus?: string | null;
  completedCount: number;
  totalCount: number;
  noveltyCount?: number;
  partialCount?: number;
  pendingCount?: number;
  nextTask: NextRouteTaskInfo | null;
  onBuyNextTask?: (taskId: string) => void;
  sortMode?: BuyerSortMode;
  onSortModeChange?: (mode: BuyerSortMode) => void;
  onOpenPrintVoucher: () => void;
  buyerName?: string | null;
}

function formatCop(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  const abs = Math.abs(safe);
  const formatted = Math.round(abs)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return safe < 0 ? `-$${formatted}` : `$${formatted}`;
}

function formatQty(value: number): string {
  const safe = Number.isFinite(value) ? value : 0;
  if (safe % 1 === 0) {
    return safe.toFixed(0).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  }
  const [intPart, decPart] = safe.toFixed(2).split('.');
  const cleanDec = (decPart || '').replace(/0+$/, '');
  const intFmt = intPart.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return cleanDec ? `${intFmt},${cleanDec}` : intFmt;
}

export default function BuyerCashBar({
  receivedCash,
  spentCash,
  creditTotal,
  hasActiveBudget = false,
  budgetStatus,
  completedCount,
  totalCount,
  noveltyCount = 0,
  partialCount = 0,
  pendingCount,
  nextTask,
  onBuyNextTask,
  onOpenPrintVoucher,
  buyerName,
}: BuyerCashBarProps) {
  const [expanded, setExpanded] = useState(false);

  const balanceInHand = receivedCash - spentCash;
  const remainingCount = Math.max(0, totalCount - completedCount);
  const resolvedPending = pendingCount ?? remainingCount;
  const progressPct = totalCount > 0 ? Math.min(100, Math.round((completedCount / totalCount) * 100)) : 0;
  const isTurnComplete = totalCount > 0 && completedCount === totalCount;
  const toReturnCash = receivedCash - spentCash;

  const locationParts = [
    nextTask?.warehouseLocation ? `Bodega ${nextTask.warehouseLocation}` : null,
    nextTask?.puesto ? `Puesto ${nextTask.puesto}` : null,
  ].filter(Boolean);

  return (
    <div
      style={{
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        marginBottom: '12px',
      }}
    >
      {/* HUD Superior Único Colapsable (~54px) */}
      <div
        style={{
          backgroundColor: '#0B1220',
          borderRadius: '14px',
          border: balanceInHand < 0 ? '2px solid #EF4444' : '1px solid #1E2D45',
          overflow: 'hidden',
          boxShadow: '0 8px 20px rgba(2, 6, 23, 0.35)',
        }}
      >
        <div
          style={{
            minHeight: '54px',
            padding: '8px 12px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '8px',
            flexWrap: 'wrap',
          }}
        >
          {/* Saldo en Mano + Progreso */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap', minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <Wallet size={18} color={balanceInHand < 0 ? '#FCA5A5' : '#34D399'} />
              <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px' }}>
                <span
                  style={{
                    fontSize: '18px',
                    fontWeight: 900,
                    fontVariantNumeric: 'tabular-nums',
                    color: balanceInHand < 0 ? '#FCA5A5' : '#F8FAFC',
                    lineHeight: 1,
                  }}
                >
                  {formatCop(balanceInHand)}
                </span>
                <span style={{ fontSize: '12px', fontWeight: 700, color: '#94A3B8' }}>
                  Saldo
                </span>
              </div>
            </div>

            <div
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: '6px',
                padding: '4px 10px',
                borderRadius: '9999px',
                backgroundColor: '#111A2B',
                border: '1px solid #1E2D45',
                fontSize: '12px',
                fontWeight: 800,
                fontVariantNumeric: 'tabular-nums',
                color: isTurnComplete ? '#34D399' : '#E2E8F0',
              }}
            >
              <span>
                {completedCount}/{totalCount}
              </span>
              <span style={{ color: isTurnComplete ? '#10B981' : '#38BDF8' }}>
                {progressPct}%
              </span>
            </div>

            {noveltyCount > 0 && (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 10px',
                  borderRadius: '9999px',
                  backgroundColor: 'rgba(239, 68, 68, 0.16)',
                  border: '1px solid #EF4444',
                  color: '#FCA5A5',
                  fontSize: '12px',
                  fontWeight: 800,
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                <AlertTriangle size={13} color="#EF4444" />
                Novedad ({noveltyCount})
              </span>
            )}
          </div>

          {/* Acciones HUD: Imprimir + Expandir */}
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginLeft: 'auto' }}>
            <button
              type="button"
              onClick={onOpenPrintVoucher}
              aria-label="Comprobante Imprimible"
              title="Comprobante Imprimible"
              style={{
                minWidth: '48px',
                minHeight: '48px',
                padding: '0 12px',
                borderRadius: '10px',
                border: '1px solid #1E2D45',
                backgroundColor: '#111A2B',
                color: '#E2E8F0',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '6px',
                fontSize: '12px',
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              <Printer size={18} />
            </button>

            <button
              type="button"
              onClick={() => setExpanded((prev) => !prev)}
              aria-expanded={expanded}
              aria-label={expanded ? 'Contraer detalle de caja' : 'Ver detalle de caja y crédito'}
              title={expanded ? 'Contraer detalle' : 'Ver detalle de caja'}
              style={{
                minWidth: '48px',
                minHeight: '48px',
                padding: '0 10px',
                borderRadius: '10px',
                border: '1px solid #1E2D45',
                backgroundColor: expanded ? '#1E2D45' : '#111A2B',
                color: '#E2E8F0',
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                cursor: 'pointer',
              }}
            >
              {expanded ? <ChevronUp size={20} /> : <ChevronDown size={20} />}
            </button>
          </div>
        </div>

        {/* Micro-barra de progreso integrada */}
        <div
          style={{
            width: '100%',
            height: '4px',
            backgroundColor: '#111A2B',
          }}
        >
          <div
            style={{
              width: `${progressPct}%`,
              height: '100%',
              backgroundColor: isTurnComplete ? '#10B981' : '#38BDF8',
              transition: 'width 0.25s ease',
            }}
          />
        </div>

        {/* Panel Expandible: Caja Efectivo + Crédito CxP + Semáforo */}
        {expanded && (
          <div
            style={{
              padding: '12px',
              borderTop: '1px solid #1E2D45',
              backgroundColor: '#090F1A',
              display: 'flex',
              flexDirection: 'column',
              gap: '10px',
            }}
          >
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
                gap: '10px',
              }}
            >
              {/* Caja Efectivo */}
              <div
                style={{
                  backgroundColor: '#111A2B',
                  borderRadius: '12px',
                  padding: '12px 14px',
                  border: balanceInHand < 0 ? '1px solid #EF4444' : '1px solid #1E2D45',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: '#94A3B8', textTransform: 'uppercase' }}>
                    Caja Efectivo
                  </span>
                  <span
                    style={{
                      fontSize: '12px',
                      fontWeight: 700,
                      padding: '2px 8px',
                      borderRadius: '9999px',
                      backgroundColor: hasActiveBudget ? 'rgba(16, 185, 129, 0.16)' : 'rgba(245, 158, 11, 0.16)',
                      color: hasActiveBudget ? '#34D399' : '#FBBF24',
                    }}
                  >
                    {hasActiveBudget ? (budgetStatus === 'authorized' ? 'Autorizada' : 'Activa') : 'Sin base hoy'}
                  </span>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', color: '#CBD5E1', fontVariantNumeric: 'tabular-nums' }}>
                  <span>
                    Recibido: <strong style={{ color: '#F8FAFC' }}>{formatCop(receivedCash)}</strong>
                  </span>
                  <span>
                    Gastado: <strong style={{ color: '#FCA5A5' }}>{formatCop(spentCash)}</strong>
                  </span>
                </div>
              </div>

              {/* Crédito Hoy (CxP) */}
              <div
                style={{
                  backgroundColor: '#111A2B',
                  borderRadius: '12px',
                  padding: '12px 14px',
                  border: '1px solid #1E2D45',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', fontWeight: 700, color: '#94A3B8', textTransform: 'uppercase' }}>
                    <CreditCard size={14} color="#818CF8" />
                    Crédito Hoy (CxP)
                  </span>
                  {buyerName ? (
                    <span style={{ fontSize: '12px', fontWeight: 600, color: '#94A3B8' }}>{buyerName}</span>
                  ) : null}
                </div>
                <div style={{ fontSize: '18px', fontWeight: 900, color: '#C7D2FE', fontVariantNumeric: 'tabular-nums' }}>
                  {formatCop(creditTotal)}
                </div>
              </div>
            </div>

            {/* Conteo compacto + Comprobante */}
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '10px',
                flexWrap: 'wrap',
              }}
            >
              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '12px', fontWeight: 700, fontVariantNumeric: 'tabular-nums' }}>
                <span style={{ color: '#94A3B8' }}>Pendientes: <strong style={{ color: '#F8FAFC' }}>{resolvedPending}</strong></span>
                <span style={{ color: '#FBBF24' }}>En Proceso: <strong>{partialCount}</strong></span>
                <span style={{ color: '#34D399' }}>Listos: <strong>{completedCount}</strong></span>
              </div>

              <button
                type="button"
                onClick={onOpenPrintVoucher}
                style={{
                  minHeight: '48px',
                  padding: '0 16px',
                  borderRadius: '10px',
                  border: '1px solid #334155',
                  backgroundColor: '#111A2B',
                  color: '#F8FAFC',
                  fontSize: '13px',
                  fontWeight: 800,
                  cursor: 'pointer',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '8px',
                }}
              >
                <Printer size={16} />
                Comprobante Imprimible
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Tarjeta Siguiente en tu Ruta OR Cierre de Turno 100% (Dark Cockpit) */}
      {isTurnComplete ? (
        <div
          style={{
            backgroundColor: '#0F261F',
            border: '2px solid #10B981',
            borderRadius: '14px',
            padding: '14px 16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '10px',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <CheckCircle2 size={24} color="#34D399" />
            <div>
              <div style={{ fontSize: '16px', fontWeight: 900, color: '#ECFDF5' }}>
                Cierre de Turno 100%
              </div>
              <div style={{ fontSize: '12px', color: '#A7F3D0', fontWeight: 600 }}>
                Todas las compras del turno están completadas. Cuadre final listo:
              </div>
            </div>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
              gap: '8px',
            }}
          >
            <div style={{ backgroundColor: '#111A2B', borderRadius: '10px', padding: '10px 12px', border: '1px solid #1E2D45' }}>
              <div style={{ fontSize: '12px', color: '#94A3B8', fontWeight: 700 }}>Recibido</div>
              <div style={{ fontSize: '16px', fontWeight: 900, color: '#F8FAFC', fontVariantNumeric: 'tabular-nums' }}>{formatCop(receivedCash)}</div>
            </div>
            <div style={{ backgroundColor: '#111A2B', borderRadius: '10px', padding: '10px 12px', border: '1px solid #1E2D45' }}>
              <div style={{ fontSize: '12px', color: '#94A3B8', fontWeight: 700 }}>Gastado Efectivo</div>
              <div style={{ fontSize: '16px', fontWeight: 900, color: '#FCA5A5', fontVariantNumeric: 'tabular-nums' }}>{formatCop(spentCash)}</div>
            </div>
            <div style={{ backgroundColor: '#111A2B', borderRadius: '10px', padding: '10px 12px', border: '1px solid #1E2D45' }}>
              <div style={{ fontSize: '12px', color: '#94A3B8', fontWeight: 700 }}>A Devolver</div>
              <div style={{ fontSize: '16px', fontWeight: 900, color: toReturnCash < 0 ? '#FCA5A5' : '#34D399', fontVariantNumeric: 'tabular-nums' }}>
                {formatCop(toReturnCash)}
              </div>
            </div>
            <div style={{ backgroundColor: '#111A2B', borderRadius: '10px', padding: '10px 12px', border: '1px solid #1E2D45' }}>
              <div style={{ fontSize: '12px', color: '#94A3B8', fontWeight: 700 }}>Crédito</div>
              <div style={{ fontSize: '16px', fontWeight: 900, color: '#C7D2FE', fontVariantNumeric: 'tabular-nums' }}>{formatCop(creditTotal)}</div>
            </div>
          </div>
        </div>
      ) : nextTask ? (
        <div
          style={{
            backgroundColor: '#0F261F',
            border: '1.5px solid #10B981',
            borderRadius: '14px',
            padding: '12px 14px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '12px',
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', minWidth: '200px', flex: '1 1 auto' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
              <Navigation size={14} color="#34D399" />
              <span style={{ fontSize: '12px', fontWeight: 800, color: '#34D399', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                Siguiente en tu Ruta
              </span>
              {nextTask.hasAlert ? (
                <span
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px',
                    fontSize: '12px',
                    fontWeight: 800,
                    color: '#FCA5A5',
                    backgroundColor: 'rgba(239, 68, 68, 0.2)',
                    border: '1px solid #EF4444',
                    padding: '2px 8px',
                    borderRadius: '999px',
                  }}
                >
                  <AlertTriangle size={12} color="#EF4444" /> Alerta
                </span>
              ) : null}
            </div>

            <div style={{ fontSize: '16px', fontWeight: 800, color: '#F8FAFC', lineHeight: 1.25 }}>
              {nextTask.accountingId ? `#${nextTask.accountingId} ` : ''}
              {nextTask.productName}
            </div>

            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap', fontSize: '13px', fontWeight: 700, color: '#A7F3D0', fontVariantNumeric: 'tabular-nums' }}>
              <span>
                Faltan {formatQty(nextTask.pendingQty)} {nextTask.unit}
              </span>
              {locationParts.length > 0 ? (
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#94A3B8' }}>
                  <MapPin size={13} color="#34D399" /> {locationParts.join(' · ')}
                </span>
              ) : null}
            </div>
          </div>

          <button
            type="button"
            onClick={() => onBuyNextTask?.(nextTask.id)}
            style={{
              minHeight: '52px',
              padding: '0 22px',
              backgroundColor: '#10B981',
              color: '#042F1E',
              border: 'none',
              borderRadius: '12px',
              fontSize: '15px',
              fontWeight: 900,
              letterSpacing: '0.03em',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: '8px',
              boxShadow: '0 4px 12px rgba(16, 185, 129, 0.28)',
            }}
          >
            <ShoppingCart size={18} />
            COMPRAR
          </button>
        </div>
      ) : null}
    </div>
  );
}
