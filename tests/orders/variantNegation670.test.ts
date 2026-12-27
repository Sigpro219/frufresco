import assert from 'node:assert/strict';
import test from 'node:test';
import {
    applyRipenessPreferenceGuard,
    dedupeObservationsPreservingNegations,
    extractRipenessDirective,
    extractVariantOptionGroups,
    isMatchNegated,
    matchVariantOption,
    removePositiveMatchSpan,
} from '../../src/lib/orders/variantTextMatcher';
import { resolveProductCharacteristicsBadges } from '../../src/lib/orderUtils';
import { resolveEffectiveSelectedOptions } from '../../src/lib/procurement/nicknameOptions';

test('GC-1: 5 frases reales de Colsubsidio jamás matchean "Verde" cuando está negado', () => {
    const cases = [
        'TOMATE CHONTO INSTITUCIONAL 1000 G GRANDE MADURO, NO VERDE', // #129
        'SELECCIONADA GRANDE 150-160 GRAMOS, MADURA, NO VERDE',        // #725
        'CONSUMO TAJADA, NO SOBREMADURADO, NO VERDE',                  // #985
        'NO VERDE, SOBREMADURADO',                                     // #273
        'URABA, SIN MANCHAS DE NO SER VERDE SE DEVOLVERA EL PRODUCTO', // #218
    ];

    for (const phrase of cases) {
        const res = matchVariantOption(phrase, 'Verde');
        assert.equal(res.matched, false, `No debe matchear "Verde" en: ${phrase}`);
        const directive = extractRipenessDirective(phrase);
        assert.notEqual(directive.positive?.value, 'Verde', `No debe detectar ripeness positivo Verde en: ${phrase}`);
        assert.ok(directive.negatedValues.includes('Verde'), `Debe registrar Verde en negatedValues para: ${phrase}`);
    }
});

test('GC-1b: Variantes adicionales de negación (SIN, NI, NO SEA, EVITAR, CERO, PROHIBIDO)', () => {
    assert.equal(matchVariantOption('sin verde', 'Verde').matched, false);
    assert.equal(matchVariantOption('sin pintón ni verde', 'Verde').matched, false);
    assert.equal(matchVariantOption('sin pintón ni verde', 'Pintón').matched, false);
    assert.equal(matchVariantOption('que no sea verde por favor', 'Verde').matched, false);
    assert.equal(matchVariantOption('evitar verde', 'Verde').matched, false);
    assert.equal(matchVariantOption('nada de verde', 'Verde').matched, false);
    assert.equal(matchVariantOption('cero verde', 'Verde').matched, false);
    assert.equal(matchVariantOption('prohibido verde', 'Verde').matched, false);
    assert.equal(matchVariantOption('no tan verde', 'Verde').matched, false);
    assert.equal(isMatchNegated('NO SOBREMADURADO, VERDE', 18), false, 'Coma delimita cláusula');
});

test('GC-2: dedupeObservationsPreservingNegations preserva múltiples "NO" intactos', () => {
    const out = dedupeObservationsPreservingNegations(
        'NO SOBREMADURADO, NO VERDE',
        'aguacate extra no sobremadurado no verde'
    );
    const noMatches = out.match(/\bno\b/gi) || [];
    assert.equal(noMatches.length, 2, `Deben permanecer ambos "NO" en: ${out}`);
    assert.ok(/NO VERDE/i.test(out), `Debe preservar "NO VERDE" en: ${out}`);
    assert.ok(/aguacate/i.test(out));
    assert.ok(/extra/i.test(out));
});

test('GC-3: Protección de preferred_options de Colsubsidio Catering sin perder Tamaño: Grande', () => {
    const cateringPref = { Tamaño: 'Grande', Maduración: 'Pintón' };
    const guarded = applyRipenessPreferenceGuard({
        selectedOptions: {},
        searchText: 'TOMATE CHONTO INSTITUCIONAL 1000 G GRANDE MADURO, NO VERDE',
        preferredOptions: cateringPref,
    });
    assert.equal(guarded.Maduración, 'Maduro');

    const effective = resolveEffectiveSelectedOptions(guarded, {
        preferred_options: cateringPref,
    });
    assert.equal(effective.Maduración, 'Maduro');
    assert.equal(effective.Tamaño, 'Grande');

    // Negación directa de la preferencia del cliente ("NO VERDE" cuando preferred_options.Maduración === "Verde")
    const guardedNeg = applyRipenessPreferenceGuard({
        selectedOptions: {},
        searchText: 'NO VERDE',
        preferredOptions: { Tamaño: 'Grande', Maduración: 'Verde' },
    });
    const effectiveNeg = resolveEffectiveSelectedOptions(guardedNeg, {
        preferred_options: { Tamaño: 'Grande', Maduración: 'Verde' },
    });
    assert.equal(effectiveNeg.Maduración, 'Maduro');
    assert.equal(effectiveNeg.Tamaño, 'Grande');

    // Lápida _preferred_applied: true jamás se sobrescribe
    const tombstone = applyRipenessPreferenceGuard({
        selectedOptions: { _preferred_applied: true, Maduración: '' },
        searchText: 'MADURO, NO VERDE',
        preferredOptions: cateringPref,
    });
    assert.equal(tombstone.Maduración, '');
});

test('GC-4: Matches positivos reales, compuestos y span removal selectivo', () => {
    assert.equal(matchVariantOption('Verde - Kg', 'Verde').matched, true);
    assert.equal(matchVariantOption('Tomate verde para ensalada', 'Verde - Kg').matched, true);
    assert.equal(matchVariantOption('NO VERDE', 'Verde - Kg').matched, false);
    assert.equal(matchVariantOption('NO PINTÓN, VERDE', 'Verde').matched, true);
    assert.equal(matchVariantOption('Tomate grande pintón', 'Pintón').matched, true);
    assert.equal(matchVariantOption('Tomate grande pintón', 'Grande').matched, true);
    assert.equal(matchVariantOption('Plátano listo para tajar', 'Listo para tajar').matched, true);
    assert.equal(matchVariantOption('Libra 500g', 'Libra 500g|500').matched, true);
    // "Unidad 150 gr" no debe hacer falso positivo contra "150-160 gramos"
    assert.equal(matchVariantOption('SELECCIONADA GRANDE 150-160 GRAMOS', 'Unidad 150 gr').matched, false);

    // Remover solo span positivo preservando ocurrencia negada
    const mixed = 'NO VERDE, preferible verde';
    const pos = matchVariantOption(mixed, 'Verde');
    assert.equal(pos.matched, true);
    const cleaned = removePositiveMatchSpan(mixed, pos.matchStart, pos.matchEnd);
    assert.ok(cleaned.includes('NO VERDE'), `Debe preservar NO VERDE, obtuvo: ${cleaned}`);

    // Fallback a options_config cuando variants está vacío
    const groups = extractVariantOptionGroups({
        variants: [],
        options_config: [
            { name: 'Maduración', values: ['Pintón', 'Verde'] },
            { name: 'Tamaño', values: ['Grande'] },
        ],
    });
    assert.equal(groups.length, 2);
    assert.deepEqual(groups[0], { name: 'Maduración', options: ['Pintón', 'Verde'] });
});

test('GC-5: resolveProductCharacteristicsBadges nunca emite badge Verde ante "NO VERDE"', () => {
    const badges1 = resolveProductCharacteristicsBadges({
        variant_label: 'NO VERDE, MADURO',
        product_name: 'Tomate chonto',
        selected_options: {},
    });
    assert.equal(badges1.some(b => b.type === 'ripeness' && b.text === 'Verde'), false);

    const badges2 = resolveProductCharacteristicsBadges({
        variant_label: 'CONSUMO TAJADA, NO SOBREMADURADO, NO VERDE',
        product_name: 'Aguacate institucional',
        selected_options: {},
    });
    assert.equal(badges2.some(b => b.type === 'ripeness' && b.text === 'Verde'), false);

    const badges3 = resolveProductCharacteristicsBadges({
        variant_label: 'NO VERDE',
        product_name: 'Tomate chonto',
        selected_options: { Maduración: 'Maduro' },
    });
    assert.equal(badges3.some(b => b.type === 'ripeness'), false);

    const badgesPos = resolveProductCharacteristicsBadges({
        variant_label: 'Verde - Kg',
        product_name: 'Tomate chonto',
        selected_options: {},
    });
    assert.equal(badgesPos.some(b => b.type === 'ripeness' && b.text === 'Verde'), true);
});
