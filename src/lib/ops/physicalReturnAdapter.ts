export type PhysicalReturnVerificationStatus =
    | 'pending_ops_integration'
    | 'verified_returned'
    | 'not_returned';

export interface PhysicalReturnEvidenceResult {
    status: PhysicalReturnVerificationStatus;
    badgeLabel: string;
    detailMessage: string;
    tagDetected: 'SI' | 'NO' | null;
    opsModuleConnected: boolean;
}

/**
 * Clean Boundary Harness ("cable pelado") para conectar en el futuro
 * el módulo de Devoluciones Físicas de OPS con la aprobación comercial de Notas Crédito (F15).
 */
export function resolvePhysicalReturnEvidence(params: {
    orderId: string | null | undefined;
    productIds?: Array<string | null | undefined>;
    returnNotes?: Array<string | null | undefined>;
}): PhysicalReturnEvidenceResult {
    const combinedNotes = (params.returnNotes || []).filter(Boolean).join(' | ');
    const match = combinedNotes.match(/\[RETORNO_FISICO:\s*(SI|NO)\]/i);
    const tagDetected = match ? (match[1].toUpperCase() as 'SI' | 'NO') : null;

    return {
        status: 'pending_ops_integration',
        badgeLabel: 'Pendiente integración OPS (Devoluciones)',
        detailMessage:
            tagDetected === 'SI'
                ? 'Calidad reportó retorno físico [RETORNO_FISICO: SI]. Verificación automática contra OPS Devoluciones pendiente de conexión.'
                : tagDetected === 'NO'
                    ? 'Calidad reportó sin retorno físico [RETORNO_FISICO: NO]. Verificación automática contra OPS Devoluciones pendiente de conexión.'
                    : 'Módulo de Devoluciones Físicas en OPS aún no conectado; valida con el soporte de Calidad antes de aprobar.',
        tagDetected,
        opsModuleConnected: false,
    };
}
