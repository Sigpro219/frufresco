'use client';

import React, { useState } from 'react';
import { ChevronDown, ChevronUp, Clock, HelpCircle, Layers, ShieldCheck, UserCheck } from 'lucide-react';

interface RbacGuideCollapsibleProps {
  context: 'audit' | 'hr';
}

export function RbacGuideCollapsible({ context }: RbacGuideCollapsibleProps) {
  const [isOpen, setIsOpen] = useState(false);

  const steps = [
    {
      icon: Layers,
      title: '1. Roles Plantilla (Base del Cargo)',
      body:
        context === 'audit'
          ? 'Define qué módulos ve, opera o aprueba cada cargo (COMPRADOR, CONDUCTOR, AUX DE BODEGA, etc.).'
          : 'Gobernanza parametriza qué módulos ve, opera o aprueba cada cargo base de la operación.',
    },
    {
      icon: UserCheck,
      title: '2. Alta en Talento Humano',
      body: 'TH crea la cuenta del colaborador y asigna su cargo base; hereda automáticamente esa plantilla.',
    },
    {
      icon: Clock,
      title: '3. Excepciones (Maker → Checker)',
      body: 'Si alguien requiere un permiso extra o temporal, Jefe TH lo solicita con motivo y vigencia; Gobernanza aprueba o rechaza.',
    },
    {
      icon: ShieldCheck,
      title: '4. Navegación Efectiva en Vivo',
      body: 'La tira superior muestra exactamente qué menús verá esa persona (Heredado, + Excepción o Pendiente).',
    },
  ];

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        aria-expanded={isOpen}
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          gap: '6px',
          padding: '7px 12px',
          borderRadius: '8px',
          border: '1px solid #CBD5E1',
          backgroundColor: isOpen ? '#0F172A' : '#FFFFFF',
          color: isOpen ? '#FFFFFF' : '#334155',
          fontSize: '0.78rem',
          fontWeight: 700,
          cursor: 'pointer',
          alignSelf: 'flex-start',
        }}
      >
        <HelpCircle size={14} />
        <span>¿Cómo funciona?</span>
        {isOpen ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
      </button>

      {isOpen && (
        <div
          style={{
            border: '1px solid #E2E8F0',
            borderRadius: '10px',
            backgroundColor: '#F8FAFC',
            padding: '12px 14px',
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fit, minmax(210px, 1fr))',
            gap: '10px',
          }}
        >
          {steps.map((step) => {
            const Icon = step.icon;
            return (
              <div
                key={step.title}
                style={{
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #E2E8F0',
                  borderRadius: '8px',
                  padding: '10px 12px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '4px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.76rem', fontWeight: 800, color: '#0F172A' }}>
                  <Icon size={14} color="#0F766E" />
                  <span>{step.title}</span>
                </div>
                <p style={{ margin: 0, fontSize: '0.73rem', color: '#475569', lineHeight: 1.45 }}>{step.body}</p>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
