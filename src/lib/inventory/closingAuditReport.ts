/**
 * Motor Determinístico Headless de Acta de Cierre, Auditoría Post-Cierre
 * e Informe Ejecutivo Descargable (Escenario 634).
 *
 * 0% cálculo en LLM: 100% de totales, rankings, eventos post-corte y variaciones
 * post-cierre se calculan aquí de forma exacta y determinística.
 */

export type ClosingAuditStatus = 'locked' | 'partial' | 'open';

export interface ClosingAuditRowInput {
    productId: string;
    accountingId: string;
    productName: string;
    unitOfMeasure?: string;
    initialStock: number;
    purchases: number;
    purchaseReturns: number;
    realPurchases: number;
    salesKg: number;
    weightSalesUnits: number;
    additionalSales: number;
    additionalTooltip?: string;
    overweightSales: number;
    overweightTooltip?: string;
    unremissionedSales: number;
    employeeSales: number;
    totalSales: number;
    returns: number;
    weighingWaste: number;
    damageWaste: number;
    cleaningWaste: number;
    foodBank: number;
    calculatedStock: number;
    physicalCount: number | null;
    missing: number;
    surplus: number;
}

export interface ClosingSnapshotItemInput {
    productId: string;
    accountingId?: string | number | null;
    productName?: string | null;
    salesKg?: number | null;
    additionalSales?: number | null;
    overweightSales?: number | null;
    totalSales?: number | null;
}

export interface ClosingAuditBuildInput {
    balanceDate: string;
    isSandbox?: boolean;
    closingStatus: ClosingAuditStatus;
    closedAtLabel?: string | null;
    closedByName?: string | null;
    closingNotes?: string | null;
    rows: ClosingAuditRowInput[];
    snapshotItems?: ClosingSnapshotItemInput[] | null;
}

export interface ClosingAuditRankedItem {
    accountingId: string;
    productName: string;
    quantityKg: number;
}

export interface ClosingAuditPostCutoffEvent {
    accountingId: string;
    productName: string;
    additionalSalesKg: number;
    overweightSalesKg: number;
    detailText: string;
}

export interface ClosingAuditDriftItem {
    accountingId: string;
    productName: string;
    snapshotSalesKg: number;
    liveSalesKg: number;
    deltaSalesKg: number;
    snapshotAdditionalKg: number;
    liveAdditionalKg: number;
    deltaAdditionalKg: number;
    snapshotTotalSalesKg: number;
    liveTotalSalesKg: number;
    deltaTotalSalesKg: number;
}

export interface ClosingAuditTotals {
    activeProductsCount: number;
    totalInitialStock: number;
    totalPurchases: number;
    totalPurchaseReturns: number;
    totalRealPurchases: number;
    totalSalesKg: number;
    totalSalesUnitsWeight: number;
    totalAdditionalSales: number;
    totalOverweightSales: number;
    totalUnremissionedSales: number;
    totalEmployeeSales: number;
    totalSales: number;
    totalReturns: number;
    totalWaste: number;
    totalFoodBank: number;
    totalCalculated: number;
    totalPhysical: number;
    totalMissing: number;
    totalSurplus: number;
}

export interface ClosingAuditPayload {
    balanceDate: string;
    isSandbox: boolean;
    closingStatus: ClosingAuditStatus;
    closedAtLabel: string | null;
    closedByName: string | null;
    closingNotes: string | null;
    totals: ClosingAuditTotals;
    topMissing: ClosingAuditRankedItem[];
    topSurplus: ClosingAuditRankedItem[];
    postCutoffEvents: ClosingAuditPostCutoffEvent[];
    postClosingDrift: {
        hasSnapshot: boolean;
        hasDrift: boolean;
        changedCount: number;
        items: ClosingAuditDriftItem[];
    };
}

function round2(n: number): number {
    return Math.round((Number(n) || 0) * 100) / 100;
}

function fmtNum(n: number): string {
    return round2(n).toLocaleString('es-CO', {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
    });
}

export function escapeHtml(raw: string): string {
    return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function buildClosingAuditPayload(input: ClosingAuditBuildInput): ClosingAuditPayload {
    const rows = Array.isArray(input.rows) ? input.rows : [];
    const totals: ClosingAuditTotals = {
        activeProductsCount: 0,
        totalInitialStock: 0,
        totalPurchases: 0,
        totalPurchaseReturns: 0,
        totalRealPurchases: 0,
        totalSalesKg: 0,
        totalSalesUnitsWeight: 0,
        totalAdditionalSales: 0,
        totalOverweightSales: 0,
        totalUnremissionedSales: 0,
        totalEmployeeSales: 0,
        totalSales: 0,
        totalReturns: 0,
        totalWaste: 0,
        totalFoodBank: 0,
        totalCalculated: 0,
        totalPhysical: 0,
        totalMissing: 0,
        totalSurplus: 0,
    };

    const missingList: ClosingAuditRankedItem[] = [];
    const surplusList: ClosingAuditRankedItem[] = [];
    const postCutoffEvents: ClosingAuditPostCutoffEvent[] = [];
    const liveByProductId = new Map<string, ClosingAuditRowInput>();

    for (const r of rows) {
        liveByProductId.set(r.productId, r);
        const wasteRow = (Number(r.weighingWaste) || 0) + (Number(r.damageWaste) || 0) + (Number(r.cleaningWaste) || 0);
        const hasActivity =
            Math.abs(r.initialStock) > 0.001 ||
            Math.abs(r.realPurchases) > 0.001 ||
            Math.abs(r.totalSales) > 0.001 ||
            Math.abs(wasteRow) > 0.001 ||
            (r.physicalCount !== null && Math.abs(r.physicalCount) > 0.001);
        if (hasActivity) totals.activeProductsCount += 1;

        totals.totalInitialStock += Number(r.initialStock) || 0;
        totals.totalPurchases += Number(r.purchases) || 0;
        totals.totalPurchaseReturns += Number(r.purchaseReturns) || 0;
        totals.totalRealPurchases += Number(r.realPurchases) || 0;
        totals.totalSalesKg += Number(r.salesKg) || 0;
        totals.totalSalesUnitsWeight += Number(r.weightSalesUnits) || 0;
        totals.totalAdditionalSales += Number(r.additionalSales) || 0;
        totals.totalOverweightSales += Number(r.overweightSales) || 0;
        totals.totalUnremissionedSales += Number(r.unremissionedSales) || 0;
        totals.totalEmployeeSales += Number(r.employeeSales) || 0;
        totals.totalSales += Number(r.totalSales) || 0;
        totals.totalReturns += Number(r.returns) || 0;
        totals.totalWaste += wasteRow;
        totals.totalFoodBank += Number(r.foodBank) || 0;
        totals.totalCalculated += Number(r.calculatedStock) || 0;
        totals.totalPhysical += r.physicalCount !== null ? Number(r.physicalCount) || 0 : 0;
        totals.totalMissing += Number(r.missing) || 0;
        totals.totalSurplus += Number(r.surplus) || 0;

        if ((Number(r.missing) || 0) > 0.01) {
            missingList.push({
                accountingId: String(r.accountingId || 'S/N'),
                productName: r.productName,
                quantityKg: round2(r.missing),
            });
        }
        if ((Number(r.surplus) || 0) > 0.01) {
            surplusList.push({
                accountingId: String(r.accountingId || 'S/N'),
                productName: r.productName,
                quantityKg: round2(r.surplus),
            });
        }

        const addKg = Number(r.additionalSales) || 0;
        const ovwKg = Number(r.overweightSales) || 0;
        if (addKg > 0.01 || ovwKg > 0.01) {
            const parts: string[] = [];
            if (addKg > 0.01) {
                parts.push(r.additionalTooltip?.trim() || `Vta. Adicional: ${fmtNum(addKg)} Kg`);
            }
            if (ovwKg > 0.01) {
                parts.push(r.overweightTooltip?.trim() || `Peso Adic. Envío: ${fmtNum(ovwKg)} Kg`);
            }
            postCutoffEvents.push({
                accountingId: String(r.accountingId || 'S/N'),
                productName: r.productName,
                additionalSalesKg: round2(addKg),
                overweightSalesKg: round2(ovwKg),
                detailText: parts.join(' | '),
            });
        }
    }

    // Round all totals cleanly
    totals.totalInitialStock = round2(totals.totalInitialStock);
    totals.totalPurchases = round2(totals.totalPurchases);
    totals.totalPurchaseReturns = round2(totals.totalPurchaseReturns);
    totals.totalRealPurchases = round2(totals.totalRealPurchases);
    totals.totalSalesKg = round2(totals.totalSalesKg);
    totals.totalSalesUnitsWeight = round2(totals.totalSalesUnitsWeight);
    totals.totalAdditionalSales = round2(totals.totalAdditionalSales);
    totals.totalOverweightSales = round2(totals.totalOverweightSales);
    totals.totalUnremissionedSales = round2(totals.totalUnremissionedSales);
    totals.totalEmployeeSales = round2(totals.totalEmployeeSales);
    totals.totalSales = round2(totals.totalSales);
    totals.totalReturns = round2(totals.totalReturns);
    totals.totalWaste = round2(totals.totalWaste);
    totals.totalFoodBank = round2(totals.totalFoodBank);
    totals.totalCalculated = round2(totals.totalCalculated);
    totals.totalPhysical = round2(totals.totalPhysical);
    totals.totalMissing = round2(totals.totalMissing);
    totals.totalSurplus = round2(totals.totalSurplus);

    missingList.sort((a, b) => b.quantityKg - a.quantityKg);
    surplusList.sort((a, b) => b.quantityKg - a.quantityKg);
    postCutoffEvents.sort(
        (a, b) => b.additionalSalesKg + b.overweightSalesKg - (a.additionalSalesKg + a.overweightSalesKg)
    );

    // Auditoría determinística de variaciones post-cierre (Snapshot vs Live)
    const snapshotItems = Array.isArray(input.snapshotItems) ? input.snapshotItems : [];
    const hasSnapshot = snapshotItems.length > 0;
    const driftItems: ClosingAuditDriftItem[] = [];

    if (hasSnapshot) {
        const seenIds = new Set<string>();
        for (const snap of snapshotItems) {
            if (!snap?.productId) continue;
            seenIds.add(snap.productId);
            const live = liveByProductId.get(snap.productId);
            const snapSalesKg = round2(Number(snap.salesKg ?? 0));
            const snapAddKg = round2(Number(snap.additionalSales ?? 0));
            const snapTotalSales = round2(Number(snap.totalSales ?? 0));

            const liveSalesKg = round2(Number(live?.salesKg ?? 0));
            const liveAddKg = round2(Number(live?.additionalSales ?? 0));
            const liveTotalSales = round2(Number(live?.totalSales ?? 0));

            const deltaSalesKg = round2(liveSalesKg - snapSalesKg);
            const deltaAdditionalKg = round2(liveAddKg - snapAddKg);
            const deltaTotalSalesKg = round2(liveTotalSales - snapTotalSales);

            if (
                Math.abs(deltaSalesKg) > 0.01 ||
                Math.abs(deltaAdditionalKg) > 0.01 ||
                Math.abs(deltaTotalSalesKg) > 0.01
            ) {
                driftItems.push({
                    accountingId: String(live?.accountingId || snap.accountingId || 'S/N'),
                    productName: live?.productName || String(snap.productName || 'Producto'),
                    snapshotSalesKg: snapSalesKg,
                    liveSalesKg,
                    deltaSalesKg,
                    snapshotAdditionalKg: snapAddKg,
                    liveAdditionalKg: liveAddKg,
                    deltaAdditionalKg,
                    snapshotTotalSalesKg: snapTotalSales,
                    liveTotalSalesKg: liveTotalSales,
                    deltaTotalSalesKg,
                });
            }
        }

        for (const r of rows) {
            if (seenIds.has(r.productId)) continue;
            if (Math.abs(r.totalSales) > 0.01) {
                driftItems.push({
                    accountingId: String(r.accountingId || 'S/N'),
                    productName: r.productName,
                    snapshotSalesKg: 0,
                    liveSalesKg: round2(r.salesKg),
                    deltaSalesKg: round2(r.salesKg),
                    snapshotAdditionalKg: 0,
                    liveAdditionalKg: round2(r.additionalSales),
                    deltaAdditionalKg: round2(r.additionalSales),
                    snapshotTotalSalesKg: 0,
                    liveTotalSalesKg: round2(r.totalSales),
                    deltaTotalSalesKg: round2(r.totalSales),
                });
            }
        }

        driftItems.sort((a, b) => Math.abs(b.deltaTotalSalesKg) - Math.abs(a.deltaTotalSalesKg));
    }

    return {
        balanceDate: input.balanceDate,
        isSandbox: Boolean(input.isSandbox),
        closingStatus: input.closingStatus,
        closedAtLabel: input.closedAtLabel ?? null,
        closedByName: input.closedByName ?? null,
        closingNotes: input.closingNotes ?? null,
        totals,
        topMissing: missingList.slice(0, 10),
        topSurplus: surplusList.slice(0, 10),
        postCutoffEvents,
        postClosingDrift: {
            hasSnapshot,
            hasDrift: driftItems.length > 0,
            changedCount: driftItems.length,
            items: driftItems,
        },
    };
}

export function buildFallbackNarrative(payload: ClosingAuditPayload): string {
    const statusLabel =
        payload.closingStatus === 'locked'
            ? 'Cierre Definitivo Sellado'
            : payload.closingStatus === 'partial'
            ? 'Cierre Parcial Guardado'
            : 'Jornada Abierta (Corte Parcial en Vivo)';

    const lines: string[] = [
        `Resumen Ejecutivo — Jornada ${payload.balanceDate} (${statusLabel}).`,
        `Durante la operación se registraron ${fmtNum(payload.totals.totalRealPurchases)} Kg de compra real y ${fmtNum(payload.totals.totalSales)} Kg de venta total (compuestos por ${fmtNum(payload.totals.totalSalesKg)} Kg de venta del día, ${fmtNum(payload.totals.totalSalesUnitsWeight)} Kg de venta por unidad, ${fmtNum(payload.totals.totalAdditionalSales)} Kg de venta adicional post-corte y ${fmtNum(payload.totals.totalOverweightSales)} Kg de peso adicional en envío).`,
        `El balance de masas cierra con ${fmtNum(payload.totals.totalCalculated)} Kg de inventario calculado frente a ${fmtNum(payload.totals.totalPhysical)} Kg en conteo físico, arrojando ${fmtNum(payload.totals.totalMissing)} Kg de faltantes y ${fmtNum(payload.totals.totalSurplus)} Kg de sobrantes, más ${fmtNum(payload.totals.totalWaste)} Kg de mermas y desperdicios.`,
    ];

    if (!payload.postClosingDrift.hasSnapshot) {
        lines.push(
            'Auditoría post-cierre: esta jornada aún no cuenta con un acta de cierre guardada para comparar variaciones posteriores.'
        );
    } else if (!payload.postClosingDrift.hasDrift) {
        lines.push(
            'Auditoría post-cierre: 0 variaciones detectadas. Las ventas congeladas al momento del cierre coinciden 100% con el estado actual del sistema.'
        );
    } else {
        const top3 = payload.postClosingDrift.items
            .slice(0, 3)
            .map(
                (it) =>
                    `#${it.accountingId} ${it.productName} (${it.deltaTotalSalesKg >= 0 ? '+' : ''}${fmtNum(it.deltaTotalSalesKg)} Kg)`
            )
            .join(', ');
        lines.push(
            `Auditoría post-cierre: se detectaron ${payload.postClosingDrift.changedCount} producto(s) con variación posterior al cierre (${top3}). Revisar tabla de auditoría anexa.`
        );
    }

    return lines.join('\n\n');
}

export function buildWhatsAppClosingSummary(payload: ClosingAuditPayload): string {
    const statusText =
        payload.closingStatus === 'locked'
            ? 'Cierre Definitivo'
            : payload.closingStatus === 'partial'
            ? 'Cierre Parcial'
            : 'Corte en Vivo';

    const driftLine = !payload.postClosingDrift.hasSnapshot
        ? 'Auditoría post-cierre: Pendiente de sellar cierre.'
        : !payload.postClosingDrift.hasDrift
        ? 'Auditoría post-cierre: 0 cambios desde el cierre.'
        : `Auditoría post-cierre: ${payload.postClosingDrift.changedCount} producto(s) variaron tras el cierre.`;

    return [
        `Acta de Inventarios FruFresco — ${payload.balanceDate} (${statusText})`,
        `• Venta del día: ${fmtNum(payload.totals.totalSalesKg)} Kg`,
        `• Vta. Adicional (post-corte): ${fmtNum(payload.totals.totalAdditionalSales)} Kg`,
        `• Peso Adic. Envío: ${fmtNum(payload.totals.totalOverweightSales)} Kg`,
        `• Venta Total: ${fmtNum(payload.totals.totalSales)} Kg`,
        `• Compra Real: ${fmtNum(payload.totals.totalRealPurchases)} Kg`,
        `• Conteo Físico vs Calculado: ${fmtNum(payload.totals.totalPhysical)} Kg vs ${fmtNum(payload.totals.totalCalculated)} Kg`,
        `• Faltante: ${fmtNum(payload.totals.totalMissing)} Kg | Sobrante: ${fmtNum(payload.totals.totalSurplus)} Kg`,
        `• ${driftLine}`,
    ].join('\n');
}

export function buildPrintableClosingReportHtml(payload: ClosingAuditPayload, narrative: string): string {
    const statusLabel =
        payload.closingStatus === 'locked'
            ? 'Cierre Definitivo Sellado'
            : payload.closingStatus === 'partial'
            ? 'Cierre Parcial Guardado'
            : 'Corte Parcial en Vivo (Jornada Abierta)';

    const driftBadgeBg = !payload.postClosingDrift.hasSnapshot
        ? '#FEF3C7'
        : payload.postClosingDrift.hasDrift
        ? '#FEE2E2'
        : '#DCFCE7';
    const driftBadgeColor = !payload.postClosingDrift.hasSnapshot
        ? '#92400E'
        : payload.postClosingDrift.hasDrift
        ? '#991B1B'
        : '#166534';
    const driftBadgeText = !payload.postClosingDrift.hasSnapshot
        ? 'JORNADA SIN ACTA SELLADA TODAVÍA'
        : payload.postClosingDrift.hasDrift
        ? `ALERTA: ${payload.postClosingDrift.changedCount} PRODUCTO(S) CAMBIARON DESPUÉS DEL CIERRE`
        : 'CONFORME: 0 VARIACIONES DESDE EL CIERRE';

    const narrativeParagraphs = narrative
        .split(/\n+/)
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => `<p style="margin:0 0 10px 0;line-height:1.55;color:#1E293B;">${escapeHtml(p)}</p>`)
        .join('');

    const postCutoffRowsHtml =
        payload.postCutoffEvents.length === 0
            ? '<tr><td colspan="5" style="padding:8px;text-align:center;color:#64748B;">Sin pedidos adicionales ni sobrepesos registrados en esta jornada.</td></tr>'
            : payload.postCutoffEvents
                  .map(
                      (ev) => `<tr>
                        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">#${escapeHtml(ev.accountingId)}</td>
                        <td style="padding:6px 8px;border:1px solid #CBD5E1;">${escapeHtml(ev.productName)}</td>
                        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(ev.additionalSalesKg)}</td>
                        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(ev.overweightSalesKg)}</td>
                        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-size:11px;color:#475569;">${escapeHtml(ev.detailText)}</td>
                      </tr>`
                  )
                  .join('');

    const driftSectionHtml = !payload.postClosingDrift.hasSnapshot
        ? ''
        : `
          <h2 style="font-size:15px;color:#0F172A;border-bottom:2px solid #E2E8F0;padding-bottom:4px;margin-top:22px;">
            Auditoría de Variaciones Post-Cierre (Snapshot Cierre vs. Sábana Actual)
          </h2>
          ${
              !payload.postClosingDrift.hasDrift
                  ? '<p style="color:#166534;font-weight:700;">Sin diferencias detectadas: los kilos vendidos congelados al cierre coinciden exactamente con el estado actual.</p>'
                  : `<table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:8px;">
                      <thead>
                        <tr style="background:#0F172A;color:#FFFFFF;">
                          <th style="padding:7px 8px;text-align:left;">#ID</th>
                          <th style="padding:7px 8px;text-align:left;">Producto</th>
                          <th style="padding:7px 8px;text-align:right;">Vta. Día Cierre</th>
                          <th style="padding:7px 8px;text-align:right;">Vta. Día Actual</th>
                          <th style="padding:7px 8px;text-align:right;">Vta. Adic. Cierre</th>
                          <th style="padding:7px 8px;text-align:right;">Vta. Adic. Actual</th>
                          <th style="padding:7px 8px;text-align:right;">Variación Total</th>
                        </tr>
                      </thead>
                      <tbody>
                        ${payload.postClosingDrift.items
                            .map(
                                (it) => `<tr>
                                  <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">#${escapeHtml(it.accountingId)}</td>
                                  <td style="padding:6px 8px;border:1px solid #CBD5E1;">${escapeHtml(it.productName)}</td>
                                  <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(it.snapshotSalesKg)}</td>
                                  <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(it.liveSalesKg)}</td>
                                  <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(it.snapshotAdditionalKg)}</td>
                                  <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(it.liveAdditionalKg)}</td>
                                  <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;font-weight:700;color:#991B1B;">${it.deltaTotalSalesKg >= 0 ? '+' : ''}${fmtNum(it.deltaTotalSalesKg)} Kg</td>
                                </tr>`
                            )
                            .join('')}
                      </tbody>
                    </table>`
          }
        `;

    const buildRankRows = (items: ClosingAuditRankedItem[], emptyLabel: string) =>
        items.length === 0
            ? `<tr><td colspan="3" style="padding:8px;text-align:center;color:#64748B;">${escapeHtml(emptyLabel)}</td></tr>`
            : items
                  .map(
                      (it) => `<tr>
                        <td style="padding:5px 8px;border:1px solid #CBD5E1;font-weight:700;">#${escapeHtml(it.accountingId)}</td>
                        <td style="padding:5px 8px;border:1px solid #CBD5E1;">${escapeHtml(it.productName)}</td>
                        <td style="padding:5px 8px;border:1px solid #CBD5E1;text-align:right;font-weight:700;">${fmtNum(it.quantityKg)} Kg</td>
                      </tr>`
                  )
                  .join('');

    return `<!DOCTYPE html>
<html lang="es">
<head>
  <meta charset="UTF-8" />
  <title>Acta de Cierre de Inventarios ${escapeHtml(payload.balanceDate)} - FruFresco</title>
</head>
<body style="font-family:Calibri,Arial,sans-serif;margin:28px;color:#0F172A;background:#FFFFFF;">
  <div style="border-bottom:3px solid #15803D;padding-bottom:10px;margin-bottom:16px;">
    <div style="font-size:12px;font-weight:700;color:#15803D;letter-spacing:0.05em;">INVESTMENTS CORTÉS S.A.S. — FRUFRESCO / onFRU</div>
    <h1 style="margin:4px 0 4px 0;font-size:22px;color:#0F172A;">Acta de Cierre e Informe Ejecutivo de Inventarios</h1>
    <div style="font-size:12px;color:#475569;">
      Fecha de jornada: <strong>${escapeHtml(payload.balanceDate)}</strong> |
      Estado: <strong>${escapeHtml(statusLabel)}</strong>
      ${payload.closedByName ? ` | Responsable: <strong>${escapeHtml(payload.closedByName)}</strong>` : ''}
      ${payload.closedAtLabel ? ` | Hora de cierre: <strong>${escapeHtml(payload.closedAtLabel)}</strong>` : ''}
    </div>
  </div>

  <div style="padding:10px 14px;border-radius:8px;background:${driftBadgeBg};color:${driftBadgeColor};font-weight:800;font-size:13px;margin-bottom:16px;">
    ${escapeHtml(driftBadgeText)}
  </div>

  <h2 style="font-size:15px;color:#0F172A;border-bottom:2px solid #E2E8F0;padding-bottom:4px;">Resumen Ejecutivo</h2>
  <div style="background:#F8FAFC;border:1px solid #E2E8F0;border-radius:8px;padding:12px 14px;margin-bottom:18px;font-size:13px;">
    ${narrativeParagraphs}
  </div>

  <h2 style="font-size:15px;color:#0F172A;border-bottom:2px solid #E2E8F0;padding-bottom:4px;">Cuadro Determinístico de Balance de Masas (Kg)</h2>
  <table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:8px;">
    <thead>
      <tr style="background:#0F172A;color:#FFFFFF;">
        <th style="padding:7px 8px;text-align:left;">Concepto</th>
        <th style="padding:7px 8px;text-align:right;">Total (Kg)</th>
        <th style="padding:7px 8px;text-align:left;">Concepto</th>
        <th style="padding:7px 8px;text-align:right;">Total (Kg)</th>
      </tr>
    </thead>
    <tbody>
      <tr>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">Inventario Inicial</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(payload.totals.totalInitialStock)}</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">Venta del Día (Kg)</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(payload.totals.totalSalesKg)}</td>
      </tr>
      <tr style="background:#F8FAFC;">
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">Compra Real</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(payload.totals.totalRealPurchases)}</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">Vta. Adicional (Post-Corte)</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(payload.totals.totalAdditionalSales)}</td>
      </tr>
      <tr>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">Devoluciones Cliente</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(payload.totals.totalReturns)}</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">Peso Adic. Envío</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(payload.totals.totalOverweightSales)}</td>
      </tr>
      <tr style="background:#F8FAFC;">
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">Mermas y Desperdicios</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(payload.totals.totalWaste)}</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">Venta Total</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;font-weight:800;">${fmtNum(payload.totals.totalSales)}</td>
      </tr>
      <tr>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">Inventario Calculado</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(payload.totals.totalCalculated)}</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;">Conteo Físico Bodega</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;">${fmtNum(payload.totals.totalPhysical)}</td>
      </tr>
      <tr style="background:#F8FAFC;">
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;color:#991B1B;">Total Faltantes</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;font-weight:800;color:#991B1B;">${fmtNum(payload.totals.totalMissing)}</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;font-weight:700;color:#166534;">Total Sobrantes</td>
        <td style="padding:6px 8px;border:1px solid #CBD5E1;text-align:right;font-weight:800;color:#166534;">${fmtNum(payload.totals.totalSurplus)}</td>
      </tr>
    </tbody>
  </table>

  ${driftSectionHtml}

  <h2 style="font-size:15px;color:#0F172A;border-bottom:2px solid #E2E8F0;padding-bottom:4px;margin-top:22px;">
    Detalle de Pedidos Adicionales (Post-Corte) y Peso Adicional en Envío
  </h2>
  <table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:8px;">
    <thead>
      <tr style="background:#0F172A;color:#FFFFFF;">
        <th style="padding:7px 8px;text-align:left;">#ID</th>
        <th style="padding:7px 8px;text-align:left;">Producto</th>
        <th style="padding:7px 8px;text-align:right;">Vta. Adicional (Kg)</th>
        <th style="padding:7px 8px;text-align:right;">Peso Adic. Envío (Kg)</th>
        <th style="padding:7px 8px;text-align:left;">Detalle / Trazabilidad</th>
      </tr>
    </thead>
    <tbody>
      ${postCutoffRowsHtml}
    </tbody>
  </table>

  <h2 style="font-size:15px;color:#0F172A;border-bottom:2px solid #E2E8F0;padding-bottom:4px;margin-top:22px;">
    Top 10 Faltantes y Sobrantes de la Jornada
  </h2>
  <table style="width:100%;border-collapse:collapse;font-size:12px;margin-top:8px;">
    <tr>
      <td style="width:50%;vertical-align:top;padding-right:8px;">
        <div style="font-weight:800;color:#991B1B;margin-bottom:6px;">Principales Faltantes</div>
        <table style="width:100%;border-collapse:collapse;">
          <thead>
            <tr style="background:#991B1B;color:#FFFFFF;">
              <th style="padding:5px 8px;text-align:left;">#ID</th>
              <th style="padding:5px 8px;text-align:left;">Producto</th>
              <th style="padding:5px 8px;text-align:right;">Faltante</th>
            </tr>
          </thead>
          <tbody>${buildRankRows(payload.topMissing, 'Sin faltantes registrados.')}</tbody>
        </table>
      </td>
      <td style="width:50%;vertical-align:top;padding-left:8px;">
        <div style="font-weight:800;color:#166534;margin-bottom:6px;">Principales Sobrantes</div>
        <table style="width:100%;border-collapse:collapse;">
          <thead>
            <tr style="background:#166534;color:#FFFFFF;">
              <th style="padding:5px 8px;text-align:left;">#ID</th>
              <th style="padding:5px 8px;text-align:left;">Producto</th>
              <th style="padding:5px 8px;text-align:right;">Sobrante</th>
            </tr>
          </thead>
          <tbody>${buildRankRows(payload.topSurplus, 'Sin sobrantes registrados.')}</tbody>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}
