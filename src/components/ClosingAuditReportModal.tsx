'use client';

import React, { useEffect, useState } from 'react';
import {
    X,
    Sparkles,
    Download,
    Printer,
    Copy,
    Check,
    ShieldCheck,
    AlertTriangle,
    Clock,
    RefreshCw,
    FileText,
} from 'lucide-react';
import {
    buildFallbackNarrative,
    buildPrintableClosingReportHtml,
    buildWhatsAppClosingSummary,
    type ClosingAuditPayload,
} from '@/lib/inventory/closingAuditReport';

interface ClosingAuditReportModalProps {
    isOpen: boolean;
    onClose: () => void;
    payload: ClosingAuditPayload | null;
}

function fmtKg(n: number): string {
    return (Number(n) || 0).toLocaleString('es-CO', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}

export default function ClosingAuditReportModal({
    isOpen,
    onClose,
    payload,
}: ClosingAuditReportModalProps) {
    const [narrative, setNarrative] = useState<string>('');
    const [source, setSource] = useState<'gemini' | 'deterministic_fallback' | null>(null);
    const [loadingAi, setLoadingAi] = useState<boolean>(false);
    const [copiedWa, setCopiedWa] = useState<boolean>(false);

    const generateNarrative = async (targetPayload: ClosingAuditPayload) => {
        setLoadingAi(true);
        setSource(null);
        try {
            const res = await fetch('/api/commercial/inventory/closing-report', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(targetPayload),
            });
            if (!res.ok) {
                throw new Error('No se pudo generar narrativa IA');
            }
            const data = (await res.json()) as {
                narrative?: string;
                source?: 'gemini' | 'deterministic_fallback';
            };
            setNarrative(data.narrative || buildFallbackNarrative(targetPayload));
            setSource(data.source || 'deterministic_fallback');
        } catch {
            setNarrative(buildFallbackNarrative(targetPayload));
            setSource('deterministic_fallback');
        } finally {
            setLoadingAi(false);
        }
    };

    const payloadRef = React.useRef<ClosingAuditPayload | null>(payload);
    payloadRef.current = payload;

    useEffect(() => {
        if (!isOpen || !payloadRef.current) return;
        void generateNarrative(payloadRef.current);
        // Disparar solo al abrir el modal o al cambiar la fecha de jornada
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isOpen, payload?.balanceDate]);

    if (!isOpen || !payload) return null;

    const effectiveNarrative = narrative || buildFallbackNarrative(payload);

    const handleDownloadWord = () => {
        const html = buildPrintableClosingReportHtml(payload, effectiveNarrative);
        const blob = new Blob(['\ufeff', html], { type: 'application/msword;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `Acta_Cierre_Inventarios_${payload.balanceDate}.doc`;
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
    };

    const handlePrintPdf = () => {
        const html = buildPrintableClosingReportHtml(payload, effectiveNarrative);
        const win = window.open('', '_blank', 'width=960,height=760');
        if (!win) return;
        win.document.open();
        win.document.write(html);
        win.document.close();
        win.focus();
        setTimeout(() => win.print(), 250);
    };

    const handleCopyWhatsApp = async () => {
        const text = buildWhatsAppClosingSummary(payload);
        try {
            await navigator.clipboard.writeText(text);
            setCopiedWa(true);
            setTimeout(() => setCopiedWa(false), 2200);
        } catch {
            setCopiedWa(false);
        }
    };

    const drift = payload.postClosingDrift;
    const statusLabel =
        payload.closingStatus === 'locked'
            ? 'Cierre Definitivo Sellado'
            : payload.closingStatus === 'partial'
            ? 'Cierre Parcial Guardado'
            : 'Jornada Abierta (Corte en Vivo)';

    return (
        <div
            style={{
                position: 'fixed',
                inset: 0,
                backgroundColor: 'rgba(15, 23, 42, 0.58)',
                zIndex: 9999,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1rem',
            }}
            onClick={onClose}
        >
            <div
                style={{
                    width: '100%',
                    maxWidth: '920px',
                    maxHeight: '90vh',
                    backgroundColor: '#FFFFFF',
                    borderRadius: '14px',
                    boxShadow: '0 24px 60px rgba(15, 23, 42, 0.35)',
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                }}
                onClick={(e) => e.stopPropagation()}
            >
                {/* Header */}
                <div
                    style={{
                        padding: '1rem 1.25rem',
                        backgroundColor: '#0F172A',
                        color: '#FFFFFF',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.75rem',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                        <div
                            style={{
                                width: '36px',
                                height: '36px',
                                borderRadius: '10px',
                                backgroundColor: '#1E293B',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#38BDF8',
                            }}
                        >
                            <FileText size={20} />
                        </div>
                        <div>
                            <div style={{ fontSize: '1rem', fontWeight: 900 }}>
                                Acta de Cierre e Informe Ejecutivo (IA) — {payload.balanceDate}
                            </div>
                            <div style={{ fontSize: '0.74rem', color: '#CBD5E1' }}>
                                {statusLabel}
                                {payload.closedByName ? ` · Responsable: ${payload.closedByName}` : ''}
                                {payload.closedAtLabel ? ` · ${payload.closedAtLabel}` : ''}
                            </div>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Cerrar informe"
                        style={{
                            border: 'none',
                            background: 'rgba(255,255,255,0.1)',
                            color: '#FFFFFF',
                            width: '32px',
                            height: '32px',
                            borderRadius: '8px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                        }}
                    >
                        <X size={16} />
                    </button>
                </div>

                {/* Body */}
                <div style={{ padding: '1.15rem 1.25rem', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    {/* Semáforo de Auditoría Post-Cierre */}
                    <div
                        style={{
                            padding: '0.75rem 1rem',
                            borderRadius: '10px',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '0.75rem',
                            backgroundColor: !drift.hasSnapshot
                                ? '#FFFBEB'
                                : drift.hasDrift
                                ? '#FEF2F2'
                                : '#F0FDF4',
                            border: `1.5px solid ${
                                !drift.hasSnapshot ? '#FCD34D' : drift.hasDrift ? '#FCA5A5' : '#86EFAC'
                            }`,
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem' }}>
                            {!drift.hasSnapshot ? (
                                <Clock size={18} color="#B45309" />
                            ) : drift.hasDrift ? (
                                <AlertTriangle size={18} color="#DC2626" />
                            ) : (
                                <ShieldCheck size={18} color="#15803D" />
                            )}
                            <div>
                                <div
                                    style={{
                                        fontSize: '0.82rem',
                                        fontWeight: 900,
                                        color: !drift.hasSnapshot
                                            ? '#92400E'
                                            : drift.hasDrift
                                            ? '#991B1B'
                                            : '#166534',
                                    }}
                                >
                                    {!drift.hasSnapshot
                                        ? 'Jornada aún sin cierre sellado (Corte informativo en vivo)'
                                        : drift.hasDrift
                                        ? `Auditoría Post-Cierre: ${drift.changedCount} producto(s) variaron después del cierre`
                                        : 'Auditoría Post-Cierre Conforme: 0 variaciones desde el cierre'}
                                </div>
                                <div style={{ fontSize: '0.73rem', color: '#475569' }}>
                                    Cifras calculadas 100% por motor determinístico; la IA únicamente redacta el resumen ejecutivo.
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* KPIs Determinísticos */}
                    <div
                        style={{
                            display: 'grid',
                            gridTemplateColumns: 'repeat(4, minmax(0, 1fr))',
                            gap: '0.65rem',
                        }}
                    >
                        {[
                            { label: 'Venta del Día', value: `${fmtKg(payload.totals.totalSalesKg)} Kg`, color: '#1E40AF', bg: '#EFF6FF' },
                            { label: 'Vta. Adicional', value: `${fmtKg(payload.totals.totalAdditionalSales)} Kg`, color: '#6B21A8', bg: '#FAF5FF' },
                            { label: 'Peso Adic. Envío', value: `${fmtKg(payload.totals.totalOverweightSales)} Kg`, color: '#7E22CE', bg: '#F3E8FF' },
                            { label: 'Venta Total', value: `${fmtKg(payload.totals.totalSales)} Kg`, color: '#0F172A', bg: '#F1F5F9' },
                            { label: 'Compra Real', value: `${fmtKg(payload.totals.totalRealPurchases)} Kg`, color: '#065F46', bg: '#ECFDF5' },
                            { label: 'Conteo Físico', value: `${fmtKg(payload.totals.totalPhysical)} Kg`, color: '#0369A1', bg: '#F0F9FF' },
                            { label: 'Total Faltantes', value: `${fmtKg(payload.totals.totalMissing)} Kg`, color: '#991B1B', bg: '#FEF2F2' },
                            { label: 'Total Sobrantes', value: `${fmtKg(payload.totals.totalSurplus)} Kg`, color: '#166534', bg: '#F0FDF4' },
                        ].map((k) => (
                            <div
                                key={k.label}
                                style={{
                                    padding: '0.65rem 0.75rem',
                                    borderRadius: '10px',
                                    backgroundColor: k.bg,
                                    border: '1px solid #E2E8F0',
                                }}
                            >
                                <div style={{ fontSize: '0.68rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase' }}>
                                    {k.label}
                                </div>
                                <div style={{ fontSize: '1.05rem', fontWeight: 900, color: k.color, marginTop: '2px' }}>
                                    {k.value}
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Narrativa Ejecutiva IA */}
                    <div
                        style={{
                            borderRadius: '10px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: '#F8FAFC',
                            padding: '0.9rem 1rem',
                        }}
                    >
                        <div
                            style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                marginBottom: '0.5rem',
                            }}
                        >
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', fontWeight: 900, color: '#0F172A' }}>
                                <Sparkles size={15} color="#7C3AED" />
                                <span>Resumen Ejecutivo Redactado sobre Acta Determinística</span>
                                {source === 'gemini' && (
                                    <span style={{ fontSize: '0.66rem', fontWeight: 800, padding: '2px 7px', borderRadius: '999px', backgroundColor: '#F3E8FF', color: '#6B21A8' }}>
                                        IA Activa
                                    </span>
                                )}
                                {source === 'deterministic_fallback' && (
                                    <span style={{ fontSize: '0.66rem', fontWeight: 800, padding: '2px 7px', borderRadius: '999px', backgroundColor: '#E2E8F0', color: '#334155' }}>
                                        Resumen Estándar
                                    </span>
                                )}
                            </div>
                            <button
                                type="button"
                                disabled={loadingAi}
                                onClick={() => void generateNarrative(payload)}
                                style={{
                                    border: '1px solid #CBD5E1',
                                    background: '#FFFFFF',
                                    color: '#334155',
                                    borderRadius: '6px',
                                    padding: '3px 8px',
                                    fontSize: '0.7rem',
                                    fontWeight: 700,
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    cursor: loadingAi ? 'wait' : 'pointer',
                                }}
                            >
                                <RefreshCw size={12} />
                                <span>Regenerar</span>
                            </button>
                        </div>
                        {loadingAi ? (
                            <div style={{ fontSize: '0.8rem', color: '#64748B', padding: '0.4rem 0' }}>
                                Redactando informe ejecutivo con las cifras exactas de la jornada...
                            </div>
                        ) : (
                            <div style={{ fontSize: '0.82rem', lineHeight: 1.55, color: '#1E293B', whiteSpace: 'pre-line' }}>
                                {effectiveNarrative}
                            </div>
                        )}
                    </div>

                    {/* Tabla de Variaciones Post-Cierre si existen */}
                    {drift.hasSnapshot && drift.hasDrift && (
                        <div>
                            <div style={{ fontSize: '0.8rem', fontWeight: 900, color: '#991B1B', marginBottom: '0.4rem' }}>
                                Productos con Variación Posterior al Cierre ({drift.changedCount})
                            </div>
                            <div style={{ border: '1px solid #FECACA', borderRadius: '8px', overflow: 'hidden' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem' }}>
                                    <thead>
                                        <tr style={{ backgroundColor: '#991B1B', color: '#FFFFFF' }}>
                                            <th style={{ padding: '6px 8px', textAlign: 'left' }}>#ID</th>
                                            <th style={{ padding: '6px 8px', textAlign: 'left' }}>Producto</th>
                                            <th style={{ padding: '6px 8px', textAlign: 'right' }}>Vta. Día (Cierre → Actual)</th>
                                            <th style={{ padding: '6px 8px', textAlign: 'right' }}>Vta. Adic. (Cierre → Actual)</th>
                                            <th style={{ padding: '6px 8px', textAlign: 'right' }}>Delta Total</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {drift.items.map((it) => (
                                            <tr key={it.accountingId + it.productName} style={{ borderTop: '1px solid #FEE2E2' }}>
                                                <td style={{ padding: '6px 8px', fontWeight: 800 }}>#{it.accountingId}</td>
                                                <td style={{ padding: '6px 8px' }}>{it.productName}</td>
                                                <td style={{ padding: '6px 8px', textAlign: 'right' }}>
                                                    {fmtKg(it.snapshotSalesKg)} → {fmtKg(it.liveSalesKg)}
                                                </td>
                                                <td style={{ padding: '6px 8px', textAlign: 'right' }}>
                                                    {fmtKg(it.snapshotAdditionalKg)} → {fmtKg(it.liveAdditionalKg)}
                                                </td>
                                                <td style={{ padding: '6px 8px', textAlign: 'right', fontWeight: 900, color: '#991B1B' }}>
                                                    {it.deltaTotalSalesKg >= 0 ? '+' : ''}
                                                    {fmtKg(it.deltaTotalSalesKg)} Kg
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}

                    {/* Detalle Adicionales y Sobrepesos */}
                    {payload.postCutoffEvents.length > 0 && (
                        <div>
                            <div style={{ fontSize: '0.8rem', fontWeight: 900, color: '#6B21A8', marginBottom: '0.4rem' }}>
                                Pedidos Adicionales (Post-Corte) y Peso Adicional en Envío ({payload.postCutoffEvents.length} productos)
                            </div>
                            <div style={{ border: '1px solid #E9D5FF', borderRadius: '8px', overflow: 'hidden', maxHeight: '190px', overflowY: 'auto' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.74rem' }}>
                                    <thead>
                                        <tr style={{ backgroundColor: '#6B21A8', color: '#FFFFFF' }}>
                                            <th style={{ padding: '6px 8px', textAlign: 'left' }}>#ID</th>
                                            <th style={{ padding: '6px 8px', textAlign: 'left' }}>Producto</th>
                                            <th style={{ padding: '6px 8px', textAlign: 'right' }}>Vta. Adic.</th>
                                            <th style={{ padding: '6px 8px', textAlign: 'right' }}>Peso Adic.</th>
                                            <th style={{ padding: '6px 8px', textAlign: 'left' }}>Trazabilidad</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {payload.postCutoffEvents.map((ev) => (
                                            <tr key={ev.accountingId + ev.productName} style={{ borderTop: '1px solid #F3E8FF' }}>
                                                <td style={{ padding: '5px 8px', fontWeight: 800 }}>#{ev.accountingId}</td>
                                                <td style={{ padding: '5px 8px' }}>{ev.productName}</td>
                                                <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 700 }}>{fmtKg(ev.additionalSalesKg)}</td>
                                                <td style={{ padding: '5px 8px', textAlign: 'right', fontWeight: 700 }}>{fmtKg(ev.overweightSalesKg)}</td>
                                                <td style={{ padding: '5px 8px', color: '#475569' }}>{ev.detailText}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer Actions */}
                <div
                    style={{
                        padding: '0.85rem 1.25rem',
                        borderTop: '1px solid #E2E8F0',
                        backgroundColor: '#F8FAFC',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '0.6rem',
                        flexWrap: 'wrap',
                    }}
                >
                    <button
                        type="button"
                        onClick={() => void handleCopyWhatsApp()}
                        style={{
                            padding: '0.5rem 0.85rem',
                            borderRadius: '8px',
                            border: '1px solid #CBD5E1',
                            backgroundColor: '#FFFFFF',
                            color: '#0F172A',
                            fontSize: '0.78rem',
                            fontWeight: 800,
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            cursor: 'pointer',
                        }}
                    >
                        {copiedWa ? <Check size={14} color="#15803D" /> : <Copy size={14} />}
                        <span>{copiedWa ? 'Resumen copiado' : 'Copiar Resumen WhatsApp'}</span>
                    </button>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.55rem' }}>
                        <button
                            type="button"
                            onClick={handlePrintPdf}
                            style={{
                                padding: '0.5rem 0.9rem',
                                borderRadius: '8px',
                                border: '1px solid #0F172A',
                                backgroundColor: '#FFFFFF',
                                color: '#0F172A',
                                fontSize: '0.78rem',
                                fontWeight: 800,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                cursor: 'pointer',
                            }}
                        >
                            <Printer size={14} />
                            <span>Imprimir / PDF</span>
                        </button>
                        <button
                            type="button"
                            onClick={handleDownloadWord}
                            style={{
                                padding: '0.5rem 1rem',
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: '#15803D',
                                color: '#FFFFFF',
                                fontSize: '0.78rem',
                                fontWeight: 800,
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                cursor: 'pointer',
                                boxShadow: '0 2px 6px rgba(21, 128, 61, 0.3)',
                            }}
                        >
                            <Download size={14} />
                            <span>Descargar Informe (.doc)</span>
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
}
