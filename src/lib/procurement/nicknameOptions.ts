export interface NicknameExceptionRecord {
    customer_id?: string | null;
    product_id?: string | null;
    picking_note?: string | null;
    preferred_options?: Record<string, unknown> | null;
}

export type NicknamesMap = Record<string, NicknameExceptionRecord>;

const CHUNK_SIZE = 250;

function chunkArray<T>(arr: T[], size: number): T[][] {
    const out: T[][] = [];
    for (let i = 0; i < arr.length; i += size) {
        out.push(arr.slice(i, i + size));
    }
    return out;
}

export function buildNicknamesMap(rows: NicknameExceptionRecord[] | null | undefined): NicknamesMap {
    const map: NicknamesMap = {};
    (rows || []).forEach((row) => {
        if (row?.customer_id && row?.product_id) {
            map[`${row.customer_id}::${row.product_id}`] = row;
        }
    });
    return map;
}

/**
 * Filtra y resuelve excepciones de `product_nicknames` exclusivamente para la sucursal (`profileId`)
 * y su Casa Matriz (`parentId`), descartando cualquier sucursal hermana u otro cliente.
 * Precedencia absoluta por `product_id`: sucursal (`profileId`) sobrescribe a matriz (`parentId`),
 * incluso cuando la fila de sucursal tiene `preferred_options: {}`.
 */
export function resolveEffectiveClientExceptions<T extends NicknameExceptionRecord>(
    rows: T[] | null | undefined,
    profileId?: string | null,
    parentId?: string | null
): T[] {
    if (!profileId || !Array.isArray(rows) || rows.length === 0) return [];
    const hasDistinctParent = Boolean(parentId && parentId !== profileId);
    const parentByProduct = new Map<string, T>();
    const branchByProduct = new Map<string, T>();

    for (const row of rows) {
        if (!row || !row.product_id || !row.customer_id) continue;
        if (row.customer_id === profileId) {
            branchByProduct.set(row.product_id, row);
        } else if (hasDistinctParent && row.customer_id === parentId) {
            parentByProduct.set(row.product_id, row);
        }
    }

    const resolvedByProduct = new Map<string, T>(parentByProduct);
    branchByProduct.forEach((branchRow, productId) => {
        resolvedByProduct.set(productId, branchRow);
    });

    return Array.from(resolvedByProduct.values());
}

const NON_PREFERENCE_OPTION_KEYS = new Set([
    'nota_alistamiento',
    'nota alistamiento',
    'nota de alistamiento',
    'picking_note',
    'nota_picking',
]);

/**
 * Sanitiza `preferred_options` antes de persistir en `product_nicknames`:
 * - Excluye claves internas (`_...`), notas de alistamiento y valores vacíos.
 * - Valida contra `productOptionsConfig` mapeando bidireccionalmente `Gramaje` <-> `Gramaje frutas`.
 * - Despoja sufijo `|...` para suprimir `Maduro`/`Madura` en `Maduración`/`Punto` (Escenario 324).
 * - Excluye defaults triviales (`Gramaje: Estándar`, `Presentación: Kg` en productos Kg).
 */
export function sanitizePreferredOptionsForSave(
    optionsToSave: Record<string, unknown> | null | undefined,
    productOptionsConfig?: Array<{ name?: string | null }> | null,
    productUnitOfMeasure?: string | null
): Record<string, string> {
    if (!optionsToSave || typeof optionsToSave !== 'object' || Array.isArray(optionsToSave)) {
        return {};
    }
    if (!Array.isArray(productOptionsConfig) || productOptionsConfig.length === 0) {
        return {};
    }

    const canonicalByLower = new Map<string, string>();
    for (const opt of productOptionsConfig) {
        const trimmedName = typeof opt?.name === 'string' ? opt.name.trim() : '';
        if (!trimmedName) continue;
        const lowerName = trimmedName.toLowerCase();
        canonicalByLower.set(lowerName, trimmedName);
        if (lowerName === 'gramaje frutas' && !canonicalByLower.has('gramaje')) {
            canonicalByLower.set('gramaje', trimmedName);
        } else if (lowerName === 'gramaje' && !canonicalByLower.has('gramaje frutas')) {
            canonicalByLower.set('gramaje frutas', trimmedName);
        }
    }

    if (canonicalByLower.size === 0) return {};

    const isBaseKg = Boolean(
        productUnitOfMeasure &&
        /^(kg|kilo|kilos|kilogramo|kilogramos)$/i.test(String(productUnitOfMeasure).trim())
    );

    const sanitized: Record<string, string> = {};
    for (const [rawKey, rawVal] of Object.entries(optionsToSave)) {
        const keyTrimmed = rawKey.trim();
        if (!keyTrimmed || keyTrimmed.startsWith('_')) continue;
        const keyLower = keyTrimmed.toLowerCase();
        if (NON_PREFERENCE_OPTION_KEYS.has(keyLower)) continue;

        const canonicalKey = canonicalByLower.get(keyLower);
        if (!canonicalKey) continue;

        if (typeof rawVal !== 'string') continue;
        const trimmedVal = rawVal.trim();
        if (!trimmedVal) continue;

        const cleanPart = (trimmedVal.includes('|') ? trimmedVal.split('|')[0] : trimmedVal).trim();
        const cleanNorm = cleanPart
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '');
        const canonicalLower = canonicalKey.toLowerCase();

        if ((canonicalLower.includes('madura') || canonicalLower === 'punto') && (cleanNorm === 'maduro' || cleanNorm === 'madura')) {
            continue;
        }
        if (canonicalLower.includes('gramaje') && cleanNorm === 'estandar') {
            continue;
        }
        if (
            isBaseKg &&
            (canonicalLower.includes('presentaci') || canonicalLower.includes('unidad')) &&
            (cleanNorm === 'kg' || cleanNorm === 'kilo' || cleanNorm === 'kilogramo')
        ) {
            continue;
        }

        sanitized[canonicalKey] = trimmedVal;
    }

    return sanitized;
}

/**
 * Consulta `product_nicknames` filtrando por `customer_id` y `product_id` con chunking seguro.
 */
export async function fetchNicknamesMap(
    supabase: any,
    clientIds: (string | null | undefined)[],
    productIds: (string | null | undefined)[]
): Promise<NicknamesMap> {
    const uniqueClients = Array.from(new Set(clientIds.filter((id): id is string => Boolean(id))));
    const uniqueProducts = Array.from(new Set(productIds.filter((id): id is string => Boolean(id))));
    if (uniqueClients.length === 0 || uniqueProducts.length === 0) return {};

    const clientChunks = chunkArray(uniqueClients, CHUNK_SIZE);
    const productChunks = chunkArray(uniqueProducts, CHUNK_SIZE);
    const allRows: NicknameExceptionRecord[] = [];

    for (const cChunk of clientChunks) {
        for (const pChunk of productChunks) {
            const { data } = await supabase
                .from('product_nicknames')
                .select('customer_id, product_id, picking_note, preferred_options')
                .in('customer_id', cChunk)
                .in('product_id', pChunk);
            if (Array.isArray(data) && data.length > 0) {
                allRows.push(...data);
            }
        }
    }

    return buildNicknamesMap(allRows);
}

/**
 * Fallback estricto por fila: sucursal (`profileId`) tiene precedencia total sobre matriz (`parentId`).
 */
export function lookupNicknameException(
    nicknamesMap: NicknamesMap,
    profileId?: string | null,
    parentId?: string | null,
    productId?: string | null
): NicknameExceptionRecord | undefined {
    if (!productId) return undefined;
    if (profileId && nicknamesMap[`${profileId}::${productId}`]) {
        return nicknamesMap[`${profileId}::${productId}`];
    }
    if (parentId && nicknamesMap[`${parentId}::${productId}`]) {
        return nicknamesMap[`${parentId}::${productId}`];
    }
    return undefined;
}

/**
 * Fusiona `preferred_options` y `picking_note` del cliente sobre `rawOptions` respetando:
 * 1) Lápida opt-out `_preferred_applied === true` (si el operador anuló la preferencia, no se re-impone).
 * 2) Prioridad absoluta a claves explícitas en `rawOptions` (ej. `Maduración: "Maduro"`).
 * 3) Escenario 474: `nota_alistamiento` solo si la clave no existe en `rawOptions`.
 */
export function resolveEffectiveSelectedOptions(
    rawOptions: Record<string, any> | null | undefined,
    exc?: NicknameExceptionRecord | null
): Record<string, any> {
    const raw = rawOptions && typeof rawOptions === 'object' ? rawOptions : {};
    const hasOptOutTombstone = raw._preferred_applied === true;

    const basePreferred =
        !hasOptOutTombstone && exc?.preferred_options && typeof exc.preferred_options === 'object'
            ? exc.preferred_options
            : {};

    const merged: Record<string, any> = {
        ...basePreferred,
        ...raw,
    };

    const hasExplicitNotaKey = Object.prototype.hasOwnProperty.call(merged, 'nota_alistamiento');
    if (!hasExplicitNotaKey && exc?.picking_note && typeof exc.picking_note === 'string' && exc.picking_note.trim()) {
        const hasPicking =
            merged.nota_alistamiento ||
            merged['Nota alistamiento'] ||
            merged['Nota de alistamiento'] ||
            merged.picking_note ||
            merged.nota_picking;
        if (!hasPicking) {
            merged.nota_alistamiento = exc.picking_note.trim();
        }
    }

    return merged;
}
