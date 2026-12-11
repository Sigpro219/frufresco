import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeAliasKey, normalizeAliasesMap } from '../../src/lib/orders/productAliasUtils';

test('normalizeAliasKey strips vowel diacritics and collapses whitespace', () => {
  assert.equal(normalizeAliasKey('  Sandía  '), 'sandia');
  assert.equal(normalizeAliasKey('sandia'), 'sandia');
  assert.equal(normalizeAliasKey('Limón   Tahití'), 'limon tahiti');
  assert.equal(normalizeAliasKey('Güatila'), 'guatila');
});

test('normalizeAliasKey preserves ñ to avoid semantic collisions', () => {
  assert.equal(normalizeAliasKey('Piña Oro Miel'), 'piña oro miel');
  assert.notEqual(normalizeAliasKey('Piña'), normalizeAliasKey('Pina'));
  assert.notEqual(normalizeAliasKey('Caña'), normalizeAliasKey('Cana'));
  assert.equal(normalizeAliasKey('Ñame Espino'), 'ñame espino');
});

test('normalizeAliasesMap gives deterministic precedence to already-normalized keys', () => {
  const patillaId = 'f6ee1058-05cf-42bb-9377-d4d5c27d550e';
  const patillaBabyId = 'b2c37cc5-f9ea-4e8e-882c-5dda6791e67c';

  // Even when the accented key appears AFTER the normalized key, `"sandia"` must win
  const normalized = normalizeAliasesMap({
    sandia: patillaId,
    'sandía': patillaBabyId,
    'Limón': 'limon-id',
  });

  assert.equal(normalized['sandia'], patillaId);
  assert.equal(normalized['sandía'], undefined);
  assert.equal(normalized['limon'], 'limon-id');
});
