'use client';

import React, { useCallback, useEffect, useState } from 'react';
import {
  Clock,
  MapPin,
  Package,
  PackageCheck,
  RefreshCw,
  Truck,
  Tv,
  AlertTriangle,
  CheckCircle2,
  XCircle,
} from 'lucide-react';

interface AvailableItem {
  id: string;
  productName: string;
  accountingId: string | null;
  qty: number;
  unit: string;
  estimatedKg: number;
  bodegaKey: string;
  bodegaLabel: string;
  puestoNum: number | null;
  providerName: string;
  createdAt: string;
}

interface DispatchItemSummary {
  id: string;
  productName: string;
  accountingId: string | null;
  qty: number;
  unit: string;
  bodegaLabel: string;
  puestoNum: number | null;
  status: string;
  loaded: boolean;
}

interface DisplayDispatch {
  id: string;
  dispatchCode: string;
  status: 'assigned' | 'accepted' | 'delivered_awaiting_reception' | 'received_closed' | 'cancelled';
  operatorName: string;
  totalEstimatedKg: number;
  itemCount: number;
  notes: string | null;
  assignedAt: string;
  acceptedAt: string | null;
  deliveredAt: string | null;
  receivedClosedAt: string | null;
  items: DispatchItemSummary[];
}

interface DisplayPayload {
  ok: boolean;
  serverNow: string;
  shiftDate: string;
  available: AvailableItem[];
  inRoute: DisplayDispatch[];
  delivered: DisplayDispatch[];
}

function formatDurationMMSS(startIso: string, endMs: number): string {
  const startMs = new Date(startIso).getTime();
  if (!Number.isFinite(startMs)) return '00:00';
  const totalSec = Math.max(0, Math.floor((endMs - startMs) / 1000));
  const hrs = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${mm}:${ss}` : `${mm}:${ss}`;
}

export default function RecogidaPlantDisplayPage() {
  const [data, setData] = useState<DisplayPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [nowMs, setNowMs] = useState<number>(() => Date.now());
  const [pollingPaused, setPollingPaused] = useState(false);

  const fetchBoard = useCallback(async (forceManual = false) => {
    try {
      const search = typeof window !== 'undefined' ? window.location.search : '';
      const params = new URLSearchParams(search);
      const token = params.get('token') || '';
      const endpoint = token
        ? `/api/ops/recogida/display?token=${encodeURIComponent(token)}`
        : '/api/ops/recogida/display';

      const res = await fetch(endpoint, { cache: 'no-store' });
      const json = await res.json();
      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          setPollingPaused(true);
        }
        setError(json?.error || 'No se pudo cargar el tablero de planta.');
      } else {
        if (forceManual || pollingPaused) setPollingPaused(false);
        setError(null);
        setData(json as DisplayPayload);
      }
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Error de red consultando planta');
    } finally {
      setLoading(false);
    }
  }, [pollingPaused]);

  useEffect(() => {
    fetchBoard();
    const poll = pollingPaused ? null : setInterval(() => fetchBoard(), 5000);
    const tick = setInterval(() => setNowMs(Date.now()), 1000);
    return () => {
      if (poll) clearInterval(poll);
      clearInterval(tick);
    };
  }, [fetchBoard, pollingPaused]);

  return (
    <div
      style={{
        minHeight: '100vh',
        backgroundColor: '#020617',
        color: '#F8FAFC',
        padding: '1rem 1.25rem',
        fontFamily: 'system-ui, -apple-system, sans-serif',
      }}
    >
      {/* Header Kiosco */}
      <header
        style={{
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: '0.75rem',
          paddingBottom: '0.9rem',
          marginBottom: '1rem',
          borderBottom: '1px solid #1E293B',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: '0.7rem' }}>
          <div
            style={{
              width: '42px',
              height: '42px',
              borderRadius: '12px',
              backgroundColor: '#064E3B',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: '#34D399',
            }}
          >
            <Tv size={22} />
          </div>
          <div>
            <h1 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 900, letterSpacing: '-0.02em' }}>
              TABLERO DE PLANTA · RECOGIDAS EN VIVO
            </h1>
            <p style={{ margin: 0, fontSize: '0.8rem', color: '#94A3B8' }}>
              Vista informativa solo lectura · Turno {data?.shiftDate || '...'} · Actualización automática cada 5s
            </p>
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
          <span
            style={{
              padding: '0.35rem 0.75rem',
              borderRadius: '999px',
              backgroundColor: '#0F172A',
              border: '1px solid #334155',
              fontSize: '0.82rem',
              fontWeight: 800,
              color: '#34D399',
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {new Intl.DateTimeFormat('es-CO', {
              timeZone: 'America/Bogota',
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
            }).format(new Date(nowMs))}
          </span>
          <button
            type="button"
            onClick={() => void fetchBoard(true)}
            style={{
              minHeight: '38px',
              padding: '0 0.85rem',
              borderRadius: '10px',
              border: '1px solid #334155',
              backgroundColor: '#0F172A',
              color: '#E2E8F0',
              fontWeight: 700,
              fontSize: '0.8rem',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              cursor: 'pointer',
            }}
          >
            <RefreshCw size={14} />
            Refrescar
          </button>
        </div>
      </header>

      {error ? (
        <div
          style={{
            maxWidth: '640px',
            margin: '3rem auto',
            padding: '1.5rem',
            borderRadius: '16px',
            backgroundColor: '#450A0A',
            border: '1px solid #EF4444',
            color: '#FECACA',
            display: 'flex',
            alignItems: 'center',
            gap: '0.85rem',
          }}
        >
          <AlertTriangle size={28} style={{ flexShrink: 0, color: '#F87171' }} />
          <div>
            <div style={{ fontWeight: 900, fontSize: '1rem' }}>Acceso restringido al Tablero de Planta</div>
            <div style={{ fontSize: '0.85rem', marginTop: '0.25rem' }}>{error}</div>
          </div>
        </div>
      ) : loading && !data ? (
        <div style={{ textAlign: 'center', padding: '4rem 1rem', color: '#94A3B8', fontWeight: 700 }}>
          Sincronizando tablero de recogidas en tiempo real...
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))',
            gap: '1rem',
            alignItems: 'start',
          }}
        >
          {/* Columna 1: Disponibles */}
          <section
            style={{
              backgroundColor: '#0F172A',
              border: '1px solid #1E293B',
              borderRadius: '16px',
              padding: '1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 900, fontSize: '1rem', color: '#FBBF24' }}>
                <Package size={18} />
                DISPONIBLES ({data?.available.length || 0})
              </span>
              <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>Pendientes de grupo</span>
            </div>

            {(!data || data.available.length === 0) ? (
              <div style={{ padding: '1.5rem 0.5rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>
                Sin compras sueltas por agrupar.
              </div>
            ) : (
              data.available.map((item) => (
                <div
                  key={item.id}
                  style={{
                    padding: '0.75rem',
                    borderRadius: '12px',
                    backgroundColor: '#020617',
                    border: '1px solid #334155',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.3rem',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.5rem', alignItems: 'center' }}>
                    <span style={{ fontWeight: 900, fontSize: '0.9rem' }}>
                      {item.accountingId ? `#${item.accountingId} ` : ''}
                      {item.productName}
                    </span>
                    <span style={{ fontWeight: 900, fontSize: '0.88rem', color: '#34D399', fontVariantNumeric: 'tabular-nums' }}>
                      {item.qty} {item.unit}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.76rem', color: '#94A3B8' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <MapPin size={12} style={{ color: '#FBBF24' }} />
                      {item.bodegaLabel} {item.puestoNum ? `· Puesto ${item.puestoNum}` : ''}
                    </span>
                    <span>{item.providerName}</span>
                  </div>
                </div>
              ))
            )}
          </section>

          {/* Columna 2: En Ruta */}
          <section
            style={{
              backgroundColor: '#0F172A',
              border: '1px solid #1E293B',
              borderRadius: '16px',
              padding: '1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 900, fontSize: '1rem', color: '#38BDF8' }}>
                <Truck size={18} />
                EN RUTA ({data?.inRoute.length || 0})
              </span>
              <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>Cronómetro SLA activo</span>
            </div>

            {(!data || data.inRoute.length === 0) ? (
              <div style={{ padding: '1.5rem 0.5rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>
                Ningún grupo en ruta actualmente.
              </div>
            ) : (
              data.inRoute.map((d) => {
                const sla = formatDurationMMSS(d.assignedAt, nowMs);
                const waiting = d.status === 'assigned';
                return (
                  <div
                    key={d.id}
                    style={{
                      padding: '0.85rem',
                      borderRadius: '12px',
                      backgroundColor: '#020617',
                      border: waiting ? '1.5px solid #F59E0B' : '1.5px solid #0EA5E9',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.45rem',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ fontWeight: 900, fontSize: '0.95rem' }}>
                        {d.dispatchCode} · {d.operatorName}
                      </span>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '0.22rem 0.6rem',
                          borderRadius: '999px',
                          backgroundColor: waiting ? '#78350F' : '#0C4A6E',
                          color: waiting ? '#FDE68A' : '#BAE6FD',
                          fontSize: '0.78rem',
                          fontWeight: 900,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        <Clock size={12} />
                        {sla}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.76rem', color: '#94A3B8', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '5px' }}>
                      {waiting ? <Clock size={12} style={{ color: '#F59E0B' }} /> : <Truck size={12} style={{ color: '#38BDF8' }} />}
                      <span>
                        {waiting ? 'Alerta enviada (esperando aceptación)' : 'Recogiendo en Corabastos'} · {d.itemCount} ítems ({d.totalEstimatedKg} kg)
                      </span>
                    </div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.35rem' }}>
                      {d.items.map((it) => (
                        <span
                          key={it.id}
                          style={{
                            padding: '0.2rem 0.5rem',
                            borderRadius: '8px',
                            backgroundColor: it.loaded ? '#064E3B' : '#1E293B',
                            color: it.loaded ? '#6EE7B7' : '#CBD5E1',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                          }}
                        >
                          {it.loaded ? '✓ ' : ''}
                          {it.accountingId ? `#${it.accountingId} ` : ''}
                          {it.productName} ({it.qty} {it.unit})
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })
            )}
          </section>

          {/* Columna 3: Entregados / Recepción */}
          <section
            style={{
              backgroundColor: '#0F172A',
              border: '1px solid #1E293B',
              borderRadius: '16px',
              padding: '1rem',
              display: 'flex',
              flexDirection: 'column',
              gap: '0.75rem',
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', fontWeight: 900, fontSize: '1rem', color: '#34D399' }}>
                <PackageCheck size={18} />
                ENTREGADOS / RECEPCIÓN ({data?.delivered.length || 0})
              </span>
              <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>Cierre SLA</span>
            </div>

            {(!data || data.delivered.length === 0) ? (
              <div style={{ padding: '1.5rem 0.5rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>
                Aún no hay viajes entregados en este turno.
              </div>
            ) : (
              data.delivered.map((d) => {
                const isClosed = d.status === 'received_closed';
                const isCancelled = d.status === 'cancelled';
                const endMs = d.receivedClosedAt ? new Date(d.receivedClosedAt).getTime() : nowMs;
                const sla = formatDurationMMSS(d.assignedAt, endMs);

                return (
                  <div
                    key={d.id}
                    style={{
                      padding: '0.8rem',
                      borderRadius: '12px',
                      backgroundColor: '#020617',
                      border: isCancelled
                        ? '1px solid #7F1D1D'
                        : isClosed
                          ? '1px solid #065F46'
                          : '1px solid #B45309',
                      display: 'flex',
                      flexDirection: 'column',
                      gap: '0.35rem',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
                      <span style={{ fontWeight: 900, fontSize: '0.9rem' }}>
                        {d.dispatchCode} · {d.operatorName}
                      </span>
                      <span
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          padding: '0.2rem 0.55rem',
                          borderRadius: '999px',
                          backgroundColor: isCancelled ? '#7F1D1D' : isClosed ? '#064E3B' : '#78350F',
                          color: isCancelled ? '#FECACA' : isClosed ? '#6EE7B7' : '#FDE68A',
                          fontSize: '0.74rem',
                          fontWeight: 900,
                          fontVariantNumeric: 'tabular-nums',
                        }}
                      >
                        {isCancelled ? <XCircle size={12} /> : isClosed ? <CheckCircle2 size={12} /> : <Clock size={12} />}
                        {isCancelled ? `Rechazado (${sla})` : isClosed ? `Recibido (${sla})` : `En Recepción (${sla})`}
                      </span>
                    </div>
                    <div style={{ fontSize: '0.75rem', color: '#94A3B8' }}>
                      {d.itemCount} ítems · {d.totalEstimatedKg} kg
                    </div>
                  </div>
                );
              })
            )}
          </section>
        </div>
      )}
    </div>
  );
}
