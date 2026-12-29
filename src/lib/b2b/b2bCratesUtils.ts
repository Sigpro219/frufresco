import { getFriendlyOrderId } from '@/lib/orderUtils';

export interface B2BCrateBranchSummary {
    profileId: string;
    branchName: string;
    crateBalance: number;
    needsCrates: boolean;
}

export interface B2BCratePendingPickup {
    id: string;
    clientId: string;
    branchName: string | null;
    subject: string;
    description: string | null;
    status: string;
    createdAt: string;
}

export interface B2BCrateMovementRow {
    id: string;
    route_id?: string | null;
    order_id?: string | null;
    profile_id?: string | null;
    branch_name?: string | null;
    type?: string | null;
    movement_type?: string | null;
    quantity?: number | null;
    delivered_qty?: number | null;
    received_qty?: number | null;
    balance_after?: number | null;
    notes?: string | null;
    evidence_url?: string | null;
    created_at: string;
    orders?: {
        id: string;
        sequence_id?: number | null;
        created_at: string;
        delivery_date?: string | null;
    } | null;
}

export type B2BCrateMovementBucket = 'all' | 'exchange' | 'delivery' | 'pickup' | 'adjustment';

export interface CrateMovementClassification {
    kind: 'exchange' | 'damage' | 'warehouse_return' | 'yard_return' | 'delivery' | 'pickup' | 'adjustment';
    bucket: Exclude<B2BCrateMovementBucket, 'all'>;
    label: string;
}

export function classifyCrateMovement(mov: B2BCrateMovementRow): CrateMovementClassification {
    const delivered = Number(mov?.delivered_qty || 0);
    const received = Number(mov?.received_qty || 0);
    const movType = String(mov?.movement_type || '').trim().toLowerCase();
    const type = String(mov?.type || '').trim().toLowerCase();

    if (movType === 'crate_damage' || type === 'damage') {
        return { kind: 'damage', bucket: 'adjustment', label: 'Novedad / Daño de Canastilla' };
    }
    if (delivered > 0 && received > 0) {
        return { kind: 'exchange', bucket: 'exchange', label: 'Entrega y Recogida (Canje)' };
    }
    if (movType === 'yard_direct_return') {
        return { kind: 'yard_return', bucket: 'pickup', label: 'Retorno Directo a Patio' };
    }
    if (movType === 'warehouse_return') {
        return { kind: 'warehouse_return', bucket: 'pickup', label: 'Devolución Conciliada en Bodega' };
    }
    if (delivered > 0 || type === 'delivery') {
        return { kind: 'delivery', bucket: 'delivery', label: 'Entregadas (En Custodia)' };
    }
    if (received > 0 || type === 'pickup') {
        return { kind: 'pickup', bucket: 'pickup', label: 'Recogidas por Conductor' };
    }
    return { kind: 'adjustment', bucket: 'adjustment', label: 'Ajuste de Kardex' };
}

export function formatCrateOrderReference(mov: B2BCrateMovementRow): { label: string; orderId: string | null } {
    if (mov?.orders?.sequence_id) {
        const friendly = getFriendlyOrderId({
            created_at: mov.orders.created_at || mov.created_at,
            sequence_id: mov.orders.sequence_id,
            id: mov.order_id || mov.orders.id,
        });
        return {
            label: `Remisión ${friendly}`,
            orderId: mov.order_id || mov.orders.id || null,
        };
    }
    if (mov?.notes && String(mov.notes).trim()) {
        return {
            label: String(mov.notes).trim(),
            orderId: mov.order_id || null,
        };
    }
    return {
        label: `Movimiento #${String(mov?.id || '').substring(0, 8)}`,
        orderId: mov?.order_id || null,
    };
}

function normalizeText(val: string): string {
    return String(val || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/ce/g, 'se')
        .replace(/ci/g, 'si')
        .replace(/z/g, 's')
        .replace(/\s+/g, ' ')
        .trim();
}

export function matchesCrateOmnibox(mov: B2BCrateMovementRow, query: string): boolean {
    const trimmed = String(query || '').trim();
    if (!trimmed) return true;

    const classification = classifyCrateMovement(mov);
    const ref = formatCrateOrderReference(mov);
    const haystack = normalizeText(
        `${ref.label} ${classification.label} ${mov.notes || ''} ${mov.branch_name || ''} ${mov.orders?.sequence_id ?? ''}`
    );

    const orClauses = trimmed
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);

    return orClauses.some((clause) => {
        const tokens = clause.split(/\s+/).filter(Boolean);
        return tokens.every((tok) => {
            const normTok = normalizeText(tok.replace(/^#/, ''));
            return !normTok || haystack.includes(normTok);
        });
    });
}
