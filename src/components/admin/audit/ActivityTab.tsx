'use client';

import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import * as XLSX from 'xlsx';
import {
    Search, RefreshCw, FileSpreadsheet, Eye, CheckCircle2, AlertTriangle,
    ShieldAlert, HelpCircle, Bot, ArrowUpDown, ArrowUp, ArrowDown,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { THEME } from '@/lib/adminTheme';
import { formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import type { TranslatedAuditEvent } from '@/lib/audit/governanceEngine';
import { GovernanceTooltip } from './GovernanceTooltip';
import { ActivityDetailModal } from './ActivityDetailModal';

interface ActivityTabProps {
    canManageGovernance: boolean;
    onInvestigate?: (prompt: string) => void;
    stickyOffsetTop?: number;
    showGuide?: boolean;
}

interface PriorityCounts {
    total: number;
    action_required: number;
    control_alert: number;
    normal: number;
}

type SortKey = 'createdAt' | 'priority' | 'actorName' | 'moduleLabel';
type SortDir = 'asc' | 'desc' | null;

const PRIORITY_RANK: Record<TranslatedAuditEvent['priority'], number> = {
    action_required: 0,
    control_alert: 1,
    normal: 2,
};

const PRIORITY_BADGE_STYLES: Record<TranslatedAuditEvent['priority'], { bg: string; color: string; border: string; Icon: typeof ShieldAlert }> = {
    action_required: { bg: '#FEF2F2', color: '#B91C1C', border: '#FECACA', Icon: ShieldAlert },
    control_alert: { bg: '#FFFBEB', color: '#B45309', border: '#FDE68A', Icon: AlertTriangle },
    normal: { bg: THEME.colors.primaryLight, color: THEME.colors.primary, border: '#BBF7D0', Icon: CheckCircle2 },
};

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

const SORT_BTN_STYLE: React.CSSProperties = {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '5px',
    background: 'none',
    border: 'none',
    padding: 0,
    cursor: 'pointer',
    color: 'inherit',
    font: 'inherit',
    textTransform: 'inherit',
    letterSpacing: 'inherit',
};

function buildInvestigatePrompt(ev: TranslatedAuditEvent): string {
    const orderMatch = `${ev.narrative} ${ev.entityLabel}`.match(
        /(?:#|pedido\s+#?|orden\s+#?)(\d{4}[_-]\d{3,6}|REM[-_]\d{3,6}|\d{3,6})|\b(REM[-_]\d{3,6}|\d{4}[_-]\d{3,6})\b/i
    );
    const extractedOrder = orderMatch?.[1] || orderMatch?.[2] || '';
    const orderPart = extractedOrder ? ` y el pedido #${extractedOrder}` : '';
    const impactPart = ev.impactSummary ? ` (${ev.impactSummary})` : '';
    return `Investiga el movimiento ${ev.shortCode}${orderPart} realizado por ${ev.actorName} en ${ev.moduleLabel}: "${ev.narrative}"${impactPart}.`;
}

export function ActivityTab({
    canManageGovernance,
    onInvestigate,
    stickyOffsetTop = 142,
    showGuide = false,
}: ActivityTabProps) {

    const [events, setEvents] = useState<TranslatedAuditEvent[]>([]);
    const [counts, setCounts] = useState<PriorityCounts>({ total: 0, action_required: 0, control_alert: 0, normal: 0 });
    const [loading, setLoading] = useState(true);
    const [loadingMore, setLoadingMore] = useState(false);
    const [hasMore, setHasMore] = useState(false);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);

    const [searchQuery, setSearchQuery] = useState('');
    const [moduleFilter, setModuleFilter] = useState('all');
    const [dateRange, setDateRange] = useState('week');
    const [priorityFilter, setPriorityFilter] = useState<'all' | TranslatedAuditEvent['priority']>('all');
    const [includeNoise, setIncludeNoise] = useState(false);
    const [selectedEvent, setSelectedEvent] = useState<TranslatedAuditEvent | null>(null);
    const [exporting, setExporting] = useState(false);

    const [sortKey, setSortKey] = useState<SortKey | null>(null);
    const [sortDir, setSortDir] = useState<SortDir>(null);
    const [level2Height, setLevel2Height] = useState(96);

    const level2Ref = useRef<HTMLDivElement | null>(null);
    const searchInputRef = useRef<HTMLInputElement | null>(null);

    useEffect(() => {
        const el = level2Ref.current;
        if (!el) return;
        const updateL2 = () => {
            const h = Math.round(el.getBoundingClientRect().height);
            if (h > 0) setLevel2Height(h);
        };
        updateL2();
        const ro = new ResizeObserver(updateL2);
        ro.observe(el);
        return () => ro.disconnect();
    }, []);

    useEffect(() => {
        const handleSlashShortcut = (e: KeyboardEvent) => {
            if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
            const target = e.target as HTMLElement | null;
            const tag = target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) return;
            e.preventDefault();
            searchInputRef.current?.focus();
            searchInputRef.current?.select();
        };
        window.addEventListener('keydown', handleSlashShortcut);
        return () => window.removeEventListener('keydown', handleSlashShortcut);
    }, []);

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
                if (appendBefore) params.set('before', appendBefore);

                const res = await fetch(`/api/admin/governance/logs?${params.toString()}`, {
                    headers: { Authorization: `Bearer ${token}` },
                });
                const json = await res.json();
                if (!res.ok) throw new Error(json?.error || 'No se pudo cargar la actividad.');

                const incoming: TranslatedAuditEvent[] = Array.isArray(json.events) ? json.events : [];
                if (appendBefore) {
                    let newlyAdded: TranslatedAuditEvent[] = [];
                    setEvents((prev) => {
                        const seen = new Set(prev.map((e) => e.id));
                        newlyAdded = incoming.filter((e) => !seen.has(e.id));
                        return [...prev, ...newlyAdded];
                    });
                    if (newlyAdded.length > 0) {
                        setCounts((prev) => ({
                            total: prev.total + newlyAdded.length,
                            action_required: prev.action_required + newlyAdded.filter((e) => e.priority === 'action_required').length,
                            control_alert: prev.control_alert + newlyAdded.filter((e) => e.priority === 'control_alert').length,
                            normal: prev.normal + newlyAdded.filter((e) => e.priority === 'normal').length,
                        }));
                    }
                } else {
                    setEvents(incoming);
                    if (json.counts && typeof json.counts.total === 'number') {
                        setCounts(json.counts as PriorityCounts);
                    } else {
                        setCounts({
                            total: incoming.length,
                            action_required: incoming.filter((e) => e.priority === 'action_required').length,
                            control_alert: incoming.filter((e) => e.priority === 'control_alert').length,
                            normal: incoming.filter((e) => e.priority === 'normal').length,
                        });
                    }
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
        const timer = setTimeout(() => { fetchLogs(null); }, 220);
        return () => clearTimeout(timer);
    }, [fetchLogs]);

    const handleToggleSort = (key: SortKey) => {
        if (sortKey !== key) {
            setSortKey(key);
            setSortDir('asc');
        } else if (sortDir === 'asc') {
            setSortDir('desc');
        } else {
            setSortKey(null);
            setSortDir(null);
        }
    };

    const sortedEvents = useMemo(() => {
        if (!sortKey || !sortDir) return events;
        const factor = sortDir === 'asc' ? 1 : -1;
        return [...events].sort((a, b) => {
            if (sortKey === 'createdAt') return a.createdAt.localeCompare(b.createdAt) * factor;
            if (sortKey === 'priority') return (PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]) * factor;
            const aVal = sortKey === 'actorName' ? a.actorName : a.moduleLabel;
            const bVal = sortKey === 'actorName' ? b.actorName : b.moduleLabel;
            return aVal.localeCompare(bVal, 'es', { sensitivity: 'base', numeric: true }) * factor;
        });
    }, [events, sortKey, sortDir]);

    const handleExportXlsx = () => {
        if (sortedEvents.length === 0) return;
        setExporting(true);
        try {
            const rows = sortedEvents.map((ev) => ({
                'Código': ev.shortCode,
                'Fecha y Hora (COT)': formatBogotaDate(ev.createdAt, {
                    day: '2-digit', month: '2-digit', year: 'numeric',
                    hour: '2-digit', minute: '2-digit', second: '2-digit',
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
        const cfg = PRIORITY_BADGE_STYLES[ev.priority];
        const Icon = cfg.Icon;
        return (
            <span
                style={{
                    display: 'inline-flex', alignItems: 'center', gap: '5px',
                    padding: '4px 10px', borderRadius: '9999px',
                    backgroundColor: cfg.bg, color: cfg.color, border: `1px solid ${cfg.border}`,
                    fontSize: '0.75rem', fontWeight: 700, whiteSpace: 'nowrap',
                }}
            >
                <Icon size={13} />
                {ev.priorityLabel}
            </span>
        );
    };

    const renderSortIcon = (key: SortKey) => {
        if (sortKey !== key || !sortDir) return <ArrowUpDown size={12} color="#64748B" />;
        return sortDir === 'asc'
            ? <ArrowUp size={12} color={THEME.colors.primary} />
            : <ArrowDown size={12} color={THEME.colors.primary} />;
    };

    const thStickyStyle = (isLast = false): React.CSSProperties => ({
        position: 'sticky',
        top: `${stickyOffsetTop + level2Height}px`,
        zIndex: 30,
        backgroundColor: '#F1F5F9',
        color: '#0F172A',
        fontWeight: 800,
        fontSize: '0.72rem',
        textTransform: 'uppercase',
        letterSpacing: '0.04em',
        padding: '10px 14px',
        borderBottom: '2px solid #CBD5E1',
        borderRight: isLast ? 'none' : '1px solid #CBD5E1',
        whiteSpace: 'nowrap',
    });

    const tdStyle: React.CSSProperties = {
        padding: '12px 14px',
        borderBottom: `1px solid ${THEME.colors.border}`,
    };

    const priorityPills: Array<{
        id: 'all' | TranslatedAuditEvent['priority'];
        label: string; count: number; tooltip: string;
        activeBg: string; activeBorder: string; activeText: string;
    }> = [
        { id: 'all', label: 'Todos', count: counts.total, tooltip: 'Cantidad de movimientos operativos cargados según tus filtros actuales.', activeBg: '#0F172A', activeBorder: '#0F172A', activeText: '#FFFFFF' },
        { id: 'action_required', label: 'Atención', count: counts.action_required, tooltip: 'Movimientos sensibles como eliminaciones, reversiones de facturación, cambios de permisos o solicitudes especiales.', activeBg: '#FEF2F2', activeBorder: '#DC2626', activeText: '#B91C1C' },
        { id: 'control_alert', label: 'Alertas', count: counts.control_alert, tooltip: 'Cambios en precios, acuerdos comerciales, cancelaciones o ajustes posteriores al lanzamiento.', activeBg: '#FFFBEB', activeBorder: '#D97706', activeText: '#B45309' },
        { id: 'normal', label: 'Normal', count: counts.normal, tooltip: 'Movimientos operativos regulares sin alerta de control.', activeBg: THEME.colors.primaryLight, activeBorder: THEME.colors.primary, activeText: THEME.colors.primary },
    ];

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            {showGuide && (
                <div
                    style={{
                        backgroundColor: THEME.colors.surface,
                        border: `1px solid ${THEME.colors.border}`,
                        borderRadius: THEME.radius.lg,
                        padding: '12px 16px',
                        display: 'flex', alignItems: 'flex-start', gap: '10px',
                    }}
                >
                    <HelpCircle size={16} color={THEME.colors.primary} style={{ marginTop: '2px', flexShrink: 0 }} />
                    <p style={{ margin: 0, fontSize: '0.84rem', color: THEME.colors.textSecondary, lineHeight: 1.55 }}>
                        Aquí ves en lenguaje claro quién hizo cada movimiento importante en FruFresco (pedidos, precios, acuerdos, clientes, facturación). Por defecto ocultamos entradas rutinarias como inicios de sesión o tareas automáticas del correo para que encuentres rápido lo que importa.
                    </p>
                </div>
            )}

            {/* Nivel 2 Sticky: Omnibox + Filtros + Píldoras Reactivas */}
            <div
                ref={level2Ref}
                style={{
                    position: 'sticky',
                    top: `${stickyOffsetTop}px`,
                    zIndex: 34,
                    backgroundColor: '#FFFFFF',
                    border: `1px solid ${THEME.colors.border}`,
                    borderBottom: '1px solid #CBD5E1',
                    borderRadius: THEME.radius.lg,
                    padding: '10px 14px',
                    overflow: 'visible',
                    display: 'flex', flexDirection: 'column', gap: '10px',
                }}
            >
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
                    <div style={{ position: 'relative', flex: '1 1 280px' }}>
                        <Search size={15} color={THEME.colors.textSecondary} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)' }} />
                        <input
                            ref={searchInputRef}
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Buscar por pedido, cliente, responsable o código AUD-... (atajo /)"
                            aria-label="Buscador de movimientos operativos"
                            style={{
                                width: '100%', padding: '8px 12px 8px 34px',
                                borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.borderActive}`,
                                fontSize: '0.85rem', color: THEME.colors.textMain, backgroundColor: '#FFFFFF',
                            }}
                        />
                    </div>

                    <select
                        value={moduleFilter}
                        onChange={(e) => setModuleFilter(e.target.value)}
                        aria-label="Filtrar por área"
                        style={{
                            padding: '8px 10px', borderRadius: THEME.radius.md,
                            border: `1px solid ${THEME.colors.borderActive}`,
                            fontSize: '0.83rem', backgroundColor: '#FFFFFF', color: THEME.colors.textMain,
                        }}
                    >
                        {MODULE_OPTIONS.map((opt) => <option key={opt.value} value={opt.value}>{opt.label}</option>)}
                    </select>

                    <select
                        value={dateRange}
                        onChange={(e) => setDateRange(e.target.value)}
                        aria-label="Filtrar por rango de fechas"
                        style={{
                            padding: '8px 10px', borderRadius: THEME.radius.md,
                            border: `1px solid ${THEME.colors.borderActive}`,
                            fontSize: '0.83rem', backgroundColor: '#FFFFFF', color: THEME.colors.textMain,
                        }}
                    >
                        <option value="today">Hoy</option>
                        <option value="week">Últimos 7 días</option>
                        <option value="month">Últimos 30 días</option>
                        <option value="90d">Últimos 90 días</option>
                    </select>

                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <button
                            type="button" onClick={() => fetchLogs(null)} disabled={loading} aria-label="Actualizar" title="Actualizar"
                            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '36px', height: '36px', borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.borderActive}`, backgroundColor: '#FFFFFF', color: THEME.colors.textMain, cursor: loading ? 'wait' : 'pointer' }}
                        >
                            <RefreshCw size={15} />
                        </button>
                        <GovernanceTooltip placement="bottom" text="Actualiza la lista de movimientos operativos desde el servidor." />
                    </div>

                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                        <button
                            type="button" onClick={handleExportXlsx} disabled={exporting || sortedEvents.length === 0} aria-label="Descargar Excel" title="Descargar Excel"
                            style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', width: '36px', height: '36px', borderRadius: THEME.radius.md, border: 'none', backgroundColor: THEME.colors.primary, color: '#FFFFFF', cursor: sortedEvents.length === 0 ? 'not-allowed' : 'pointer', opacity: sortedEvents.length === 0 ? 0.55 : 1 }}
                        >
                            <FileSpreadsheet size={15} />
                        </button>
                        <GovernanceTooltip placement="bottom" text="Descarga un archivo Excel limpio en lenguaje humano (sin código técnico) con los movimientos visibles en pantalla." />
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '10px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {priorityPills.map((pill) => {
                            const active = priorityFilter === pill.id;
                            return (
                                <div key={pill.id} style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    <button
                                        type="button"
                                        aria-pressed={active}
                                        onClick={() => setPriorityFilter(pill.id)}
                                        style={{
                                            display: 'inline-flex', alignItems: 'center', gap: '6px',
                                            padding: '5px 11px', borderRadius: '9999px',
                                            border: `1px solid ${active ? pill.activeBorder : THEME.colors.borderActive}`,
                                            backgroundColor: active ? pill.activeBg : '#FFFFFF',
                                            color: active ? pill.activeText : THEME.colors.textMain,
                                            fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer',
                                        }}
                                    >
                                        <span>{pill.label}</span>
                                        <span style={{ fontWeight: 800 }}>({pill.count})</span>
                                    </button>
                                    <GovernanceTooltip placement="bottom" text={pill.tooltip} />
                                </div>
                            );
                        })}
                    </div>

                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', fontSize: '0.8rem', color: THEME.colors.textSecondary, cursor: 'pointer', fontWeight: 600 }}>
                        <input type="checkbox" checked={includeNoise} onChange={(e) => setIncludeNoise(e.target.checked)} />
                        Incluir inicios de sesión y tareas automáticas
                        <GovernanceTooltip placement="bottom" text="Activa esta casilla solo si necesitas revisar a qué hora entró o salió alguien del sistema, o las revisiones automáticas del correo." />
                    </label>
                </div>
            </div>

            {errorMsg && (
                <div style={{ padding: '12px 16px', borderRadius: THEME.radius.md, backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#B91C1C', fontSize: '0.86rem', fontWeight: 600 }}>
                    {errorMsg}
                </div>
            )}

            {/* Nivel 3 Sticky: Tabla con Cero-Fuga Chromium */}
            <div style={{ backgroundColor: THEME.colors.surface, border: `1px solid ${THEME.colors.border}`, borderRadius: THEME.radius.lg, overflow: 'visible' }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, textAlign: 'left' }}>
                    <thead>
                        <tr>
                            <th style={thStickyStyle()}>
                                <button type="button" onClick={() => handleToggleSort('createdAt')} style={SORT_BTN_STYLE}>
                                    Fecha y Hora {renderSortIcon('createdAt')}
                                </button>
                            </th>
                            <th style={thStickyStyle()}>
                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                    <button type="button" onClick={() => handleToggleSort('priority')} style={SORT_BTN_STYLE}>
                                        Prioridad {renderSortIcon('priority')}
                                    </button>
                                    <GovernanceTooltip placement="bottom" text="Rojo: requiere atención. Ámbar: alerta de control comercial/operativo. Verde: movimiento normal." />
                                </span>
                            </th>
                            <th style={thStickyStyle()}>
                                <button type="button" onClick={() => handleToggleSort('actorName')} style={SORT_BTN_STYLE}>
                                    Responsable {renderSortIcon('actorName')}
                                </button>
                            </th>
                            <th style={thStickyStyle()}>
                                <button type="button" onClick={() => handleToggleSort('moduleLabel')} style={SORT_BTN_STYLE}>
                                    Área {renderSortIcon('moduleLabel')}
                                </button>
                            </th>
                            <th style={thStickyStyle()}>Qué ocurrió</th>
                            <th style={{ ...thStickyStyle(true), textAlign: 'right' }}>Detalle</th>
                        </tr>
                    </thead>
                    <tbody>
                        {loading && sortedEvents.length === 0 ? (
                            <tr>
                                <td colSpan={6} style={{ padding: '32px', textAlign: 'center', color: THEME.colors.textSecondary }}>
                                    Cargando movimientos de operación...
                                </td>
                            </tr>
                        ) : sortedEvents.length === 0 ? (
                            <tr>
                                <td colSpan={6} style={{ padding: '36px', textAlign: 'center', color: THEME.colors.textSecondary }}>
                                    No hay movimientos registrados con estos filtros. Todo luce en orden.
                                </td>
                            </tr>
                        ) : (
                            sortedEvents.map((ev) => (
                                <tr key={ev.id}>
                                    <td style={{ ...tdStyle, fontSize: '0.82rem', color: THEME.colors.textSecondary, whiteSpace: 'nowrap' }}>
                                        <div style={{ fontWeight: 700, color: THEME.colors.textMain }}>
                                            {formatBogotaDate(ev.createdAt, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}
                                        </div>
                                        <div style={{ fontSize: '0.72rem' }}>{ev.shortCode}</div>
                                    </td>
                                    <td style={tdStyle}>{renderPriorityBadge(ev)}</td>
                                    <td style={{ ...tdStyle, fontSize: '0.84rem', fontWeight: 700, color: THEME.colors.textMain }}>{ev.actorName}</td>
                                    <td style={{ ...tdStyle, fontSize: '0.82rem', color: THEME.colors.textSecondary }}>{ev.moduleLabel}</td>
                                    <td style={{ ...tdStyle, fontSize: '0.85rem', color: THEME.colors.textMain }}>
                                        <div style={{ fontWeight: 700 }}>{ev.narrative}</div>
                                        <div style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary, marginTop: '2px' }}>{ev.impactSummary}</div>
                                    </td>
                                    <td style={{ ...tdStyle, textAlign: 'right', whiteSpace: 'nowrap' }}>
                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                            {canManageGovernance && onInvestigate && (
                                                <button
                                                    type="button"
                                                    onClick={() => onInvestigate(buildInvestigatePrompt(ev))}
                                                    title="Abrir el Asistente de Investigación para analizar este movimiento"
                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '6px 10px', borderRadius: THEME.radius.sm, border: `1px solid ${THEME.colors.primary}`, backgroundColor: THEME.colors.primaryLight, color: THEME.colors.primary, fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}
                                                >
                                                    <Bot size={14} /> Investigar
                                                </button>
                                            )}
                                            <button
                                                type="button"
                                                onClick={() => setSelectedEvent(ev)}
                                                style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '6px 10px', borderRadius: THEME.radius.sm, border: `1px solid ${THEME.colors.borderActive}`, backgroundColor: '#FFFFFF', color: THEME.colors.textMain, fontSize: '0.78rem', fontWeight: 700, cursor: 'pointer' }}
                                            >
                                                <Eye size={14} /> Ver ficha
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            ))
                        )}
                    </tbody>
                </table>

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
                                padding: '8px 18px', borderRadius: THEME.radius.md,
                                border: `1px solid ${THEME.colors.borderActive}`, backgroundColor: '#FFFFFF',
                                color: THEME.colors.textMain, fontSize: '0.84rem', fontWeight: 700, cursor: 'pointer',
                            }}
                        >
                            {loadingMore ? 'Cargando más...' : 'Cargar movimientos anteriores'}
                        </button>
                    </div>
                )}
            </div>

            {selectedEvent && (
                <ActivityDetailModal
                    event={selectedEvent}
                    canManageGovernance={canManageGovernance}
                    priorityBadge={renderPriorityBadge(selectedEvent)}
                    onClose={() => setSelectedEvent(null)}
                    onInvestigate={
                        onInvestigate
                            ? () => {
                                  const prompt = buildInvestigatePrompt(selectedEvent);
                                  setSelectedEvent(null);
                                  onInvestigate(prompt);
                              }
                            : undefined
                    }
                />
            )}
        </div>
    );
}
