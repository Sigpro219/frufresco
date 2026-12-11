'use client';

import { Fragment, useEffect, useMemo, useState } from 'react';
import {
    AlertOctagon,
    AlertTriangle,
    CheckCircle2,
    ChevronLeft,
    ChevronRight,
    Package,
    Pause,
    Play,
    Truck,
} from 'lucide-react';
import {
    CellData,
    CellProductRow,
    CellSummary,
    PickingBoardSnapshot,
    PickingClientColumn,
    TEAM_COLOR_PALETTE,
    TruckSummary,
} from '@/lib/ops/pickingBoardEngine';

interface PickingFidsViewProps {
    snapshot: PickingBoardSnapshot;
    selectedCategories: string[];
    noneSelected: boolean;
    showCompleted: boolean;
    onSelectCellInfo: (message: string) => void;
    onResetCategories: () => void;
}

const ROWS_PER_PAGE = 14;
const AUTO_PAGE_MS = 14000;

export function PickingFidsView({
    snapshot,
    selectedCategories,
    noneSelected,
    showCompleted,
    onSelectCellInfo,
    onResetCategories,
}: PickingFidsViewProps) {
    const [pageIndex, setPageIndex] = useState(0);
    const [isPaused, setIsPaused] = useState(false);

    // 1. Filtrar clientes visibles (auto-ocultar completados al 100% salvo toggle manual)
    const visibleTrucks: TruckSummary[] = useMemo(() => {
        if (showCompleted) return snapshot.trucks;
        return snapshot.trucks
            .map((truck) => {
                const pendingClients = truck.clients.filter((c) => !c.isComplete);
                if (pendingClients.length === 0) return null;
                return { ...truck, clients: pendingClients };
            })
            .filter((t): t is TruckSummary => t !== null);
    }, [snapshot.trucks, showCompleted]);

    const visibleClients: PickingClientColumn[] = useMemo(
        () => visibleTrucks.flatMap((t) => t.clients),
        [visibleTrucks]
    );

    const visibleClientIds = useMemo(() => new Set(visibleClients.map((c) => c.id)), [visibleClients]);

    // Frontera visual gruesa entre camiones: último puesto visible de cada camión (salvo el último)
    const truckBoundaryClientIds = useMemo(() => {
        const set = new Set<string>();
        visibleTrucks.forEach((truck, idx) => {
            if (idx < visibleTrucks.length - 1 && truck.clients.length > 0) {
                set.add(truck.clients[truck.clients.length - 1].id);
            }
        });
        return set;
    }, [visibleTrucks]);

    // 2. Filtrar células y productos visibles
    const visibleCells: CellSummary[] = useMemo(() => {
        if (noneSelected) return [];
        const base =
            selectedCategories.length > 0
                ? snapshot.cells.filter((c) => selectedCategories.includes(c.cellName))
                : snapshot.cells;

        return base
            .map((cell) => {
                const prods = cell.products.filter((row) => {
                    if (!showCompleted && row.isComplete) return false;
                    // Al menos un cliente visible tiene pedido de este producto
                    return visibleClients.some((vc) => {
                        const cellData = snapshot.matrix[row.product.id]?.[vc.id];
                        return cellData && cellData.ordered > 0;
                    });
                });
                if (prods.length === 0) return null;
                return { ...cell, products: prods };
            })
            .filter((c): c is CellSummary => c !== null);
    }, [snapshot.cells, snapshot.matrix, selectedCategories, noneSelected, showCompleted, visibleClients]);

    // 3. Aplanar filas (header de célula + filas de producto) para paginación discreta sin scroll continuo
    type FlatRow =
        | { kind: 'cell'; key: string; cell: CellSummary; isContinuation?: boolean }
        | { kind: 'product'; key: string; cell: CellSummary; row: CellProductRow };

    const flatRows: FlatRow[] = useMemo(() => {
        const list: FlatRow[] = [];
        for (const cell of visibleCells) {
            list.push({ kind: 'cell', key: `cell-${cell.cellName}`, cell });
            for (const row of cell.products) {
                list.push({ kind: 'product', key: `prod-${row.product.id}`, cell, row });
            }
        }
        return list;
    }, [visibleCells]);

    const totalPages = Math.max(1, Math.ceil(flatRows.length / ROWS_PER_PAGE));

    useEffect(() => {
        if (pageIndex >= totalPages) setPageIndex(0);
    }, [pageIndex, totalPages]);

    useEffect(() => {
        if (totalPages <= 1 || isPaused) return;
        const timer = setInterval(() => {
            setPageIndex((prev) => (prev + 1) % totalPages);
        }, AUTO_PAGE_MS);
        return () => clearInterval(timer);
    }, [totalPages, isPaused]);

    const pagedRows = useMemo(() => {
        const start = pageIndex * ROWS_PER_PAGE;
        const slice = flatRows.slice(start, start + ROWS_PER_PAGE);
        if (slice.length > 0 && slice[0].kind === 'product') {
            return [
                {
                    kind: 'cell' as const,
                    key: `cell-cont-${slice[0].cell.cellName}-${pageIndex}`,
                    cell: slice[0].cell,
                    isContinuation: true,
                },
                ...slice,
            ];
        }
        return slice;
    }, [flatRows, pageIndex]);

    const activePageCells = useMemo(() => {
        const seen = new Set<string>();
        const list: CellSummary[] = [];
        for (const r of pagedRows) {
            if (!seen.has(r.cell.cellName)) {
                seen.add(r.cell.cellName);
                list.push(r.cell);
            }
        }
        return list;
    }, [pagedRows]);

    if (visibleClients.length === 0 || visibleCells.length === 0) {
        return (
            <div
                style={{
                    flex: 1,
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '12px',
                    color: 'var(--ops-text-muted)',
                    padding: '32px',
                    textAlign: 'center',
                }}
            >
                <CheckCircle2 size={56} style={{ color: 'var(--ops-primary)' }} />
                <h2 style={{ margin: 0, fontSize: '1.5rem', fontWeight: 900, color: 'var(--ops-text)' }}>
                    {noneSelected
                        ? 'Ninguna célula seleccionada'
                        : 'Turno al 100% — Sin tareas pendientes en FIDS'}
                </h2>
                <p style={{ margin: 0, fontSize: '0.95rem', maxWidth: '460px' }}>
                    {noneSelected
                        ? 'Activa una o más células en el filtro superior para visualizar la matriz táctica.'
                        : `${snapshot.globalStats.completedOrders} de ${snapshot.globalStats.totalOrders} pedidos completados.`}
                </p>
                {noneSelected && (
                    <button
                        onClick={onResetCategories}
                        style={{
                            marginTop: '8px',
                            padding: '10px 18px',
                            borderRadius: '10px',
                            border: 'none',
                            backgroundColor: 'var(--ops-primary)',
                            color: '#FFFFFF',
                            fontWeight: 800,
                            cursor: 'pointer',
                        }}
                    >
                        Mostrar todas las células
                    </button>
                )}
            </div>
        );
    }

    const renderCellBadge = (cell: CellSummary, isContinuation = false) => {
        const primary = cell.primaryTeamColor ? TEAM_COLOR_PALETTE[cell.primaryTeamColor] : null;
        return (
            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                <span
                    style={{
                        padding: '3px 9px',
                        borderRadius: '6px',
                        backgroundColor: primary ? primary.accent : 'var(--ops-chip-bg)',
                        border: primary ? 'none' : '1px solid var(--ops-border)',
                        color: primary ? '#FFFFFF' : 'var(--ops-badge-warn-text)',
                        fontSize: '0.72rem',
                        fontWeight: 900,
                        letterSpacing: '0.05em',
                        textTransform: 'uppercase',
                    }}
                >
                    {primary ? primary.label : 'Sin Equipo'}
                </span>

                <span
                    style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '6px',
                        padding: '3px 10px',
                        borderRadius: '6px',
                        backgroundColor: primary ? primary.softBg : 'var(--ops-chip-bg)',
                        border: `1px solid ${primary ? primary.border : 'var(--ops-border)'}`,
                        color: 'var(--ops-text)',
                        fontSize: '0.8rem',
                        fontWeight: 900,
                        letterSpacing: '0.06em',
                    }}
                >
                    <Package size={12} />
                    {cell.cellName}
                    {isContinuation ? ' (cont.)' : ''}
                </span>

                {cell.supportTeamColors.map((supKey) => {
                    const sup = TEAM_COLOR_PALETTE[supKey];
                    return (
                        <span
                            key={supKey}
                            style={{
                                padding: '2px 8px',
                                borderRadius: '999px',
                                backgroundColor: sup.softBg,
                                border: `1px solid ${sup.border}`,
                                color: 'var(--ops-text)',
                                fontSize: '0.7rem',
                                fontWeight: 900,
                            }}
                        >
                            + APOYO {sup.label.toUpperCase()}
                        </span>
                    );
                })}

                <span
                    style={{
                        marginLeft: '4px',
                        padding: '2px 8px',
                        borderRadius: '999px',
                        backgroundColor: cell.isComplete ? 'var(--ops-pill-done-bg)' : 'var(--ops-pill-partial-bg)',
                        color: cell.isComplete ? 'var(--ops-pill-done-text)' : 'var(--ops-pill-partial-text)',
                        fontSize: '0.75rem',
                        fontWeight: 900,
                        fontVariantNumeric: 'tabular-nums',
                    }}
                >
                    {cell.percent}%
                </span>
            </div>
        );
    };

    const renderCellContent = (product: CellProductRow['product'], client: PickingClientColumn, cellData?: CellData) => {
        const isTruckEnd = truckBoundaryClientIds.has(client.id);
        const rightBorder = isTruckEnd ? '4px solid var(--ops-card-pending-accent)' : '1px solid var(--ops-border)';

        if (!cellData || cellData.ordered === 0) {
            return (
                <td
                    key={client.id}
                    style={{
                        backgroundColor: 'var(--ops-bg)',
                        borderBottom: '1px solid var(--ops-border)',
                        borderRight: rightBorder,
                    }}
                />
            );
        }

        const isDone = cellData.picked >= cellData.ordered;
        const isPartial = cellData.picked > 0 && cellData.picked < cellData.ordered;

        let bg = 'var(--ops-card-pending-bg)';
        let fg = 'var(--ops-text-demand)';
        if (isPartial) {
            bg = 'var(--ops-card-partial-bg)';
            fg = 'var(--ops-pill-partial-text)';
        }
        if (isDone) {
            bg = 'var(--ops-pill-done-bg)';
            fg = 'var(--ops-pill-done-text)';
        }
        if (cellData.hasWarning) {
            bg = 'var(--ops-card-partial-bg)';
            fg = 'var(--ops-badge-warn-text)';
        }
        if (cellData.hasRejection) {
            bg = 'var(--ops-card-danger-bg)';
            fg = 'var(--ops-badge-danger-text)';
        }

        return (
            <td
                key={client.id}
                onClick={() =>
                    onSelectCellInfo(
                        `${product.name} · ${client.shortName} (Puesto ${client.spaceLabel}): Alistado ${cellData.picked} / Pedido ${cellData.ordered} ${product.unit_of_measure || 'Kg'}`
                    )
                }
                style={{
                    backgroundColor: bg,
                    color: fg,
                    borderBottom: '1px solid var(--ops-border)',
                    borderRight: rightBorder,
                    textAlign: 'center',
                    fontWeight: 900,
                    fontSize: '1.15rem',
                    fontVariantNumeric: 'tabular-nums',
                    height: '44px',
                    cursor: 'pointer',
                    padding: '2px 4px',
                }}
            >
                {cellData.hasRejection ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.75rem' }}>
                        <AlertOctagon size={14} /> RECH
                    </span>
                ) : cellData.hasWarning ? (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.75rem' }}>
                        <AlertTriangle size={14} /> VERIF
                    </span>
                ) : isPartial ? (
                    <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.05 }}>
                        <span>{cellData.picked}</span>
                        <span style={{ fontSize: '0.7rem', opacity: 0.78, borderTop: '1px solid var(--ops-border)' }}>
                            {cellData.ordered}
                        </span>
                    </div>
                ) : (
                    cellData.ordered
                )}
            </td>
        );
    };

    return (
        <div
            onMouseEnter={() => setIsPaused(true)}
            onMouseLeave={() => setIsPaused(false)}
            style={{ flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', overflow: 'hidden' }}
        >
            {/* MATRIX TABLE */}
            <div style={{ flex: 1, minHeight: 0, overflowX: 'auto', overflowY: 'auto', position: 'relative' }}>
                <table style={{ borderCollapse: 'separate', borderSpacing: 0, width: '100%', minWidth: 'max-content' }}>
                    <thead>
                        {/* FILA 1: CAMIONES ORDENADOS POR HORA DE SALIDA */}
                        <tr>
                            <th
                                style={{
                                    position: 'sticky',
                                    top: 0,
                                    left: 0,
                                    zIndex: 40,
                                    backgroundColor: 'var(--ops-hud-bg)',
                                    borderBottom: '2px solid var(--ops-border)',
                                    borderRight: '2px solid var(--ops-border)',
                                    minWidth: '290px',
                                    padding: '8px 12px',
                                    textAlign: 'left',
                                    color: 'var(--ops-text-muted)',
                                    fontSize: '0.78rem',
                                    fontWeight: 900,
                                    letterSpacing: '0.08em',
                                }}
                            >
                                PRODUCTO / STOCK DISPONIBLE
                            </th>
                            {visibleTrucks.map((truck, idx) => (
                                <th
                                    key={truck.truckKey}
                                    colSpan={truck.clients.length}
                                    style={{
                                        position: 'sticky',
                                        top: 0,
                                        zIndex: 30,
                                        backgroundColor: 'var(--ops-hud-bg)',
                                        borderBottom: `3px solid ${
                                            truck.isComplete
                                                ? 'var(--ops-primary)'
                                                : truck.hasRejection
                                                  ? '#EF4444'
                                                  : 'var(--ops-card-pending-accent)'
                                        }`,
                                        borderRight:
                                            idx < visibleTrucks.length - 1
                                                ? '4px solid var(--ops-card-pending-accent)'
                                                : '1px solid var(--ops-border)',
                                        padding: '6px 10px',
                                        textAlign: 'center',
                                        color: 'var(--ops-text)',
                                        fontSize: '0.95rem',
                                        fontWeight: 900,
                                        whiteSpace: 'nowrap',
                                    }}
                                >
                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                                        <Truck size={15} style={{ color: 'var(--ops-primary)' }} />
                                        <span>{truck.truckKey.toUpperCase()}</span>
                                        {truck.departureTime && (
                                            <span
                                                style={{
                                                    padding: '2px 7px',
                                                    borderRadius: '6px',
                                                    backgroundColor: 'var(--ops-chip-bg)',
                                                    border: '1px solid var(--ops-border)',
                                                    fontSize: '0.82rem',
                                                    fontVariantNumeric: 'tabular-nums',
                                                    color: 'var(--ops-text-demand)',
                                                }}
                                            >
                                                {truck.departureTime}
                                            </span>
                                        )}
                                        <span
                                            style={{
                                                fontSize: '0.85rem',
                                                fontVariantNumeric: 'tabular-nums',
                                                color:
                                                    truck.percent === 100
                                                        ? 'var(--ops-text-stock)'
                                                        : 'var(--ops-pill-partial-text)',
                                            }}
                                        >
                                            {truck.percent}%
                                        </span>
                                    </div>
                                </th>
                            ))}
                        </tr>

                        {/* FILA 2: PUESTOS Y CLIENTES HORIZONTALES LEGIBLES (SIN ROTAR 90° NI MARQUESINAS) */}
                        <tr>
                            <th
                                style={{
                                    position: 'sticky',
                                    top: '40px',
                                    left: 0,
                                    zIndex: 40,
                                    backgroundColor: 'var(--ops-surface)',
                                    borderBottom: '2px solid var(--ops-border)',
                                    borderRight: '2px solid var(--ops-border)',
                                    padding: '6px 12px',
                                    textAlign: 'left',
                                    fontSize: '0.75rem',
                                    fontWeight: 800,
                                    color: 'var(--ops-text-secondary)',
                                }}
                            >
                                PUESTO / CLIENTE EN PISO
                            </th>
                            {visibleClients.map((client) => {
                                const isTruckEnd = truckBoundaryClientIds.has(client.id);
                                return (
                                <th
                                    key={client.id}
                                    title={`${client.companyName} (${client.orderShort})`}
                                    style={{
                                        position: 'sticky',
                                        top: '40px',
                                        zIndex: 20,
                                        backgroundColor: client.hasRejection
                                            ? 'var(--ops-card-danger-bg)'
                                            : client.isComplete
                                              ? 'var(--ops-pill-done-bg)'
                                              : 'var(--ops-surface)',
                                        borderBottom: '2px solid var(--ops-border)',
                                        borderRight: isTruckEnd
                                            ? '4px solid var(--ops-card-pending-accent)'
                                            : '1px solid var(--ops-border)',
                                        width: '94px',
                                        minWidth: '94px',
                                        maxWidth: '94px',
                                        overflow: 'hidden',
                                        padding: '6px 4px',
                                        textAlign: 'center',
                                        verticalAlign: 'middle',
                                    }}
                                >
                                    <div
                                        style={{
                                            fontSize: '1.25rem',
                                            fontWeight: 900,
                                            lineHeight: 1.05,
                                            fontVariantNumeric: 'tabular-nums',
                                            color: client.isComplete ? 'var(--ops-pill-done-text)' : 'var(--ops-text)',
                                            whiteSpace: 'nowrap',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                        }}
                                    >
                                        {client.spaceLabel || '-'}
                                    </div>
                                    <div
                                        style={{
                                            fontSize: '0.68rem',
                                            fontWeight: 800,
                                            color: 'var(--ops-text-secondary)',
                                            whiteSpace: 'nowrap',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            marginTop: '2px',
                                        }}
                                    >
                                        {client.shortName}
                                    </div>
                                </th>
                                );
                            })}
                        </tr>
                    </thead>

                    <tbody>
                        {pagedRows.map((item) => {
                            if (item.kind === 'cell') {
                                const primary = item.cell.primaryTeamColor
                                    ? TEAM_COLOR_PALETTE[item.cell.primaryTeamColor]
                                    : null;
                                return (
                                    <tr key={item.key}>
                                        <td
                                            colSpan={visibleClients.length + 1}
                                            style={{
                                                backgroundColor: 'var(--ops-chip-bg)',
                                                borderTop: '1px solid var(--ops-border)',
                                                borderBottom: '1px solid var(--ops-border)',
                                                borderLeft: `6px solid ${primary ? primary.accent : 'var(--ops-border)'}`,
                                                padding: '6px 12px',
                                                position: 'sticky',
                                                left: 0,
                                                zIndex: 9,
                                            }}
                                        >
                                            {renderCellBadge(item.cell, item.isContinuation)}
                                        </td>
                                    </tr>
                                );
                            }

                            const { row } = item;
                            const isNegative = Boolean(row.isNegativeStock || row.currentStock < 0);
                            const isDanger = row.hasRejection || row.isShortage || isNegative;
                            return (
                                <tr key={item.key}>
                                    <td
                                        style={{
                                            position: 'sticky',
                                            left: 0,
                                            zIndex: 10,
                                            backgroundColor: isDanger
                                                ? 'var(--ops-card-danger-bg)'
                                                : row.isComplete
                                                  ? 'var(--ops-card-done-bg)'
                                                  : 'var(--ops-surface)',
                                            borderRight: '2px solid var(--ops-border)',
                                            borderBottom: '1px solid var(--ops-border)',
                                            padding: '6px 12px',
                                            minWidth: '290px',
                                            maxWidth: '340px',
                                            opacity: row.isComplete ? 0.65 : 1,
                                        }}
                                    >
                                        <div
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                gap: '8px',
                                            }}
                                        >
                                            <span
                                                style={{
                                                    fontSize: '0.92rem',
                                                    fontWeight: 800,
                                                    color: row.isComplete
                                                        ? 'var(--ops-text-muted)'
                                                        : isDanger
                                                          ? 'var(--ops-badge-danger-text)'
                                                          : 'var(--ops-text)',
                                                    textDecoration: row.isComplete ? 'line-through' : 'none',
                                                    whiteSpace: 'nowrap',
                                                    overflow: 'hidden',
                                                    textOverflow: 'ellipsis',
                                                }}
                                                title={row.product.name}
                                            >
                                                {row.product.name}
                                            </span>

                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
                                                {(() => {
                                                    const st = row.andonStatus || (row.isShortage ? (row.isOutOfStock ? 'SIN_STOCK' : 'DEFICIT') : 'STOCK_OK');
                                                    const isTransit = st === 'EN_TRANSITO';
                                                    const isNeg = Boolean(row.isNegativeStock || row.currentStock < 0);
                                                    const isDanger = st === 'SIN_STOCK' || st === 'DEFICIT' || st === 'ESCASO_EN_PLAZA' || st === 'RECHAZO_CALIDAD';
                                                    const unit = row.product.unit_of_measure || 'Kg';
                                                    const hasFamilyHint = row.currentStock <= 0 && (row.familyStock || 0) > 0;
                                                    const stockFormatted = row.currentStock.toLocaleString('es-CO');
                                                    const stockText = hasFamilyHint
                                                        ? `${stockFormatted} ${unit} · Fam: ${(row.familyStock || 0).toLocaleString('es-CO')} ${unit}`
                                                        : `${stockFormatted} ${unit}`;
                                                    const pillIsRed = isNeg || (!isTransit && isDanger);
                                                    return (
                                                        <>
                                                            <span
                                                                style={{
                                                                    padding: '2px 7px',
                                                                    borderRadius: '6px',
                                                                    fontSize: '0.72rem',
                                                                    fontWeight: 900,
                                                                    fontVariantNumeric: 'tabular-nums',
                                                                    backgroundColor: pillIsRed
                                                                        ? 'var(--ops-card-danger-bg)'
                                                                        : isTransit
                                                                          ? 'rgba(245, 158, 11, 0.16)'
                                                                          : 'var(--ops-pill-done-bg)',
                                                                    border: `1px solid ${
                                                                        pillIsRed
                                                                            ? 'var(--ops-card-danger-border)'
                                                                            : isTransit
                                                                              ? '#F59E0B'
                                                                              : 'var(--ops-primary)'
                                                                    }`,
                                                                    color: pillIsRed
                                                                        ? 'var(--ops-badge-danger-text)'
                                                                        : isTransit
                                                                          ? '#FCD34D'
                                                                          : 'var(--ops-text-stock)',
                                                                }}
                                                            >
                                                                {stockText}
                                                            </span>
                                                            {isNeg && (
                                                                <span
                                                                    title="Anomalía crítica de Kardex: inventario negativo en bodega"
                                                                    style={{
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: '3px',
                                                                        padding: '2px 6px',
                                                                        borderRadius: '4px',
                                                                        backgroundColor: '#991B1B',
                                                                        border: '1px solid #F87171',
                                                                        color: '#FFFFFF',
                                                                        fontSize: '0.66rem',
                                                                        fontWeight: 900,
                                                                        whiteSpace: 'nowrap',
                                                                    }}
                                                                >
                                                                    <AlertOctagon size={11} /> INV. NEGATIVO
                                                                </span>
                                                            )}
                                                            {isTransit && (
                                                                <span
                                                                    style={{
                                                                        padding: '2px 6px',
                                                                        borderRadius: '4px',
                                                                        backgroundColor: 'rgba(245, 158, 11, 0.22)',
                                                                        border: '1px solid rgba(245, 158, 11, 0.7)',
                                                                        color: '#FCD34D',
                                                                        fontSize: '0.66rem',
                                                                        fontWeight: 900,
                                                                        whiteSpace: 'nowrap',
                                                                    }}
                                                                >
                                                                    EN TRÁNSITO · {row.transitLabel || 'EN RUTA'}
                                                                </span>
                                                            )}
                                                            {row.isPlazaShortage && (
                                                                <span
                                                                    title={row.plazaShortageReason || 'Declarado escaso en plaza'}
                                                                    style={{
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: '4px',
                                                                        fontSize: '0.7rem',
                                                                        fontWeight: 900,
                                                                        padding: '2px 7px',
                                                                        borderRadius: '6px',
                                                                        backgroundColor: 'rgba(239, 68, 68, 0.22)',
                                                                        color: '#FCA5A5',
                                                                        border: '1px solid rgba(239, 68, 68, 0.65)',
                                                                        whiteSpace: 'nowrap',
                                                                        letterSpacing: '0.03em',
                                                                    }}
                                                                >
                                                                    ESCASO EN PLAZA
                                                                </span>
                                                            )}
                                                            {st === 'RECHAZO_CALIDAD' && (
                                                                <span
                                                                    style={{
                                                                        padding: '2px 6px',
                                                                        borderRadius: '4px',
                                                                        backgroundColor: '#DC2626',
                                                                        color: '#FFFFFF',
                                                                        fontSize: '0.66rem',
                                                                        fontWeight: 900,
                                                                        whiteSpace: 'nowrap',
                                                                    }}
                                                                >
                                                                    RECHAZO CALIDAD
                                                                </span>
                                                            )}
                                                            {(st === 'SIN_STOCK' || st === 'DEFICIT') && (
                                                                <span
                                                                    style={{
                                                                        padding: '2px 6px',
                                                                        borderRadius: '4px',
                                                                        backgroundColor: '#DC2626',
                                                                        color: '#FFFFFF',
                                                                        fontSize: '0.66rem',
                                                                        fontWeight: 900,
                                                                        whiteSpace: 'nowrap',
                                                                    }}
                                                                >
                                                                    {st === 'SIN_STOCK' ? 'SIN STOCK' : 'DÉFICIT'}
                                                                </span>
                                                            )}
                                                        </>
                                                    );
                                                })()}
                                            </div>
                                        </div>
                                    </td>
                                    {visibleClients.map((client) => {
                                        if (!visibleClientIds.has(client.id)) return null;
                                        return renderCellContent(
                                            row.product,
                                            client,
                                            snapshot.matrix[row.product.id]?.[client.id]
                                        );
                                    })}
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            {/* BARRA INFERIOR DE PAGINACIÓN DISCRETA (SIN SCROLL CONTINUO NI MARQUESINAS) */}
            <div
                style={{
                    height: '42px',
                    flexShrink: 0,
                    backgroundColor: 'var(--ops-hud-bg)',
                    borderTop: '1px solid var(--ops-border)',
                    padding: '0 230px 0 16px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: '12px',
                }}
            >
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.8rem', fontWeight: 800, overflow: 'hidden' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden' }}>
                        <span style={{ color: 'var(--ops-text-muted)', whiteSpace: 'nowrap' }}>En pantalla:</span>
                        {activePageCells.map((c) => {
                            const pal = c.primaryTeamColor ? TEAM_COLOR_PALETTE[c.primaryTeamColor] : null;
                            return (
                                <span
                                    key={c.cellName}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px',
                                        padding: '2px 8px',
                                        borderRadius: '999px',
                                        backgroundColor: pal ? pal.softBg : 'var(--ops-chip-bg)',
                                        border: `1px solid ${pal ? pal.border : 'var(--ops-border)'}`,
                                        color: 'var(--ops-text)',
                                        fontSize: '0.74rem',
                                        fontWeight: 900,
                                        whiteSpace: 'nowrap',
                                    }}
                                >
                                    <span
                                        style={{
                                            width: '8px',
                                            height: '8px',
                                            borderRadius: '50%',
                                            backgroundColor: pal ? pal.accent : 'var(--ops-text-muted)',
                                        }}
                                    />
                                    {pal ? `${pal.label.replace('Equipo ', '')}: ` : ''}
                                    {c.cellName.replace('ALISTAMIENTO ', '')}
                                </span>
                            );
                        })}
                    </div>
                    <span style={{ color: 'var(--ops-border)' }}>|</span>
                    <span style={{ color: 'var(--ops-text-stock)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                        Pedidos: {snapshot.globalStats.completedOrders}/{snapshot.globalStats.totalOrders}
                    </span>
                    {snapshot.stockShortages.length > 0 && (
                        <span style={{ color: 'var(--ops-badge-danger-text)', fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>
                            Quiebres: {snapshot.stockShortages.length}
                        </span>
                    )}
                </div>

                {totalPages > 1 && (
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <button
                            onClick={() => setIsPaused((p) => !p)}
                            style={{
                                padding: '4px 8px',
                                borderRadius: '6px',
                                border: '1px solid var(--ops-border)',
                                backgroundColor: 'var(--ops-chip-bg)',
                                color: 'var(--ops-text)',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                fontSize: '0.75rem',
                                fontWeight: 800,
                                cursor: 'pointer',
                            }}
                        >
                            {isPaused ? <Play size={13} /> : <Pause size={13} />}
                            {isPaused ? 'Reanudar' : 'Auto 14s'}
                        </button>
                        <button
                            onClick={() => setPageIndex((p) => (p - 1 + totalPages) % totalPages)}
                            style={{
                                padding: '4px',
                                borderRadius: '6px',
                                border: '1px solid var(--ops-border)',
                                backgroundColor: 'var(--ops-chip-bg)',
                                color: 'var(--ops-text)',
                                cursor: 'pointer',
                                display: 'inline-flex',
                            }}
                            title="Página anterior"
                        >
                            <ChevronLeft size={16} />
                        </button>
                        <span
                            style={{
                                fontSize: '0.85rem',
                                fontWeight: 900,
                                fontVariantNumeric: 'tabular-nums',
                                color: 'var(--ops-text)',
                            }}
                        >
                            Pág {pageIndex + 1} / {totalPages}
                        </span>
                        <button
                            onClick={() => setPageIndex((p) => (p + 1) % totalPages)}
                            style={{
                                padding: '4px',
                                borderRadius: '6px',
                                border: '1px solid var(--ops-border)',
                                backgroundColor: 'var(--ops-chip-bg)',
                                color: 'var(--ops-text)',
                                cursor: 'pointer',
                                display: 'inline-flex',
                            }}
                            title="Página siguiente"
                        >
                            <ChevronRight size={16} />
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
}
