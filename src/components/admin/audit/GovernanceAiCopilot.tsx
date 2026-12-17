'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
    Bot,
    Check,
    Copy,
    Database,
    Loader2,
    Maximize2,
    Mic,
    MicOff,
    Minimize2,
    RotateCcw,
    Send,
    ShieldCheck,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';

export const GOVERNANCE_COPILOT_PREFILL_EVENT = 'governance-copilot:prefill';
const SESSION_STORAGE_KEY = 'onfru_governance_copilot_v1';

export function dispatchGovernanceCopilotPrefill(prompt: string): void {
    if (typeof window === 'undefined' || !prompt.trim()) return;
    window.dispatchEvent(new CustomEvent<{ prompt: string }>(GOVERNANCE_COPILOT_PREFILL_EVENT, { detail: { prompt } }));
}

export interface GovernanceCopilotPrefill {
    prompt: string;
    nonce: number;
}

interface GovernanceAiCopilotProps {
    prefillCase?: GovernanceCopilotPrefill | null;
}

interface ChatMessage {
    role: 'user' | 'assistant';
    content: string;
    toolsUsed?: string[];
}

interface SpeechRecognitionResultItem {
    transcript?: string;
}

interface SpeechRecognitionEventLike {
    results: ArrayLike<ArrayLike<SpeechRecognitionResultItem>>;
}

interface SpeechRecognitionInstance {
    lang: string;
    interimResults: boolean;
    continuous: boolean;
    onresult: ((evt: SpeechRecognitionEventLike) => void) | null;
    onerror: (() => void) | null;
    onend: (() => void) | null;
    start: () => void;
    stop: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

interface WindowWithSpeech extends Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
}

const BASE_QUICK_PROMPTS = [
    '¿Qué pasó con un pedido entregado en fecha equivocada o devuelto?',
    '¿Por qué el sistema bloqueó la activación de un acuerdo después de la 1:00 p. m.?',
    '¿Cómo va la facturación, pagos y cartera de los últimos días?',
    '¿Qué movimientos de bodega, báscula o Caja Roja hubo hoy?',
];

const TOOL_HUMAN_LABELS: Record<string, string> = {
    investigate_audit_event: 'Bitácora de Operación',
    investigate_governance_case: 'Expediente Integral',
    query_procurement_and_cash: 'Compras y Caja',
    query_fleet_and_routes: 'Transporte y Flota',
    query_governance_and_access: 'Permisos y Alertas',
    lookup_business_rule: 'Reglas del Negocio',
    query_billing_and_cartera: 'Facturación y Cartera',
    query_pricing_and_cost_rationale: 'Costos y Tarifas',
    query_warehouse_kardex_and_quality: 'Bodega y Calidad',
    query_hr_payroll_and_shifts: 'Talento y Nómina',
    query_order_details: 'Detalle de Pedidos',
    query_client_and_inbox: 'Clientes y Correos',
    query_daily_analytics: 'Analítica del Día',
    query_operational_anomalies: 'Anomalías Operativas',
    query_product_demand: 'Demanda de Productos',
    query_inventory_gaps: 'Faltantes de Compra',
    query_inventory_and_netting: 'Inventario y Neteo',
    query_inventory_closing_status: 'Cierre de Inventario',
    query_missing_clients: 'Clientes sin Pedido',
    query_product_prices: 'Tarifas Vigentes',
};

function renderInlineSegments(text: string): React.ReactNode[] {
    const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`|\b(?:AUD-[0-9A-Fa-f]{8}|GF-[A-Z0-9]{4}|(?:FV|DMC)[-_]?\d+|REM[-_]?\d+)\b|#\d{1,7})/g);
    return parts.map((part, idx) => {
        if (!part) return null;
        if (part.startsWith('**') && part.endsWith('**')) {
            return (
                <strong key={idx} style={{ fontWeight: 800, color: '#0F172A' }}>
                    {part.slice(2, -2)}
                </strong>
            );
        }
        if (part.startsWith('`') && part.endsWith('`')) {
            return (
                <span
                    key={idx}
                    style={{
                        backgroundColor: '#EEF2FF',
                        color: '#1E3A8A',
                        padding: '1px 5px',
                        borderRadius: '4px',
                        fontWeight: 700,
                        fontSize: '0.78rem',
                    }}
                >
                    {part.slice(1, -1)}
                </span>
            );
        }
        if (/^(?:AUD-[0-9A-Fa-f]{8}|GF-[A-Z0-9]{4}|(?:FV|DMC)[-_]?\d+|REM[-_]?\d+|#\d{1,7})$/.test(part)) {
            return (
                <span
                    key={idx}
                    style={{
                        backgroundColor: '#ECFDF5',
                        color: '#065F46',
                        border: '1px solid #A7F3D0',
                        padding: '0px 5px',
                        borderRadius: '999px',
                        fontWeight: 700,
                        fontSize: '0.76rem',
                    }}
                >
                    {part}
                </span>
            );
        }
        return <React.Fragment key={idx}>{part}</React.Fragment>;
    });
}

function detectVerdictBadge(text: string): { label: string; bg: string; border: string; color: string } | null {
    const head = text.slice(0, 260).toLowerCase();
    if (head.includes('violación al flujo de proceso') || head.includes('violacion al flujo de proceso')) {
        return { label: 'Violación al Flujo de Proceso', bg: '#FEF2F2', border: '#FECACA', color: '#B91C1C' };
    }
    if (head.includes('regla de negocio')) {
        return { label: 'Regla de Negocio', bg: '#EFF6FF', border: '#BFDBFE', color: '#1D4ED8' };
    }
    if (head.includes('error operativo')) {
        return { label: 'Error Operativo', bg: '#FFFBEB', border: '#FDE68A', color: '#B45309' };
    }
    return null;
}

function extractDevelopmentReport(text: string): string | null {
    const idx = text.search(/qu[eé]\s+pedirle\s+a\s+desarrollo\s*:/i);
    if (idx >= 0) {
        return text.slice(idx).trim();
    }
    const verdict = detectVerdictBadge(text);
    if (verdict?.label === 'Violación al Flujo de Proceso') {
        return text.trim();
    }
    return null;
}

function MarkdownMessage({ content }: { content: string }) {
    const lines = content.split(/\r?\n/);
    const elements: React.ReactNode[] = [];
    let tableRows: string[][] = [];

    const flushTable = (keyBase: string) => {
        if (tableRows.length === 0) return;
        const cleanRows = tableRows.filter((r) => !r.every((c) => /^[-:]+$/.test(c.trim())));
        if (cleanRows.length > 0) {
            elements.push(
                <div key={`tbl-${keyBase}`} style={{ overflowX: 'auto', margin: '6px 0' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                        <thead>
                            <tr style={{ backgroundColor: '#F1F5F9' }}>
                                {cleanRows[0].map((cell, ci) => (
                                    <th
                                        key={ci}
                                        style={{
                                            textAlign: 'left',
                                            padding: '5px 6px',
                                            borderBottom: '1px solid #CBD5E1',
                                            fontWeight: 800,
                                            color: '#0F172A',
                                        }}
                                    >
                                        {renderInlineSegments(cell.trim())}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {cleanRows.slice(1).map((row, ri) => (
                                <tr key={ri} style={{ borderBottom: '1px solid #E2E8F0' }}>
                                    {row.map((cell, ci) => (
                                        <td key={ci} style={{ padding: '4px 6px', color: '#334155' }}>
                                            {renderInlineSegments(cell.trim())}
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            );
        }
        tableRows = [];
    };

    lines.forEach((rawLine, idx) => {
        const line = rawLine.trim();
        if (line.startsWith('|') && line.endsWith('|')) {
            tableRows.push(line.slice(1, -1).split('|'));
            return;
        }
        flushTable(String(idx));

        if (!line) {
            elements.push(<div key={`sp-${idx}`} style={{ height: '6px' }} />);
            return;
        }
        if (/^[-*•]\s+/.test(line)) {
            elements.push(
                <div key={`li-${idx}`} style={{ display: 'flex', gap: '6px', paddingLeft: '4px', marginBottom: '3px' }}>
                    <span style={{ color: '#047857', fontWeight: 800 }}>•</span>
                    <span>{renderInlineSegments(line.replace(/^[-*•]\s+/, ''))}</span>
                </div>
            );
            return;
        }
        if (/^#{1,4}\s+/.test(line)) {
            elements.push(
                <div key={`hd-${idx}`} style={{ fontWeight: 800, color: '#0F172A', marginTop: '6px', marginBottom: '3px' }}>
                    {renderInlineSegments(line.replace(/^#{1,4}\s+/, ''))}
                </div>
            );
            return;
        }
        elements.push(
            <p key={`p-${idx}`} style={{ margin: '0 0 4px 0' }}>
                {renderInlineSegments(line)}
            </p>
        );
    });
    flushTable('end');

    return <div>{elements}</div>;
}

export function GovernanceAiCopilot({ prefillCase }: GovernanceAiCopilotProps) {
    const [isOpen, setIsOpen] = useState(false);
    const [isExpanded, setIsExpanded] = useState(false);
    const [messages, setMessages] = useState<ChatMessage[]>([]);
    const [dynamicPrompts, setDynamicPrompts] = useState<string[]>([]);
    const [inputValue, setInputValue] = useState('');
    const [loading, setLoading] = useState(false);
    const [listening, setListening] = useState(false);
    const [copiedIdx, setCopiedIdx] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);

    const inputRef = useRef<HTMLInputElement | null>(null);
    const messagesEndRef = useRef<HTMLDivElement | null>(null);
    const recognitionRef = useRef<SpeechRecognitionInstance | null>(null);
    const lastHandledNonceRef = useRef<number>(0);
    const healthLoadedRef = useRef<boolean>(false);

    // Restore sessionStorage history
    useEffect(() => {
        if (typeof window === 'undefined') return;
        try {
            const raw = window.sessionStorage.getItem(SESSION_STORAGE_KEY);
            if (raw) {
                const parsed = JSON.parse(raw);
                if (Array.isArray(parsed)) {
                    setMessages(parsed.slice(-20));
                }
            }
        } catch {
            // ignore storage errors
        }
    }, []);

    useEffect(() => {
        if (typeof window === 'undefined') return;
        try {
            window.sessionStorage.setItem(SESSION_STORAGE_KEY, JSON.stringify(messages.slice(-20)));
        } catch {
            // ignore storage errors
        }
    }, [messages]);

    useEffect(() => {
        if (!isOpen) return;
        messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
    }, [messages, loading, error, isOpen]);

    // Passive dynamic quick prompts from open alerts today
    useEffect(() => {
        if (!isOpen || messages.length > 0 || healthLoadedRef.current) return;
        healthLoadedRef.current = true;
        let cancelled = false;
        (async () => {
            try {
                const { data: sessionData } = await supabase.auth.getSession();
                const token = sessionData?.session?.access_token;
                if (!token) return;
                const res = await fetch('/api/admin/governance/health', {
                    headers: { Authorization: `Bearer ${token}` },
                });
                if (!res.ok) return;
                const json = await res.json();
                const incidents = Array.isArray(json?.incidents) ? json.incidents : [];
                const openOnes = incidents.filter((inc: any) => inc.status !== 'resolved').slice(0, 2);
                if (!cancelled && openOnes.length > 0) {
                    setDynamicPrompts(
                        openOnes.map(
                            (inc: any) =>
                                `Investiga la alerta ${inc.traceCode} (${inc.humanTitle || 'novedad del sistema'}).`
                        )
                    );
                }
            } catch {
                // fallback silently to BASE_QUICK_PROMPTS
            }
        })();
        return () => {
            cancelled = true;
        };
    }, [isOpen, messages.length]);

    const sendMessage = useCallback(
        async (overrideText?: string) => {
            const text = (overrideText ?? inputValue).trim();
            if (!text || loading) return;

            const nextMessages: ChatMessage[] = [...messages, { role: 'user', content: text }];
            setMessages(nextMessages);
            if (!overrideText) setInputValue('');
            setLoading(true);
            setError(null);

            try {
                const { data: sessionData } = await supabase.auth.getSession();
                const token = sessionData?.session?.access_token;
                if (!token) {
                    throw new Error('Sesión expirada. Recarga la página.');
                }

                const res = await fetch('/api/orders/copilot', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${token}`,
                    },
                    body: JSON.stringify({
                        mode: 'governance',
                        messages: nextMessages.map((m) => ({ role: m.role, content: m.content })),
                    }),
                });

                const json = await res.json();
                if (!res.ok || !json.success) {
                    throw new Error(json?.error || 'No se pudo consultar al Asistente de Investigación.');
                }

                const toolsUsed: string[] = Array.isArray(json.toolsUsed)
                    ? Array.from(new Set(json.toolsUsed.filter((t: unknown): t is string => typeof t === 'string')))
                    : [];

                setMessages([
                    ...nextMessages,
                    { role: 'assistant', content: String(json.reply || ''), toolsUsed },
                ]);
            } catch (err: unknown) {
                setError(
                    err instanceof Error ? err.message : 'Error de conexión con el Asistente de Investigación.'
                );
            } finally {
                setLoading(false);
            }
        },
        [inputValue, loading, messages]
    );

    useEffect(() => {
        if (!prefillCase || !prefillCase.prompt.trim()) return;
        if (prefillCase.nonce === lastHandledNonceRef.current) return;
        lastHandledNonceRef.current = prefillCase.nonce;
        setIsOpen(true);
        void sendMessage(prefillCase.prompt);
    }, [prefillCase, sendMessage]);

    // Global event listener for cross-module prefill (Escenario 649 Ola C)
    useEffect(() => {
        if (typeof window === 'undefined') return;
        const handler = (evt: Event) => {
            const custom = evt as CustomEvent<{ prompt?: string }>;
            const promptText = String(custom?.detail?.prompt || '').trim();
            if (!promptText) return;
            setIsOpen(true);
            void sendMessage(promptText);
        };
        window.addEventListener(GOVERNANCE_COPILOT_PREFILL_EVENT, handler);
        return () => window.removeEventListener(GOVERNANCE_COPILOT_PREFILL_EVENT, handler);
    }, [sendMessage]);

    const toggleMic = () => {
        if (typeof window === 'undefined') return;
        if (listening && recognitionRef.current) {
            recognitionRef.current.stop();
            setListening(false);
            return;
        }
        const w = window as WindowWithSpeech;
        const SpeechRec = w.SpeechRecognition || w.webkitSpeechRecognition;
        if (!SpeechRec) {
            setError('Tu navegador no soporta dictado por voz nativo.');
            return;
        }
        const rec = new SpeechRec();
        rec.lang = 'es-CO';
        rec.interimResults = true;
        rec.continuous = false;
        rec.onresult = (evt: SpeechRecognitionEventLike) => {
            const transcript = Array.from(evt.results)
                .map((r) => r[0]?.transcript || '')
                .join(' ')
                .trim();
            setInputValue(transcript);
        };
        rec.onerror = () => setListening(false);
        rec.onend = () => {
            setListening(false);
            inputRef.current?.focus();
        };
        recognitionRef.current = rec;
        setListening(true);
        rec.start();
    };

    const handleCopyReport = async (text: string, idx: number) => {
        if (typeof navigator === 'undefined' || !navigator.clipboard) return;
        try {
            await navigator.clipboard.writeText(text);
            setCopiedIdx(idx);
            setTimeout(() => setCopiedIdx(null), 2000);
        } catch {
            // ignore clipboard failure
        }
    };

    if (!isOpen) {
        return (
            <button
                type="button"
                onClick={() => setIsOpen(true)}
                title="Abrir Asistente de Investigación de Gobernanza"
                style={{
                    position: 'fixed',
                    bottom: '22px',
                    right: '24px',
                    zIndex: 60,
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '9px',
                    padding: '12px 18px',
                    borderRadius: '999px',
                    border: 'none',
                    background: 'linear-gradient(135deg, #065F46 0%, #0F172A 100%)',
                    color: '#FFFFFF',
                    fontWeight: 800,
                    fontSize: '0.88rem',
                    boxShadow: '0 10px 26px rgba(6, 95, 70, 0.35)',
                    cursor: 'pointer',
                }}
            >
                <ShieldCheck size={18} />
                Asistente de Investigación
            </button>
        );
    }

    const panelWidth = isExpanded ? 'min(780px, calc(100vw - 32px))' : '420px';
    const panelHeight = isExpanded ? 'min(680px, calc(100vh - 110px))' : '540px';
    const activeQuickPrompts = [...dynamicPrompts, ...BASE_QUICK_PROMPTS].slice(0, 4);

    return (
        <div
            style={{
                position: 'fixed',
                bottom: '20px',
                right: '20px',
                zIndex: 60,
                width: panelWidth,
                maxWidth: 'calc(100vw - 24px)',
                height: panelHeight,
                maxHeight: 'calc(100vh - 96px)',
                backgroundColor: '#FFFFFF',
                borderRadius: '18px',
                border: `1px solid ${THEME.colors.border}`,
                boxShadow: '0 22px 50px rgba(15, 23, 42, 0.24)',
                display: 'flex',
                flexDirection: 'column',
                overflow: 'hidden',
                transition: 'width 180ms ease, height 180ms ease',
            }}
        >
            {/* Header */}
            <div
                style={{
                    background: 'linear-gradient(135deg, #065F46 0%, #0F172A 100%)',
                    color: '#FFFFFF',
                    padding: '12px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '8px',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                    <Bot size={18} />
                    <div style={{ minWidth: 0 }}>
                        <div style={{ fontWeight: 800, fontSize: '0.88rem', lineHeight: 1.2 }}>
                            Asistente de Investigación
                        </div>
                        <div style={{ fontSize: '0.7rem', color: '#A7F3D0', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            Solo lectura · Cobertura total ERP y Reglas
                        </div>
                    </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <button
                        type="button"
                        onClick={() => setIsExpanded((v) => !v)}
                        title={isExpanded ? 'Reducir ventana' : 'Ampliar ventana'}
                        style={{
                            padding: '5px',
                            borderRadius: '8px',
                            border: '1px solid rgba(255,255,255,0.22)',
                            backgroundColor: 'rgba(255,255,255,0.1)',
                            color: '#FFFFFF',
                            cursor: 'pointer',
                        }}
                    >
                        {isExpanded ? <Minimize2 size={14} /> : <Maximize2 size={14} />}
                    </button>
                    {messages.length > 0 && (
                        <button
                            type="button"
                            onClick={() => {
                                setMessages([]);
                                setError(null);
                                if (typeof window !== 'undefined') {
                                    window.sessionStorage.removeItem(SESSION_STORAGE_KEY);
                                }
                            }}
                            title="Nueva consulta"
                            style={{
                                padding: '5px',
                                borderRadius: '8px',
                                border: '1px solid rgba(255,255,255,0.22)',
                                backgroundColor: 'rgba(255,255,255,0.1)',
                                color: '#FFFFFF',
                                cursor: 'pointer',
                            }}
                        >
                            <RotateCcw size={14} />
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => setIsOpen(false)}
                        title="Minimizar asistente"
                        style={{
                            padding: '5px 8px',
                            borderRadius: '8px',
                            border: '1px solid rgba(255,255,255,0.22)',
                            backgroundColor: 'rgba(255,255,255,0.1)',
                            color: '#FFFFFF',
                            fontSize: '0.72rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                        }}
                    >
                        Ocultar
                    </button>
                </div>
            </div>

            {/* Body */}
            <div style={{ flex: 1, overflowY: 'auto', padding: '12px', display: 'flex', flexDirection: 'column', gap: '10px', backgroundColor: '#F8FAFC' }}>
                {messages.length === 0 ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                        <div style={{ fontSize: '0.82rem', color: THEME.colors.textMain, lineHeight: 1.45, backgroundColor: '#FFFFFF', padding: '10px 12px', borderRadius: '10px', border: `1px solid ${THEME.colors.border}` }}>
                            Pregunta por cualquier pedido, factura, alerta, movimiento de bodega/caja o regla operativa. Cruzo la información real de todo el sistema y te indico si fue <strong>Error Operativo</strong>, <strong>Regla de Negocio</strong> o <strong>Violación al Flujo</strong>.
                        </div>
                        <div style={{ fontSize: '0.74rem', fontWeight: 700, color: THEME.colors.textSecondary, marginTop: '4px' }}>
                            Preguntas rápidas:
                        </div>
                        {activeQuickPrompts.map((q) => (
                            <button
                                key={q}
                                type="button"
                                onClick={() => void sendMessage(q)}
                                style={{
                                    textAlign: 'left',
                                    padding: '8px 10px',
                                    borderRadius: '10px',
                                    border: `1px solid ${THEME.colors.border}`,
                                    backgroundColor: '#FFFFFF',
                                    color: '#065F46',
                                    fontSize: '0.79rem',
                                    fontWeight: 600,
                                    cursor: 'pointer',
                                }}
                            >
                                {q}
                            </button>
                        ))}
                    </div>
                ) : (
                    messages.map((m, idx) => {
                        const isUser = m.role === 'user';
                        const verdict = !isUser ? detectVerdictBadge(m.content) : null;
                        const devReport = !isUser ? extractDevelopmentReport(m.content) : null;
                        const humanTools = !isUser && Array.isArray(m.toolsUsed)
                            ? Array.from(new Set(m.toolsUsed.map((t) => TOOL_HUMAN_LABELS[t] || t)))
                            : [];

                        return (
                            <div
                                key={idx}
                                style={{
                                    alignSelf: isUser ? 'flex-end' : 'flex-start',
                                    maxWidth: '92%',
                                    padding: '9px 12px',
                                    borderRadius: '12px',
                                    fontSize: '0.82rem',
                                    lineHeight: 1.48,
                                    backgroundColor: isUser ? '#065F46' : '#FFFFFF',
                                    color: isUser ? '#FFFFFF' : THEME.colors.textMain,
                                    border: isUser ? 'none' : `1px solid ${THEME.colors.border}`,
                                    wordBreak: 'break-word',
                                }}
                            >
                                {verdict && (
                                    <div
                                        style={{
                                            display: 'inline-block',
                                            marginBottom: '6px',
                                            padding: '2px 8px',
                                            borderRadius: '999px',
                                            fontSize: '0.72rem',
                                            fontWeight: 800,
                                            backgroundColor: verdict.bg,
                                            border: `1px solid ${verdict.border}`,
                                            color: verdict.color,
                                        }}
                                    >
                                        {verdict.label}
                                    </div>
                                )}

                                {isUser ? (
                                    <div style={{ whiteSpace: 'pre-wrap' }}>{m.content}</div>
                                ) : (
                                    <MarkdownMessage content={m.content} />
                                )}

                                {!isUser && (humanTools.length > 0 || devReport) && (
                                    <div style={{ marginTop: '8px', paddingTop: '7px', borderTop: '1px solid #E2E8F0', display: 'flex', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                                        {humanTools.length > 0 && (
                                            <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px' }}>
                                                <Database size={12} color="#64748B" />
                                                {humanTools.map((label) => (
                                                    <span
                                                        key={label}
                                                        style={{
                                                            fontSize: '0.68rem',
                                                            fontWeight: 600,
                                                            color: '#475569',
                                                            backgroundColor: '#F1F5F9',
                                                            padding: '1px 6px',
                                                            borderRadius: '6px',
                                                        }}
                                                    >
                                                        {label}
                                                    </span>
                                                ))}
                                            </div>
                                        )}
                                        {devReport && (
                                            <button
                                                type="button"
                                                onClick={() => void handleCopyReport(devReport, idx)}
                                                style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px',
                                                    padding: '3px 8px',
                                                    borderRadius: '7px',
                                                    border: '1px solid #FECACA',
                                                    backgroundColor: copiedIdx === idx ? '#ECFDF5' : '#FEF2F2',
                                                    color: copiedIdx === idx ? '#065F46' : '#B91C1C',
                                                    fontSize: '0.7rem',
                                                    fontWeight: 700,
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                {copiedIdx === idx ? <Check size={12} /> : <Copy size={12} />}
                                                {copiedIdx === idx ? 'Copiado' : 'Copiar reporte para desarrollo'}
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        );
                    })
                )}

                {loading && (
                    <div style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '8px 12px', borderRadius: '10px', backgroundColor: '#FFFFFF', border: `1px solid ${THEME.colors.border}`, fontSize: '0.8rem', color: THEME.colors.textSecondary }}>
                        <Loader2 size={14} className="animate-spin" />
                        Consultando datos y reglas del sistema...
                    </div>
                )}

                {error && (
                    <div style={{ padding: '8px 10px', borderRadius: '8px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: '0.78rem', fontWeight: 600 }}>
                        {error}
                    </div>
                )}
                <div ref={messagesEndRef} />
            </div>

            {/* Footer */}
            <form
                onSubmit={(e) => {
                    e.preventDefault();
                    void sendMessage();
                }}
                style={{
                    padding: '10px',
                    borderTop: `1px solid ${THEME.colors.border}`,
                    backgroundColor: '#FFFFFF',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                }}
            >
                <button
                    type="button"
                    onClick={toggleMic}
                    title="Dictar por voz"
                    style={{
                        padding: '8px',
                        borderRadius: '8px',
                        border: `1px solid ${THEME.colors.border}`,
                        backgroundColor: listening ? '#FEE2E2' : '#FFFFFF',
                        color: listening ? '#DC2626' : THEME.colors.textSecondary,
                        cursor: 'pointer',
                    }}
                >
                    {listening ? <MicOff size={15} /> : <Mic size={15} />}
                </button>
                <input
                    ref={inputRef}
                    type="text"
                    value={inputValue}
                    onChange={(e) => setInputValue(e.target.value)}
                    placeholder="Pregunta por #pedido, AUD-..., GF-..., factura o regla..."
                    style={{
                        flex: 1,
                        padding: '8px 10px',
                        borderRadius: '8px',
                        border: `1px solid ${THEME.colors.border}`,
                        fontSize: '0.82rem',
                        outline: 'none',
                    }}
                />
                <button
                    type="submit"
                    disabled={loading || !inputValue.trim()}
                    title="Enviar consulta"
                    style={{
                        padding: '8px 11px',
                        borderRadius: '8px',
                        border: 'none',
                        backgroundColor: loading || !inputValue.trim() ? '#CBD5E1' : '#065F46',
                        color: '#FFFFFF',
                        cursor: loading || !inputValue.trim() ? 'not-allowed' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                    }}
                >
                    <Send size={15} />
                </button>
            </form>
        </div>
    );
}
