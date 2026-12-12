import { INVENTORY_MOVEMENT_SUBTYPES } from '@/lib/constants';
import { parseBlindCountQuantity } from '@/lib/pricingUtils';

export type ClearableBalanceColumn = 'F' | 'G' | 'Q' | 'T';

export const CLEARABLE_BALANCE_COLUMNS: ReadonlySet<string> = new Set<ClearableBalanceColumn>([
    'F',
    'G',
    'Q',
    'T',
]);

export const CLEARABLE_COLUMN_META: Record<
    ClearableBalanceColumn,
    { label: string; shortLabel: string; description: string }
> = {
    F: {
        label: 'Col F · Correcciones',
        shortLabel: 'Correcciones',
        description: 'Ajustes y correcciones manuales registrados en el día.',
    },
    G: {
        label: 'Col G · Compras del Día',
        shortLabel: 'Compras',
        description: 'Planillas OCR de recepción de compras y ajustes manuales en Col G.',
    },
    Q: {
        label: 'Col Q · Desperdicio / Mermas',
        shortLabel: 'Desperdicio',
        description: 'Mermas y desperdicios cargados en el día.',
    },
    T: {
        label: 'Col T · Conteo Físico Bodega',
        shortLabel: 'Conteo Físico',
        description: 'Conteos físicos a ciegas (planillas OCR o registros manuales de cierre).',
    },
};

export interface ClearableMovementLike {
    id: string;
    product_id?: string;
    quantity?: number | null;
    type?: string | null;
    reference_type?: string | null;
    reference_id?: string | null;
    status_to?: string | null;
    notes?: string | null;
    created_at?: string;
}

export interface ClearableBatchGroup {
    batchKey: string;
    batchLabel: string;
    isManual: boolean;
    count: number;
    totalQuantity: number;
    movementIds: string[];
}

export const MANUAL_BATCH_KEY = '__MANUAL__';
export const MANUAL_BATCH_LABEL = 'Ajustes manuales en sábana';

export function isClearableBalanceColumn(colKey: string): colKey is ClearableBalanceColumn {
    return CLEARABLE_BALANCE_COLUMNS.has(colKey);
}

/**
 * Determines whether a movement belongs to Sandbox mode.
 */
export function isMovementSandbox(m: Pick<ClearableMovementLike, 'reference_type' | 'notes'>): boolean {
    const ref = (m.reference_type || '').toLowerCase();
    const notes = m.notes || '';
    return ref.startsWith('sandbox_') || notes.includes('[SANDBOX]');
}

/**
 * Matches a movement against a specific clearable balance column, enforcing strict
 * Oficial vs. Sandbox isolation and unified `sandbox_` reference normalization.
 */
export function matchesClearableBalanceColumn(
    m: ClearableMovementLike,
    columnKey: ClearableBalanceColumn,
    isSandbox: boolean
): boolean {
    const sb = isMovementSandbox(m);
    if (isSandbox ? !sb : sb) {
        return false;
    }

    const rawRef = (m.reference_type || '').toLowerCase().trim();
    const normalizedRef = rawRef.replace(/^sandbox_/, '');
    const movType = (m.type || '').toLowerCase().trim();
    const notes = m.notes || '';

    if (columnKey === 'F') {
        return normalizedRef === INVENTORY_MOVEMENT_SUBTYPES.CORRECTION;
    }

    if (columnKey === 'G') {
        return (
            movType === 'entry' &&
            (normalizedRef === 'purchase_reception' ||
                normalizedRef === 'purchase' ||
                normalizedRef === 'entry') &&
            m.status_to !== 'in_process' &&
            m.status_to !== 'rejected'
        );
    }

    if (columnKey === 'Q') {
        return normalizedRef === INVENTORY_MOVEMENT_SUBTYPES.WASTE_DAMAGE;
    }

    if (columnKey === 'T') {
        return (
            normalizedRef === INVENTORY_MOVEMENT_SUBTYPES.BLIND_COUNT ||
            normalizedRef === 'blind_count' ||
            notes.includes('Cruce a ciegas')
        );
    }

    return false;
}

/**
 * Extracts a normalized batch key/label from OCR `[Archivo: ...]` tags in `notes`.
 * Groups multi-page scans (e.g., `CamScanner 5-12-26 14.22 - Pág 1..10.jpg`) together.
 */
export function extractSheetBatchInfo(notes?: string | null): {
    batchKey: string;
    batchLabel: string;
    isManual: boolean;
} {
    const rawNotes = notes || '';
    const match = rawNotes.match(/\[Archivo:\s*([^\]]+)\]/i);
    if (!match || !match[1]) {
        return {
            batchKey: MANUAL_BATCH_KEY,
            batchLabel: MANUAL_BATCH_LABEL,
            isManual: true,
        };
    }

    const normalized = match[1]
        .replace(/\s*-\s*P[aá]g(?:ina)?\s*\d+.*$/i, '')
        .trim();

    if (!normalized) {
        return {
            batchKey: MANUAL_BATCH_KEY,
            batchLabel: MANUAL_BATCH_LABEL,
            isManual: true,
        };
    }

    return {
        batchKey: `file:${normalized.toLowerCase()}`,
        batchLabel: normalized,
        isManual: false,
    };
}

/**
 * Computes the display quantity for a movement in a given clearable column.
 */
export function computeMovementClearQty(
    m: Pick<ClearableMovementLike, 'quantity' | 'notes'>,
    columnKey: ClearableBalanceColumn
): number {
    if (columnKey === 'T') {
        const parsed = parseBlindCountQuantity(m.notes);
        if (parsed !== null && Number.isFinite(parsed)) {
            return Math.abs(parsed);
        }
    }
    return Math.abs(Number(m.quantity) || 0);
}

/**
 * Groups matching movements into deterministic batches sorted with OCR files first
 * (largest count first) and manual adjustments last.
 */
export function groupMovementsByClearableBatch(
    movements: ClearableMovementLike[],
    columnKey: ClearableBalanceColumn,
    isSandbox: boolean
): ClearableBatchGroup[] {
    const map = new Map<string, ClearableBatchGroup>();

    for (const m of movements) {
        if (!matchesClearableBalanceColumn(m, columnKey, isSandbox)) {
            continue;
        }
        const { batchKey, batchLabel, isManual } = extractSheetBatchInfo(m.notes);
        const qty = computeMovementClearQty(m, columnKey);

        let group = map.get(batchKey);
        if (!group) {
            group = {
                batchKey,
                batchLabel,
                isManual,
                count: 0,
                totalQuantity: 0,
                movementIds: [],
            };
            map.set(batchKey, group);
        }
        group.count += 1;
        group.totalQuantity = Number((group.totalQuantity + qty).toFixed(4));
        if (m.id) {
            group.movementIds.push(m.id);
        }
    }

    return Array.from(map.values()).sort((a, b) => {
        if (a.isManual !== b.isManual) return a.isManual ? 1 : -1;
        if (b.count !== a.count) return b.count - a.count;
        return a.batchLabel.localeCompare(b.batchLabel, 'es');
    });
}
