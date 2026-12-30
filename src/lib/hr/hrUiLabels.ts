const fallbackHumanize = (raw: string | null | undefined, empty = 'Sin definir'): string => {
    const clean = String(raw || '').trim();
    if (!clean) return empty;
    return clean.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
};

const lookup = (map: Record<string, string>, raw: string | null | undefined, empty = 'Sin definir'): string => {
    const key = String(raw || '').trim().toLowerCase();
    if (!key) return empty;
    return map[key] || fallbackHumanize(raw, empty);
};

export const formatHrRoleLabel = (role: string | null | undefined): string =>
    lookup({ sys_admin: 'Administrador del Sistema', admin: 'Administrador de Talento Humano', manager: 'Jefe de Talento Humano', assistant: 'Auxiliar de Talento Humano', auditor: 'Revisor (Solo lectura)' }, role, 'Colaborador');

export const formatEmploymentStatusLabel = (status: string | null | undefined): string =>
    lookup({ active: 'Activo', incapacitated: 'Incapacitado', vacation: 'En vacaciones', suspended: 'Suspendido', retiro_en_proceso: 'Retiro en proceso', retirado: 'Retirado' }, status, 'Activo');

export const formatContractTypeLabel = (type: string | null | undefined, stage?: string | null): string => {
    const t = String(type || '').trim().toLowerCase();
    if (t === 'termino_indefinido' || !t) return 'Término indefinido';
    if (t === 'aprendizaje') {
        const s = String(stage || '').trim().toLowerCase();
        if (s === 'lectiva') return 'Aprendizaje SENA (Lectiva)';
        if (s === 'practica') return 'Aprendizaje SENA (Práctica)';
        return 'Aprendizaje SENA';
    }
    return fallbackHumanize(type);
};

export const formatPunchTypeLabel = (type: string | null | undefined): string =>
    lookup({ clock_in: 'Entrada', lunch_out: 'Salida almuerzo', lunch_in: 'Regreso almuerzo', clock_out: 'Salida', break_out: 'Inicio pausa', break_in: 'Fin pausa' }, type);

export const formatPunchMethodLabel = (method: string | null | undefined): string =>
    lookup({ face_liveness: 'Reconocimiento facial', qr_fallback: 'Código QR', doc_fallback: 'Cédula', manual_hr: 'Registro manual' }, method);

export const formatPunchStatusLabel = (status: string | null | undefined, isOddUnresolved?: boolean): string =>
    isOddUnresolved
        ? 'Salida pendiente'
        : lookup({ verified: 'Verificada', pending_review: 'Pendiente revisión', approved: 'Aprobada', rejected: 'Rechazada' }, status);

export const formatApprovalStatusLabel = (status: string | null | undefined): string =>
    lookup({ suggested: 'Por aprobar', pending: 'Pendiente', approved: 'Aprobada', applied: 'Aplicada en nómina', rejected: 'Rechazada', voided: 'Anulada' }, status);

export const formatLoanStatusLabel = (status: string | null | undefined): string =>
    lookup({ pending_approval: 'Por aprobar', active: 'Activo', paid: 'Pagado', settled_on_termination: 'Saldado en liquidación', cancelled: 'Cancelado' }, status);

export const formatLoanBasisLabel = (basis: string | null | undefined): string =>
    lookup({ monthly_flat: 'Interés mensual fijo', fortnightly_flat: 'Interés quincenal fijo', total_flat: 'Interés único fijo', none: 'Sin interés (0%)' }, basis);

export const formatRncStatusLabel = (status: string | null | undefined): string =>
    lookup({ pending_collaborator_map: 'Falta asignar', pending_hr_review: 'En revisión TH', approved_for_payroll: 'Aprobado para nómina', postponed: 'Pospuesto', deferred_to_loan: 'Diferido a cuotas', waived: 'Condonado', applied: 'Aplicado en nómina' }, status);

export const formatPeriodStatusLabel = (status: string | null | undefined): string =>
    lookup({ draft: 'Borrador', closed: 'Cerrada', reopened: 'Reabierta', voided: 'Anulada' }, status);

export const formatSettlementTypeLabel = (type: string | null | undefined): string =>
    lookup({ final_termination: 'Liquidación definitiva', prima_s1: 'Prima 1er semestre', prima_s2: 'Prima 2do semestre', cesantias_annual: 'Cesantías anuales', cesantias_interest: 'Intereses de cesantías' }, type);

export const formatVacationEntryLabel = (entryType: string | null | undefined, direction?: string | null): string => {
    const base = lookup({ taken: 'Disfrute', compensated: 'Compensación en dinero', adjustment: 'Ajuste manual', opening_balance: 'Saldo inicial', termination_payout: 'Liquidación definitiva' }, entryType);
    const dirKey = String(direction || '').trim().toLowerCase();
    if (!dirKey) return base;
    const dirLabel = dirKey === 'credit' ? 'Suma' : dirKey === 'debit' ? 'Descuento' : fallbackHumanize(direction);
    return `${base} (${dirLabel})`;
};

export const formatAuditModuleLabel = (mod: string | null | undefined): string =>
    lookup({ hr: 'Talento Humano', payroll: 'Nómina', biometrics: 'Biometría', security: 'Seguridad', settings: 'Configuración' }, mod);

export const formatAuditActionLabel = (action: string | null | undefined): string =>
    lookup({
        collaborator_created: 'Colaborador creado',
        collaborator_updated: 'Expediente actualizado',
        biometric_enrolled: 'Rostro registrado',
        biometric_revoked: 'Registro facial revocado',
        punch_created: 'Marcación registrada',
        punch_approved: 'Marcación aprobada',
        payroll_generated: 'Quincena calculada',
        payroll_closed: 'Quincena cerrada',
        payroll_reopened: 'Quincena reabierta',
        loan_created: 'Préstamo radicado',
        loan_approved: 'Préstamo aprobado',
        settings_updated: 'Configuración actualizada',
        kiosk_token_rotated: 'Código de estación renovado',
    }, action);

const DETAIL_KEY_LABELS: Record<string, string> = {
    period_id: 'Periodo',
    half_label: 'Quincena',
    collaborator_id: 'Colaborador',
    collaborator_name: 'Colaborador',
    amount_cop: 'Valor',
    principal_cop: 'Capital',
    status: 'Estado',
    reason: 'Motivo',
    method: 'Método',
    punch_type: 'Marca',
    section: 'Sección',
    count: 'Cantidad',
};

export const formatAuditDetailsSummary = (details: unknown): string => {
    if (!details || typeof details !== 'object') return String(details || 'Sin detalles adicionales').slice(0, 160);
    const entries = Object.entries(details as Record<string, unknown>)
        .filter(([, v]) => v !== null && v !== undefined && String(v).trim() !== '')
        .slice(0, 4)
        .map(([k, v]) => `${DETAIL_KEY_LABELS[k] || fallbackHumanize(k)}: ${typeof v === 'object' ? 'registrado' : String(v)}`);
    const text = entries.join(' · ') || 'Sin detalles adicionales';
    return text.length > 160 ? `${text.slice(0, 157)}...` : text;
};

export const formatEntrySideLabel = (side: string | null | undefined): string =>
    lookup({ debit: 'Débito', credit: 'Crédito' }, side);

export const formatPucThirdPartyLabel = (mode: string | null | undefined): string =>
    lookup({ collaborator: 'Colaborador', company: 'Empresa', entity_eps: 'EPS', entity_afp: 'Fondo de Pensión (AFP)', entity_arl: 'ARL', entity_ccf: 'Caja de Compensación', entity_cesantias: 'Fondo de Cesantías' }, mode);

export const formatDocExpirationStatusLabel = (expSt: string | null | undefined): string =>
    lookup({ valid: 'Vigente', expiring_soon: 'Por vencer', expired: 'Vencido' }, expSt);

export const formatOperationalRoleSourceLabel = (source: string | null | undefined): string =>
    lookup({ hr: 'Talento Humano', ops_backup: 'Respaldo operativo' }, source);

export const formatHistoryEventTypeLabel = (eventType: string | null | undefined): string =>
    lookup({ hire: 'Ingreso', termination_phase1: 'Inicio de retiro', termination_phase2: 'Retiro definitivo', rehire: 'Reingreso', salary_change: 'Cambio salarial' }, eventType);

export const formatPaymentMethodLabel = (method: string | null | undefined): string =>
    lookup({ payroll_deduction: 'Descuento por nómina', wompi: 'Pago en línea', cash: 'Efectivo', transfer: 'Transferencia' }, method);

export const formatPaymentStatusLabel = (status: string | null | undefined): string =>
    lookup({ pending: 'Pendiente', paid: 'Pagado', approved: 'Aprobado', payroll_pending: 'Por descontar en nómina' }, status);

export const formatTerminationCauseLabel = (cause: string | null | undefined): string =>
    lookup({
        sin_justa_causa: 'Terminación sin justa causa',
        con_justa_causa: 'Terminación con justa causa',
        renuncia: 'Renuncia voluntaria',
        mutuo_acuerdo: 'Mutuo acuerdo',
        vencimiento_termino: 'Vencimiento de término fijo / aprendizaje',
        periodo_prueba: 'Terminación en periodo de prueba',
        pension: 'Pensión de vejez / invalidez',
    }, cause, 'Sin registrar');

export const formatHrStatusLabel = (status: string | null | undefined): string =>
    lookup({
        draft: 'Borrador',
        approved: 'Aprobado',
        paid: 'Pagado',
        void: 'Anulado',
        voided: 'Anulado',
        pending: 'Pendiente',
        closed: 'Cerrado',
        reopened: 'Reabierto',
        active: 'Activo',
        cancelled: 'Cancelado',
    }, status, 'Sin definir');

export function normalizeColombianPhone(
    raw: string | null | undefined
): { ok: true; value: string | null } | { ok: false; error: string } {
    const trimmed = String(raw ?? '').trim();
    if (!trimmed) return { ok: true, value: null };
    const cleaned = trimmed.replace(/[\s().-]+/g, '');
    if (/^\+573\d{9}$/.test(cleaned)) return { ok: true, value: cleaned };
    if (/^573\d{9}$/.test(cleaned)) return { ok: true, value: `+${cleaned}` };
    if (/^3\d{9}$/.test(cleaned)) return { ok: true, value: `+57${cleaned}` };
    if (/^\+5760\d{8}$/.test(cleaned)) return { ok: true, value: cleaned };
    if (/^5760\d{8}$/.test(cleaned)) return { ok: true, value: `+${cleaned}` };
    if (/^60\d{8}$/.test(cleaned)) return { ok: true, value: `+57${cleaned}` };
    if (/^\+?[1-9]\d{6,14}$/.test(cleaned)) {
        return { ok: true, value: cleaned.startsWith('+') ? cleaned : `+57${cleaned}` };
    }
    return {
        ok: false,
        error: 'Teléfono inválido. Use formato colombiano (+573XXXXXXXXX, 3XXXXXXXXX o fijo 60XXXXXXXX).',
    };
}
