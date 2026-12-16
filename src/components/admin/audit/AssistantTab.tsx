'use client';

import React, { useState } from 'react';
import {
    Bot,
    Send,
    HelpCircle,
    ChevronDown,
    ChevronUp,
    Search,
    Sparkles,
    AlertTriangle,
    CheckCircle2,
    ShieldAlert,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { GovernanceTooltip } from './GovernanceTooltip';

interface VerdictResponse {
    verdictCategory: 'Error Operativo' | 'Regla de Negocio' | 'Violación al Flujo de Proceso' | string;
    headline: string;
    explanation: string;
    nextStep: string;
}

interface ChatEntry {
    id: string;
    question: string;
    orderRef?: string;
    traceCode?: string;
    verdict: VerdictResponse;
    summaryLabel: string;
    blackboxNote?: string | null;
}

const SAMPLE_PROMPTS = [
    '¿Por qué este pedido figura devuelto o con novedad?',
    '¿Por qué un comercial no pudo activar un acuerdo hoy después de la 1:00 p. m.?',
    '¿Por qué este pedido salió con precios en $0 o como remisión?',
    '¿Qué significa la alerta GF-XXXX y qué debo pedirle a desarrollo?',
];

export function AssistantTab() {
    const [question, setQuestion] = useState('');
    const [orderRef, setOrderRef] = useState('');
    const [traceCode, setTraceCode] = useState('');
    const [loading, setLoading] = useState(false);
    const [showGuide, setShowGuide] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [history, setHistory] = useState<ChatEntry[]>([]);

    const handleAsk = async (overrideQuestion?: string) => {
        const text = (overrideQuestion ?? question).trim();
        if (!text && !orderRef.trim() && !traceCode.trim()) {
            setErrorMsg('Escribe tu pregunta o ingresa un número de pedido o código de caso.');
            return;
        }

        try {
            setLoading(true);
            setErrorMsg(null);
            const { data: sessionData } = await supabase.auth.getSession();
            const token = sessionData?.session?.access_token;
            if (!token) return;

            const res = await fetch('/api/admin/system-copilot', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${token}`,
                },
                body: JSON.stringify({
                    messages: [{ role: 'user', content: text || 'Analiza este caso' }],
                    orderRef: orderRef.trim() || undefined,
                    traceCode: traceCode.trim() || undefined,
                }),
            });

            const json = await res.json();
            if (!res.ok) {
                throw new Error(json?.error || 'No se pudo consultar al asistente.');
            }

            setHistory((prev) => [
                {
                    id: `${Date.now()}`,
                    question: text || `Revisión de ${orderRef || traceCode}`,
                    orderRef: orderRef.trim() || undefined,
                    traceCode: traceCode.trim() || undefined,
                    verdict: json.verdict,
                    summaryLabel: json.summaryLabel || '',
                    blackboxNote: json.blackboxNote || null,
                },
                ...prev,
            ]);
            if (!overrideQuestion) setQuestion('');
        } catch (err: any) {
            setErrorMsg(err?.message || 'Error consultando el asistente.');
        } finally {
            setLoading(false);
        }
    };

    const badgeStyle = (cat: string) => {
        if (cat.includes('Violación')) {
            return {
                bg: '#FEF2F2',
                color: '#B91C1C',
                border: '#FECACA',
                icon: <ShieldAlert size={15} />,
            };
        }
        if (cat.includes('Error')) {
            return {
                bg: '#FFFBEB',
                color: '#B45309',
                border: '#FDE68A',
                icon: <AlertTriangle size={15} />,
            };
        }
        return {
            bg: '#ECFDF5',
            color: '#065F46',
            border: '#A7F3D0',
            icon: <CheckCircle2 size={15} />,
        };
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Micro-guía */}
            <div
                style={{
                    backgroundColor: THEME.colors.surface,
                    border: `1px solid ${THEME.colors.border}`,
                    borderRadius: THEME.radius.lg,
                    padding: '12px 16px',
                }}
            >
                <button
                    type="button"
                    onClick={() => setShowGuide((v) => !v)}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        width: '100%',
                        background: 'none',
                        border: 'none',
                        cursor: 'pointer',
                        padding: 0,
                        color: THEME.colors.textMain,
                        fontWeight: 700,
                        fontSize: '0.88rem',
                    }}
                >
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                        <HelpCircle size={16} color={THEME.colors.primary} />
                        ¿Para qué sirve esta pestaña?
                    </span>
                    {showGuide ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
                </button>
                {showGuide && (
                    <p
                        style={{
                            margin: '10px 0 0 0',
                            fontSize: '0.84rem',
                            color: THEME.colors.textSecondary,
                            lineHeight: 1.55,
                        }}
                    >
                        Este asistente revisa la historia real de un pedido o código de caso en el sistema y la compara con las reglas oficiales de FruFresco. Te dirá en lenguaje claro si se trata de un error operativo, una regla normal del negocio o una falla que debes reportar a desarrollo.
                    </p>
                )}
            </div>

            {/* Formulario de Investigación */}
            <div
                style={{
                    backgroundColor: THEME.colors.surface,
                    border: `1px solid ${THEME.colors.border}`,
                    borderRadius: THEME.radius.lg,
                    padding: '18px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <Bot size={18} color={THEME.colors.primary} />
                    <h2 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: THEME.colors.textMain }}>
                        Consultar Caso Operativo
                    </h2>
                    <GovernanceTooltip text="Solo lectura: el asistente investiga pero nunca modifica pedidos, precios ni configuraciones." />
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '10px' }}>
                    <div>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', fontWeight: 700, color: THEME.colors.textSecondary, marginBottom: '4px' }}>
                            Número de Pedido (opcional)
                            <GovernanceTooltip text="Puedes escribir el número corto del pedido (ej. 1647 o 1211_1647) para buscarlo en toda la historia sin límite de días." />
                        </label>
                        <div style={{ position: 'relative' }}>
                            <Search size={14} color={THEME.colors.textSecondary} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)' }} />
                            <input
                                type="text"
                                value={orderRef}
                                onChange={(e) => setOrderRef(e.target.value)}
                                placeholder="Ej. 1647 o 1211_1647"
                                style={{
                                    width: '100%',
                                    padding: '8px 10px 8px 32px',
                                    borderRadius: THEME.radius.md,
                                    border: `1px solid ${THEME.colors.borderActive}`,
                                    fontSize: '0.85rem',
                                }}
                            />
                        </div>
                    </div>

                    <div>
                        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', fontWeight: 700, color: THEME.colors.textSecondary, marginBottom: '4px' }}>
                            Código de caso GF (opcional)
                            <GovernanceTooltip text="Si viste una alerta en Salud y Alertas del Sistema, escribe aquí su código (ej. GF-4A9B)." />
                        </label>
                        <input
                            type="text"
                            value={traceCode}
                            onChange={(e) => setTraceCode(e.target.value)}
                            placeholder="Ej. GF-4A9B"
                            style={{
                                width: '100%',
                                padding: '8px 12px',
                                borderRadius: THEME.radius.md,
                                border: `1px solid ${THEME.colors.borderActive}`,
                                fontSize: '0.85rem',
                            }}
                        />
                    </div>
                </div>

                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <input
                        type="text"
                        value={question}
                        onChange={(e) => setQuestion(e.target.value)}
                        onKeyDown={(e) => {
                            if (e.key === 'Enter' && !loading) handleAsk();
                        }}
                        placeholder="Describe qué pasó (ej. Fue entregado el 12 de noviembre y luego lo devolvieron...)"
                        style={{
                            flex: '1 1 320px',
                            padding: '10px 14px',
                            borderRadius: THEME.radius.md,
                            border: `1px solid ${THEME.colors.borderActive}`,
                            fontSize: '0.88rem',
                        }}
                    />
                    <button
                        type="button"
                        disabled={loading}
                        onClick={() => handleAsk()}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '10px 18px',
                            borderRadius: THEME.radius.md,
                            border: 'none',
                            backgroundColor: THEME.colors.primary,
                            color: '#FFFFFF',
                            fontWeight: 700,
                            fontSize: '0.86rem',
                            cursor: loading ? 'not-allowed' : 'pointer',
                        }}
                    >
                        <Send size={15} />
                        {loading ? 'Investigando...' : 'Investigar caso'}
                    </button>
                </div>

                {/* Preguntas frecuentes a 1 clic */}
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center' }}>
                    <span style={{ fontSize: '0.76rem', fontWeight: 700, color: THEME.colors.textSecondary, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <Sparkles size={13} />
                        Preguntas rápidas:
                    </span>
                    {SAMPLE_PROMPTS.map((p) => (
                        <button
                            key={p}
                            type="button"
                            disabled={loading}
                            onClick={() => {
                                setQuestion(p);
                                handleAsk(p);
                            }}
                            style={{
                                padding: '5px 10px',
                                borderRadius: '9999px',
                                border: `1px solid ${THEME.colors.borderActive}`,
                                backgroundColor: '#F8FAFC',
                                color: THEME.colors.textMain,
                                fontSize: '0.76rem',
                                fontWeight: 600,
                                cursor: 'pointer',
                            }}
                        >
                            {p}
                        </button>
                    ))}
                </div>
            </div>

            {errorMsg && (
                <div
                    style={{
                        padding: '12px 16px',
                        borderRadius: THEME.radius.md,
                        backgroundColor: '#FEF2F2',
                        border: '1px solid #FECACA',
                        color: '#B91C1C',
                        fontSize: '0.86rem',
                        fontWeight: 600,
                    }}
                >
                    {errorMsg}
                </div>
            )}

            {/* Resultados */}
            {history.map((item) => {
                const st = badgeStyle(item.verdict.verdictCategory);
                return (
                    <div
                        key={item.id}
                        style={{
                            backgroundColor: THEME.colors.surface,
                            border: `1px solid ${THEME.colors.border}`,
                            borderRadius: THEME.radius.lg,
                            padding: '18px',
                            display: 'flex',
                            flexDirection: 'column',
                            gap: '10px',
                        }}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px' }}>
                            <span
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    padding: '4px 12px',
                                    borderRadius: '9999px',
                                    backgroundColor: st.bg,
                                    color: st.color,
                                    border: `1px solid ${st.border}`,
                                    fontSize: '0.78rem',
                                    fontWeight: 800,
                                }}
                            >
                                {st.icon}
                                {item.verdict.verdictCategory}
                            </span>
                            <span style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                                Caso consultado: {item.summaryLabel}
                            </span>
                        </div>

                        <div style={{ fontSize: '0.82rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>
                            Consulta: &ldquo;{item.question}&rdquo;
                        </div>

                        <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: THEME.colors.textMain }}>
                            {item.verdict.headline}
                        </h3>

                        <p style={{ margin: 0, fontSize: '0.87rem', color: THEME.colors.textMain, lineHeight: 1.55 }}>
                            {item.verdict.explanation}
                        </p>

                        <div
                            style={{
                                padding: '12px 14px',
                                borderRadius: THEME.radius.md,
                                backgroundColor: '#F8FAFC',
                                border: `1px solid ${THEME.colors.border}`,
                                fontSize: '0.85rem',
                                color: THEME.colors.textMain,
                            }}
                        >
                            <strong>Siguiente paso recomendado: </strong>
                            {item.verdict.nextStep}
                        </div>

                        {item.blackboxNote && (
                            <div style={{ fontSize: '0.78rem', color: '#B45309', fontWeight: 600 }}>
                                {item.blackboxNote}
                            </div>
                        )}
                    </div>
                );
            })}
        </div>
    );
}
