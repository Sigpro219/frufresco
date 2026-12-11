import test from 'node:test';
import assert from 'node:assert/strict';
import {
    getCoherentDualUnitMeta,
    sanitizeReplacementOpts,
    resolvePhysicalInstruction,
    formatStructuredSpecification,
} from '../../src/lib/orderUtils';
import { normalizeDemandToKg } from '../../src/lib/procurement/procurementNettingEngine';
import { normalizePickingDisplayQty } from '../../src/lib/ops/operationalCells';

test('Golden Case #2902: incoherent inherited parent dual-unit metadata yields to quantity', () => {
    const opts = {
        'Presentación': 'Unidad 300 gr',
        _original_qty: 20,
        _original_unit: 'Unidad',
        _unit_weight_gr: 300,
        _conversion_factor: 0.3,
        _physical_instruction: '20 Unidades 300 gr',
    };

    const meta = getCoherentDualUnitMeta(1.6, null, opts);
    assert.equal(meta.hasMeta, true);
    assert.equal(meta.coherent, false);
    assert.equal(meta.effectiveDiscreteQty, 5);

    const instr = resolvePhysicalInstruction({ quantity: 1.6, unit: undefined, selected_options: opts });
    assert.equal(instr, '5 Unidades 300 gr');

    const badge = formatStructuredSpecification({ quantity: 1.6, selected_options: opts });
    assert.equal(badge, '5 und de 300 gr');

    const demand = normalizeDemandToKg({
        quantity: 1.6,
        rawUnit: null,
        productUom: 'Kg',
        selectedOptions: opts,
        variantLabel: 'und de 300 gr',
        productWeightKg: 0.3,
    });
    assert.equal(demand.effectiveQty, 1.6);
    assert.equal(demand.unitStr, 'KG');

    const picking = normalizePickingDisplayQty(1.6, undefined, 'Kg', opts, 'und de 300 gr', 0.3);
    assert.equal(picking.kgQty, 1.6);
    assert.equal(picking.unitStr, 'KG');
});

test('Papaya 1 kg requested / 2000 gr unit (1 und = 2 kg) stays coherent', () => {
    const opts = { _original_qty: 1, _original_unit: 'Unidad', _unit_weight_gr: 2000, _conversion_factor: 2 };
    assert.equal(getCoherentDualUnitMeta(1, 'Kg', opts).coherent, true);
    assert.equal(getCoherentDualUnitMeta(2, 'Kg', opts).coherent, true);
});

test('23 und x 160 gr = 3.68 kg stays coherent', () => {
    const opts = { _original_qty: 23, _original_unit: 'Unidad', _unit_weight_gr: 160, _conversion_factor: 0.16 };
    const meta = getCoherentDualUnitMeta(3.68, 'Kg', opts);
    assert.equal(meta.coherent, true);
    assert.equal(meta.effectiveDiscreteQty, 23);
});

test('Master Unidad product (10 und with 250 gr meta) stays coherent in unit domain', () => {
    const opts = { _original_qty: 10, _original_unit: 'Unidad', _unit_weight_gr: 250, _conversion_factor: 0.25 };
    const meta = getCoherentDualUnitMeta(10, 'Unidad', opts);
    assert.equal(meta.coherent, true);
    assert.equal(meta.effectiveDiscreteQty, 10);
});

test('sanitizeReplacementOpts recalculates partial replacement and strips swapped SKU presentation', () => {
    const parentOpts = {
        'Presentación': 'Unidad 300 gr',
        _original_qty: 20,
        _original_unit: 'Unidad',
        _unit_weight_gr: 300,
        _conversion_factor: 0.3,
        _physical_instruction: '20 Unidades 300 gr',
        nota_alistamiento: 'Undx400-500gr',
    };

    const partial = sanitizeReplacementOpts(parentOpts, 1.6, 'Kg', false);
    assert.equal(partial?._original_qty, 5);
    assert.equal(partial?._physical_instruction, '5 Unidades 300 gr');
    assert.equal(partial?.nota_alistamiento, 'Undx400-500gr');

    const swapped = sanitizeReplacementOpts(parentOpts, 3, 'Kg', true, { product_id: 'old', name: 'Mazorca' });
    assert.equal(swapped?._original_qty, undefined);
    assert.equal(swapped?._unit_weight_gr, undefined);
    assert.equal(swapped?.['Presentación'], undefined);
    assert.deepEqual(swapped?._substituted_from, { product_id: 'old', name: 'Mazorca' });
});
