import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildOfficialExcelExportData,
    ExcelExportFamilySource,
    ExcelExportRowSource,
} from '../../src/lib/inventory/officialExcelExport';

function makeRow(overrides: Partial<ExcelExportRowSource>): ExcelExportRowSource {
    return {
        productId: overrides.productId ?? 'prod-1',
        colA_date: '2026-12-04',
        colB_idProducto: overrides.colB_idProducto ?? 100,
        colC_inventoryGroup: 'Verduras',
        colD_productName: overrides.colD_productName ?? 'Producto',
        colE_initialStock: 0,
        colF_corrections: 0,
        colG_purchases: 0,
        colG2_purchaseReturns: 0,
        colGR_realPurchases: 0,
        colH_salesKg: 0,
        colI_salesUnits: 0,
        colJ_weightSalesUnits: 0,
        colK_shortage: 0,
        colL_unshipped: 0,
        colM_additionalSales: 0,
        colSP_overweightSales: 0,
        colM2_unremissionedSales: 0,
        colN_employeeSales: 0,
        colVT_totalSales: 0,
        colO_returns: 0,
        colO2_returnShortage: 0,
        colP_weighingWaste: 0,
        colQ_damageWaste: 0,
        colR_cleaningWaste: 0,
        colS_calculated: 0,
        colT_physicalCount: null,
        colU_bodegaPost10am: null,
        colV_missing: 0,
        colW_surplus: 0,
        colX_foodBank: 0,
        ...overrides,
    };
}

function makeStandardFamily(row: ExcelExportRowSource): ExcelExportFamilySource {
    return {
        id: row.productId,
        parent: row,
        isParent: false,
        children: [],
        consolidated: row,
    };
}

test('GC-1: Standard product without physical count exports Col V=0 and active W/X/Y formulas with synced .v', () => {
    const arracacha = makeRow({
        productId: 'arracacha',
        colB_idProducto: 55,
        colD_productName: 'Arracacha',
        colE_initialStock: 0.2,
        colS_calculated: 0.2,
        colT_physicalCount: null,
        colV_missing: 0,
        colW_surplus: 0,
    });

    const { rowsForExcel, rowCells } = buildOfficialExcelExportData([makeStandardFamily(arracacha)]);
    assert.equal(rowsForExcel.length, 1);
    assert.equal(rowsForExcel[0]['Tipo Registro'], 'Estándar');
    assert.equal(rowsForExcel[0]['Inventario agregado bodega'], 0);
    assert.equal(rowsForExcel[0]['Inventario en bodega'], 0);
    assert.equal(rowsForExcel[0]['Faltantes'], 0.2);
    assert.equal(rowsForExcel[0]['Sobrantes'], 0);

    assert.deepEqual(rowCells[0].AB, { t: 'n', f: 'AA2+MAX(0,U2-V2)', v: 0 });
    assert.deepEqual(rowCells[0].AC, { t: 'n', f: 'IF(AB2<Z2, Z2-AB2, 0)', v: 0.2 });
    assert.deepEqual(rowCells[0].AD, { t: 'n', f: 'IF(AB2>Z2, AB2-Z2, 0)', v: 0 });
});

test('GC-1b: Standard product with negative U and null count produces surplus in Col Y with synced .v', () => {
    const negRow = makeRow({
        productId: 'neg-1',
        colD_productName: 'Cebolla',
        colH_salesKg: 10,
        colS_calculated: -10,
        colT_physicalCount: null,
    });

    const { rowsForExcel, rowCells } = buildOfficialExcelExportData([makeStandardFamily(negRow)]);
    assert.equal(rowsForExcel[0]['Inventario agregado bodega'], 0);
    assert.equal(rowsForExcel[0]['Faltantes'], 0);
    assert.equal(rowsForExcel[0]['Sobrantes'], 10);
    assert.deepEqual(rowCells[0].AC, { t: 'n', f: 'IF(AB2<Z2, Z2-AB2, 0)', v: 0 });
    assert.deepEqual(rowCells[0].AD, { t: 'n', f: 'IF(AB2>Z2, AB2-Z2, 0)', v: 10 });
});

test('GC-2: Parent consolidated uses V=0 and calculates X/Y while presentation children keep X/Y empty and clean W type', () => {
    const parentBase = makeRow({
        productId: 'zanahoria-base',
        colB_idProducto: 212,
        colD_productName: 'Zanahoria',
        colS_calculated: 93.5,
        colT_physicalCount: null,
    });
    const childFina = makeRow({
        productId: 'zanahoria-fina',
        colB_idProducto: 214,
        colD_productName: 'Zanahoria fina',
        colS_calculated: -15,
        colT_physicalCount: null,
    });
    const childWithCount = makeRow({
        productId: 'zanahoria-picada',
        colB_idProducto: 215,
        colD_productName: 'Zanahoria picada',
        colS_calculated: 5,
        colT_physicalCount: 4,
    });
    const consolidated = makeRow({
        productId: 'zanahoria-base',
        colB_idProducto: 212,
        colD_productName: 'Zanahoria',
        colS_calculated: 83.5,
        colT_physicalCount: 4,
    });

    const family: ExcelExportFamilySource = {
        id: 'zanahoria-base',
        parent: parentBase,
        isParent: true,
        children: [childWithCount, childFina],
        consolidated,
    };

    const { rowsForExcel, rowCells } = buildOfficialExcelExportData([family]);
    assert.equal(rowsForExcel.length, 4);

    // Row 2: Consolidado
    assert.equal(rowsForExcel[0]['Producto'], 'Zanahoria (Consolidado)');
    assert.equal(rowsForExcel[0]['Inventario agregado bodega'], 4);
    assert.deepEqual(rowCells[0].AC, { t: 'n', f: 'IF(AB2<Z2, Z2-AB2, 0)', v: 79.5 });
    assert.deepEqual(rowCells[0].AD, { t: 'n', f: 'IF(AB2>Z2, AB2-Z2, 0)', v: 0 });

    // Row 3: Base / Estándar (sin conteo -> AA='' y AB tipo 's' con v='')
    assert.equal(rowsForExcel[1]['Producto'], '    ↳ Zanahoria (Base / Estándar)');
    assert.equal(rowsForExcel[1]['Inventario agregado bodega'], '');
    assert.deepEqual(rowCells[1].AB, { t: 's', f: 'IF(AND(OR(ISBLANK(AA3), AA3=""), MAX(0,U3-V3)=0), "", N(AA3)+MAX(0,U3-V3))', v: '' });
    assert.deepEqual(rowCells[1].AC, { t: 's', v: '' });
    assert.deepEqual(rowCells[1].AD, { t: 's', v: '' });

    // Row 4: Zanahoria fina (sin conteo, ordenada antes de Zanahoria picada)
    assert.equal(rowsForExcel[2]['Producto'], '    ↳ Zanahoria fina');
    assert.equal(rowsForExcel[2]['Inventario agregado bodega'], '');
    assert.deepEqual(rowCells[2].AB, { t: 's', f: 'IF(AND(OR(ISBLANK(AA4), AA4=""), MAX(0,U4-V4)=0), "", N(AA4)+MAX(0,U4-V4))', v: '' });

    // Row 5: Zanahoria picada (con conteo=4 -> AB tipo 'n' con f='AA5+MAX(0,U5-V5)', v=4)
    assert.equal(rowsForExcel[3]['Producto'], '    ↳ Zanahoria picada');
    assert.equal(rowsForExcel[3]['Inventario agregado bodega'], 4);
    assert.deepEqual(rowCells[3].AB, { t: 'n', f: 'AA5+MAX(0,U5-V5)', v: 4 });
    assert.deepEqual(rowCells[3].AC, { t: 's', v: '' });
    assert.deepEqual(rowCells[3].AD, { t: 's', v: '' });
});

test('GC-3: Strict Spanish alphabetical sorting on parents A-Z and children A-Z overriding accounting_id', () => {
    const zBaby = makeStandardFamily(makeRow({ productId: 'p-1', colB_idProducto: 5, colD_productName: 'Zanahoria baby' }));
    const ajiSabanero = makeStandardFamily(makeRow({ productId: 'p-2', colB_idProducto: 900, colD_productName: 'Ají sabanero' }));
    const ajiCasero = makeStandardFamily(makeRow({ productId: 'p-3', colB_idProducto: 850, colD_productName: 'Ají casero' }));
    const arracacha = makeStandardFamily(makeRow({ productId: 'p-4', colB_idProducto: 300, colD_productName: 'Arracacha' }));
    const zanahoriaParent: ExcelExportFamilySource = {
        id: 'p-5',
        parent: makeRow({ productId: 'p-5', colB_idProducto: 10, colD_productName: 'Zanahoria' }),
        isParent: true,
        children: [
            makeRow({ productId: 'c-3', colB_idProducto: 11, colD_productName: 'Zanahoria picada x libra' }),
            makeRow({ productId: 'c-1', colB_idProducto: 99, colD_productName: 'Zanahoria cero porcionada' }),
            makeRow({ productId: 'c-2', colB_idProducto: 50, colD_productName: 'Zanahoria fina' }),
        ],
        consolidated: makeRow({ productId: 'p-5', colB_idProducto: 10, colD_productName: 'Zanahoria' }),
    };

    const { rowsForExcel } = buildOfficialExcelExportData([
        zBaby,
        ajiSabanero,
        zanahoriaParent,
        arracacha,
        ajiCasero,
    ]);

    assert.deepEqual(
        rowsForExcel.map((r) => r['Producto']),
        [
            'Ají casero',
            'Ají sabanero',
            'Arracacha',
            'Zanahoria (Consolidado)',
            '    ↳ Zanahoria (Base / Estándar)',
            '    ↳ Zanahoria cero porcionada',
            '    ↳ Zanahoria fina',
            '    ↳ Zanahoria picada x libra',
            'Zanahoria baby',
        ]
    );
});

test('Escenario 546 GC-1: #663 Cubeta huevos exports Peso Venta UN = 100, Calculado = -3, Sobrantes = 9', () => {
    const huevos663 = makeRow({
        productId: 'prod-663',
        colB_idProducto: 663,
        colD_productName: 'Cubeta huevos tipo AA x 30 unds.',
        colE_initialStock: 99,
        colI_salesUnits: 100,
        colJ_weightSalesUnits: 100, // 1:1 discrete unit deduction (not 195 kg)
        colN_employeeSales: 1,
        colQ_damageWaste: 1,
        colS_calculated: 99 - 100 - 1 - 1, // -3
        colT_physicalCount: 6,
    });

    const { rowsForExcel, rowCells } = buildOfficialExcelExportData([makeStandardFamily(huevos663)]);
    assert.equal(rowsForExcel[0]['Venta del día (UN)'], 100);
    assert.equal(rowsForExcel[0]['Peso Venta UN'], 100);
    assert.equal(rowsForExcel[0]['Inventario calculado'], -3);
    assert.equal(rowsForExcel[0]['Faltantes'], 0);
    assert.equal(rowsForExcel[0]['Sobrantes'], 9);
    assert.deepEqual(rowCells[0].AC, { t: 'n', f: 'IF(AB2<Z2, Z2-AB2, 0)', v: 0 });
    assert.deepEqual(rowCells[0].AD, { t: 'n', f: 'IF(AB2>Z2, AB2-Z2, 0)', v: 9 });
});

test('Escenario 654 GC-3: Col AB suma AA + MAX(0, U - V) y concilia AC/AD contra AB', () => {
    const aguacate = makeRow({
        productId: 'prod-409',
        colB_idProducto: 409,
        colD_productName: 'Aguacate papelillo',
        colO_returns: 0.76,
        colO2_returnShortage: 0,
        colS_calculated: 102.76,
        colT_physicalCount: 102,
    });
    const { rowsForExcel, rowCells } = buildOfficialExcelExportData([makeStandardFamily(aguacate)]);
    assert.equal(rowsForExcel[0]['Inventario agregado bodega'], 102);
    assert.equal(rowsForExcel[0]['Inventario en bodega'], 102.76);
    assert.equal(rowsForExcel[0]['Faltantes'], 0);
    assert.equal(rowsForExcel[0]['Sobrantes'], 0);
    assert.deepEqual(rowCells[0].AB, { t: 'n', f: 'AA2+MAX(0,U2-V2)', v: 102.76 });
    assert.deepEqual(rowCells[0].AC, { t: 'n', f: 'IF(AB2<Z2, Z2-AB2, 0)', v: 0 });
    assert.deepEqual(rowCells[0].AD, { t: 'n', f: 'IF(AB2>Z2, AB2-Z2, 0)', v: 0 });
});

test('Escenario 600 & 629: Peso Adic. Envío (Col Q) y Vta. No Remis. (Col R) se exportan después de Venta Adicional con fórmula A1:AE actualizada', () => {
    const row = makeRow({
        productId: 'prod-m2',
        colD_productName: 'Plátano maduro',
        colM_additionalSales: 10,
        colSP_overweightSales: 2,
        colM2_unremissionedSales: 5,
        colVT_totalSales: 17,
        colS_calculated: -17,
    });
    const { rowsForExcel, rowCells } = buildOfficialExcelExportData([makeStandardFamily(row)]);
    assert.equal(rowsForExcel[0]['Venta Adicional'], 10);
    assert.equal(rowsForExcel[0]['Peso Adic. Envío'], 2);
    assert.equal(rowsForExcel[0]['Vta. No Remis.'], 5);
    assert.equal(rowCells[0].T.f, 'K2+M2+P2+Q2+R2+S2');
    assert.equal(rowCells[0].Z.f, 'F2+G2+J2-T2+MIN(N2+O2,MAX(0,T2))+U2-V2-W2-X2-Y2-AE2');
});

test('Escenario 601 & 629: Venta Total (Col T) consolida ventas y Col Z (Inventario calculado) resta -T2 en formato A1:AE', () => {
    const row = makeRow({
        productId: 'prod-vt',
        colD_productName: 'Plátano maduro',
        colG_purchases: 50,
        colGR_realPurchases: 50,
        colH_salesKg: 10,
        colJ_weightSalesUnits: 5,
        colM_additionalSales: 4,
        colSP_overweightSales: 2,
        colM2_unremissionedSales: 3,
        colN_employeeSales: 2,
        colVT_totalSales: 26,
        colS_calculated: 24,
    });
    const { rowsForExcel, rowCells } = buildOfficialExcelExportData([makeStandardFamily(row)]);
    assert.equal(rowsForExcel[0]['Venta Total'], 26);
    assert.equal(rowCells[0].T.f, 'K2+M2+P2+Q2+R2+S2');
    assert.equal(rowCells[0].T.v, 26);
    assert.equal(rowCells[0].Z.f, 'F2+G2+J2-T2+MIN(N2+O2,MAX(0,T2))+U2-V2-W2-X2-Y2-AE2');
    assert.equal(rowCells[0].Z.v, 24);
});

test('Escenario 602 & 629: Dev. Compra (Col I) y Compra Real (Col J = H-I) alimentan Inventario calculado (Col Z) en A1:AE', () => {
    const row = makeRow({
        productId: 'prod-gr',
        colD_productName: 'Tomate chonto',
        colG_purchases: 100,
        colG2_purchaseReturns: 15,
        colGR_realPurchases: 85,
        colH_salesKg: 30,
        colVT_totalSales: 30,
        colS_calculated: 55,
    });
    const { rowsForExcel, rowCells } = buildOfficialExcelExportData([makeStandardFamily(row)]);
    assert.equal(rowsForExcel[0]['Dev. Compra (Desc. Fact.)'], 15);
    assert.equal(rowsForExcel[0]['Compra Real'], 85);
    assert.equal(rowCells[0].J.f, 'H2-I2');
    assert.equal(rowCells[0].J.v, 85);
    assert.equal(rowCells[0].Z.f, 'F2+G2+J2-T2+MIN(N2+O2,MAX(0,T2))+U2-V2-W2-X2-Y2-AE2');
    assert.equal(rowCells[0].Z.v, 55);
});
