
import { getBogotaDateString } from '@/lib/dateUtils';
import { extractRipenessDirective, normalizeCanonicalRipeness, removePositiveMatchSpan } from '@/lib/orders/variantTextMatcher';

export const getFriendlyOrderId = (order: { created_at: string; sequence_id?: number; id?: string }) => {
    if (!order) return '...';
    
    // Format: DDMM_XXXX (Bogotá UTC-5)
    const bogotaDate = getBogotaDateString(order.created_at);
    const [, month = '00', day = '00'] = bogotaDate ? bogotaDate.split('-') : [];
    
    // Use 4 digits for sequence as requested
    const seq = (order.sequence_id || 0).toString().padStart(4, '0');
    
    return `${day}${month}_${seq}`;
};

/**
 * Formats a quantity with up to 3 decimals according to es-CO locale.
 * Preserves clean integers (e.g. 1 -> "1", 2.5 -> "2,5", 0.125 -> "0,125").
 */
export const formatQuantity = (val: number | string | null | undefined): string => {
    if (val === undefined || val === null || val === '') return '';
    const num = typeof val === 'string' ? parseFloat(val.replace(',', '.')) : val;
    if (isNaN(num)) return '';
    const rounded = Math.round(num * 1000) / 1000;
    return rounded.toLocaleString('es-CO', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 3
    });
};

/**
 * Formats weights in kilograms with up to 3 decimal places (down to 1 gram = 0.001 kg).
 * Prevents precision loss on products configured with fractional weights (e.g., 0.125 kg, 0.015 kg).
 */
export const formatWeightKg = (val: number | null | undefined): string => {
    if (val === null || val === undefined || isNaN(val)) return '0';
    const num = Number(val);
    const rounded = Math.round(num * 1000) / 1000;
    return rounded.toLocaleString('es-CO', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 3
    });
};

/**
 * Sanitizes any physical instruction string to ensure the word "estándar"
 * is strictly eliminated per contract SDD v1.8.5.
 */
export const cleanPhysicalInstruction = (text?: string | null): string | null => {
    if (!text) return null;
    return text
        .replace(/\best[áa]ndar\b\s*/gi, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
};

/**
 * Strips ERP / supermarket PLU codes (e.g., "PLU 203519", "PLU: 646594", "PLU")
 * to prevent regex collisions with "U" (Unidad) or following words starting with "gr" (like "granel").
 */
export const stripPluNoise = (text?: string | null): string => {
    if (!text || typeof text !== 'string') return '';
    return text
        .replace(/\bplu\s*[:#\-]?\s*\d+\b/gi, ' ')
        .replace(/\bplu\b/gi, ' ')
        .replace(/\s+/g, ' ')
        .trim();
};

export interface DualUnitResult {
    billingQuantity: number;
    billingUnit: string;
    physicalInstruction: string;
    originalQty: number;
    originalUnit: string;
    unitWeightGr: number;
    conversionFactor: number;
}

export interface CoherentDualUnitMeta {
    hasMeta: boolean;
    coherent: boolean;
    origQty: number;
    unitWeightGr: number;
    factor: number;
    effectiveDiscreteQty: number;
    origUnit: string;
}

/**
 * Validates whether dual-unit metadata (`_original_qty`, `_unit_weight_gr`) in `selected_options`
 * is coherent with `order_items.quantity` (dual-domain invariant: Kg or Units).
 * When incoherent (e.g. inherited parent metadata on a partial replacement), `quantity` wins.
 */
export function getCoherentDualUnitMeta(
    quantity: number | string | null | undefined,
    _unit: string | null | undefined,
    selectedOptions?: Record<string, any> | null
): CoherentDualUnitMeta {
    const opts = selectedOptions || {};
    const rawOrig = Number(opts._original_qty ?? opts.original_qty);
    const rawGr = Number(opts._unit_weight_gr ?? opts.unit_weight_gr);
    const rawFactor = Number(opts._conversion_factor ?? opts.conversion_factor);
    const unitWeightGr = Number.isFinite(rawGr) && rawGr > 0
        ? rawGr
        : (Number.isFinite(rawFactor) && rawFactor > 0 ? Math.round(rawFactor * 1000) : 0);
    const factor = unitWeightGr > 0 ? unitWeightGr / 1000 : 0;
    const origUnit = String(opts._original_unit || opts.original_unit || 'Unidad');

    if (!Number.isFinite(rawOrig) || rawOrig <= 0 || factor <= 0) {
        return { hasMeta: false, coherent: false, origQty: 0, unitWeightGr: 0, factor: 0, effectiveDiscreteQty: 0, origUnit };
    }

    const qty = Number(quantity) || 0;
    const origRounded = Math.round(rawOrig);
    const coherentKg = qty > 0 && Math.max(1, Math.round(qty / factor)) === origRounded;
    const coherentUnit = qty > 0 && Math.round(qty) === origRounded;
    const coherent = coherentKg || coherentUnit;
    const effectiveDiscreteQty = coherent ? origRounded : Math.max(1, Math.round(qty / factor));

    return { hasMeta: true, coherent, origQty: rawOrig, unitWeightGr, factor, effectiveDiscreteQty, origUnit };
}

/**
 * Sanitizes `selected_options` when creating a PQR replacement order item so inherited
 * parent dual-unit metadata never inflates partial replacements or swapped SKUs.
 */
export function sanitizeReplacementOpts(
    opts: Record<string, any> | null | undefined,
    qty: number,
    unit: string,
    isSwapped: boolean,
    substitutedFrom?: Record<string, any>
): Record<string, any> | null {
    const clean: Record<string, any> = (opts && typeof opts === 'object') ? { ...opts } : {};
    delete clean._original_qty;
    delete clean.original_qty;
    delete clean._conversion_factor;
    delete clean.conversion_factor;
    delete clean._physical_instruction;
    delete clean._original_unit;
    delete clean.original_unit;

    if (isSwapped) {
        delete clean._unit_weight_gr;
        delete clean.unit_weight_gr;
        delete clean['Presentación'];
        delete clean['Presentacion'];
        delete clean['Gramaje'];
        if (substitutedFrom) clean._substituted_from = substitutedFrom;
        return Object.keys(clean).length > 0 ? clean : null;
    }

    const gr = Number(clean._unit_weight_gr ?? clean.unit_weight_gr);
    if (Number.isFinite(gr) && gr > 0 && qty > 0) {
        const factor = gr / 1000;
        const isUnitKg = /^(kg|kilo|kilos|kilogramo|kilogramos)$/i.test((unit || '').trim());
        const discreteQty = isUnitKg ? Math.max(1, Math.round(qty / factor)) : Math.max(1, Math.round(qty));
        const pres = String(clean['Presentación'] || clean['Presentacion'] || '');
        const isBandeja = /bandeja/i.test(pres);
        const noun = isBandeja ? (discreteQty === 1 ? 'Bandeja' : 'Bandejas') : (discreteQty === 1 ? 'Unidad' : 'Unidades');
        clean._original_qty = discreteQty;
        clean._original_unit = isUnitKg ? (isBandeja ? 'Bandeja' : 'Unidad') : (unit || 'Unidad');
        clean._conversion_factor = factor;
        clean._physical_instruction = `${discreteQty} ${noun} ${Math.round(gr)} gr`;
    }

    return Object.keys(clean).length > 0 ? clean : null;
}

/**
 * Derives or extracts the canonical physical instruction for an order item.
 * Supports explicit _physical_instruction and provides retroactive heuristics
 * for existing orders with presentation options (e.g. "Unidad 2000 gr").
 */
export const resolvePhysicalInstruction = (item: {
    quantity?: number;
    unit?: string;
    variant_label?: string | null;
    nickname?: string | null;
    selected_options?: Record<string, any> | null;
}): string | null => {
    if (!item) return null;

    const meta = getCoherentDualUnitMeta(item.quantity, item.unit, item.selected_options);

    // 1. Explicit instruction in selected_options (only if dual-unit metadata is coherent or absent)
    const explicit = item.selected_options?._physical_instruction;
    if (explicit && typeof explicit === 'string' && !/\b\d{6,}\s*(?:gr|g|gramos)\b/i.test(explicit)) {
        if (!meta.hasMeta || meta.coherent) {
            return cleanPhysicalInstruction(explicit);
        }
        const isBandeja = /bandeja/i.test(meta.origUnit) || /bandeja/i.test(explicit);
        const noun = isBandeja
            ? (meta.effectiveDiscreteQty === 1 ? 'Bandeja' : 'Bandejas')
            : (meta.effectiveDiscreteQty === 1 ? 'Unidad' : 'Unidades');
        return `${meta.effectiveDiscreteQty} ${noun} ${Math.round(meta.unitWeightGr)} gr`;
    }

    // 2. Retroactive derivation from selected_options or variant_label
    const opts = item.selected_options || {};
    const rawPresText = (opts['Presentación'] || opts['Presentacion'] || item.variant_label || item.nickname || '') as string;
    const presText = stripPluNoise(rawPresText);
    if (!presText) return null;

    // Match "Unidad 2000 gr", "Und 800 g", "Bandeja 500 gr", etc. (strict word boundaries)
    const matchGr = presText.match(/\b(?:Unidad(?:es)?|Und|U|Bandeja(?:s)?)\b\s*(?:de\s*)?(\d+(?:[.,]\d+)?)\s*(?:gr|g|gramos)\b/i);
    if (matchGr) {
        const weightGr = parseFloat(matchGr[1].replace(',', '.'));
        const weightKg = weightGr / 1000;
        const currentQty = Number(item.quantity) || 1;
        const currentUnit = (item.unit || 'Kg').toLowerCase();

        let unitCount = 1;
        if (currentUnit.includes('kg') || currentUnit.includes('kilo')) {
            // If quantity is in kg (e.g. 2 Kg of Papaya 2000 gr), calculate units
            unitCount = Math.round(currentQty / weightKg);
            if (unitCount < 1) unitCount = 1;
        } else {
            // Already counted in discrete units
            unitCount = Math.round(currentQty);
        }

        const isBandeja = /bandeja/i.test(presText);
        const noun = isBandeja ? (unitCount === 1 ? 'Bandeja' : 'Bandejas') : (unitCount === 1 ? 'Unidad' : 'Unidades');
        return `${unitCount} ${noun} ${Math.round(weightGr)} gr`;
    }

    // Match "Unidad 2 Kg", "Und 1.5 Kg", etc. (strict word boundaries)
    const matchKg = presText.match(/\b(?:Unidad(?:es)?|Und|U)\b\s*(?:de\s*)?(\d+(?:[.,]\d+)?)\s*(?:kg|kilos)\b/i);
    if (matchKg) {
        const weightKg = parseFloat(matchKg[1].replace(',', '.'));
        const weightGr = Math.round(weightKg * 1000);
        const currentQty = Number(item.quantity) || 1;
        const currentUnit = (item.unit || 'Kg').toLowerCase();

        let unitCount = 1;
        if (currentUnit.includes('kg') || currentUnit.includes('kilo')) {
            unitCount = Math.round(currentQty / weightKg);
            if (unitCount < 1) unitCount = 1;
        } else {
            unitCount = Math.round(currentQty);
        }

        const noun = unitCount === 1 ? 'Unidad' : 'Unidades';
        return `${unitCount} ${noun} ${weightGr} gr`;
    }

    return null;
};

/**
 * Parsea el peso numérico en kilogramos (kg) a partir de una cadena descriptiva
 * Soporta patrones como:
 * - "Und|160" -> 0.16
 * - "Unidad 160 gr", "160g", "160 gramos" -> 0.16
 * - "2 kg", "1.5 kilos" -> 2, 1.5
 * - "libra", "lb" -> 0.5
 */
export const getParsedWeight = (text: string | null | undefined): number | null => {
    if (!text) return null;
    const str = String(text).trim();
    if (!str) return null;
    if (str.includes('|')) {
        const parts = str.split('|');
        const grams = parseFloat(parts[1]);
        if (!isNaN(grams) && grams > 0) return grams / 1000;
    }
    const normalizedStr = stripPluNoise(str)
        .replace(/\b([1-9]\d{0,2})\.(\d{3})(?=\s*(?:g|gr|grs|gramos|gms|grams|gramo|gram)\b)/gi, '$1$2');
    const clean = normalizedStr.toLowerCase();
    const kgMatch = clean.match(/(\d+(?:[.,]\d+)?)\s*(?:kg|kilo|kilos)\b/);
    if (kgMatch) {
        const val = parseFloat(kgMatch[1].replace(',', '.'));
        if (!isNaN(val) && val > 0) return val;
    }
    const gMatch = clean.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|grs|gramos|gms|grams|gramo|gram)\b/);
    if (gMatch) {
        const val = parseFloat(gMatch[1].replace(',', '.'));
        if (!isNaN(val) && val > 0) return val / 1000;
    }
    if (clean.includes('libra') || /\blb\b/.test(clean)) return 0.5;
    return null;
};

/**
 * Builds canonical dual-unit metadata when an item is selected or modified.
 */
export const buildDualUnitMetadata = (params: {
    quantity: number;
    unit?: string;
    selectedOptions?: Record<string, any> | null;
    product?: { unit_of_measure?: string; weight_kg?: number } | null;
}): DualUnitResult | null => {
    const { quantity, unit = 'Kg', selectedOptions, product } = params;
    if (!quantity || quantity <= 0) return null;

    const opts = selectedOptions || {};
    const rawPres = (opts['Presentación'] || opts['Presentacion'] || '') as string;
    const rawGramaje = (opts['Gramaje'] || opts['Gramaje frutas'] || opts['gramaje'] || '') as string;

    let weightGr = 0;
    let isBandeja = false;

    // 1. Gramaje explícito seleccionado (Escenario 2: Presentación Kg + Gramaje)
    if (rawGramaje && rawGramaje.toLowerCase() !== 'estándar' && rawGramaje.toLowerCase() !== 'estandar') {
        const matchG = String(rawGramaje).match(/(\d+(?:[.,]\d+)?)\s*(?:gr|g|gramos)?/i);
        if (matchG) {
            weightGr = parseFloat(matchG[1].replace(',', '.'));
        }
    }

    // 2. Gramaje intrínseco en Presentación (Escenario 1: Unidad 140 gr, Bandeja 500 gr)
    if (!weightGr && rawPres) {
        let presText = stripPluNoise(rawPres);
        if (presText.includes('|')) {
            const [base, gr] = presText.split('|');
            presText = `${base} ${gr} gr`;
        }

        const matchGr = presText.match(/\b(?:Unidad(?:es)?|Und|U|Bandeja(?:s)?)\b\s*(\d+(?:[.,]\d+)?)\s*(?:gr|g|gramos)\b/i);
        const matchKg = !matchGr ? presText.match(/\b(?:Unidad(?:es)?|Und|U)\b\s*(\d+(?:[.,]\d+)?)\s*(?:kg|kilos)\b/i) : null;

        if (matchGr) {
            weightGr = parseFloat(matchGr[1].replace(',', '.'));
            isBandeja = /bandeja/i.test(presText);
        } else if (matchKg) {
            weightGr = parseFloat(matchKg[1].replace(',', '.')) * 1000;
        }
    }

    if (!weightGr || weightGr <= 0) return null;

    const weightKg = weightGr / 1000;
    const isMasterKg = (product?.unit_of_measure || 'Kg').toLowerCase().includes('kg');
    const isPresKg = !rawPres || rawPres.toLowerCase() === 'kg' || rawPres.toLowerCase() === 'kilo' || rawPres.toLowerCase() === 'kilogramo';
    const isUnitKg = unit.toLowerCase() === 'kg' || unit.toLowerCase() === 'kilo' || unit.toLowerCase() === 'kilogramo';

    let discreteQty = quantity;
    let billingKg = quantity;

    if (isPresKg && isUnitKg) {
        // Escenario 2: Demanda en Kilogramos con calibre/gramaje por pieza (ej: 20 kg de Mandarina de 130 gr)
        billingKg = Number(quantity.toFixed(3));
        discreteQty = Math.max(1, Math.round(billingKg / weightKg));
    } else {
        // Escenario 1: Demanda en Conteo de Unidades (ej: 10 unidades de 140 gr)
        discreteQty = Math.max(1, Math.round(quantity));
        billingKg = Number((discreteQty * weightKg).toFixed(3));
    }

    const noun = isBandeja ? (discreteQty === 1 ? 'Bandeja' : 'Bandejas') : (discreteQty === 1 ? 'Unidad' : 'Unidades');
    const instruction = `${discreteQty} ${noun} ${Math.round(weightGr)} gr`;

    return {
        billingQuantity: billingKg,
        billingUnit: isMasterKg ? (product?.unit_of_measure || 'Kg') : unit,
        physicalInstruction: instruction,
        originalQty: discreteQty,
        originalUnit: isBandeja ? 'Bandeja' : 'Unidad',
        unitWeightGr: Math.round(weightGr),
        conversionFactor: weightKg
    };
};

/**
 * Derives the canonical specification variant key for procurement grouping and picking isolation.
 * Examples: "und de 2 kg; Maduro", "und de 2 kg; Pintón", "und de 550 gr", "Maduro".
 * If no structured specification exists, returns "".
 */
/**
 * Helper to determine if an attribute value is redundant with the product name.
 * e.g., attribute "Maduro" for product "Plátano maduro", or "Verde" for "Plátano verde",
 * or "Blanca" for "Cebolla cabezona blanca".
 */
export const isRedundantAttribute = (attrVal: string, prodName?: string | null): boolean => {
    if (!prodName || !attrVal) return false;
    const cleanAttr = attrVal.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const cleanProd = prodName.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    if (!cleanAttr || !cleanProd) return false;
    
    // Check if the whole attribute word is already present in the product name
    const regex = new RegExp(`\\b${cleanAttr.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&')}\\b`, 'i');
    return regex.test(cleanProd);
};

export interface StructuredSpecItemInput {
    quantity?: number;
    unit?: string;
    variant_label?: string | null;
    nickname?: string | null;
    selected_options?: Record<string, any> | null;
    product?: { name?: string | null; [key: string]: any } | null;
    products?: { name?: string | null; [key: string]: any } | null;
    product_name?: string | null;
    productName?: string | null;
}

/**
 * Derives the canonical specification variant key for procurement grouping and picking isolation.
 * Examples: "und de 2 kg; Maduro", "und de 2 kg; Pintón", "und de 550 gr", "Maduro".
 * If no structured specification exists, returns "".
 */
export const getStructuredSpecKey = (item: StructuredSpecItemInput): string => {
    if (!item) return '';

    const prodName = item.product?.name || item.products?.name || item.product_name || item.productName || null;
    const opts = item.selected_options || {};
    let unitWeightPart = '';
    const attributeParts: string[] = [];

    // 1. Determine unit presentation weight
    const unitWeightGr = opts._unit_weight_gr || opts.unit_weight_gr;
    if (unitWeightGr && Number(unitWeightGr) > 0) {
        const gr = Number(unitWeightGr);
        const weightStr = gr >= 1000 
            ? ((gr / 1000) % 1 === 0 ? (gr / 1000).toString() : Number((gr / 1000).toFixed(3)).toString()) + ' kg'
            : `${gr} gr`;
        unitWeightPart = `und de ${weightStr}`;
    } else {
        const rawPres = (opts['Presentación'] || opts['Presentacion'] || item.variant_label || item.nickname || '') as string;
        const pres = stripPluNoise(rawPres);
        const matchGr = pres ? pres.match(/\b(?:Unidad(?:es)?|Und|U|Bandeja(?:s)?)\b\s*(?:de\s*)?(\d+(?:[.,]\d+)?)\s*(?:gr|g|gramos)\b/i) : null;
        if (matchGr) {
            const gr = parseFloat(matchGr[1].replace(',', '.'));
            const weightStr = gr >= 1000 ? `${gr / 1000} kg` : `${gr} gr`;
            unitWeightPart = `und de ${weightStr}`;
        }
    }

    // 2. Extract valid culinary attributes (Maduración, etc.)
    const knownKeys = ['Maduración', 'Maduracion', 'Corte', 'Calibre', 'Punto', 'Especificación', 'Especificacion'];
    knownKeys.forEach(k => {
        if (opts[k] && typeof opts[k] === 'string' && opts[k].trim()) {
            const val = opts[k].trim();
            if (!/^\d+$/.test(val) && val.toLowerCase() !== 'estandar' && val.toLowerCase() !== 'estándar') {
                if (!isRedundantAttribute(val, prodName)) {
                    attributeParts.push(val);
                }
            }
        }
    });

    const attrStr = attributeParts.join(', ');
    if (unitWeightPart && attrStr) return `${unitWeightPart}; ${attrStr}`;
    if (unitWeightPart) return unitWeightPart;
    if (attrStr) return attrStr;
    return '';
};

/**
 * Normaliza y traduce atributos de tamaño/alistamiento a la nomenclatura operativa oficial de bodega:
 * - Grande -> Cero
 * - Mediana / Mediano -> Mediana
 * - Pequeño / Pequeno / Pequeña / Richy -> Richy
 * - Mini -> Mini
 * - Jumbo -> Jumbo
 */
export const normalizePickingNote = (val?: string | null): string | null => {
    if (!val || typeof val !== 'string') return null;
    const clean = val.trim();
    if (!clean) return null;
    const lower = clean.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    
    if (lower === 'grande' || lower === 'cero') return 'Cero';
    if (lower === 'mediana' || lower === 'mediano') return 'Mediana';
    if (lower === 'pequeno' || lower === 'pequena' || lower === 'richy') return 'Richy';
    if (lower === 'mini') return 'Mini';
    if (lower === 'jumbo') return 'Jumbo';
    
    return clean;
};

/**
 * Formats the clean structured operational specification:
 * e.g. "12 und de 2 kg; Maduro"
 * Returns null if no structured specification exists (avoids noise).
 * Filters out redundant attributes whose values are already explicit in the product name.
 */
export const formatStructuredSpecification = (item: StructuredSpecItemInput): string | null => {
    if (!item) return null;

    const prodName = item.product?.name || item.products?.name || item.product_name || item.productName || null;
    const opts = item.selected_options || {};
    let discretePart: string | null = null;
    const attributeParts: string[] = [];

    // 1. Extract discrete part from explicit _original_qty and _unit_weight_gr (guarded by coherence check)
    const dualMeta = getCoherentDualUnitMeta(item.quantity, item.unit, opts);
    const origQty = dualMeta.hasMeta ? dualMeta.effectiveDiscreteQty : (opts._original_qty || opts.original_qty);
    const unitWeightGr = dualMeta.hasMeta ? dualMeta.unitWeightGr : (opts._unit_weight_gr || opts.unit_weight_gr);
    const origUnit = (opts._original_unit || opts.original_unit || 'und').toLowerCase();

    if (origQty && unitWeightGr) {
        const noun = origUnit.includes('bandeja') ? 'bandeja' : 'und';
        let weightStr = '';
        if (unitWeightGr >= 1000) {
            const kg = unitWeightGr / 1000;
            weightStr = (kg % 1 === 0 ? kg.toString() : Number(kg.toFixed(3)).toString()) + ' kg';
        } else {
            weightStr = `${unitWeightGr} gr`;
        }
        discretePart = `${origQty} ${noun} de ${weightStr}`;
    } else {
        // Fallback: match from Presentación or variant_label like "Unidad 2000 gr", "und de 160 gr", "und de 2 kg"
        const rawPres = (opts['Presentación'] || opts['Presentacion'] || item.variant_label || item.nickname || '');
        const pres = typeof rawPres === 'string' ? stripPluNoise(rawPres) : '';
        const matchGr = pres ? pres.match(/\b(?:Unidad(?:es)?|Und|U|Bandeja(?:s)?)\b\s*(?:de\s*)?(\d+(?:[.,]\d+)?)\s*(?:gr|g|gramos)\b/i) : null;
        const matchKg = !matchGr && pres ? pres.match(/\b(?:Unidad(?:es)?|Und|U|Bandeja(?:s)?)\b\s*(?:de\s*)?(\d+(?:[.,]\d+)?)\s*(?:kg|kilos)\b/i) : null;
        if (matchGr || matchKg) {
            const gr = matchGr
                ? parseFloat(matchGr[1].replace(',', '.'))
                : parseFloat(matchKg![1].replace(',', '.')) * 1000;
            const kgPerUnit = gr / 1000;
            const currentQty = Number(item.quantity) || 1;
            const currentUnit = (item.unit || 'kg').toLowerCase();
            let count = 1;
            if (currentUnit.includes('kg') || currentUnit.includes('kilo')) {
                count = Math.round(currentQty / kgPerUnit);
                if (count < 1) count = 1;
            } else {
                count = Math.round(currentQty);
            }
            const weightStr = gr >= 1000 ? `${gr / 1000} kg` : `${gr} gr`;
            const isBandeja = /bandeja/i.test(pres);
            discretePart = `${count} ${isBandeja ? 'bandeja' : 'und'} de ${weightStr}`;
        } else {
            // Si Presentación no tiene peso en gramos/kilos (ej. "Bandeja", "Atado", "Unidad"), conservarla si no es "Kg"/"Estándar" ni redundante
            const rawPresOnly = typeof (opts['Presentación'] || opts['Presentacion']) === 'string'
                ? String(opts['Presentación'] || opts['Presentacion']).trim()
                : '';
            const cleanPresOnly = (rawPresOnly.includes('|') ? rawPresOnly.split('|')[0] : rawPresOnly).trim();
            const lowerPresOnly = cleanPresOnly.toLowerCase();
            if (
                cleanPresOnly &&
                lowerPresOnly !== 'kg' &&
                lowerPresOnly !== 'kilo' &&
                lowerPresOnly !== 'kilogramo' &&
                lowerPresOnly !== 'estandar' &&
                lowerPresOnly !== 'estándar' &&
                !isRedundantAttribute(cleanPresOnly, prodName)
            ) {
                attributeParts.push(cleanPresOnly);
            }

            // Fallback 1.2: Gramaje explícito en selected_options (4.ª dimensión de products.options_config)
            const rawGramaje = (opts['Gramaje'] || opts['gramaje'] || opts['Gramaje frutas'] || '');
            const gramajeStr = typeof rawGramaje === 'string' ? rawGramaje.trim() : '';
            if (gramajeStr && gramajeStr.toLowerCase() !== 'estándar' && gramajeStr.toLowerCase() !== 'estandar') {
                const matchExplicitGr = gramajeStr.match(/(\d+(?:[.,]\d+)?)\s*(?:gr|g|gramos)\b/i);
                if (matchExplicitGr) {
                    const gr = parseFloat(matchExplicitGr[1].replace(',', '.'));
                    if (gr > 0) {
                        const kgPerUnit = gr / 1000;
                        const currentQty = Number(item.quantity) || 1;
                        const currentUnit = (item.unit || 'kg').toLowerCase();
                        const count = (currentUnit.includes('kg') || currentUnit.includes('kilo'))
                            ? Math.max(1, Math.round(currentQty / kgPerUnit))
                            : Math.max(1, Math.round(currentQty));
                        const weightStr = gr >= 1000 ? `${gr / 1000} kg` : `${gr} gr`;
                        discretePart = `${count} und de ${weightStr}`;
                    }
                } else if (!attributeParts.includes(gramajeStr)) {
                    attributeParts.push(gramajeStr);
                }
            }
        }
    }

    // 2. Extract valid culinary attributes (Maduración, Corte, Calibre, etc.)
    const knownKeys = ['Maduración', 'Maduracion', 'Corte', 'Calibre', 'Punto', 'Especificación', 'Especificacion'];
    knownKeys.forEach(k => {
        if (opts[k] && typeof opts[k] === 'string' && opts[k].trim()) {
            const val = opts[k].trim();
            const cleanVal = (val.includes('|') ? val.split('|')[0] : val).trim();
            const lowerClean = cleanVal.toLowerCase();
            // SDD v1.9.76 / v1.9.177 / v1.9.305 (Escenario 324):
            // "Maduro" es la norma biológica y estándar por defecto de cualquier producto en FruFresco.
            // Queda estrictamente prohibido imprimir "Maduro" / "Madura" en la documentación operativa o sábana de alistamiento.
            if (lowerClean === 'maduro' || lowerClean === 'madura') {
                return;
            }
            if (!/^\d+$/.test(cleanVal) && lowerClean !== 'estandar' && lowerClean !== 'estándar') {
                if (!isRedundantAttribute(cleanVal, prodName)) {
                    attributeParts.push(cleanVal);
                }
            }
        }
    });

    // 2.1 Extraer y normalizar Nota de Alistamiento / Tamaño (Mapeo: Grande=Cero, Mediana=Mediana, Pequeño=Richy)
    const pickingKeys = ['Tamaño', 'Tamano', 'tamano', 'Size'];
    let foundPickingNote = false;
    for (const pk of pickingKeys) {
        if (opts[pk] && typeof opts[pk] === 'string' && opts[pk].trim()) {
            const rawVal = opts[pk].trim();
            const cleanRaw = (rawVal.includes('|') ? rawVal.split('|')[0] : rawVal).trim().toLowerCase();
            if (cleanRaw === 'maduro' || cleanRaw === 'madura') {
                continue;
            }
            const normalized = normalizePickingNote(rawVal);
            if (normalized) {
                const normLower = normalized.toLowerCase().trim();
                if (normLower === 'maduro' || normLower === 'madura') {
                    continue;
                }
                if (!isRedundantAttribute(normalized, prodName)) {
                    if (!attributeParts.includes(normalized)) {
                        attributeParts.push(normalized);
                    }
                    foundPickingNote = true;
                    break;
                }
            }
        }
    }



    // 3. Assemble
    const attrStr = attributeParts.join(', ');
    if (discretePart && attrStr) {
        return `${discretePart}; ${attrStr}`;
    }
    if (discretePart) {
        return discretePart;
    }
    if (attrStr) {
        return attrStr;
    }
    return null;
};

export interface ProductCharacteristicBadge {
    type: 'count' | 'caliber' | 'ripeness' | 'cut' | 'portion' | 'custom';
    label: string;
    text: string;
    color: string;
    backgroundColor: string;
    borderColor?: string;
}

/**
 * Resuelve y estructura canónicamente las características del producto (Calibre, Conteo, Maduración, Corte)
 * eliminando redundancias de unidad (como "x kilo", "1000 gr", "kg") para garantizar la integridad
 * visual de datos estipulada en el Escenario 49 (SDD v1.9.19).
 */
export function resolveProductCharacteristicsBadges(item: {
    variant_label?: string | null;
    nickname?: string | null;
    selected_options?: Record<string, any> | null;
    unit?: string | null;
    products?: { name?: string | null; unit_of_measure?: string | null } | null;
    product_name?: string | null;
}): ProductCharacteristicBadge[] {
    const badges: ProductCharacteristicBadge[] = [];
    if (!item) return badges;
    const escapeRegExp = (str: string) => str.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');

    const prodName = (item.products?.name || item.product_name || '').toLowerCase();
    const opts = item.selected_options || {};
    const unit = (item.products?.unit_of_measure || item.unit || 'kg').toLowerCase();
    const isKg = unit.includes('kg') || unit.includes('kilo');

    // Usar variant_label prioritariamente; si no existe, extraer de nickname
    let textToAnalyze = item.variant_label ? item.variant_label.trim() : '';
    if (!textToAnalyze && item.nickname) {
        textToAnalyze = item.nickname.trim();
    }

    // Limpiar notas de picking/entrega que van en sus propios badges y códigos PLU de supermercados
    textToAnalyze = stripPluNoise(textToAnalyze.replace(/\s*\((Nota|Entr):[^\)]*\)/gi, ' '));
    // Si contiene el nombre completo del producto o partes de él, removerlo (incluyendo variaciones de género y plural)
    if (prodName) {
        const prodWords = prodName.split(/[\s\-_\/(),.;:[\]]+/).filter(w => w.length > 2);
        prodWords.forEach(w => {
            const ew = escapeRegExp(w);
            textToAnalyze = textToAnalyze.replace(new RegExp(`\\b${ew}\\b`, 'gi'), ' ');
            if (w.endsWith('s')) textToAnalyze = textToAnalyze.replace(new RegExp(`\\b${escapeRegExp(w.slice(0, -1))}\\b`, 'gi'), ' ');
            else textToAnalyze = textToAnalyze.replace(new RegExp(`\\b${ew}s\\b`, 'gi'), ' ');
            if (w.endsWith('a') || w.endsWith('o')) textToAnalyze = textToAnalyze.replace(new RegExp(`\\b${escapeRegExp(w.slice(0, -1))}[ao]\\b`, 'gi'), ' ');
            if (w.length > 4) textToAnalyze = textToAnalyze.replace(new RegExp(`\\b${escapeRegExp(w.slice(0, -2))}[a-z]*\\b`, 'gi'), ' ');
        });

        // Variaciones fonéticas / sinónimos habituales de catálogo agrícola
        const synonymMap: Record<string, string[]> = {
            zukini: ['suchini', 'zuquini', 'zucchini'],
            albahacon: ['albacon', 'albahaca'],
            cebollin: ['cebolleta'],
            uchuvas: ['uchuva'],
            hierbabuena: ['yerbabuena'],
            isabelita: ['isabela'],
            tahiti: ['tahity']
        };
        for (const [key, syns] of Object.entries(synonymMap)) {
            if (prodName.includes(key)) {
                syns.forEach(s => {
                    textToAnalyze = textToAnalyze.replace(new RegExp(`\\b${s}\\b`, 'gi'), ' ');
                });
            }
        }
    }

    // 1. Extraer Conteo / Densidad Unit (ej: "55 unds", "50 und", "55 unds/kilo")
    const countMatch = textToAnalyze.match(/\b(\d+)\s*(?:unds?|unidades?|und|u)\b/i) ||
                       (opts['Conteo'] || opts['Densidad'] ? String(opts['Conteo'] || opts['Densidad']).match(/(\d+)/) : null);
    if (countMatch) {
        const countNum = countMatch[1];
        const countText = isKg ? `${countNum} und/kg` : `${countNum} unds`;
        badges.push({
            type: 'count',
            label: 'Conteo',
            text: countText,
            color: '#0369A1',
            backgroundColor: '#E0F2FE',
            borderColor: '#BAE6FD'
        });
        textToAnalyze = textToAnalyze.replace(new RegExp(`\\b${escapeRegExp(countMatch[0])}\\b`, 'gi'), ' ');
    }

    // 2. Extraer Calibre / Tamaño (ej: "Grande", "Mediana", "Richy", "Cero", "Extra")
    const caliberRegex = /\b(grande|cero|mediana|mediano|peque[nñ]o|peque[nñ]a|richy|extra|grueso|delgado|parejo|jumbo|mini)\b/i;
    const caliberMatch = textToAnalyze.match(caliberRegex) ||
                         (opts['Calibre'] || opts['Tamaño'] || opts['Tamano'] ? String(opts['Calibre'] || opts['Tamaño'] || opts['Tamano']).match(caliberRegex) : null);
    if (caliberMatch) {
        const rawCaliber = caliberMatch[1].toLowerCase();
        let normalizedCaliber = rawCaliber.charAt(0).toUpperCase() + rawCaliber.slice(1);
        if (normalizedCaliber === 'Mediano') normalizedCaliber = 'Mediana';
        if (normalizedCaliber === 'Pequeno' || normalizedCaliber === 'Pequeño') normalizedCaliber = 'Richy';
        badges.push({
            type: 'caliber',
            label: 'Calibre',
            text: `Calibre: ${normalizedCaliber}`,
            color: '#B45309',
            backgroundColor: '#FEF3C7',
            borderColor: '#FDE68A'
        });
        textToAnalyze = textToAnalyze.replace(new RegExp(`\\b${caliberMatch[0]}\\b`, 'gi'), ' ');
    }

    // 3. Extraer Maduración / Punto Culinario (Escenario 670: precedencia de selected_options + negación-aware)
    const explicitOptRipenessRaw = opts['Maduración'] || opts['Maduracion'] || opts['Punto'];
    const explicitOptRipeness = explicitOptRipenessRaw ? normalizeCanonicalRipeness(String(explicitOptRipenessRaw)) : null;
    const textRipenessDirective = explicitOptRipeness ? null : extractRipenessDirective(textToAnalyze);
    const normalizedRipeness = explicitOptRipeness || textRipenessDirective?.positive?.value || null;

    if (normalizedRipeness) {
        // POKA-YOKE SUPRESIÓN DE RUIDO (SDD v1.9.76 / Escenario 324):
        // 1. "Maduro" es la norma biológica y estándar por defecto de cualquier producto en FruFresco.
        // 2. Si el nombre del producto ya contiene el término (ej. "Plátano maduro", "Plátano verde"), es redundante.
        const isDefaultMaduro = normalizedRipeness === 'Maduro';
        const isRedundantWithName = isRedundantAttribute(normalizedRipeness, prodName);

        if (!isDefaultMaduro && !isRedundantWithName) {
            let badgeColor = '#15803D';
            let badgeBg = '#DCFCE7';
            let badgeBorder = '#BBF7D0';

            if (normalizedRipeness === 'Pintón') {
                badgeColor = '#B45309';
                badgeBg = '#FEF3C7';
                badgeBorder = '#FDE68A';
            } else if (normalizedRipeness === 'Listo para tajar') {
                badgeColor = '#6B21A8';
                badgeBg = '#F3E8FF';
                badgeBorder = '#E9D5FF';
            }

            badges.push({
                type: 'ripeness',
                label: 'Maduración',
                text: normalizedRipeness,
                color: badgeColor,
                backgroundColor: badgeBg,
                borderColor: badgeBorder
            });
        }
        if (textRipenessDirective?.positive) {
            textToAnalyze = removePositiveMatchSpan(
                textToAnalyze,
                textRipenessDirective.positive.matchStart,
                textRipenessDirective.positive.matchEnd
            );
        } else if (explicitOptRipeness) {
            const explicitTextDirective = extractRipenessDirective(textToAnalyze);
            if (explicitTextDirective.positive && explicitTextDirective.positive.value === explicitOptRipeness) {
                textToAnalyze = removePositiveMatchSpan(
                    textToAnalyze,
                    explicitTextDirective.positive.matchStart,
                    explicitTextDirective.positive.matchEnd
                );
            }
        }
    }

    // 4. Extraer Corte (ej: "Juliana", "Cubos", "Tajado", "Desgranado")
    const cutRegex = /\b(juliana|cubos|tajado|rodajas|desgranado|rallado)\b/i;
    const cutMatch = textToAnalyze.match(cutRegex) ||
                     (opts['Corte'] ? String(opts['Corte']).match(cutRegex) : null);
    if (cutMatch) {
        const cutVal = cutMatch[1].charAt(0).toUpperCase() + cutMatch[1].slice(1).toLowerCase();
        badges.push({
            type: 'cut',
            label: 'Corte',
            text: `Corte: ${cutVal}`,
            color: '#6B21A8',
            backgroundColor: '#F3E8FF',
            borderColor: '#E9D5FF'
        });
        textToAnalyze = textToAnalyze.replace(new RegExp(`\\b${escapeRegExp(cutMatch[0])}\\b`, 'gi'), ' ');
    }

    // 5. Extraer peso unitario por pieza (ej: "und de 160 gr", "undx160gr", o desde opts.Gramaje)
    const unitGrMatch = textToAnalyze.match(/\b(?:und(?:x|[\s]+de[\s]+)?|u\b[\s]*)(\d+)\s*(?:gr|g)\b/i);
    if (unitGrMatch) {
        badges.push({
            type: 'portion',
            label: 'Porción',
            text: `und x ${unitGrMatch[1]} gr`,
            color: '#0D9488',
            backgroundColor: '#CCFBF1',
            borderColor: '#99F6E4'
        });
        textToAnalyze = textToAnalyze.replace(new RegExp(`\\b${escapeRegExp(unitGrMatch[0])}\\b`, 'gi'), ' ');
    } else {
        const rawG = opts['Gramaje'] || opts['Gramaje frutas'] || opts['gramaje'] || (opts._unit_weight_gr ? `${opts._unit_weight_gr} gr` : null);
        if (rawG && String(rawG).toLowerCase() !== 'estándar' && String(rawG).toLowerCase() !== 'estandar') {
            const m = String(rawG).match(/(\d+)\s*(?:gr|g)?/i);
            if (m) {
                badges.push({
                    type: 'portion',
                    label: 'Porción',
                    text: `und x ${m[1]} gr`,
                    color: '#0D9488',
                    backgroundColor: '#CCFBF1',
                    borderColor: '#99F6E4'
                });
                textToAnalyze = textToAnalyze.replace(new RegExp(`\\b${m[1]}\\s*(?:gr|g)?\\b`, 'gi'), ' ');
            }
        }
    }

    // 6. Filtrar ruido residual de unidades, tiers de catálogo B2B, clientes y empaques
    textToAnalyze = textToAnalyze
        .replace(/\b(?:institucional|instiucional|instit|inst|horeca|retail|hogar|b2b|base|premium|estandar|estándar|plu)\b/gi, ' ')
        .replace(/\b(?:colsubs|colsubsidio|sodexo|compass|alsea|granelcolsubsidio)\b/gi, ' ')
        .replace(/\b(?:paq|paquete|bolsa|granel|malla|caja|atado|manojo|bandeja|pesado|limpio|rizada|organi|organico|organica|dtamal|tamal|bca|junca|rojo|roja|amarillo|amarilla|blanco|blanca|morado|morada)\b/gi, ' ')
        .replace(/\b(?:x\s*kilo|x\s*kg|al\s*kilo|por\s*kilo|kilo|kg|libras?|lb)\b/gi, ' ')
        .replace(/\b\d+\s*(?:gr|gms?|g|gramos|kilos?|kg)?\b/gi, ' ')
        .replace(/\b(?:unds?|unidades?|und|u)\b/gi, ' ')
        .replace(/\b(?:x|al|por|de|en|d\/|con|sin|del?)\b/gi, ' ')
        .replace(/[\(\)\[\],.:\-_/]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();

    // 7. Si queda texto residual válido no catalogado
    const isTrivial = /^(?:n\/?a|ningun[oa]|sin\s+especificaci[oó]n|est[aá]ndar)$/i.test(textToAnalyze);
    if (textToAnalyze.length > 2 && !/^\d+$/.test(textToAnalyze) && !isTrivial) {
        badges.push({
            type: 'custom',
            label: 'Especificación',
            text: textToAnalyze,
            color: '#475569',
            backgroundColor: '#F1F5F9',
            borderColor: '#CBD5E1'
        });
    }

    return badges;
}

/**
 * Detects whether an order is a Quality Replacement ($0 COP)
 * and extracts its linked parent order sequence / id if available.
 */
export interface OrderReplacementInfo {
    isReplacement: boolean;
    parentSequenceId?: string;
    parentOrderId?: string;
    sourcePqrId?: string;
    replacementType?: 'partial' | 'total';
    childReplacementSequenceId?: string;
    childReplacementOrderId?: string;
    childReplacementDeliveryDate?: string;
    notes?: string;
}

export const getOrderReplacementInfo = (order: any): OrderReplacementInfo => {
    if (!order) return { isReplacement: false };

    const logistics = order.logistics_data || {};
    const rawNotes = `${order.admin_notes || ''} ${order.special_notes || ''}`;
    const notes = rawNotes.toLowerCase();

    // Check if this order is a Parent Order that spawned a Child Replacement Order
    const childMatch = rawNotes.match(/\[HIJO_REPOSICION_D1:\s*#?(\d+)\s*\|\s*ID:\s*([a-f0-9-]{8,36})(?:\s*\|\s*ENTREGA:\s*([0-9-]+))?/i);
    const childReplacementSequenceId = childMatch ? childMatch[1] : undefined;
    const childReplacementOrderId = childMatch ? childMatch[2] : undefined;
    const childReplacementDeliveryDate = childMatch ? childMatch[3] : undefined;

    const isRep = Boolean(
        logistics.is_replacement ||
        logistics.parent_order_id ||
        notes.includes('[reposición de garantía') ||
        notes.includes('[reposicion de garantia') ||
        notes.includes('[anexión d+1') ||
        order.origin_source === 'customer_service' ||
        order.origin_source === 'customer_service_shortage_d1' ||
        (order.total === 0 && (notes.includes('pqr') || notes.includes('garantía') || notes.includes('garantia')))
    );

    if (!isRep) {
        return {
            isReplacement: false,
            childReplacementSequenceId,
            childReplacementOrderId,
            childReplacementDeliveryDate
        };
    }

    let parentSeq = logistics.parent_order_sequence;
    let parentId = logistics.parent_order_id;
    let sourcePqrId = logistics.source_pqr_id;

    if (!parentId) {
        const parentIdMatch = rawNotes.match(/PARENT_ORDER_ID:\s*([a-f0-9-]{8,36})/i);
        if (parentIdMatch) parentId = parentIdMatch[1];
    }

    if (!sourcePqrId) {
        const pqrIdMatch = rawNotes.match(/PQR_ID:\s*([a-f0-9-]{8,36})/i) || rawNotes.match(/PQR\s*#([a-f0-9-]{8,36})/i);
        if (pqrIdMatch) sourcePqrId = pqrIdMatch[1];
    }

    if (!parentSeq) {
        const match = rawNotes.match(/PEDIDO\s+HIJO\s+DE\s+#(\d+)/i) ||
                      rawNotes.match(/del\s+Pedido\s*#(\d+)/i) ||
                      notes.match(/pedido\s*(?:#|no\.?|num\.?)?\s*(\d{3,})/i) ||
                      notes.match(/#ped-(\d{3,})/i) ||
                      notes.match(/#(\d{4,})/i);
        if (match) {
            parentSeq = match[1];
        }
    }

    const replacementType: 'partial' | 'total' = notes.includes('rechazo total') ? 'total' : 'partial';

    return {
        isReplacement: true,
        parentSequenceId: parentSeq ? String(parentSeq) : undefined,
        parentOrderId: parentId,
        sourcePqrId,
        replacementType,
        childReplacementSequenceId,
        childReplacementOrderId,
        childReplacementDeliveryDate,
        notes: order.admin_notes || order.special_notes
    };
};

/**
 * Detects whether a customer profile corresponds to Colsubsidio (NIT 860007336 or company/contact name)
 */
export const isColsubsidioProfile = (profile: { company_name?: string | null; contact_name?: string | null; nit?: string | null } | null | undefined): boolean => {
    if (!profile) return false;
    const nit = (profile.nit || '').replace(/\D/g, '');
    if (nit.includes('860007336')) return true;
    const corpus = `${profile.company_name || ''} ${profile.contact_name || ''}`.toUpperCase();
    return corpus.includes('COLSUBSIDIO');
};

export interface OrderProcurementReferences {
    isColsubsidio: boolean;
    purchaseOrderNumber: string | null; // Formal OC
    solpedNumber: string | null;        // SOLPED
    status: 'oc_formalizada' | 'solped_provisional' | 'none';
    label: string;
}

/**
 * Extracts and unifies OC and SOLPED references from order fields, logistics_data and admin_notes
 */
export const getOrderProcurementReferences = (order: any): OrderProcurementReferences => {
    if (!order) {
        return { isColsubsidio: false, purchaseOrderNumber: null, solpedNumber: null, status: 'none', label: '' };
    }

    const logistics = order.logistics_data || {};
    const profile = order.profiles || {};
    const isColsubsidio = Boolean(logistics.is_colsubsidio) || 
        isColsubsidioProfile(profile) || 
        isColsubsidioProfile({ company_name: order.customer_name, nit: order.customer_nit });

    const notes = `${order.admin_notes || ''} ${order.special_notes || ''}`;

    // 1. Extract OC
    let oc = order.purchase_order_number || logistics.purchase_order_number || null;
    if (oc && oc.toUpperCase().startsWith('SOLPED:')) {
        oc = null;
    }
    if (!oc) {
        const ocMatch = notes.match(/\b(?:OC|O\.C\.|OCC|PO|ORDEN DE COMPRA)\s*[:#\s-]*([A-Za-z0-9\-_]{4,20})\b/i);
        if (ocMatch) {
            oc = ocMatch[1].trim();
        }
    }

    // 2. Extract SOLPED
    let solped = logistics.solped_number || null;
    if (!solped) {
        const solpedMatch = notes.match(/\b(?:SOLPED|SOLICITUD)\s*[:#\s-]*([0-9]{4,15})\b/i);
        if (solpedMatch) {
            solped = solpedMatch[1].trim();
        } else if (order.purchase_order_number && order.purchase_order_number.toUpperCase().startsWith('SOLPED:')) {
            solped = order.purchase_order_number.replace(/^SOLPED:\s*/i, '').trim();
        }
    }

    let status: 'oc_formalizada' | 'solped_provisional' | 'none' = 'none';
    let label = '';

    if (oc) {
        status = 'oc_formalizada';
        label = solped ? `OC: ${oc} · SOLPED: ${solped}` : `OC: ${oc}`;
    } else if (solped) {
        status = 'solped_provisional';
        label = `SOLPED: ${solped} (Pendiente OC)`;
    }

    return {
        isColsubsidio,
        purchaseOrderNumber: oc,
        solpedNumber: solped,
        status,
        label
    };
};



