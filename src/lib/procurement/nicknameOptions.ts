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
