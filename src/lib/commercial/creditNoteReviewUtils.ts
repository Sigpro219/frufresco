export const BLOCKED_NC_REVIEW_ROLES = new Set([
    'customer_service',
    'driver',
    'picker',
    'warehouse',
    'b2b_client',
    'b2c_client',
    'client',
]);

/**
 * Anti auto-aprobación (Escenario 521 F15): Calidad y roles operativos no pueden
 * aprobar ni rechazar Notas Crédito comerciales.
 */
export function isRoleAllowedToReviewCreditNotes(role: string | null | undefined): boolean {
    const normalized = String(role || '').trim().toLowerCase();
    if (!normalized) return false;
    return !BLOCKED_NC_REVIEW_ROLES.has(normalized);
}

/**
 * Extrae el prefijo hexadecimal de 8 caracteres de un texto `PQR #xxxxxxxx`.
 */
export function extractShortPqrIdFromReason(reason: string | null | undefined): string | null {
    if (!reason) return null;
    const match = String(reason).match(/PQR\s*#([a-f0-9]{8})/i);
    return match ? match[1].toLowerCase() : null;
}

export interface PendingCreditNoteRowLike {
    id: string;
    order_id?: string | null;
    pqr_id?: string | null;
    product_id?: string | null;
    quantity_returned?: number | string | null;
    calculated_amount?: number | string | null;
    reason?: string | null;
    notes?: string | null;
    status?: string | null;
    source?: string | null;
    photo_url?: string | null;
    reference_invoice_number?: string | null;
    created_at?: string | null;
    products?: {
        id?: string | null;
        name?: string | null;
        accounting_id?: string | number | null;
        unit_of_measure?: string | null;
    } | null;
    orders?: {
        id?: string | null;
        sequence_id?: number | null;
        delivery_date?: string | null;
        total?: number | null;
        admin_notes?: string | null;
        profiles?: {
            id?: string | null;
            company_name?: string | null;
            razon_social?: string | null;
            nit?: string | null;
        } | Array<{
            id?: string | null;
            company_name?: string | null;
            razon_social?: string | null;
            nit?: string | null;
        }> | null;
    } | null;
}

export interface GroupedPendingCreditNoteRequest<T extends PendingCreditNoteRowLike = PendingCreditNoteRowLike> {
    groupKey: string;
    pqrId: string | null;
    shortPqrId: string | null;
    orderId: string | null;
    sequenceId: number | null;
    clientName: string;
    referenceInvoiceNumber: string | null;
    totalAmount: number;
    createdAt: string | null;
    returnIds: string[];
    rows: T[];
}

/**
 * Agrupa atómicamente múltiples filas `billing_returns` pertenecientes a la misma
 * solicitud de Nota Crédito (`pqr_id || shortPqrId || order_id`) para aprobar/rechazar en bloque.
 */
export function groupPendingCreditNotesByPqr<T extends PendingCreditNoteRowLike>(
    rows: T[]
): GroupedPendingCreditNoteRequest<T>[] {
    const groupsMap = new Map<string, GroupedPendingCreditNoteRequest<T>>();

    for (const row of rows || []) {
        if (row.source !== 'pqr_nota_credito' || row.status !== 'pending_review') continue;

        const shortPqrId = extractShortPqrIdFromReason(row.reason);
        const orderId = row.order_id || null;
        const pqrId = row.pqr_id || null;

        const groupKey = pqrId
            ? `pqr:${pqrId}`
            : shortPqrId
                ? `short:${shortPqrId}:ord:${orderId || 'none'}`
                : `ord:${orderId || row.id}`;

        const rawProf = row.orders?.profiles;
        const prof = Array.isArray(rawProf) ? rawProf[0] : rawProf;
        const clientName = prof?.company_name || prof?.razon_social || 'Cliente B2B';

        let existing = groupsMap.get(groupKey);
        if (!existing) {
            existing = {
                groupKey,
                pqrId,
                shortPqrId,
                orderId,
                sequenceId: row.orders?.sequence_id ?? null,
                clientName,
                referenceInvoiceNumber: row.reference_invoice_number || (row.orders?.sequence_id ? `FV-${row.orders.sequence_id}` : null),
                totalAmount: 0,
                createdAt: row.created_at || null,
                returnIds: [],
                rows: [],
            };
            groupsMap.set(groupKey, existing);
        }

        existing.rows.push(row);
        existing.returnIds.push(row.id);
        existing.totalAmount = Math.round((existing.totalAmount + (Number(row.calculated_amount) || 0)) * 100) / 100;
        if (!existing.pqrId && pqrId) existing.pqrId = pqrId;
    }

    return Array.from(groupsMap.values()).sort((a, b) =>
        String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
}

export function buildRejectedCreditNotePqrTag(params: {
    bogotaDate: string;
    actorName: string;
    reason: string;
}): string {
    return `[NC_RECHAZADA_COMERCIAL | ${params.bogotaDate} | Por: ${params.actorName}]: ${params.reason}`;
}
