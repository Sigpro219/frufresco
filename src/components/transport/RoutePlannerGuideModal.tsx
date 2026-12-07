'use client';

import React from 'react';
import {
  HelpCircle,
  X,
  MapPin,
  Star,
  Truck,
  Sparkles,
  ShieldCheck,
  CheckCircle2,
  Sliders,
  RotateCcw,
  Route,
  ArrowRight,
  Clock,
  Package,
} from 'lucide-react';

interface RoutePlannerGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  currentParams?: Record<string, unknown>;
}

const PIPELINE_STEPS = [
  {
    step: '1',
    title: 'Fecha, GPS y Prioritarios',
    desc: 'Elige la fecha de entrega. Verifica que no haya alertas rojas de GPS y marca con estrella los pedidos críticos.',
    icon: MapPin,
    color: '#0284C7',
    bg: '#E0F2FE',
  },
  {
    step: '2',
    title: 'Fijar Manuales (Opcional)',
    desc: 'Asigna desde el selector de CAMIÓN (que muestra kg libres) los pedidos fijos. El sistema descuenta su cupo antes de llamar a Google.',
    icon: Truck,
    color: '#059669',
    bg: '#D1FAE5',
  },
  {
    step: '3',
    title: 'Auto-Asignar (Google)',
    desc: 'Google VRPTW optimiza los pedidos restantes con tráfico real, ventanas horarias y capacidad de flota (+ Flota Apoyo si falta cupo).',
    icon: Sparkles,
    color: '#1E3A5F',
    bg: '#EFF6FF',
  },
  {
    step: '4',
    title: 'Guardrails y Ajuste Fino',
    desc: 'Arrastra paradas entre tarjetas de camiones con semáforo en vivo, re-optimiza un solo camión o usa Limpiar para reintentar.',
    icon: ShieldCheck,
    color: '#B45309',
    bg: '#FEF3C7',
  },
  {
    step: '5',
    title: 'Confirmar y Cargue LIFO',
    desc: 'Entrega 1→N muestra el orden de llegada al cliente; Cargue LIFO N→1 invierte la lista para cargar primero lo último que baja.',
    icon: CheckCircle2,
    color: '#065F46',
    bg: '#ECFDF5',
  },
];

const BUTTON_GLOSSARY = [
  { name: '+ Flota Apoyo', desc: 'Agrega camiones terceros virtuales cuando la flota propia no alcanza por peso, canastillas o ventanas.' },
  { name: 'Auto-Asignar', desc: 'Ejecuta Google Route Optimization respetando pedidos fijados manualmente y descontando su cupo.' },
  { name: 'Mapa Espagueti', desc: 'Dibuja en el mapa las líneas y polilíneas de cada camión para detectar cruces geográficos.' },
  { name: 'Re-optimizar camión', desc: 'Recalcula en Google solo el camión que editaste manualmente sin alterar los demás.' },
  { name: 'Limpiar', desc: 'Reinicia asignaciones, telemetría de Google y flota virtual de apoyo para empezar desde cero.' },
  { name: 'Confirmar', desc: 'Se habilita en verde solo cuando el 100% de pedidos tiene camión y ninguno está sobrecargado.' },
];

export default function RoutePlannerGuideModal({
  isOpen,
  onClose,
  currentParams = {},
}: RoutePlannerGuideModalProps) {
  if (!isOpen) return null;

  const val = (key: string, fallback: string) => {
    const raw = currentParams[key];
    return raw !== undefined && raw !== null && String(raw).trim() !== '' ? String(raw) : fallback;
  };

  const configVariables = [
    { key: 'base_setup_time', label: 'Alistamiento fijo por parada (min)', current: val('base_setup_time', '4'), desc: 'Minutos fijos en cada cliente al parquear y anunciar llegada.' },
    { key: 'time_per_10_crates_unload', label: 'Descargue c/10 canastillas (min)', current: val('time_per_10_crates_unload', '5'), desc: 'Tiempo de bajada de canastillas proporcional al volumen del pedido.' },
    { key: 'time_per_10_crates_delivery', label: 'Entrega/verificación c/10 can. (min)', current: val('time_per_10_crates_delivery', '5'), desc: 'Tiempo de conteo y firma de remisión con el cliente.' },
    { key: 'fleet_start_time', label: 'Inicio de jornada flota', current: val('fleet_start_time', '04:30'), desc: 'Hora de salida de los camiones desde bodega.' },
    { key: 'fleet_end_time', label: 'Fin de jornada flota', current: val('fleet_end_time', '16:00'), desc: 'Hora límite de retorno de ruta a bodega.' },
    { key: 'b2b_default_window_start', label: 'Ventana B2B inicio', current: val('b2b_default_window_start', '06:00'), desc: 'Hora mínima por defecto para clientes institucionales sin ventana propia.' },
    { key: 'b2b_default_window_end', label: 'Ventana B2B fin', current: val('b2b_default_window_end', '10:00'), desc: 'Hora máxima por defecto para entregas B2B.' },
    { key: 'b2c_default_window_start', label: 'Ventana B2C inicio', current: val('b2c_default_window_start', '07:00'), desc: 'Hora mínima por defecto para clientes hogar.' },
    { key: 'b2c_default_window_end', label: 'Ventana B2C fin', current: val('b2c_default_window_end', '13:00'), desc: 'Hora máxima por defecto para clientes hogar.' },
    { key: 'optimization_strategy', label: 'Estrategia del optimizador', current: val('optimization_strategy', 'balanced'), desc: 'Balanceada (costo/tiempo), mínimo de camiones o menor recorrido.' },
    { key: 'driver_break_mins', label: 'Pausa conductor (min)', current: val('driver_break_mins', '30'), desc: 'Pausa obligatoria en turnos largos (se omite en sprints menores a 4 horas).' },
    { key: 'avg_kg_per_crate', label: 'Kg promedio por canastilla', current: val('avg_kg_per_crate', '12.5'), desc: 'Factor usado para estimar canastillas a partir del peso en kg de cada pedido.' },
    { key: 'warehouse_base_load_time', label: 'Cargue base en bodega (min)', current: val('warehouse_base_load_time', '15'), desc: 'Tiempo fijo de alistamiento antes de cargar canastillas en bahía.' },
    { key: 'warehouse_time_per_10_crates_load', label: 'Cargue c/10 canastillas (min)', current: val('warehouse_time_per_10_crates_load', '5'), desc: 'Calcula hacia atrás a qué hora debe iniciar el cargue en bodega.' },
    { key: 'space_capacity', label: 'Capacidad por espacio ESP', current: val('space_capacity', '100'), desc: 'Referencia operativa de capacidad por bahía o espacio de alistamiento.' },
  ];

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Guía completa de Planeación de Rutas"
      onClick={onClose}
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 240,
        backgroundColor: 'rgba(15, 23, 42, 0.72)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '1rem',
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%',
          maxWidth: '920px',
          maxHeight: '90vh',
          overflowY: 'auto',
          backgroundColor: '#FFFFFF',
          color: '#0F172A',
          borderRadius: '18px',
          border: '1px solid #CBD5E1',
          boxShadow: '0 24px 48px rgba(15, 23, 42, 0.25)',
          padding: '1.25rem',
          display: 'flex',
          flexDirection: 'column',
          gap: '1.1rem',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.75rem' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
            <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#EFF6FF', color: '#1E3A5F', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <HelpCircle size={20} />
            </div>
            <div>
              <h2 style={{ margin: 0, fontSize: '1.08rem', fontWeight: 900, color: '#0F172A' }}>
                Cómo funciona el Módulo de Planeación de Rutas
              </h2>
              <p style={{ margin: '2px 0 0', fontSize: '0.76rem', color: '#475569', fontWeight: 600 }}>
                Guía operativa paso a paso, reglas antierrores y variables de configuración
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar guía"
            style={{
              width: '38px',
              height: '38px',
              borderRadius: '10px',
              border: '1px solid #CBD5E1',
              backgroundColor: '#F8FAFC',
              color: '#0F172A',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              cursor: 'pointer',
            }}
          >
            <X size={18} />
          </button>
        </div>

        {/* 1. Pipeline Visual 5 pasos */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
          <div style={{ fontSize: '0.78rem', fontWeight: 900, color: '#1E3A5F', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Route size={15} /> 1. Pipeline Operativo (Paso a Paso)
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: '0.6rem' }}>
            {PIPELINE_STEPS.map((st, idx) => {
              const Icon = st.icon;
              return (
                <div
                  key={st.step}
                  style={{
                    padding: '0.7rem',
                    borderRadius: '12px',
                    border: '1px solid #E2E8F0',
                    backgroundColor: '#F8FAFC',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.35rem',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.72rem', fontWeight: 900, padding: '2px 7px', borderRadius: '999px', backgroundColor: st.bg, color: st.color }}>
                      <Icon size={12} /> Paso {st.step}
                    </span>
                    {idx < PIPELINE_STEPS.length - 1 && <ArrowRight size={13} color="#94A3B8" />}
                  </div>
                  <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0F172A' }}>{st.title}</div>
                  <div style={{ fontSize: '0.72rem', color: '#475569', lineHeight: 1.35 }}>{st.desc}</div>
                </div>
              );
            })}
          </div>
        </section>

        {/* 2. Semáforo y Reglas Antierrores */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
          <div style={{ fontSize: '0.78rem', fontWeight: 900, color: '#1E3A5F', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <ShieldCheck size={15} /> 2. Semáforo y Guardrails Antierrores
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '0.55rem' }}>
            <div style={{ padding: '0.65rem', borderRadius: '10px', border: '1px solid #A7F3D0', backgroundColor: '#ECFDF5', fontSize: '0.74rem', color: '#065F46' }}>
              <strong>Verde (Encaja en ruta):</strong> Tiene cupo de kg y canastillas, y queda cerca del recorrido del camión.
            </div>
            <div style={{ padding: '0.65rem', borderRadius: '10px', border: '1px solid #FCD34D', backgroundColor: '#FFFBEB', fontSize: '0.74rem', color: '#92400E' }}>
              <strong>Ámbar (Desvío +km):</strong> Cabe en capacidad, pero se desvía más de 12 km respecto a las otras paradas.
            </div>
            <div style={{ padding: '0.65rem', borderRadius: '10px', border: '1px solid #FCA5A5', backgroundColor: '#FEF2F2', fontSize: '0.74rem', color: '#991B1B' }}>
              <strong>Rojo (Sin cupo — Bloqueado):</strong> Excede kg o canastillas del camión. El sistema impide soltarlo ahí.
            </div>
          </div>
        </section>

        {/* 3. Diccionario de Botones */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          <div style={{ fontSize: '0.78rem', fontWeight: 900, color: '#1E3A5F', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Sliders size={15} /> 3. Qué hace cada botón
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '0.45rem' }}>
            {BUTTON_GLOSSARY.map((b) => (
              <div key={b.name} style={{ padding: '0.5rem 0.65rem', borderRadius: '9px', border: '1px solid #E2E8F0', backgroundColor: '#FFFFFF', fontSize: '0.74rem' }}>
                <strong style={{ color: '#0F172A' }}>{b.name}:</strong>{' '}
                <span style={{ color: '#475569' }}>{b.desc}</span>
              </div>
            ))}
          </div>
        </section>

        {/* 4. Variables del botón Configuración */}
        <section style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
          <div style={{ fontSize: '0.78rem', fontWeight: 900, color: '#1E3A5F', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '6px' }}>
            <Clock size={15} /> 4. Variables del botón Configuración (15 parámetros en vivo)
          </div>
          <div style={{ border: '1px solid #E2E8F0', borderRadius: '10px', overflow: 'hidden' }}>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.73rem' }}>
              <thead>
                <tr style={{ backgroundColor: '#F1F5F9', color: '#334155', textAlign: 'left' }}>
                  <th style={{ padding: '0.45rem 0.65rem', borderBottom: '1px solid #E2E8F0' }}>Variable</th>
                  <th style={{ padding: '0.45rem 0.65rem', borderBottom: '1px solid #E2E8F0' }}>Valor actual</th>
                  <th style={{ padding: '0.45rem 0.65rem', borderBottom: '1px solid #E2E8F0' }}>Para qué sirve</th>
                </tr>
              </thead>
              <tbody>
                {configVariables.map((v) => (
                  <tr key={v.key} style={{ borderBottom: '1px solid #F1F5F9' }}>
                    <td style={{ padding: '0.4rem 0.65rem', fontWeight: 800, color: '#0F172A' }}>{v.label}</td>
                    <td style={{ padding: '0.4rem 0.65rem', fontWeight: 800, color: '#059669', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                      {v.current}
                    </td>
                    <td style={{ padding: '0.4rem 0.65rem', color: '#475569' }}>{v.desc}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>

        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', paddingTop: '0.25rem' }}>
          <span style={{ fontSize: '0.72rem', color: '#64748B', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
            <Package size={13} /> Tip: Si el orden no te convence, usa <RotateCcw size={12} /> Limpiar para reiniciar desde cero.
          </span>
          <button
            type="button"
            onClick={onClose}
            style={{
              padding: '0.5rem 1.1rem',
              borderRadius: '10px',
              border: 'none',
              backgroundColor: '#1E3A5F',
              color: '#FFFFFF',
              fontWeight: 800,
              fontSize: '0.8rem',
              cursor: 'pointer',
            }}
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
}
