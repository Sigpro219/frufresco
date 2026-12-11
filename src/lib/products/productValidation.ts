/**
 * Poka-Yoke de Catálogo (SPEC §9.8.1):
 * Previene productos empacados/líquidos en 'Kg', pesos ficticios (0.1/0.3/0.5)
 * y productos activos sin Célula de Alistamiento (`buying_team`) o Sublista (`purchase_sublist`).
 */

export interface ProductValidationInput {
    name?: string | null;
    category?: string | null;
    unit_of_measure?: string | null;
    weight_kg?: number | null;
    is_active?: boolean | null;
    buying_team?: string | null;
    purchase_sublist?: string | null;
}

export interface ProductValidationResult {
    blockingErrors: string[];
    warnings: string[];
    suggestedUnit: 'Kg' | 'Unidad' | null;
    suggestedWeightKg: number | null;
}

const PACKAGED_LIQUID_REGEX = /\b(ml|cc|lt|lts|litro|litros|botella|vino|leche|aceite|frasco|lata|bidon|bid[oó]n|cubeta|sobre|bandeja)\b/i;
const DISCRETE_VOLUME_REGEX = /\b\d+(?:[.,]\d+)?\s*(?:ml|cc|lt|lts|litro|litros)\b/i;
const JUICE_PACKAGED_REGEX = /\b(jugo|zumo)\b/i;

/**
 * Extrae peso aproximado en Kg desde el nombre del producto (`ml`, `cc`, `lt`/`litro`, `g`/`gr`, `kg`).
 * Retorna `null` si no detecta una medida explícita.
 */
export function extractPackagingWeightKg(name?: string | null): number | null {
    const text = String(name || '').trim();
    if (!text) return null;

    const kgMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:kg|kilo|kilos)\b/i);
    if (kgMatch) {
        const val = parseFloat(kgMatch[1].replace(',', '.'));
        return Number.isFinite(val) && val > 0 ? Number(val.toFixed(3)) : null;
    }

    const ltMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:lt|lts|litro|litros)\b/i);
    if (ltMatch) {
        const val = parseFloat(ltMatch[1].replace(',', '.'));
        return Number.isFinite(val) && val > 0 ? Number(val.toFixed(3)) : null;
    }

    const mlMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:ml|cc)\b/i);
    if (mlMatch) {
        const val = parseFloat(mlMatch[1].replace(',', '.')) / 1000;
        return Number.isFinite(val) && val > 0 ? Number(val.toFixed(3)) : null;
    }

    const grMatch = text.match(/(\d+(?:[.,]\d+)?)\s*(?:g|gr|grs|gramos)\b/i);
    if (grMatch) {
        const val = parseFloat(grMatch[1].replace(',', '.')) / 1000;
        return Number.isFinite(val) && val > 0 ? Number(val.toFixed(3)) : null;
    }

    return null;
}

/**
 * Determina si un producto es claramente empacado o líquido y debería comercializarse por `'Unidad'`.
 * Evita falsos positivos en graneles (`DE`: Arroz, Azúcar) y frutas frescas (`FR`: Naranja de Jugo).
 */
export function isPackagedOrLiquidProduct(name?: string | null, category?: string | null): boolean {
    const cleanName = String(name || '').trim();
    const cleanCat = String(category || '').trim().toUpperCase();

    if (cleanCat === 'LA') return true;
    if (PACKAGED_LIQUID_REGEX.test(cleanName)) return true;

    if (cleanCat !== 'FR' && JUICE_PACKAGED_REGEX.test(cleanName) && DISCRETE_VOLUME_REGEX.test(cleanName)) {
        return true;
    }

    return false;
}

/**
 * Valida las 3 compuertas de catálogo antes de guardar o importar un producto.
 */
export function validateProductCatalogRules(input: ProductValidationInput): ProductValidationResult {
    const blockingErrors: string[] = [];
    const warnings: string[] = [];

    const unitNorm = String(input.unit_of_measure || 'Kg').trim().toLowerCase() === 'unidad' ? 'Unidad' : 'Kg';
    const isPackaged = isPackagedOrLiquidProduct(input.name, input.category);
    const extractedWeight = extractPackagingWeightKg(input.name);
    const weight = Number(input.weight_kg);

    if (input.is_active !== false) {
        if (!String(input.buying_team || '').trim()) {
            blockingErrors.push('Falta asignar la Célula de Alistamiento (buying_team) para productos activos.');
        }
        if (!String(input.purchase_sublist || '').trim()) {
            blockingErrors.push('Falta asignar la Sublista de Compras (purchase_sublist) para productos activos.');
        }
    }

    if (unitNorm === 'Kg' && isPackaged) {
        warnings.push(
            `El producto "${input.name || ''}" parece líquido o empacado y está en "Kg". Según SPEC §9.8.1 debería ir en "Unidad". ¿Confirmas guardarlo por Kg a granel?`
        );
    }

    if (unitNorm === 'Unidad') {
        if (!Number.isFinite(weight) || weight <= 0) {
            blockingErrors.push('Para productos en "Unidad", el Peso Unit. (kg) debe ser mayor a 0.');
        } else if (
            (Math.abs(weight - 0.1) < 0.0001 || Math.abs(weight - 0.3) < 0.0001) &&
            (extractedWeight === null || Math.abs(extractedWeight - weight) > 0.02)
        ) {
            warnings.push(
                `El Peso Unit. (${weight} kg) parece genérico y no coincide con el empaque del nombre${extractedWeight ? ` (sugerido ~${extractedWeight} kg)` : ''}. ¿Confirmas que pesa exactamente ${weight} kg en báscula?`
            );
        }
    }

    return {
        blockingErrors,
        warnings,
        suggestedUnit: isPackaged ? 'Unidad' : null,
        suggestedWeightKg: extractedWeight,
    };
}
