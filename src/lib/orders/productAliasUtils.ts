/**
 * Normalizes keys for `app_settings.ai_product_aliases`.
 * Strips vowel diacritics (áéíóúü -> aeiouu) while preserving `ñ`
 * to prevent semantic collisions (e.g. `piña` vs `pina`, `caña` vs `cana`).
 */
export function normalizeAliasKey(text: string): string {
  if (!text) return '';
  return text
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/[áàäâ]/g, 'a')
    .replace(/[éèëê]/g, 'e')
    .replace(/[íìïî]/g, 'i')
    .replace(/[óòöô]/g, 'o')
    .replace(/[úùüû]/g, 'u');
}

/**
 * Normalizes an existing `ai_product_aliases` dictionary deterministically.
 * Already-normalized keys take precedence over accented duplicates so
 * legacy accented entries (e.g. `"sandía"`) cannot overwrite canonical ones (`"sandia"`).
 */
export function normalizeAliasesMap(
  raw: Record<string, string> | null | undefined
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!raw || typeof raw !== 'object') return result;

  // Pass 1: exact normalized keys win deterministically
  for (const [key, value] of Object.entries(raw)) {
    if (!key || !value) continue;
    const norm = normalizeAliasKey(key);
    if (norm && key === norm) {
      result[norm] = value;
    }
  }

  // Pass 2: fill remaining accented/untrimmed keys without overwriting Pass 1
  for (const [key, value] of Object.entries(raw)) {
    if (!key || !value) continue;
    const norm = normalizeAliasKey(key);
    if (norm && !(norm in result)) {
      result[norm] = value;
    }
  }

  return result;
}
