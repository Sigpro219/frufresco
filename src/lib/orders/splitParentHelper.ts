/**
 * Helper puro para obtener el ID del pedido padre de una Remisión $0 generada por Split A/B.
 * Exige `is_off_agreement_split === true` para evitar colisión con reposiciones de garantía (`is_replacement`),
 * y soporta retrocompatibilidad con órdenes antiguas guardadas con `parent_agreement_order_id`.
 */
export function getSplitParentOrderId(logisticsData: unknown): string | null {
    if (!logisticsData || typeof logisticsData !== 'object') return null;
    const log = logisticsData as Record<string, unknown>;
    if (!log.is_off_agreement_split) return null;
    const rawParent = log.parent_order_id ?? log.parent_agreement_order_id;
    if (typeof rawParent !== 'string') return null;
    const trimmed = rawParent.trim();
    return trimmed.length > 0 ? trimmed : null;
}
