export interface VariantOptionMatchResult {
    matched: boolean;
    matchedTextInSearch: string | null;
    matchStart: number;
    matchEnd: number;
}

export type CanonicalRipeness = 'Listo para tajar' | 'Maduro' | 'Pintón' | 'Verde' | 'Biche';

export interface RipenessPositiveMatch {
    value: CanonicalRipeness;
    matchedText: string;
    matchStart: number;
    matchEnd: number;
}

export interface RipenessDirectiveResult {
    positive: RipenessPositiveMatch | null;
    negatedValues: CanonicalRipeness[];
}

const CLAUSE_BREAK_CHARS = new Set([',', ';', '.', ':', '\n', '\r', '(', ')', '[', ']', '/', '–', '—']);
const UNIT_NOISE_TOKENS = new Set(['kg', 'kgs', 'kilo', 'kilos', 'lb', 'lbs', 'libra', 'libras', 'und', 'unds', 'unidad', 'unidades', 'gr', 'grs', 'g', 'gramo', 'gramos']);

const SINGLE_NEGATORS = new Set([
    'no',
    'ni',
    'sin',
    'cero',
    'evitar',
    'evita',
    'evite',
    'prohibido',
    'prohibida',
    'excluye',
    'excluir',
]);

const TWO_TOKEN_NEGATORS = new Set([
    'nada de',
    'no sea',
    'no ser',
    'no este',
    'no tan',
    'no muy',
    'no estar',
    'sin ser',
    'no quiero',
    'no enviar',
    'no mandar',
    'no incluir',
    'no debe',
    'no deben',
]);

const THREE_TOKEN_NEGATORS = new Set([
    'de no ser',
    'que no sea',
    'sin nada de',
]);

function stripAccentsLower(input: string): string {
    return String(input || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

export function normalizeSpanishToken(word: string): string {
    return stripAccentsLower(word).replace(/[^a-z0-9]/g, '').trim();
}

export function getSpanishStem(word: string): string {
    const norm = normalizeSpanishToken(word);
    if (norm.length <= 2) return norm;
    if (norm.endsWith('as') || norm.endsWith('os') || norm.endsWith('es')) {
        return norm.slice(0, -2);
    }
    if (norm.endsWith('a') || norm.endsWith('o') || norm.endsWith('e')) {
        return norm.slice(0, -1);
    }
    return norm;
}

interface TextToken {
    raw: string;
    norm: string;
    stem: string;
    start: number;
    end: number;
}

function tokenizeWithSpans(text: string): TextToken[] {
    const tokens: TextToken[] = [];
    const rx = /[a-zA-Z0-9\u00C0-\u017F]+/g;
    let m: RegExpExecArray | null;
    while ((m = rx.exec(text)) !== null) {
        const raw = m[0];
        const norm = normalizeSpanishToken(raw);
        if (!norm) continue;
        tokens.push({
            raw,
            norm,
            stem: getSpanishStem(raw),
            start: m.index,
            end: m.index + raw.length,
        });
    }
    return tokens;
}

function getClausePrefixBefore(text: string, matchStart: number): string {
    let i = Math.min(Math.max(0, matchStart), text.length) - 1;
    while (i >= 0) {
        const ch = text[i];
        if (CLAUSE_BREAK_CHARS.has(ch)) {
            return text.slice(i + 1, matchStart);
        }
        // Treat spaced hyphen " - " as a clause break without breaking compound words like "150-160"
        if (ch === '-' && i > 0 && i + 1 < text.length && /\s/.test(text[i - 1]) && /\s/.test(text[i + 1])) {
            return text.slice(i + 1, matchStart);
        }
        i--;
    }
    return text.slice(0, matchStart);
}

/**
 * Returns true if the token starting at `matchStart` is negated by an explicit Spanish
 * negation within the last 1-3 tokens of the same clause (no intervening clause break).
 */
export function isMatchNegated(text: string, matchStart: number): boolean {
    if (!text || matchStart <= 0) return false;
    const prefix = getClausePrefixBefore(text, matchStart);
    const prevTokens = tokenizeWithSpans(prefix).slice(-3);
    if (prevTokens.length === 0) return false;

    const last1 = prevTokens[prevTokens.length - 1].norm;
    if (SINGLE_NEGATORS.has(last1)) return true;

    if (prevTokens.length >= 2) {
        const p2 = prevTokens[prevTokens.length - 2].norm;
        if (SINGLE_NEGATORS.has(p2)) return true;
        if (TWO_TOKEN_NEGATORS.has(`${p2} ${last1}`)) return true;
    }

    if (prevTokens.length >= 3) {
        const p3 = prevTokens[prevTokens.length - 3].norm;
        const p2 = prevTokens[prevTokens.length - 2].norm;
        if (THREE_TOKEN_NEGATORS.has(`${p3} ${p2} ${last1}`)) return true;
        if (SINGLE_NEGATORS.has(p3) && (p2 === 'tan' || p2 === 'muy' || p2 === 'esta' || p2 === 'este' || p2 === 'estar' || p2 === 'ser' || p2 === 'sea')) {
            return true;
        }
    }

    return false;
}

/**
 * Extracts meaningful target stems from an option value, stripping unit suffixes after `|`
 * and pure billing/unit tokens in composite labels (e.g., `"Verde - Kg"` -> `["verd"]`).
 */
function extractOptionTargetTokens(optionValue: string): TextToken[] {
    const rawDisplay = String(optionValue || '').split('|')[0].trim();
    if (!rawDisplay) return [];
    // Split composite labels separated by " - " (e.g., "Verde - Kg") and drop pure unit segments
    if (/\s[-–—]\s/.test(rawDisplay)) {
        const parts = rawDisplay.split(/\s[-–—]\s/).map(p => p.trim()).filter(Boolean);
        const nonUnitParts = parts.filter(p => {
            const pTokens = tokenizeWithSpans(p);
            return pTokens.length > 0 && !pTokens.every(t => UNIT_NOISE_TOKENS.has(t.norm));
        });
        if (nonUnitParts.length > 0) {
            return tokenizeWithSpans(nonUnitParts.join(' '));
        }
    }
    return tokenizeWithSpans(rawDisplay);
}

/**
 * Normalizes a product's variant option groups from `product.variants` with fallback to
 * `product.options_config` when `variants` is missing or empty.
 */
export function extractVariantOptionGroups(product: any): Array<{ name: string; options: string[] }> {
    if (!product) return [];
    if (Array.isArray(product.variants) && product.variants.length > 0) {
        const isOldFormat = product.variants.some((v: any) => v?.name && Array.isArray(v?.options));
        if (isOldFormat) {
            return product.variants
                .filter((v: any) => v?.name && Array.isArray(v?.options))
                .map((v: any) => ({ name: String(v.name), options: v.options.map((o: any) => String(o)) }));
        }
        const byName = new Map<string, Set<string>>();
        for (const v of product.variants) {
            if (v?.options && typeof v.options === 'object' && !Array.isArray(v.options)) {
                for (const [k, val] of Object.entries(v.options)) {
                    if (val === null || val === undefined || String(val).trim() === '') continue;
                    const set = byName.get(k) || new Set<string>();
                    set.add(String(val));
                    byName.set(k, set);
                }
            }
        }
        if (byName.size > 0) {
            return Array.from(byName.entries()).map(([name, set]) => ({ name, options: Array.from(set) }));
        }
    }
    if (Array.isArray(product.options_config) && product.options_config.length > 0) {
        return product.options_config
            .filter((o: any) => o?.name && Array.isArray(o?.values) && o.values.length > 0)
            .map((o: any) => ({ name: String(o.name), options: o.values.map((v: any) => String(v)) }));
    }
    return [];
}

/**
 * Negation-aware variant matcher supporting composite values (`"Verde - Kg"`,
 * `"Libra 500g|500"`, `"Listo para tajar"`). Returns exact match span so callers
 * never delete negated occurrences globally.
 */
export function matchVariantOption(searchText: string, optionValue: string): VariantOptionMatchResult {
    const noMatch: VariantOptionMatchResult = {
        matched: false,
        matchedTextInSearch: null,
        matchStart: -1,
        matchEnd: -1,
    };
    if (!searchText || !optionValue) return noMatch;

    const targetTokens = extractOptionTargetTokens(optionValue);
    if (targetTokens.length === 0) return noMatch;

    const textTokens = tokenizeWithSpans(searchText);
    if (textTokens.length === 0) return noMatch;

    if (targetTokens.length === 1) {
        const optStem = targetTokens[0].stem;
        if (optStem.length < 2) return noMatch;
        for (const tok of textTokens) {
            if (tok.stem === optStem && !isMatchNegated(searchText, tok.start)) {
                return {
                    matched: true,
                    matchedTextInSearch: searchText.slice(tok.start, tok.end),
                    matchStart: tok.start,
                    matchEnd: tok.end,
                };
            }
        }
        return noMatch;
    }

    // Multi-word option (e.g., "Listo para tajar" or "Libra 500g"): match consecutive tokens with stem equality
    const seqLen = targetTokens.length;
    for (let i = 0; i <= textTokens.length - seqLen; i++) {
        let allMatch = true;
        for (let j = 0; j < seqLen; j++) {
            const candidate = textTokens[i + j];
            const target = targetTokens[j];
            if (candidate.stem !== target.stem && candidate.norm !== target.norm) {
                allMatch = false;
                break;
            }
        }
        if (allMatch) {
            const start = textTokens[i].start;
            const end = textTokens[i + seqLen - 1].end;
            if (!isMatchNegated(searchText, start)) {
                return {
                    matched: true,
                    matchedTextInSearch: searchText.slice(start, end),
                    matchStart: start,
                    matchEnd: end,
                };
            }
        }
    }

    return noMatch;
}

/**
 * Removes ONLY the matched positive span `[matchStart, matchEnd]`, leaving any negated
 * occurrence of the same word intact.
 */
export function removePositiveMatchSpan(text: string, matchStart: number, matchEnd: number): string {
    if (!text || matchStart < 0 || matchEnd <= matchStart || matchStart >= text.length) {
        return text;
    }
    const safeEnd = Math.min(matchEnd, text.length);
    return `${text.slice(0, matchStart)} ${text.slice(safeEnd)}`.replace(/\s+/g, ' ').trim();
}

/**
 * Combines `baseObs` and `extraDescription` WITHOUT collapsing repeated negation words
 * inside `baseObs` (fixes destructive `new Set(...)` on `"NO SOBREMADURADO, NO VERDE"`).
 */
export function dedupeObservationsPreservingNegations(baseObs: string, extraDescription: string): string {
    const cleanBase = String(baseObs || '').replace(/\s+/g, ' ').trim();
    const cleanExtra = String(extraDescription || '').replace(/\s+/g, ' ').trim();
    if (!cleanBase) return cleanExtra;
    if (!cleanExtra) return cleanBase;

    const existingNorms = new Set(tokenizeWithSpans(cleanBase).map(t => t.norm));
    const extraParts = cleanExtra.split(/\s+/).filter(Boolean);
    const toAppend: string[] = [];

    for (let i = 0; i < extraParts.length; i++) {
        const raw = extraParts[i];
        const norm = normalizeSpanishToken(raw);
        if (!norm) continue;
        if (SINGLE_NEGATORS.has(norm)) {
            // Keep negator from extraDescription if the following token is not already in baseObs
            const nextNorm = i + 1 < extraParts.length ? normalizeSpanishToken(extraParts[i + 1]) : '';
            if (nextNorm && !existingNorms.has(nextNorm)) {
                toAppend.push(raw);
            }
            continue;
        }
        if (!existingNorms.has(norm)) {
            existingNorms.add(norm);
            toAppend.push(raw);
        }
    }

    return toAppend.length > 0 ? `${cleanBase} ${toAppend.join(' ')}`.trim() : cleanBase;
}

export function normalizeCanonicalRipeness(raw: string | null | undefined): CanonicalRipeness | null {
    const norm = stripAccentsLower(raw).trim();
    if (!norm) return null;
    if (norm.includes('tajar')) return 'Listo para tajar';
    if (norm.includes('pinton')) return 'Pintón';
    if (norm.includes('verde')) return 'Verde';
    if (norm.includes('biche')) return 'Biche';
    if (norm.includes('maduro') || norm.includes('madura')) return 'Maduro';
    return null;
}

/**
 * Extracts the first non-negated ripeness directive and all negated ripeness terms
 * from free text without ever confusing `"NO VERDE"` with positive `"Verde"`.
 */
export function extractRipenessDirective(text: string): RipenessDirectiveResult {
    const result: RipenessDirectiveResult = { positive: null, negatedValues: [] };
    if (!text) return result;

    const rx = /\b(listos?\s*para\s*tajar|maduro|madura|pint[oó]n|pintona|verde|biche)\b/gi;
    const negatedSet = new Set<CanonicalRipeness>();
    let m: RegExpExecArray | null;

    while ((m = rx.exec(text)) !== null) {
        const canonical = normalizeCanonicalRipeness(m[1]);
        if (!canonical) continue;
        if (isMatchNegated(text, m.index)) {
            negatedSet.add(canonical);
            continue;
        }
        if (!result.positive) {
            result.positive = {
                value: canonical,
                matchedText: m[0],
                matchStart: m.index,
                matchEnd: m.index + m[0].length,
            };
        }
    }

    result.negatedValues = Array.from(negatedSet);
    return result;
}

/**
 * Protects explicit `"Maduro"` / negated-default ripeness instructions against silent
 * re-injection of `preferred_options.Maduración` (e.g., Colsubsidio Catering `"Pintón"`),
 * while preserving other preferred options such as `Tamaño: "Grande"`.
 */
export function applyRipenessPreferenceGuard(params: {
    selectedOptions: Record<string, any> | null | undefined;
    searchText: string;
    preferredOptions?: Record<string, any> | null;
}): Record<string, any> {
    const next: Record<string, any> = params.selectedOptions && typeof params.selectedOptions === 'object'
        ? { ...params.selectedOptions }
        : {};

    if (next._preferred_applied === true) return next;

    const hasExplicitRipeness = Object.entries(next).some(
        ([k, v]) => k.toLowerCase().includes('madura') && v !== null && v !== undefined && String(v).trim() !== ''
    );
    if (hasExplicitRipeness) return next;

    const directive = extractRipenessDirective(params.searchText || '');
    const prefEntry = params.preferredOptions && typeof params.preferredOptions === 'object'
        ? Object.entries(params.preferredOptions).find(([k, v]) => k.toLowerCase().includes('madura') && v)
        : undefined;
    const prefCanonical = prefEntry ? normalizeCanonicalRipeness(String(prefEntry[1])) : null;
    const ripenessKey = prefEntry ? prefEntry[0] : 'Maduración';

    if (directive.positive?.value === 'Maduro') {
        next[ripenessKey] = 'Maduro';
        return next;
    }

    if (!directive.positive && prefCanonical && directive.negatedValues.includes(prefCanonical)) {
        next[ripenessKey] = 'Maduro';
    }

    return next;
}
