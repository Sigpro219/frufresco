'use client';

import React, { useState, useEffect, useCallback } from 'react';
import * as XLSX from 'xlsx';
import {
    Search,
    RefreshCw,
    FileSpreadsheet,
    ChevronDown,
    ChevronUp,
    Eye,
    X,
    CheckCircle2,
    AlertTriangle,
    ShieldAlert,
    HelpCircle,
    ArrowRight,
    Bot,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import type { TranslatedAuditEvent } from '@/lib/audit/governanceEngine';
import { GovernanceTooltip } from './GovernanceTooltip';

interface ActivityTabProps {
    canManageGovernance: boolean;
    onInvestigate?: (prompt: string) => void;
}

const MODULE_OPTIONS = [
    { value: 'all', label: 'Todas las áreas' },
    { value: 'ORDERS', label: 'Pedidos y Despacho' },
    { value: 'COMMERCIAL', label: 'Comercial y Precios' },
    { value: 'CLIENTS', label: 'Clientes' },
    { value: 'PRODUCTS', label: 'Catálogo de Productos' },
    { value: 'PQRS', label: 'Devoluciones y PQR' },
    { value: 'BILLING', label: 'Facturación' },
    { value: 'HR', label: 'Talento Humano' },
    { value: 'GOVERNANCE', label: 'Gobernanza y Permisos' },
    { value: 'SETTINGS', label: 'Configuración General' },
];

export function ActivityTab({ canManageGovernance, onInvestigate }: ActivityTabProps) {
    const buildInvestigatePrompt = (ev: TranslatedAuditEvent): string => {
        const orderMatch = `${ev.narrative} ${ev.entityLabel}`.match(
            /(?:#|pedido\s+#?|orden\s+#?)(\d{4}[_-]\d{3,6}|REM[-_]\d{3,6}|\d{3,6})|\b(REM[-_]\d{3,6}|\d{4}[_-]\d{3,6})\b/i
        );
        const extractedOrder = orderMatch?.[1] || orderMatch?.[2] || '';
        const orderPart = extractedOrder ? ` y el pedido #${extractedOrder}` : '';
        const impactPart = ev.impactSummary ? ` (${ev.impactSummary})` : '';
        return `Investiga el movimiento ${ev.shortCode}${orderPart} realizado por ${ev.actorName} en ${ev.moduleLabel}: "${ev.narrative}"${impactPart}.`;
    };
    const [events, setEvents] = useState<TranslatedAuditEvent[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [hasMore, setHasMore] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    const [searchQuery, setSearchQuery] = useState('');
    const [moduleFilter, setModuleFilter] = useState('all');
    const [dateRange, setDateRange] = useState('week');
    const [priorityFilter, setPriorityFilter] = useState('all');
    const [includeNoise, setIncludeNoise] = useState(false);
    const [showGuide, setShowGuide] = useState(false);
    const [selectedEvent, setSelectedEvent] = useState<TranslatedAuditEvent | null>(null);
    const [exporting, setExporting] = useState(false);

    const fetchLogs = useCallback(
        async (appendBefore?: string | null) => {
            try {
                if (appendBefore) {
                    setLoadingMore(true);
                } else {
                    setLoading(true);
                    setErrorMsg(null);
                }

                const { data: sessionData } = await supabase.auth.getSession();
                const token = sessionData?.session?.access_token;
                if (!token) {
                    setErrorMsg('Sesión no disponible. Recarga la página.');
                    return;
                }

                const params = new URLSearchParams({
                    q: searchQuery.trim(),
                    module: moduleFilter,
                    dateRange,
                    priority: priorityFilter,
                    includeNoise: includeNoise ? 'true' : 'false',
                    limit: '50',
                });
                if (appendBefore) {
                    params.set('before', appendBefore);
                }

                const res = await fetch(`/api/admin/governance/logs?${params.toString()}`, {
                    headers: { Authorization: `Bearer ${token}` },
                });
                const json = await res.json();
                if (!res.ok) {
                    throw new Error(json?.error || 'No se pudo cargar la actividad.');
                }

                const incoming: TranslatedAuditEvent[] = Array.isArray(json.events) ? json.events : [];
                if (appendBefore) {
                    setEvents((prev) => {
                        const seen = new Set(prev.map((e) => e.id));
                        return [...prev, ...incoming.filter((e) => !seen.has(e.id))];
                    });
                } else {
                    setEvents(incoming);
                }
                setHasMore(Boolean(json.hasMore));
            } catch (err: any) {
                setErrorMsg(err?.message || 'Error consultando la actividad de operación.');
            } finally {
                setLoading(false);
                setLoadingMore(false);
            }
        },
        [searchQuery, moduleFilter, dateRange, priorityFilter, includeNoise]
    );

    useEffect(() => {
        const timer = setTimeout(() => {
            fetchLogs(null);
        }, 220);
        return () => clearTimeout(timer);
    }, [fetchLogs]);

    const actionRequiredCount = events.filter((e) => e.priority === 'action_required').length;
    const controlAlertCount = events.filter((e) => e.priority === 'control_alert').length;

    const handleExportXlsx = () => {
        if (events.length === 0) return;
        setExporting(true);
        try {
            const rows = events.map((ev) => ({
                'Código': ev.shortCode,
                'Fecha y Hora (COT)': formatBogotaDate(ev.createdAt, {
                    day: '2-digit',
                    month: '2-digit',
                    year: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                    second: '2-digit',
                }),
                'Prioridad': ev.priorityLabel,
                'Responsable': ev.actorName,
                'Área': ev.moduleLabel,
                'Acción': ev.actionLabel,
                'Resumen de Operación': `${ev.narrative} ${ev.impactSummary}`.trim(),
            }));

            const ws = XLSX.utils.json_to_sheet(rows);
            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Actividad_Operacion');
            XLSX.writeFile(wb, `FruFresco_Actividad_Operacion_${getBogotaDateString()}.xlsx`);
        } finally {
            setExporting(false);
        }
    };

    const renderPriorityBadge = (ev: TranslatedAuditEvent) => {
        if (ev.priority === 'action_required') {
            return (
                <span
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '4px 10px',
                        borderRadius: '9999px',
                        backgroundColor: '#FEF2F2',
                        color: '#B91C1C',
                        border: '1px solid #FECACA',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                    }}
                >
                    <ShieldAlert size={13} />
                    {ev.priorityLabel}
                </span>
            );
        }
        if (ev.priority === 'control_alert') {
            return (
                <span
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '4px 10px',
                        borderRadius: '9999px',
                        backgroundColor: '#FFFBEB',
                        color: '#B45309',
                        border: '1px solid #FDE68A',
                        fontSize: '0.75rem',
                        fontWeight: 700,
                        whiteSpace: 'nowrap',
                    }}
                >
                    <AlertTriangle size={13} />
                    {ev.priorityLabel}
                </span>
            );
        }
        return (
            <span
                style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    padding: '4px 10px',
                    borderRadius: '9999px',
                    backgroundColor: THEME.colors.primaryLight,
                    color: THEME.colors.primary,
                    border: '1px solid #BBF7D0',
                    fontSize: '0.75rem',
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                }}
            >
                <CheckCircle2 size={13} />
                {ev.priorityLabel}
            </span>
        );
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {/* Micro-guía plegable */}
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
                        Aquí ves en lenguaje claro quién hizo cada movimiento importante en FruFresco (pedidos, precios, acuerdos, clientes, facturación). Por defecto ocultamos entradas rutinarias como inicios de sesión o tareas automáticas del correo para que encuentres rápido lo que importa.
                    </p>
                )}
            </div>

            {/* KPIs */}
            <div
                style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
                    gap: '12px',
                }}
            >
                <div
                    style={{
                        backgroundColor: THEME.colors.surface,
                        border: `1px solid ${THEME.colors.border}`,
                        borderRadius: THEME.radius.lg,
                        padding: '14px 18px',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: THEME.colors.textSecondary }}>
                            Movimientos en pantalla
                        </span>
                        <GovernanceTooltip text="Cantidad de movimientos operativos cargados según tus filtros actuales." />
                    </div>
                    <div style={{ fontSize: '1.6rem', fontWeight: 800, color: THEME.colors.textMain, marginTop: '4px' }}>
                        {events.length}
                    </div>
                </div>

                <div
                    style={{
                        backgroundColor: THEME.colors.surface,
                        border: `1px solid ${THEME.colors.border}`,
                        borderRadius: THEME.radius.lg,
                        padding: '14px 18px',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#B91C1C' }}>
                            Requieren atención
                        </span>
                        <GovernanceTooltip text="Movimientos sensibles como eliminaciones, reversiones de facturación, cambios de permisos o solicitudes especiales." />
                    </div>
                    <div style={{ fontSize: '1.6rem', fontWeight: 800, color: '#B91C1C', marginTop: '4px' }}>
                        {actionRequiredCount}
                    </div>
                </div>

                <div
                    style={{
                        backgroundColor: THEME.colors.surface,
                        border: `1px solid ${THEME.colors.border}`,
                        borderRadius: THEME.radius.lg,
                        padding: '14px 18px',
                    }}
                >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 700, color: '#B45309' }}>
                            Alertas de control
                        </span>
                        <GovernanceTooltip text="Cambios en precios, acuerdos comerciales, cancelaciones o ajustes posteriores al lanzamiento." />
                    </div>
                    <div style={{ fontSize: '1.6rem', fontWeight: 800, color: '#B45309', marginTop: '4px' }}>
                        {controlAlertCount}
                    </div>
                </div>
            </div>

            {/* Filtros y Buscador */}
            <div
                style={{
                    backgroundColor: THEME.colors.surface,
                    border: `1px solid ${THEME.colors.border}`,
                    borderRadius: THEME.radius.lg,
                    padding: '16px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '12px',
                }}
            >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', alignItems: 'center' }}>
                    <div style={{ position: 'relative', flex: '1 1 280px' }}>
                        <Search
                            size={16}
                            color={THEME.colors.textSecondary}
                            style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }}
                        />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Buscar por pedido, cliente, responsable o código AUD-..."
                            style={{
                                width: '100%',
                                padding: '9px 12px 9px 36px',
                                borderRadius: THEME.radius.md,
                                border: `1px solid ${THEME.colors.borderActive}`,
                                fontSize: '0.88rem',
                                color: THEME.colors.textMain,
                                backgroundColor: '#FFFFFF',
                            }}
                        />
                    </div>

                    <select
                        value={moduleFilter}
                        onChange={(e) => setModuleFilter(e.target.value)}
                        aria-label="Filtrar por área"
                        style={{
                            padding: '9px 12px',
                            borderRadius: THEME.radius.md,
                            border: `1px solid ${THEME.colors.borderActive}`,
                            fontSize: '0.85rem',
                            backgroundColor: '#FFFFFF',
                            color: THEME.colors.textMain,
                        }}
                    >
                        {MODULE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                                {opt.label}
                            </option>
                        ))}
                    </select>

                    <select
                        value={priorityFilter}
                        onChange={(e) => setPriorityFilter(e.target.value)}
                        aria-label="Filtrar por prioridad"
                        style={{
                            padding: '9px 12px',
                            borderRadius: THEME.radius.md,
                            border: `1px solid ${THEME.colors.borderActive}`,
                            fontSize: '0.85rem',
                            backgroundColor: '#FFFFFF',
                            color: THEME.colors.textMain,
                        }}
                    >
                        <option value="all">Todas las prioridades</option>
                        <option value="action_required">Requiere atención</option>
                        <option value="control_alert">Alerta de control</option>
                        <option value="normal">Normal</option>
                    </select>

                    <select
                        value={dateRange}
                        onChange={(e) => setDateRange(e.target.value)}
                        aria-label="Filtrar por rango de fechas"
                        style={{
                            padding: '9px 12px',
                            borderRadius: THEME.radius.md,
                            border: `1px solid ${THEME.colors.borderActive}`,
                            fontSize: '0.85rem',
                            backgroundColor: '#FFFFFF',
                            color: THEME.colors.textMain,
                        }}
                    >
                        <option value="today">Hoy</option>
                        <option value="week">Últimos 7 días</option>
                        <option value="month">Últimos 30 días</option>
                        <option value="90d">Últimos 90 días</option>
                    </select>

                    <button
                        type="button"
                        onClick={() => fetchLogs(null)}
                        disabled={loading}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            padding: '9px 14px',
                            borderRadius: THEME.radius.md,
                            border: `1px solid ${THEME.colors.borderActive}`,
                            backgroundColor: '#FFFFFF',
                            color: THEME.colors.textMain,
                            fontSize: '0.85rem',
                            fontWeight: 700,
                            cursor: 'pointer',
                        }}
                    >
                        <RefreshCw size={15} className={loading ? 'animate-spin' : ''} />
                        Actualizar
                    </button>

                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <button
                            type="button"
                            onClick={handleExportXlsx}
                            disabled={exporting || events.length === 0}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '9px 14px',
                                borderRadius: THEME.radius.md,
                                border: 'none',
                                backgroundColor: THEME.colors.primary,
                                color: '#FFFFFF',
                                fontSize: '0.85rem',
                                fontWeight: 700,
                                cursor: events.length === 0 ? 'not-allowed' : 'pointer',
                                opacity: events.length === 0 ? 0.6 : 1,
                            }}
                        >
                            <FileSpreadsheet size={15} />
                            Descargar Excel
                        </button>
                        <GovernanceTooltip text="Descarga un archivo Excel limpio en lenguaje humano (sin código técnico) con los movimientos visibles en pantalla." />
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                    <label
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '8px',
                            fontSize: '0.82rem',
                            color: THEME.colors.textSecondary,
                            cursor: 'pointer',
                            fontWeight: 600,
                        }}
                    >
                        <input
                            type="checkbox"
                            checked={includeNoise}
                            onChange={(e) => setIncludeNoise(e.target.checked)}
                        />
                        Incluir inicios de sesión y tareas automáticas
                        <GovernanceTooltip text="Activa esta casilla solo si necesitas revisar a qué hora entró o salió alguien del sistema, o las revisiones automáticas del correo." />
                    </label>
                    {!canManageGovernance && (
                        <span style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                            Vista de consulta operativa
                        </span>
                    )}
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

            {/* Tabla */}
            <div
                style={{
                    backgroundColor: THEME.colors.surface,
                    border: `1px solid ${THEME.colors.border}`,
                    borderRadius: THEME.radius.lg,
                    overflow: 'hidden',
                }}
            >
                <div style={{ overflowX: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
                        <thead>
                            <tr
                                style={{
                                    backgroundColor: THEME.colors.tableHeaderBg,
                                    borderBottom: `2px solid ${THEME.colors.tableHeaderBorder}`,
                                }}
                            >
                                <th style={{ padding: '12px 14px', ...THEME.typography.tableHeader }}>
                                    Fecha y Hora
                                </th>
                                <th style={{ padding: '12px 14px', ...THEME.typography.tableHeader }}>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                        Prioridad
                                        <GovernanceTooltip text="Rojo: requiere atención. Ámbar: alerta de control comercial/operativo. Verde: movimiento normal." />
                                    </span>
                                </th>
                                <th style={{ padding: '12px 14px', ...THEME.typography.tableHeader }}>
                                    Responsable
                                </th>
                                <th style={{ padding: '12px 14px', ...THEME.typography.tableHeader }}>
                                    Área
                                </th>
                                <th style={{ padding: '12px 14px', ...THEME.typography.tableHeader }}>
                                    Qué ocurrió
                                </th>
                                <th style={{ padding: '12px 14px', ...THEME.typography.tableHeader, textAlign: 'right' }}>
                                    Detalle
                                </th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading && events.length === 0 ? (
                                <tr>
                                    <td colSpan={6} style={{ padding: '32px', textAlign: 'center', color: THEME.colors.textSecondary }}>
                                        Cargando movimientos de operación...
                                    </td>
                                </tr>
                            ) : events.length === 0 ? (
                                <tr>
                                    <td colSpan={6} style={{ padding: '36px', textAlign: 'center', color: THEME.colors.textSecondary }}>
                                        No hay movimientos registrados con estos filtros. Todo luce en orden.
                                    </td>
                                </tr>
                            ) : (
                                events.map((ev) => (
                                    <tr
                                        key={ev.id}
                                        style={{
                                            borderBottom: `1px solid ${THEME.colors.border}`,
                                        }}
                                    >
                                        <td style={{ padding: '12px 14px', fontSize: '0.82rem', color: THEME.colors.textSecondary, whiteSpace: 'nowrap' }}>
                                            <div style={{ fontWeight: 700, color: THEME.colors.textMain }}>
                                                {formatBogotaDate(ev.createdAt, {
                                                    day: '2-digit',
                                                    month: 'short',
                                                    hour: '2-digit',
                                                    minute: '2-digit',
                                                })}
                                            </div>
                                            <div style={{ fontSize: '0.72rem' }}>{ev.shortCode}</div>
                                        </td>
                                        <td style={{ padding: '12px 14px' }}>{renderPriorityBadge(ev)}</td>
                                        <td style={{ padding: '12px 14px', fontSize: '0.84rem', fontWeight: 700, color: THEME.colors.textMain }}>
                                            {ev.actorName}
                                        </td>
                                        <td style={{ padding: '12px 14px', fontSize: '0.82rem', color: THEME.colors.textSecondary }}>
                                            {ev.moduleLabel}
                                        </td>
                                        <td style={{ padding: '12px 14px', fontSize: '0.85rem', color: THEME.colors.textMain }}>
                                            <div style={{ fontWeight: 700 }}>{ev.narrative}</div>
                                            <div style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary, marginTop: '2px' }}>
                                                {ev.impactSummary}
                                            </div>
                                        </td>
                                        <td style={{ padding: '12px 14px', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                {canManageGovernance && onInvestigate && (
                                                    <button
                                                        type="button"
                                                        onClick={() => onInvestigate(buildInvestigatePrompt(ev))}
                                                        title="Abrir el Asistente de Investigación para analizar este movimiento"
                                                        style={{
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '5px',
                                                            padding: '6px 10px',
                                                            borderRadius: THEME.radius.sm,
                                                            border: `1px solid ${THEME.colors.primary}`,
                                                            backgroundColor: THEME.colors.primaryLight,
                                                            color: THEME.colors.primary,
                                                            fontSize: '0.78rem',
                                                            fontWeight: 700,
                                                            cursor: 'pointer',
                                                        }}
                                                    >
                                                        <Bot size={14} />
                                                        Investigar
                                                    </button>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedEvent(ev)}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '5px',
                                                        padding: '6px 10px',
                                                        borderRadius: THEME.radius.sm,
                                                        border: `1px solid ${THEME.colors.borderActive}`,
                                                        backgroundColor: '#FFFFFF',
                                                        color: THEME.colors.textMain,
                                                        fontSize: '0.78rem',
                                                        fontWeight: 700,
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    <Eye size={14} />
                                                    Ver ficha
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>

                {hasMore && (
                    <div style={{ padding: '14px', textAlign: 'center', borderTop: `1px solid ${THEME.colors.border}` }}>
                        <button
                            type="button"
                            disabled={loadingMore}
                            onClick={() => {
                                const last = events[events.length - 1];
                                if (last?.createdAt) fetchLogs(last.createdAt);
                            }}
                            style={{
                                padding: '8px 18px',
                                borderRadius: THEME.radius.md,
                                border: `1px solid ${THEME.colors.borderActive}`,
                                backgroundColor: '#FFFFFF',
                                color: THEME.colors.textMain,
                                fontSize: '0.84rem',
                                fontWeight: 700,
                                cursor: 'pointer',
                            }}
                        >
                            {loadingMore ? 'Cargando más...' : 'Cargar movimientos anteriores'}
                        </button>
                    </div>
                )}
            </div>

            {/* Modal Ficha Humana (Cero JSON) */}
            {selectedEvent && (
                <div
                    role="dialog"
                    aria-modal="true"
                    style={{
                        position: 'fixed',
                        inset: 0,
                        backgroundColor: 'rgba(15, 23, 42, 0.45)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '20px',
                        zIndex: 80,
                    }}
                    onClick={() => setSelectedEvent(null)}
                >
                    <div
                        style={{
                            width: '100%',
                            maxWidth: '620px',
                            maxHeight: '88vh',
                            overflowY: 'auto',
                            backgroundColor: '#FFFFFF',
                            borderRadius: THEME.radius.xl,
                            border: `1px solid ${THEME.colors.border}`,
                            boxShadow: THEME.shadow.lg,
                            padding: '22px',
                        }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
                            <div>
                                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 800, color: THEME.colors.textMain }}>
                                    Ficha de Operación
                                </h3>
                                <span style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                                    Código de referencia: {selectedEvent.shortCode}
                                </span>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSelectedEvent(null)}
                                aria-label="Cerrar ficha"
                                style={{
                                    background: 'none',
                                    border: 'none',
                                    cursor: 'pointer',
                                    color: THEME.colors.textSecondary,
                                }}
                            >
                                <X size={20} />
                            </button>
                        </div>

                        <div
                            style={{
                                display: 'grid',
                                gridTemplateColumns: '1fr 1fr',
                                gap: '12px',
                                padding: '14px',
                                backgroundColor: '#F8FAFC',
                                borderRadius: THEME.radius.md,
                                border: `1px solid ${THEME.colors.border}`,
                                fontSize: '0.84rem',
                            }}
                        >
                            <div>
                                <div style={{ color: THEME.colors.textSecondary, fontSize: '0.74rem', fontWeight: 700 }}>Responsable</div>
                                <div style={{ fontWeight: 700, color: THEME.colors.textMain }}>{selectedEvent.actorName}</div>
                            </div>
                            <div>
                                <div style={{ color: THEME.colors.textSecondary, fontSize: '0.74rem', fontWeight: 700 }}>Fecha y Hora (COT)</div>
                                <div style={{ fontWeight: 700, color: THEME.colors.textMain }}>
                                    {formatBogotaDate(selectedEvent.createdAt, {
                                        day: '2-digit',
                                        month: 'long',
                                        year: 'numeric',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                    })}
                                </div>
                            </div>
                            <div>
                                <div style={{ color: THEME.colors.textSecondary, fontSize: '0.74rem', fontWeight: 700 }}>Área</div>
                                <div style={{ fontWeight: 700, color: THEME.colors.textMain }}>{selectedEvent.moduleLabel}</div>
                            </div>
                            <div>
                                <div style={{ color: THEME.colors.textSecondary, fontSize: '0.74rem', fontWeight: 700 }}>Prioridad</div>
                                <div style={{ marginTop: '2px' }}>{renderPriorityBadge(selectedEvent)}</div>
                            </div>
                        </div>

                        <div style={{ marginTop: '14px', fontSize: '0.88rem', color: THEME.colors.textMain }}>
                            <div style={{ fontWeight: 700, marginBottom: '4px' }}>Resumen de lo ocurrido</div>
                            <p style={{ margin: 0, lineHeight: 1.5 }}>{selectedEvent.narrative}</p>
                            <p style={{ margin: '6px 0 0 0', fontSize: '0.82rem', color: THEME.colors.textSecondary }}>
                                {selectedEvent.impactSummary}
                            </p>
                        </div>

                        {selectedEvent.changesList.length > 0 && (
                            <div style={{ marginTop: '16px' }}>
                                <div style={{ fontWeight: 700, fontSize: '0.84rem', marginBottom: '8px', color: THEME.colors.textMain }}>
                                    Cambios realizados (Antes y Después)
                                </div>
                                <div
                                    style={{
                                        border: `1px solid ${THEME.colors.border}`,
                                        borderRadius: THEME.radius.md,
                                        overflow: 'hidden',
                                    }}
                                >
                                    {selectedEvent.changesList.map((ch) => (
                                        <div
                                            key={ch.fieldKey}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                gap: '10px',
                                                padding: '9px 12px',
                                                borderBottom: `1px solid ${THEME.colors.border}`,
                                                fontSize: '0.82rem',
                                            }}
                                        >
                                            <span style={{ fontWeight: 700, color: THEME.colors.textMain }}>{ch.fieldLabel}</span>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: THEME.colors.textSecondary }}>
                                                <span>{ch.before}</span>
                                                <ArrowRight size={13} />
                                                <strong style={{ color: THEME.colors.primary }}>{ch.after}</strong>
                                            </span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        )}

                        <div style={{ marginTop: '18px', display: 'flex', justifyContent: 'flex-end', gap: '8px', flexWrap: 'wrap' }}>
                            {canManageGovernance && onInvestigate && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        const prompt = buildInvestigatePrompt(selectedEvent);
                                        setSelectedEvent(null);
                                        onInvestigate(prompt);
                                    }}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        padding: '8px 14px',
                                        borderRadius: THEME.radius.md,
                                        border: `1px solid ${THEME.colors.primary}`,
                                        backgroundColor: THEME.colors.primaryLight,
                                        color: THEME.colors.primary,
                                        fontWeight: 700,
                                        fontSize: '0.85rem',
                                        cursor: 'pointer',
                                    }}
                                >
                                    <Bot size={15} />
                                    Investigar con Asistente
                                </button>
                            )}
                            <button
                                type="button"
                                onClick={() => setSelectedEvent(null)}
                                style={{
                                    padding: '8px 16px',
                                    borderRadius: THEME.radius.md,
                                    border: 'none',
                                    backgroundColor: THEME.colors.primary,
                                    color: '#FFFFFF',
                                    fontWeight: 700,
                                    fontSize: '0.85rem',
                                    cursor: 'pointer',
                                }}
                            >
                                Entendido
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
