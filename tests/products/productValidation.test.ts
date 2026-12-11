import test from 'node:test';
import assert from 'node:assert/strict';
import {
    extractPackagingWeightKg,
    isPackagedOrLiquidProduct,
    validateProductCatalogRules,
} from '../../src/lib/products/productValidation';

test('Vino tinto x 750 ml triggers Anti-Kg warning and extracts 0.75 kg', () => {
    assert.equal(isPackagedOrLiquidProduct('Vino tinto reserva x 750 ml', 'DE'), true);
    assert.equal(extractPackagingWeightKg('Vino tinto reserva x 750 ml'), 0.75);

    const res = validateProductCatalogRules({
        name: 'Vino tinto reserva x 750 ml',
        category: 'DE',
        unit_of_measure: 'Kg',
        weight_kg: 1.0,
        is_active: true,
        buying_team: 'ALISTAMIENTO ABARROTES Y FRUTOS SECOS',
        purchase_sublist: 'DESPENSA',
    });
    assert.equal(res.blockingErrors.length, 0);
    assert.equal(res.warnings.length, 1);
    assert.equal(res.suggestedUnit, 'Unidad');
    assert.equal(res.suggestedWeightKg, 0.75);
});

test('Naranja de Jugo (FR) and Arroz blanco (DE) in Kg have zero false positives', () => {
    assert.equal(isPackagedOrLiquidProduct('Naranja de Jugo', 'FR'), false);
    assert.equal(isPackagedOrLiquidProduct('Arroz blanco', 'DE'), false);

    const res1 = validateProductCatalogRules({
        name: 'Naranja de Jugo',
        category: 'FR',
        unit_of_measure: 'Kg',
        weight_kg: 1.0,
        is_active: true,
        buying_team: 'ALISTAMIENTO FRUTAS DE ALTA DEMANDA',
        purchase_sublist: 'FRUTA SELECCIONADA',
    });
    assert.equal(res1.blockingErrors.length, 0);
    assert.equal(res1.warnings.length, 0);
});

test('Albahaca x 100 gr with 0.1 kg is valid, while Leche 1L with 0.1 kg warns', () => {
    const herb = validateProductCatalogRules({
        name: 'Albahaca x 100 gr',
        category: 'HO',
        unit_of_measure: 'Unidad',
        weight_kg: 0.1,
        is_active: true,
        buying_team: 'ALISTAMIENTO HORTALIZAS',
        purchase_sublist: 'HORTALIZA SELECCIONADA',
    });
    assert.equal(herb.blockingErrors.length, 0);
    assert.equal(herb.warnings.length, 0);

    const milk = validateProductCatalogRules({
        name: 'Colanta leche entera x litro',
        category: 'LA',
        unit_of_measure: 'Unidad',
        weight_kg: 0.1,
        is_active: true,
        buying_team: 'ALISTAMIENTO LACTEOS Y REFRIGERADOS',
        purchase_sublist: 'DESPENSA',
    });
    assert.equal(milk.blockingErrors.length, 0);
    assert.equal(milk.warnings.length, 1);
});

test('Active product without buying_team or purchase_sublist is blocked; inactive is allowed', () => {
    const activeMissing = validateProductCatalogRules({
        name: 'Bok Choy',
        category: 'VE',
        unit_of_measure: 'Kg',
        weight_kg: 1.0,
        is_active: true,
        buying_team: '',
        purchase_sublist: 'HORTALIZA SELECCIONADA',
    });
    assert.equal(activeMissing.blockingErrors.length, 1);

    const inactiveMissing = validateProductCatalogRules({
        name: 'Bok Choy',
        category: 'VE',
        unit_of_measure: 'Kg',
        weight_kg: 1.0,
        is_active: false,
        buying_team: '',
        purchase_sublist: '',
    });
    assert.equal(inactiveMissing.blockingErrors.length, 0);
});
