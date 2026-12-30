import test from 'node:test';
import assert from 'node:assert/strict';
import {
    buildClientGpsSuggestionQueries,
    isHighwayOrRuralAddress,
    isHighPrecisionGeocodeType,
    normalizeColombianGeocodeQuery,
    resolveGpsSuggestStrategy,
} from '../../src/lib/transport/gpsSuggest';

test('normalizeColombianGeocodeQuery preserves external highway addresses without forcing Bogotá', () => {
    const q = normalizeColombianGeocodeQuery('KM 105 VIA MELGAR - GIRARDOT');
    assert.match(q, /Colombia$/i);
    assert.doesNotMatch(q, /Bogot[aá]/i);
});

test('normalizeColombianGeocodeQuery expands Carrera abbreviation and appends Bogotá, Colombia', () => {
    const q = normalizeColombianGeocodeQuery('CRA 69 No. 17A-85');
    assert.equal(q, 'Carrera 69 No. 17A-85, Bogotá, Colombia');
});

test('normalizeColombianGeocodeQuery formats space-separated urban street numbers with #', () => {
    const q = normalizeColombianGeocodeQuery('CLL 44 54 1');
    assert.equal(q, 'Calle 44 # 54-1, Bogotá, Colombia');
});

test('buildClientGpsSuggestionQueries prioritizes branch + address for POIs like Piscilago without Bogotá', () => {
    const { geocodeQueries, placesQueries } = buildClientGpsSuggestionQueries(
        'CAJA DE COMPENSACION FAMILIAR COLSUBSIDIO - PISCILAGO',
        'KM 105 VIA MELGAR - GIRARDOT'
    );
    assert.ok(geocodeQueries.length >= 1);
    assert.ok(geocodeQueries.every((q) => !/Bogot[aá]/i.test(q)));
    assert.equal(placesQueries[0], 'PISCILAGO KM 105 VIA MELGAR - GIRARDOT, Colombia');
    assert.equal(placesQueries[1], 'PISCILAGO, Colombia');
    assert.ok(placesQueries.every((q) => !/Bogot[aá]/i.test(q)));
});

test('GC-1: isHighwayOrRuralAddress and resolveGpsSuggestStrategy choose places_first for highway/rural addresses', () => {
    assert.equal(isHighwayOrRuralAddress('KM 105 VIA MELGAR - GIRARDOT'), true);
    assert.equal(isHighwayOrRuralAddress(''), true);
    assert.equal(isHighwayOrRuralAddress('CR 20 164 A 05'), false);

    assert.equal(
        resolveGpsSuggestStrategy(
            'CAJA DE COMPENSACION FAMILIAR COLSUBSIDIO - PISCILAGO',
            'KM 105 VIA MELGAR - GIRARDOT'
        ),
        'places_first'
    );
    assert.equal(resolveGpsSuggestStrategy('CREPES Y WAFFLES', 'CR 20 164 A 05'), 'geocode_first');
    assert.equal(resolveGpsSuggestStrategy('', 'KM 105 VIA MELGAR - GIRARDOT'), 'geocode_first');
});

test('GC-2: isHighPrecisionGeocodeType accepts only ROOFTOP and RANGE_INTERPOLATED', () => {
    assert.equal(isHighPrecisionGeocodeType('ROOFTOP'), true);
    assert.equal(isHighPrecisionGeocodeType('RANGE_INTERPOLATED'), true);
    assert.equal(isHighPrecisionGeocodeType('GEOMETRIC_CENTER'), false);
    assert.equal(isHighPrecisionGeocodeType('APPROXIMATE'), false);
    assert.equal(isHighPrecisionGeocodeType(null), false);
    assert.equal(isHighPrecisionGeocodeType(undefined), false);
});
