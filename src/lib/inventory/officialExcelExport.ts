export interface ExcelExportRowSource {
    productId: string;
    colA_date: string;
    colB_idProducto: number | string;
    colC_inventoryGroup: string;
    colD_productName: string;
    colE_initialStock: number;
    colF_corrections: number;
    colG_purchases: number;
    colG2_purchaseReturns: number;
    colGR_realPurchases: number;
    colH_salesKg: number;
    colI_salesUnits: number;
    colJ_weightSalesUnits: number;
    colK_shortage: number;
    colL_unshipped: number;
    colM_additionalSales: number;
    colSP_overweightSales?: number;
    colM2_unremissionedSales: number;
    colN_employeeSales: number;
    colVT_totalSales: number;
    colO_returns: number;
    colO2_returnShortage: number;
    colP_weighingWaste: number;
    colQ_damageWaste: number;
    colR_cleaningWaste: number;
    colS_calculated: number;
    colT_physicalCount: number | null;
    colU_bodegaPost10am: number | null;
    colV_missing: number;
    colW_surplus: number;
    colX_foodBank: number;
}

export interface ExcelExportFamilySource {
    id: string;
    parent: ExcelExportRowSource;
    isParent: boolean;
    children: ExcelExportRowSource[];
    consolidated: ExcelExportRowSource;
}

export interface ExcelNumericCell {
    t: 'n';
    f?: string;
    v: number;
}

export interface ExcelStringCell {
    t: 's';
    f?: string;
    v: string;
}

export type ExcelFormulaCell = ExcelNumericCell | ExcelStringCell;

export interface OfficialExcelRowData {
    'Fecha inventario': string;
    'idProducto': number | string;
    'Lista de Inventario': string;
    'Tipo Registro': 'Familia' | 'Estándar' | '↳ Presentación';
    'Producto': string;
    'Inventario inicial': number;
    'Corrección de inventario': number;
    'Compra del día': number;
    'Dev. Compra (Desc. Fact.)': number;
    'Compra Real': number;
    'Venta del día (KG)': number;
    'Venta del día (UN)': number;
    'Peso Venta UN': number;
    'Producto escaso': number;
    'Producto sin enviar': number;
    'Venta Adicional': number;
    'Peso Adic. Envío': number;
    'Vta. No Remis.': number;
    'Venta adicional empleado': number;
    'Venta Total': number;
    'Devoluciones': number;
    'Faltante de devoluciones': number;
    'Pesada': number;
    'Desperdicio': number;
    'Basura': number;
    'Inventario calculado': number;
    'Inventario agregado bodega': number | '';
    'Inventario en bodega': number | '';
    'Faltantes': number | '';
    'Sobrantes': number | '';
    'Banco de alimentos': number;
}

export interface OfficialExcelRowCells {
    J: ExcelNumericCell;
    T: ExcelNumericCell;
    Z: ExcelNumericCell;
    AB: ExcelFormulaCell;
    AC: ExcelFormulaCell;
    AD: ExcelFormulaCell;
}

function compareRowsAlphabeticalEs(a: ExcelExportRowSource, b: ExcelExportRowSource): number {
    const nameCmp = (a.colD_productName || '').localeCompare(b.colD_productName || '', 'es', {
        sensitivity: 'base',
    });
    if (nameCmp !== 0) return nameCmp;

    const idCmp = String(a.colB_idProducto ?? '').localeCompare(String(b.colB_idProducto ?? ''), 'es', {
        numeric: true,
        sensitivity: 'base',
    });
    if (idCmp !== 0) return idCmp;

    return (a.productId || '').localeCompare(b.productId || '');
}

export function sortFamiliesForOfficialExcel<T extends ExcelExportFamilySource>(families: T[]): T[] {
    return [...families]
        .sort((a, b) => compareRowsAlphabeticalEs(a.parent, b.parent))
        .map((f) => ({
            ...f,
            children: f.isParent ? [...f.children].sort(compareRowsAlphabeticalEs) : f.children,
        }));
}

function round2(value: number): number {
    return Number((Number(value) || 0).toFixed(2));
}

function buildBaseRowPayload(
    metaSource: ExcelExportRowSource,
    metricSource: ExcelExportRowSource,
    tipoRegistro: 'Familia' | 'Estándar' | '↳ Presentación',
    productLabel: string
): OfficialExcelRowData {
    const isPresentation = tipoRegistro === '↳ Presentación';
    const rawKL = (metricSource.colK_shortage || 0) + (metricSource.colL_unshipped || 0);
    const effectiveKL = Math.min(rawKL, Math.max(0, metricSource.colVT_totalSales || 0));
    const calcU = isPresentation
        ? round2(metricSource.colS_calculated - rawKL + effectiveKL)
        : round2(metricSource.colS_calculated);
    const hasCount = metricSource.colT_physicalCount !== null;
    const effectiveV = hasCount ? round2(metricSource.colT_physicalCount as number) : 0;
    const netReturns = round2(Math.max(0, (metricSource.colO_returns || 0) - (metricSource.colO2_returnShortage || 0)));
    const effectiveW = round2(effectiveV + netReturns);

    let colV: number | '' = effectiveV;
    let colW: number | '' = effectiveW;
    let colX: number | '' = '';
    let colY: number | '' = '';

    if (isPresentation) {
        if (!hasCount) {
            colV = '';
            colW = netReturns > 0 ? netReturns : '';
        }
    } else {
        colX = effectiveW < calcU ? round2(calcU - effectiveW) : 0;
        colY = effectiveW > calcU ? round2(effectiveW - calcU) : 0;
    }

    return {
        'Fecha inventario': metaSource.colA_date,
        'idProducto': metaSource.colB_idProducto,
        'Lista de Inventario': metaSource.colC_inventoryGroup,
        'Tipo Registro': tipoRegistro,
        'Producto': productLabel,
        'Inventario inicial': round2(metricSource.colE_initialStock),
        'Corrección de inventario': round2(metricSource.colF_corrections),
        'Compra del día': round2(metricSource.colG_purchases),
        'Dev. Compra (Desc. Fact.)': round2(metricSource.colG2_purchaseReturns),
        'Compra Real': round2(metricSource.colGR_realPurchases),
        'Venta del día (KG)': round2(metricSource.colH_salesKg),
        'Venta del día (UN)': metricSource.colI_salesUnits > 0 ? Number(metricSource.colI_salesUnits.toFixed(0)) : 0,
        'Peso Venta UN': round2(metricSource.colJ_weightSalesUnits),
        'Producto escaso': round2(metricSource.colK_shortage),
        'Producto sin enviar': round2(metricSource.colL_unshipped),
        'Venta Adicional': round2(metricSource.colM_additionalSales),
        'Peso Adic. Envío': round2(metricSource.colSP_overweightSales || 0),
        'Vta. No Remis.': round2(metricSource.colM2_unremissionedSales),
        'Venta adicional empleado': round2(metricSource.colN_employeeSales),
        'Venta Total': round2(metricSource.colVT_totalSales),
        'Devoluciones': round2(metricSource.colO_returns),
        'Faltante de devoluciones': round2(metricSource.colO2_returnShortage),
        'Pesada': round2(metricSource.colP_weighingWaste),
        'Desperdicio': round2(metricSource.colQ_damageWaste),
        'Basura': round2(metricSource.colR_cleaningWaste),
        'Inventario calculado': calcU,
        'Inventario agregado bodega': colV,
        'Inventario en bodega': colW,
        'Faltantes': colX,
        'Sobrantes': colY,
        'Banco de alimentos': round2(metricSource.colX_foodBank),
    };
}

export function buildOfficialExcelExportData(families: ExcelExportFamilySource[]): {
    rowsForExcel: OfficialExcelRowData[];
    rowCells: OfficialExcelRowCells[];
} {
    const sortedFamilies = sortFamiliesForOfficialExcel(families);
    const rowsForExcel: OfficialExcelRowData[] = [];

    for (const f of sortedFamilies) {
        const p = f.parent;
        const rowObj = f.consolidated;

        rowsForExcel.push(
            buildBaseRowPayload(
                p,
                rowObj,
                f.isParent ? 'Familia' : 'Estándar',
                f.isParent ? `${p.colD_productName} (Consolidado)` : p.colD_productName
            )
        );

        if (f.isParent) {
            const presentationRows = [
                { row: p, label: `    ↳ ${p.colD_productName} (Base / Estándar)` },
                ...f.children.map((ch) => ({ row: ch, label: `    ↳ ${ch.colD_productName}` })),
            ];
            for (const { row: ch, label } of presentationRows) {
                rowsForExcel.push(buildBaseRowPayload(ch, ch, '↳ Presentación', label));
            }
        }
    }

    const rowCells: OfficialExcelRowCells[] = rowsForExcel.map((row, i) => {
        const rNum = i + 2;
        const cellJ: ExcelNumericCell = {
            t: 'n',
            f: `H${rNum}-I${rNum}`,
            v: row['Compra Real'],
        };
        const vtFormula = `K${rNum}+M${rNum}+P${rNum}+Q${rNum}+R${rNum}+S${rNum}`;
        const cellT: ExcelNumericCell = {
            t: 'n',
            f: vtFormula,
            v: row['Venta Total'],
        };
        const calcFormula = `F${rNum}+G${rNum}+J${rNum}-T${rNum}+MIN(N${rNum}+O${rNum},MAX(0,T${rNum}))+U${rNum}-V${rNum}-W${rNum}-X${rNum}-Y${rNum}-AE${rNum}`;
        const cellZ: ExcelNumericCell = {
            t: 'n',
            f: calcFormula,
            v: row['Inventario calculado'],
        };

        const isPresentationRow = row['Tipo Registro'] === '↳ Presentación';
        const aaVal = row['Inventario agregado bodega'];

        const abVal = row['Inventario en bodega'];

        if (isPresentationRow) {
            const cellAB: ExcelFormulaCell =
                aaVal === ''
                    ? typeof abVal === 'number'
                        ? {
                              t: 'n',
                              f: `N(AA${rNum})+MAX(0,U${rNum}-V${rNum})`,
                              v: abVal,
                          }
                        : {
                              t: 's',
                              f: `IF(AND(OR(ISBLANK(AA${rNum}), AA${rNum}=""), MAX(0,U${rNum}-V${rNum})=0), "", N(AA${rNum})+MAX(0,U${rNum}-V${rNum}))`,
                              v: '',
                          }
                    : {
                          t: 'n',
                          f: `AA${rNum}+MAX(0,U${rNum}-V${rNum})`,
                          v: typeof abVal === 'number' ? abVal : aaVal,
                      };
            return {
                J: cellJ,
                T: cellT,
                Z: cellZ,
                AB: cellAB,
                AC: { t: 's', v: '' },
                AD: { t: 's', v: '' },
            };
        }

        const effectiveAB = typeof abVal === 'number' ? abVal : (typeof aaVal === 'number' ? aaVal : 0);
        const cachedMissing = typeof row['Faltantes'] === 'number' ? row['Faltantes'] : 0;
        const cachedSurplus = typeof row['Sobrantes'] === 'number' ? row['Sobrantes'] : 0;

        return {
            J: cellJ,
            T: cellT,
            Z: cellZ,
            AB: {
                t: 'n',
                f: `AA${rNum}+MAX(0,U${rNum}-V${rNum})`,
                v: effectiveAB,
            },
            AC: {
                t: 'n',
                f: `IF(AB${rNum}<Z${rNum}, Z${rNum}-AB${rNum}, 0)`,
                v: cachedMissing,
            },
            AD: {
                t: 'n',
                f: `IF(AB${rNum}>Z${rNum}, AB${rNum}-Z${rNum}, 0)`,
                v: cachedSurplus,
            },
        };
    });

    return { rowsForExcel, rowCells };
}
