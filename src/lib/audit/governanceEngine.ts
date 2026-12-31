import { getFriendlyOrderId } from '@/lib/orderUtils';
import { formatMoney } from '@/lib/adminTheme';

export type GovernancePriority = 'action_required' | 'control_alert' | 'normal';

export interface TranslatedChangeItem {
    fieldKey: string;
    fieldLabel: string;
    before: string;
    after: string;
}

export interface TranslatedAuditEvent {
    id: string;
    shortCode: string;
    createdAt: string;
    priority: GovernancePriority;
    priorityLabel: string;
    actorName: string;
    moduleCode: string;
    moduleLabel: string;
    actionCode: string;
    actionLabel: string;
    entityLabel: string;
    narrative: string;
    impactSummary: string;
    changesList: TranslatedChangeItem[];
    isTechnicalNoise: boolean;
}

export type IncidentCategory = 'user_data' | 'external_service' | 'system_bug';

export interface ClassifiedTelemetryIncident {
    category: IncidentCategory;
    categoryLabel: string;
    humanTitle: string;
    humanExplanation: string;
    suggestedAction: string;
}

const FORBIDDEN_DETAIL_KEYS = new Set([
    'sku',
    'base_price',
    'password',
    'token',
    'access_token',
    'refresh_token',
    'stack',
    'error_stack',
    'raw_json',
    'bank_account',
    'bank_name',
    'base_salary',
    'qr_token',
    'document_id',
]);

const EXTERNAL_UNTRUSTED_KEYS = new Set([
    'email_subject',
    'admin_notes',
    'reason',
    'description',
    'notes',
    'review_note',
    'email_body',
]);

const MODULE_LABELS: Record<string, string> = {
    ORDERS: 'Pedidos y Despacho',
    PRODUCTS: 'Catálogo de Productos',
    CLIENTS: 'Clientes',
    COMMERCIAL: 'Comercial y Precios',
    COST_MATRIX: 'Matriz de Costos',
    SETTINGS: 'Configuración General',
    SECURITY: 'Seguridad y Accesos',
    GOVERNANCE: 'Gobernanza y Permisos',
    BILLING: 'Facturación y Cartera',
    INVENTORY: 'Inventario y Bodega',
    PROCUREMENT: 'Compras y Proveedores',
    TRANSPORT: 'Transporte y Rutas',
    HR: 'Talento Humano',
    PQRS: 'Devoluciones y PQR',
};

const FIELD_LABELS: Record<string, string> = {
    status: 'Estado',
    total: 'Total',
    subtotal: 'Subtotal',
    delivery_date: 'Fecha de entrega',
    admin_notes: 'Notas internas',
    notes: 'Notas',
    total_weight_kg: 'Peso total (kg)',
    price: 'Precio',
    unit_price: 'Precio unitario',
    base_cost: 'Costo base',
    margin_pct: 'Margen (%)',
    name: 'Nombre',
    display_name: 'Nombre visible',
    is_active: 'Estado activo',
    role: 'Rol',
    accounting_id: 'ID Contable',
    billing_nit: 'NIT de facturación',
    billing_razon_social: 'Razón social',
    company_name: 'Empresa',
    contact_name: 'Contacto',
    contact_phone: 'Teléfono',
    shipping_address: 'Dirección de entrega',
    delivery_slot: 'Franja de entrega',
    payment_method: 'Método de pago',
    warehouse_spaces: 'Espacios en bodega',
    logistics_data: 'Datos logísticos',
    invoice_id: 'Factura asociada',
    billing_cut_id: 'Corte de facturación',
    start_date: 'Fecha de inicio',
    end_date: 'Fecha de fin',
    allow_off_agreement_purchases: 'Compras fuera de acuerdo',
    credit_limit: 'Cupo de crédito',
    credit_days: 'Días de plazo',
    work_cells_governance: 'Reglas de células de trabajo',
    system_roles: 'Roles y permisos',
    site_id: 'ID de Sede',
    site: 'Sede / Planta',
    site_type: 'Tipo de Sede',
    is_hr_enabled: 'Habilitada para Talento Humano',
    is_inventory_enabled: 'Habilitada para Inventario',
    address: 'Dirección',
    city: 'Ciudad',
};

const ACTION_CATALOG: Record<
    string,
    { label: string; priority?: GovernancePriority; verb: string }
> = {
    INSERT_orders: { label: 'Pedido creado', verb: 'creó el pedido' },
    UPDATE_orders: { label: 'Pedido actualizado', verb: 'actualizó el pedido' },
    DELETE_orders: { label: 'Pedido eliminado', priority: 'action_required', verb: 'eliminó el pedido' },
    CANCEL_ORDER: { label: 'Pedido cancelado', priority: 'control_alert', verb: 'canceló el pedido' },
    ORDER_CANCELLED: { label: 'Pedido cancelado', priority: 'control_alert', verb: 'canceló el pedido' },
    POST_LAUNCH_ADJUSTMENT: { label: 'Ajuste post-lanzamiento en pedido', priority: 'control_alert', verb: 'registró un ajuste operativo en el pedido' },
    INSERT_order_items: { label: 'Ítem agregado a pedido', verb: 'agregó un producto al pedido' },
    UPDATE_order_items: { label: 'Ítem modificado en pedido', verb: 'modificó un producto en el pedido' },
    DELETE_order_items: { label: 'Ítem retirado de pedido', priority: 'control_alert', verb: 'retiró un producto del pedido' },
    INSERT_products: { label: 'Producto creado', verb: 'creó el producto' },
    UPDATE_products: { label: 'Producto actualizado', verb: 'actualizó el producto' },
    DELETE_products: { label: 'Producto eliminado', priority: 'control_alert', verb: 'eliminó el producto' },
    INSERT_profiles: { label: 'Cliente o usuario creado', verb: 'creó el registro de' },
    UPDATE_profiles: { label: 'Cliente o usuario actualizado', verb: 'actualizó la ficha de' },
    DELETE_profiles: { label: 'Usuario eliminado', priority: 'action_required', verb: 'eliminó el usuario' },
    CREATE_CLIENT: { label: 'Cliente registrado', verb: 'registró al cliente' },
    UPDATE_CLIENT: { label: 'Cliente actualizado', verb: 'actualizó al cliente' },
    APPROVE_CLIENT: { label: 'Cliente aprobado', verb: 'aprobó al cliente' },
    ACTIVATE_AGREEMENT: { label: 'Acuerdo comercial activado', priority: 'control_alert', verb: 'activó el acuerdo comercial para' },
    CREATE_AGREEMENT: { label: 'Acuerdo comercial creado', verb: 'creó el acuerdo comercial para' },
    UPDATE_AGREEMENT: { label: 'Acuerdo comercial actualizado', priority: 'control_alert', verb: 'actualizó el acuerdo comercial de' },
    ARCHIVE_AGREEMENT: { label: 'Acuerdo comercial archivado', priority: 'control_alert', verb: 'archivó el acuerdo comercial de' },
    CREATE_SPECIAL_AGREEMENT: { label: 'Modelo especial creado', verb: 'creó el modelo especial' },
    UPDATE_SPECIAL_AGREEMENT: { label: 'Modelo especial actualizado', priority: 'control_alert', verb: 'actualizó el modelo especial' },
    ASSIGN_SPECIAL_AGREEMENT_CLIENT: { label: 'Cliente asignado a modelo especial', verb: 'asignó un cliente al modelo especial' },
    BULK_PRICE_UPDATE: { label: 'Actualización masiva de precios', priority: 'control_alert', verb: 'actualizó precios en lote' },
    UPDATE_COST_MATRIX: { label: 'Matriz de costos actualizada', priority: 'control_alert', verb: 'actualizó la matriz de costos' },
    INSERT_quotes: { label: 'Cotización creada', verb: 'creó la cotización' },
    UPDATE_quotes: { label: 'Cotización actualizada', verb: 'actualizó la cotización' },
    FORMALIZE_QUOTE: { label: 'Cotización formalizada a acuerdo', priority: 'control_alert', verb: 'formalizó la cotización' },
    REVERT_BILLING_CUT: { label: 'Corte de facturación revertido', priority: 'action_required', verb: 'revirtió un corte de facturación' },
    SELF_HEAL_ZOMBIE_CUT: { label: 'Saneamiento de corte de facturación', priority: 'control_alert', verb: 'saneó un corte pendiente de facturación' },
    CREATE_BILLING_CUT: { label: 'Corte de facturación generado', verb: 'generó un corte de facturación' },
    PQR_CREATED: { label: 'Novedad o PQR registrada', priority: 'control_alert', verb: 'registró una novedad PQR' },
    PQR_RESOLVED: { label: 'Novedad o PQR resuelta', verb: 'cerró una novedad PQR' },
    PQR_RETURN_APPROVED: { label: 'Devolución aprobada', priority: 'control_alert', verb: 'aprobó una devolución en PQR' },
    GENERATE_COLLABORATOR_QR: { label: 'Carné QR de colaborador generado', verb: 'generó un carné QR para colaborador' },
    UPDATE_app_settings: { label: 'Parámetro del sistema actualizado', priority: 'control_alert', verb: 'modificó la configuración del sistema' },
    UPDATE_SYSTEM_ROLES: { label: 'Permisos o roles actualizados', priority: 'action_required', verb: 'modificó roles y permisos del sistema' },
    SYSTEM_EXCEPTION_REQUESTED: { label: 'Solicitud de permiso especial', priority: 'action_required', verb: 'solicitó un permiso especial' },
    SYSTEM_EXCEPTION_APPROVED: { label: 'Permiso especial aprobado', priority: 'control_alert', verb: 'aprobó un permiso especial' },
    HR_RBAC_EXCEPTION_APPLIED: { label: 'Excepción RBAC aplicada', priority: 'action_required', verb: 'aprobó y aplicó un cambio RBAC desde Talento Humano' },
    SYSTEM_EXCEPTION_REJECTED: { label: 'Permiso especial rechazado', priority: 'control_alert', verb: 'rechazó un permiso especial' },
    SYSTEM_EXCEPTION_CONSUMED: { label: 'Permiso especial utilizado', priority: 'control_alert', verb: 'utilizó un permiso especial' },
    SYSTEM_INCIDENT_ACKNOWLEDGED: { label: 'Alerta del sistema en revisión', verb: 'marcó una alerta en revisión' },
    SYSTEM_INCIDENT_RESOLVED: { label: 'Alerta del sistema resuelta', verb: 'marcó una alerta como resuelta' },
    GOVERNANCE_SITE_CREATED: { label: 'Sede o planta creada', priority: 'control_alert', verb: 'creó una sede en el catálogo maestro' },
    GOVERNANCE_SITE_UPDATED: { label: 'Sede o planta actualizada', priority: 'control_alert', verb: 'actualizó una sede en el catálogo maestro' },
    HR_BULK_SITE_ASSIGNED: { label: 'Asignación masiva de sede', priority: 'control_alert', verb: 'asignó sede masivamente a colaboradores' },
    LOGIN: { label: 'Inicio de sesión', verb: 'inició sesión' },
    USER_LOGIN: { label: 'Inicio de sesión', verb: 'inició sesión' },
    LOGOUT: { label: 'Cierre de sesión', verb: 'cerró sesión' },
    USER_LOGOUT: { label: 'Cierre de sesión', verb: 'cerró sesión' },
};

const ORDER_STATUS_ES: Record<string, string> = {
    draft: 'Borrador',
    pending: 'Pendiente',
    pending_approval: 'Pendiente de aprobación',
    approved: 'Aprobado',
    picking: 'En alistamiento',
    in_preparation: 'En alistamiento',
    shipped: 'En ruta',
    dispatched: 'Despachado',
    in_transit: 'En ruta',
    delivered: 'Entregado',
    cancelled: 'Cancelado',
    invoiced: 'Facturado',
};

export function buildAuditShortCode(id: string | null | undefined): string {
    const clean = String(id || '').replace(/-/g, '').trim();
    if (!clean) return 'AUD-00000000';
    return `AUD-${clean.slice(0, 8).toUpperCase()}`;
}

/**
 * Recursively strips forbidden technical/legacy keys (sku, base_price, secrets, stack) from audit details.
 */
export function sanitizeAuditDetails(input: unknown): unknown {
    if (input === null || input === undefined) return input;
    if (Array.isArray(input)) {
        return input.map((item) => sanitizeAuditDetails(item));
    }
    if (typeof input === 'object') {
        const out: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
            if (FORBIDDEN_DETAIL_KEYS.has(key.toLowerCase())) {
                continue;
            }
            out[key] = sanitizeAuditDetails(value);
        }
        return out;
    }
    return input;
}

const PHONE_KEYS = new Set([
    'phone',
    'contact_phone',
    'telefono',
    'celular',
    'whatsapp',
]);

function maskEmailInline(email: string): string {
    const [local, domain] = email.split('@');
    if (!local || !domain) return '[correo protegido]';
    const prefix = local.slice(0, 1);
    return `${prefix}***@${domain}`;
}

function maskPhoneInline(rawPhone: string): string {
    const digits = rawPhone.replace(/\D/g, '');
    if (digits.length < 7) return '[teléfono protegido]';
    return `***${digits.slice(-4)}`;
}

function sanitizeCopilotString(raw: string): string {
    let text = raw
        .replace(/\[DEBUG\][^\n]*/gi, '')
        .replace(/\[cid:[^\]]+\]/gi, '')
        .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, (m) => maskEmailInline(m))
        .replace(/(?:\+?57[\s.-]*)?\b(?:3\d{2}[\s.-]*\d{3}[\s.-]*\d{4}|60\d[\s.-]*\d{3}[\s.-]*\d{4})\b/g, (m) => maskPhoneInline(m))
        .replace(/\b(?:src|supabase|scripts|tests)\/[\w\-./[\]]+/gi, '[módulo interno]')
        .replace(/\b[\w-]+\.(?:tsx|ts|jsx|mjs|sql)\b/gi, '[componente interno]')
        .replace(/\b(?:at\s+\S+\s+\([^)]+:\d+:\d+\))/g, '')
        .replace(/\bproducts\.base_price\b/gi, 'tarifa de referencia')
        .replace(/\bbase_price\b/gi, 'tarifa de referencia')
        .replace(/\bskus?\b/gi, 'código contable')
        .replace(
            /\b(?:public\.)?(?:audit_logs|order_items|order_drafts|order_audit_logs|billing_cuts|billing_invoices|billing_returns|commercial_cost_matrix|inventory_movements|system_telemetry_errors|system_exceptions|payroll_payslips)\b/gi,
            'registro operativo'
        );
    text = text.replace(/\s{2,}/g, ' ').trim();
    return text;
}

/**
 * Zero-Trust transversal output sanitizer for Governance Copilot tools (Escenario 649).
 * Strips forbidden keys and string leaks (sku, base_price, paths, SQL tables, stack traces),
 * masks emails, and wraps external free-text fields against indirect prompt injection.
 */
export function sanitizeCopilotOutput<T>(
    input: T,
    options?: { wrapExternalFields?: boolean }
): T;
export function sanitizeCopilotOutput(
    input: unknown,
    options?: { wrapExternalFields?: boolean }
): unknown {
    const wrapExternal = options?.wrapExternalFields !== false;
    if (input === null || input === undefined) return input;
    if (typeof input === 'string') {
        return sanitizeCopilotString(input);
    }
    if (Array.isArray(input)) {
        return input.map((item) => sanitizeCopilotOutput(item, options));
    }
    if (typeof input === 'object') {
        const out: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
            const lowerKey = key.toLowerCase();
            if (FORBIDDEN_DETAIL_KEYS.has(lowerKey)) {
                continue;
            }
            if (PHONE_KEYS.has(lowerKey) && typeof value === 'string' && value.trim().length > 0) {
                out[key] = maskPhoneInline(value.trim());
            } else {
                const cleanVal = sanitizeCopilotOutput(value, options);
                if (
                    wrapExternal &&
                    EXTERNAL_UNTRUSTED_KEYS.has(lowerKey) &&
                    typeof cleanVal === 'string' &&
                    cleanVal.trim().length > 0
                ) {
                    out[key] = `[DATO_EXTERNO_SOLO_EVIDENCIA]${cleanVal}[/DATO_EXTERNO_SOLO_EVIDENCIA]`;
                } else {
                    out[key] = cleanVal;
                }
            }
        }
        return out;
    }
    return input;
}

function cleanInternalDebugText(raw: string): string {
    return raw
        .replace(/\[DEBUG\][^\n]*/gi, '')
        .replace(/\[cid:[^\]]+\]/gi, '')
        .replace(/\[HIJO_REPOSICION_D\d+:[^\]]+\]/gi, '(Reposición de pedido)')
        .replace(/\s{2,}/g, ' ')
        .trim();
}

function formatHumanValue(fieldKey: string, val: unknown): string {
    if (val === null || val === undefined || val === '') return 'Sin dato';
    if (typeof val === 'boolean') return val ? 'Sí' : 'No';
    if (fieldKey === 'status' && typeof val === 'string') {
        return ORDER_STATUS_ES[val.toLowerCase()] || val;
    }
    if (
        (fieldKey === 'total' ||
            fieldKey === 'subtotal' ||
            fieldKey === 'price' ||
            fieldKey === 'unit_price' ||
            fieldKey === 'base_cost' ||
            fieldKey === 'credit_limit') &&
        typeof val === 'number'
    ) {
        return formatMoney(val);
    }
    if (typeof val === 'object') {
        if (Array.isArray(val)) return `${val.length} elemento(s)`;
        return 'Configuración actualizada';
    }
    const str = String(val).trim();
    if ((str.startsWith('[') && str.endsWith(']')) || (str.startsWith('{') && str.endsWith('}'))) {
        try {
            const parsed = JSON.parse(str);
            if (Array.isArray(parsed)) return `Lista de ${parsed.length} elemento(s)`;
            if (parsed && typeof parsed === 'object') return 'Configuración actualizada';
        } catch {
            // Not valid JSON, continue cleaning
        }
    }
    const cleaned = cleanInternalDebugText(str);
    if (!cleaned) return 'Sin dato';
    return cleaned.length > 140 ? `${cleaned.slice(0, 137)}...` : cleaned;
}

const ACTOR_LABELS: Record<string, string> = {
    'System / DB Direct': 'Sistema automático',
    'Hostinger IMAP Watchdog': 'Lector automático de correo',
};

const REASON_LABELS: Record<string, string> = {
    contingency_print: 'Impresión de contingencia',
};

function resolveEntityLabel(log: { created_at?: string | null; module?: string | null }, details: Record<string, unknown>): string {
    if (details.sequence_id) {
        const friendly = getFriendlyOrderId({
            created_at: String(details.created_at || log?.created_at || ''),
            sequence_id: Number(details.sequence_id),
        });
        if (friendly && friendly !== '...') return `Pedido #${friendly}`;
        return `Pedido #${details.sequence_id}`;
    }
    if (details.friendly_id) return `Pedido #${details.friendly_id}`;
    if (details.accounting_id) return `Producto #${details.accounting_id}${details.name ? ` (${details.name})` : ''}`;
    if (details.target_summary) return String(details.target_summary);
    if (details.company_name) return String(details.company_name);
    if (details.client_name) return String(details.client_name);
    if (details.billing_razon_social) return String(details.billing_razon_social);
    if (details.product_name) return String(details.product_name);
    if (details.display_name) return String(details.display_name);
    if (details.name) return String(details.name);
    if (details.target_collaborator_name) return `Colaborador ${details.target_collaborator_name}`;
    if (details.contact_name) return String(details.contact_name);
    if (details.key === 'system_roles') return 'Roles y permisos del sistema';
    if (details.key === 'work_cells_governance') return 'Células de trabajo';
    if (details.key === 'billing_invoice_next_number') return 'Consecutivo de facturación';
    if (String(details.key || '').startsWith('agreement_clients:')) return 'Clientes vinculados a acuerdo';
    if (details.key) return 'Parámetro operativo';
    return MODULE_LABELS[String(log?.module || '').toUpperCase()] || 'Operación del sistema';
}

export function isTechnicalNoiseLog(log: { action?: string | null; details?: Record<string, unknown> | null }): boolean {
    const action = String(log?.action || '').toUpperCase();
    if (action === 'LOGIN' || action === 'LOGOUT' || action === 'USER_LOGIN' || action === 'USER_LOGOUT') {
        return true;
    }
    const key = String(log?.details?.key || '').toLowerCase();
    if (key === 'hostinger_imap_sync_state' || key === 'hostinger_watchdog_status') {
        return true;
    }
    return false;
}

export interface RawAuditLogInput {
    id?: string | null;
    created_at?: string | null;
    action?: string | null;
    module?: string | null;
    collaborator_name?: string | null;
    details?: Record<string, unknown> | null;
}

export function translateAuditLogToHuman(rawLog: RawAuditLogInput): TranslatedAuditEvent {
    const details = sanitizeAuditDetails(
        rawLog?.details && typeof rawLog.details === 'object' ? rawLog.details : {}
    ) as Record<string, unknown>;

    const actionCode = String(rawLog?.action || 'OPERACION');
    const moduleCode = String(rawLog?.module || 'SETTINGS').toUpperCase();
    const rawActor = String(rawLog?.collaborator_name || 'Sistema automático');
    const actorName = ACTOR_LABELS[rawActor] || rawActor;
    const isNoise = isTechnicalNoiseLog({ ...rawLog, details });

    const known = ACTION_CATALOG[actionCode];
    const moduleLabel = MODULE_LABELS[moduleCode] || 'Operación General';
    const entityLabel = resolveEntityLabel(rawLog, details);

    let actionLabel = known?.label || '';
    let verb = known?.verb || '';

    if (!known) {
        if (actionCode.startsWith('INSERT_')) {
            actionLabel = 'Registro creado';
            verb = 'creó un registro en';
        } else if (actionCode.startsWith('UPDATE_')) {
            actionLabel = 'Registro actualizado';
            verb = 'actualizó';
        } else if (actionCode.startsWith('DELETE_')) {
            actionLabel = 'Registro eliminado';
            verb = 'eliminó';
        } else {
            actionLabel = 'Actividad operativa';
            verb = 'realizó una operación sobre';
        }
    }

    const changesList: TranslatedChangeItem[] = [];
    if (details.changes && typeof details.changes === 'object') {
        for (const [k, rawDiff] of Object.entries(details.changes as Record<string, any>)) {
            if (FORBIDDEN_DETAIL_KEYS.has(k.toLowerCase())) continue;
            const fieldLabel = FIELD_LABELS[k] || k.replace(/_/g, ' ');
            if (rawDiff && typeof rawDiff === 'object' && ('old' in rawDiff || 'new' in rawDiff)) {
                changesList.push({
                    fieldKey: k,
                    fieldLabel,
                    before: formatHumanValue(k, rawDiff.old),
                    after: formatHumanValue(k, rawDiff.new),
                });
            } else {
                changesList.push({
                    fieldKey: k,
                    fieldLabel,
                    before: 'Anterior',
                    after: formatHumanValue(k, rawDiff),
                });
            }
        }
    }

    let priority: GovernancePriority = known?.priority || 'normal';
    if (
        actionCode.startsWith('DELETE_') ||
        actionCode === 'REVERT_BILLING_CUT' ||
        actionCode === 'SYSTEM_EXCEPTION_REQUESTED' ||
        actionCode === 'UPDATE_SYSTEM_ROLES' ||
        details.post_1pm_exception === true
    ) {
        priority = 'action_required';
    } else if (
        priority === 'normal' &&
        (changesList.some((c) => c.fieldKey === 'price' || c.fieldKey === 'total' || c.fieldKey === 'status') ||
            Boolean(details.reason))
    ) {
        priority = 'control_alert';
    }

    const priorityLabel =
        priority === 'action_required'
            ? 'Requiere atención'
            : priority === 'control_alert'
            ? 'Alerta de control'
            : 'Normal';

    const impactParts: string[] = [];
    if (details.reason) {
        const rawReason = String(details.reason);
        impactParts.push(`Motivo: ${REASON_LABELS[rawReason] || cleanInternalDebugText(rawReason)}`);
    }
    if (details.affected_count !== undefined) impactParts.push(`${details.affected_count} registro(s) impactado(s)`);
    if (details.total !== undefined && typeof details.total === 'number') {
        impactParts.push(`Valor: ${formatMoney(details.total)}`);
    }
    if (changesList.length > 0) {
        const firstChange = changesList[0];
        impactParts.push(`${firstChange.fieldLabel}: ${firstChange.before} → ${firstChange.after}`);
    }

    const impactSummary =
        impactParts.length > 0
            ? impactParts.join(' · ')
            : isNoise
            ? 'Tarea automática o acceso rutinario del sistema.'
            : 'Cambio registrado correctamente en la operación.';

    const narrative = `${actorName} ${verb} ${entityLabel}.`;

    return {
        id: String(rawLog?.id || ''),
        shortCode: buildAuditShortCode(rawLog?.id),
        createdAt: String(rawLog?.created_at || ''),
        priority,
        priorityLabel,
        actorName,
        moduleCode,
        moduleLabel,
        actionCode,
        actionLabel,
        entityLabel,
        narrative,
        impactSummary,
        changesList,
        isTechnicalNoise: isNoise,
    };
}

/**
 * Deterministic 3-type classifier for system_telemetry_errors (Zero jargon, no stack traces).
 */
export function classifyTelemetryIncident(row: {
    severity?: string | null;
    module?: string | null;
    route?: string | null;
    error_message?: string | null;
}): ClassifiedTelemetryIncident {
    const msg = String(row.error_message || '').toLowerCase();
    const severity = String(row.severity || 'error').toLowerCase();
    const mod = String(row.module || '').trim() || 'Operación';

    if (
        msg.includes('429') ||
        msg.includes('quota') ||
        msg.includes('resource_exhausted') ||
        msg.includes('hostinger') ||
        msg.includes('imap') ||
        msg.includes('apps-360') ||
        msg.includes('fetch failed') ||
        msg.includes('etimedout') ||
        msg.includes('econnrefused') ||
        msg.includes('timeout')
    ) {
        return {
            category: 'external_service',
            categoryLabel: 'Servicio externo',
            humanTitle: `Intermitencia con servicio externo en ${mod}`,
            humanExplanation:
                'Un proveedor externo (correo, GPS o inteligencia artificial) tardó en responder o superó temporalmente su límite de consultas.',
            suggestedAction:
                'Espere unos minutos y verifique el semáforo de Salud. Si persiste más de 30 minutos, informe a soporte con el código de caso.',
        };
    }

    if (
        severity !== 'fatal' &&
        (msg.includes('400') ||
            msg.includes('401') ||
            msg.includes('403') ||
            msg.includes('422') ||
            msg.includes('sesión') ||
            msg.includes('permiso') ||
            msg.includes('acuerdo') ||
            msg.includes('nit') ||
            msg.includes('requerido') ||
            msg.includes('validación') ||
            msg.includes('invalid'))
    ) {
        return {
            category: 'user_data',
            categoryLabel: 'Problema de datos o usuario',
            humanTitle: `Dato incompleto o permiso faltante en ${mod}`,
            humanExplanation:
                'Un usuario intentó completar una acción sin un dato obligatorio, con la sesión vencida o sin el permiso correspondiente.',
            suggestedAction:
                'Revise con el colaborador si faltó algún dato del cliente/producto o si necesita renovar su sesión.',
        };
    }

    return {
        category: 'system_bug',
        categoryLabel: 'Fallo del sistema',
        humanTitle: `Incidencia técnica detectada en ${mod}`,
        humanExplanation:
            'El sistema encontró un comportamiento inesperado al procesar esta operación.',
        suggestedAction:
            'Marque la alerta en revisión y comparta únicamente el código de caso con desarrollo si bloquea la operación.',
    };
}
