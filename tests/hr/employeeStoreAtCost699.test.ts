import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { computeAtCostEmployeePrice } from '@/lib/pricingUtils';

test('GC-1 y GC-2: computeAtCostEmployeePrice calcula costo + IVA sin merma ni redondeo a $50', () => {
    // Huevos IVA 0%
    assert.equal(computeAtCostEmployeePrice(13500, 0), 13500);
    assert.equal(computeAtCostEmployeePrice(13520, 0), 13520);
    // Aceite / despensa IVA 19% y 5%
    assert.equal(computeAtCostEmployeePrice(10000, 19), 11900);
    assert.equal(computeAtCostEmployeePrice(10000, 5), 10500);
    // Guardrails de entradas inválidas / <= 0
    assert.equal(computeAtCostEmployeePrice(0, 19), 0);
    assert.equal(computeAtCostEmployeePrice(-500, 19), 0);
    assert.equal(computeAtCostEmployeePrice(Number.NaN, 19), 0);
});

test('GC-3: pricingUtils.ts sincroniza solo filas at_cost en batch separado homogéneo (incluyendo isMidnightCron)', () => {
    const root = process.cwd();
    const src = fs.readFileSync(path.join(root, 'src/lib/pricingUtils.ts'), 'utf8');

    assert.match(src, /export async function resolveServerProductsBaseCosts/);
    assert.match(src, /pmpAtCostUpdates/);
    assert.match(src, /pmpAtCostBatch/);
    assert.match(src, /\.eq\('pricing_strategy', 'at_cost'\)/);
    // manualFixedModels se extrae antes del filtro b2c_autosync_enabled de models
    const manualIdx = src.indexOf('const manualFixedModels =');
    const modelsFilterIdx = src.indexOf('const models = (rawModels');
    assert.ok(manualIdx > 0 && modelsFilterIdx > manualIdx);
});

test('GC-4 y GC-5: employee-sales/route.ts enruta fixed->hr_segundas_sales, at_cost->inventory_movements y bloquea 409 liquidados', () => {
    const root = process.cwd();
    const routeSrc = fs.readFileSync(path.join(root, 'src/app/api/hr/employee-sales/route.ts'), 'utf8');
    const uiSrc = fs.readFileSync(path.join(root, 'src/components/hr/HrInternalStoreTab.tsx'), 'utf8');

    assert.match(routeSrc, /resolveServerProductsBaseCosts/);
    assert.match(routeSrc, /const fixedLines = resolvedLines\.filter\(\(l\) => l\.pricingStrategy === 'fixed'\)/);
    assert.match(routeSrc, /const atCostLines = resolvedLines\.filter\(\(l\) => l\.pricingStrategy === 'at_cost'\)/);
    assert.match(routeSrc, /from\('hr_segundas_sales'\)\s*\.insert\(rowsToInsert\)/);
    assert.match(routeSrc, /from\('inventory_movements'\)\.insert\(movements\)/);
    assert.match(routeSrc, /reference_type:\s*'employee_sale'/);
    assert.match(routeSrc, /status:\s*409/);
    assert.match(routeSrc, /Math\.abs\(Number\(mov\.quantity\) \|\| 0\)/);
    assert.match(uiSrc, /s\.isSettled/);
    assert.match(uiSrc, /s\.source \|\| 'hr_segundas_sales'/);
});
