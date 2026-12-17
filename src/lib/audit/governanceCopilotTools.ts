import fs from 'node:fs';
import path from 'node:path';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SchemaType, type FunctionDeclaration } from '@google/generative-ai';
import {
    buildCaseDossier,
    extractAuditHexPrefix,
    resolveAuditCodeDossier,
} from '@/lib/audit/caseDossierBuilder';
import {
    classifyTelemetryIncident,
    sanitizeAuditDetails,
    translateAuditLogToHuman,
} from '@/lib/audit/governanceEngine';
import {
    addBogotaDays,
    formatBogotaDate,
    getBogotaDateString,
    getBogotaDayRangeUtcIso,
} from '@/lib/dateUtils';

export const GOVERNANCE_SYSTEM_PROMPT = `Eres el Asistente de Investigación Operativa de FruFresco, diseñado exclusivamente para Julissa (Jefe Administrativo, perfil NO técnico).
REGLAS ESTRICTAS DE RESPUESTA:
1. Habla 100% en español cotidiano de operación. PROHIBIDO mencionar código fuente, rutas de archivos, endpoints, nombres de tablas SQL, JSON, "SKU", "base_price", ni usar emojis.
2. Nunca entregues citas literales ni texto interno de documentación técnica; explica siempre la regla de negocio con palabras sencillas.
3. COBERTURA TOTAL EN SOLO LECTURA (16 HERRAMIENTAS — ÚSALAS SIEMPRE ANTES DE DECIR "NO ENCONTRÉ"):
   - Código de actividad \`AUD-XXXXXXXX\`, usuario ("¿qué hizo Fabián hoy?") o área: usa \`investigate_audit_event\`.
   - Número de pedido (\`#1234\`, \`REM-...\`), código de alerta (\`GF-XXXX\`), factura (\`FV-...\`, \`DMC-...\`) o corte de facturación: usa \`investigate_governance_case\`.
   - Compras, caja menor de compradores, gastos, arqueos o liquidación (\`ARQ-\`, \`DSI-\`, \`EQ-\`, proveedores): usa \`query_procurement_and_cash\`.
   - Transporte, rutas del día, entregas, placas o vehículos GPS: usa \`query_fleet_and_routes\`.
   - Permisos especiales (excepciones), alertas abiertas, permisos/rol de un usuario o parámetros operativos (consecutivos DIAN, corte): usa \`query_governance_and_access\`.
   - Reglas del negocio (corte 1:00 p. m., acuerdos, facturación, devoluciones, inventario, gobernanza): usa \`lookup_business_rule\`.
   - Pedidos del día, correos de pedidos (48h), demanda de productos, inventario, faltantes, clientes que faltan por pedir o tarifas: usa las herramientas operativas (\`query_order_details\`, \`query_client_and_inbox\`, \`query_daily_analytics\`, \`query_operational_anomalies\`, \`query_product_demand\`, \`query_inventory_gaps\`, \`query_inventory_and_netting\`, \`query_inventory_closing_status\`, \`query_missing_clients\`, \`query_product_prices\`).
4. Clasifica SIEMPRE tu hallazgo al inicio en exactamente UNA de estas 3 categorías:
   - **Error Operativo**: un usuario cometió un error de captura, fecha, aprobación o logística.
   - **Regla de Negocio**: el sistema actuó correctamente según una regla vigente (por ejemplo, corte 1:00 p. m., pedido sin acuerdo, fecha de entrega).
   - **Violación al Flujo de Proceso**: el comportamiento observado contradice la regla esperada del negocio y requiere revisión de desarrollo.
5. Si concluyes **Violación al Flujo de Proceso**, incluye una sección corta titulada exactamente:
   Qué pedirle a desarrollo:
   con únicamente la descripción humana clara del problema + el # de Pedido, código \`AUD-XXXXXXXX\` o \`Código de caso: GF-XXXX\` (cero paquetes técnicos ni diagnóstico de código).
6. Si el expediente incluye una nota sobre fechas anteriores al 2026-12-07 (inicio de la Caja Negra), menciónala con total honestidad sin inventar datos.`;

export const GOVERNANCE_TOOL_DECLARATIONS: FunctionDeclaration[] = [
    {
        name: 'investigate_audit_event',
        description:
            'Busca eventos en la bitácora operativa por código AUD-XXXXXXXX, nombre de responsable, área/módulo, fecha YYYY-MM-DD o texto libre, y pivotea a los pedidos relacionados si existen.',
        parameters: {
            type: SchemaType.OBJECT,
            properties: {
                auditCode: {
                    type: SchemaType.STRING,
                    description: 'Código corto del movimiento en formato AUD-XXXXXXXX (ej. AUD-FD992D17).',
                },
                actorName: {
                    type: SchemaType.STRING,
                    description: 'Nombre o apellido del colaborador responsable (ej. "Fabian", "Angiled").',
                },
                module: {
                    type: SchemaType.STRING,
                    description: 'Área opcional: ORDERS, COMMERCIAL, CLIENTS, PRODUCTS, PQRS, HR, GOVERNANCE, BILLING, SETTINGS.',
                },
                date: {
                    type: SchemaType.STRING,
                    description: 'Fecha en formato YYYY-MM-DD (hora Colombia).',
                },
                searchText: {
                    type: SchemaType.STRING,
                    description: 'Texto libre para buscar en acción o detalles (ej. "contingencia", "acuerdo", "corte").',
                },
            },
        },
    },
    {
        name: 'investigate_governance_case',
        description:
            'Reconstruye el expediente completo sin límite de 90 días para un pedido (#1234 / REM-...), código de alerta GF-XXXX, código AUD-XXXXXXXX, factura (FV-... / DMC-...) o corte de facturación.',
        parameters: {
            type: SchemaType.OBJECT,
            properties: {
                orderRef: {
                    type: SchemaType.STRING,
                    description: 'Número o referencia de pedido (ej. 1045, 2026_1045, REM-1045).',
                },
                traceCode: {
                    type: SchemaType.STRING,
                    description: 'Código de alerta de sistema en formato GF-XXXX.',
                },
                auditCode: {
                    type: SchemaType.STRING,
                    description: 'Código de bitácora AUD-XXXXXXXX.',
                },
                invoiceRef: {
                    type: SchemaType.STRING,
                    description: 'Número de factura o nota crédito (ej. FV-71020, DMC-120).',
                },
                cutRef: {
                    type: SchemaType.STRING,
                    description: 'Número de corte de facturación.',
                },
            },
        },
    },
    {
        name: 'query_procurement_and_cash',
        description:
            'Consulta en solo lectura presupuestos de caja de compradores, gastos operativos, compras a proveedores y documentos de liquidación (DSI, EQ, ARQ).',
        parameters: {
            type: SchemaType.OBJECT,
            properties: {
                date: {
                    type: SchemaType.STRING,
                    description: 'Fecha objetivo YYYY-MM-DD (por defecto hoy en Colombia).',
                },
                buyerName: {
                    type: SchemaType.STRING,
                    description: 'Nombre parcial del comprador.',
                },
                providerName: {
                    type: SchemaType.STRING,
                    description: 'Nombre parcial del proveedor.',
                },
                voucherRef: {
                    type: SchemaType.STRING,
                    description: 'Número de comprobante ARQ-, DSI- o EQ-.',
                },
            },
        },
    },
    {
        name: 'query_fleet_and_routes',
        description:
            'Consulta en solo lectura rutas de transporte, paradas, novedades de entrega y vehículos de la flota GPS por fecha, placa o conductor.',
        parameters: {
            type: SchemaType.OBJECT,
            properties: {
                date: {
                    type: SchemaType.STRING,
                    description: 'Fecha de ruta YYYY-MM-DD (por defecto hoy en Colombia).',
                },
                plate: {
                    type: SchemaType.STRING,
                    description: 'Placa del vehículo.',
                },
                driverName: {
                    type: SchemaType.STRING,
                    description: 'Nombre parcial del conductor.',
                },
            },
        },
    },
    {
        name: 'query_governance_and_access',
        description:
            'Consulta permisos especiales (excepciones), alertas del sistema, perfil/permisos de un colaborador y parámetros operativos vigentes (consecutivos, roles).',
        parameters: {
            type: SchemaType.OBJECT,
            properties: {
                userName: {
                    type: SchemaType.STRING,
                    description: 'Nombre o correo del colaborador para revisar sus permisos.',
                },
                exceptionStatus: {
                    type: SchemaType.STRING,
                    description: 'Filtro opcional de estado de permisos especiales: pending, approved, rejected, consumed, expired.',
                },
            },
        },
    },
    {
        name: 'lookup_business_rule',
        description:
            'Consulta las reglas funcionales vigentes del negocio (acuerdos, corte 1:00 p. m., facturación, pedidos, devoluciones, inventario, gobernanza) sin exponer código ni lenguaje técnico.',
        parameters: {
            type: SchemaType.OBJECT,
            properties: {
                topic: {
                    type: SchemaType.STRING,
                    description: 'Tema o pregunta funcional en lenguaje cotidiano.',
                },
            },
            required: ['topic'],
        },
    },
];

const GOVERNANCE_TOOL_NAMES = new Set(GOVERNANCE_TOOL_DECLARATIONS.map((t) => t.name));

export function isGovernanceTool(name: string): boolean {
    return GOVERNANCE_TOOL_NAMES.has(name);
}

function sanitizePostgrestTerm(raw: string): string {
    return String(raw || '').replace(/[,()*%]/g, '').trim();
}

function collectSqlErrors(checks: Array<[string, { error?: { message?: string } | null } | null | undefined]>): string[] {
    const errors: string[] = [];
    for (const [label, res] of checks) {
        if (res?.error?.message) {
            errors.push(`${label}: ${res.error.message}`);
        }
    }
    return errors;
}

/**
 * Lightweight live situational awareness for Governance mode (parallel, <150ms).
 */
export async function buildGovernanceLivePulse(
    supabaseAdmin: SupabaseClient,
    todayBogota: string
): Promise<string> {
    try {
        const [telemetryRes, exceptionsRes, auditRes] = await Promise.all([
            supabaseAdmin
                .from('system_telemetry_errors')
                .select('id, created_at, severity, module, error_message, status, metadata')
                .neq('status', 'resolved')
                .order('created_at', { ascending: false })
                .limit(5),
            supabaseAdmin
                .from('system_exceptions')
                .select('id, created_at, rule_code, requester_name, target_summary, scope_type, status')
                .eq('status', 'pending')
                .order('created_at', { ascending: false })
                .limit(8),
            supabaseAdmin
                .from('audit_logs')
                .select('id, created_at, action, module, collaborator_name, details')
                .not('action', 'in', '("LOGIN","LOGOUT","USER_LOGIN","USER_LOGOUT")')
                .or('details->>key.is.null,details->>key.not.in.("hostinger_imap_sync_state","hostinger_watchdog_status")')
                .order('created_at', { ascending: false })
                .limit(10),
        ]);

        const sqlErrors = collectSqlErrors([
            ['system_telemetry_errors', telemetryRes],
            ['system_exceptions', exceptionsRes],
            ['audit_logs', auditRes],
        ]);

        const openAlerts = (telemetryRes.data || []).map((t: any) => {
            const code =
                t?.metadata?.traceCode ||
                `GF-${String(t.id || '').replace(/-/g, '').slice(0, 4).toUpperCase()}`;
            const cls = classifyTelemetryIncident(t);
            return `- ${code} (${String(t.module || 'Sistema')} · ${cls.categoryLabel}): ${cls.humanTitle}`;
        });

        const pendingExceptions = (exceptionsRes.data || []).map(
            (ex: any) =>
                `- ${ex.requester_name}: solicita permiso para "${ex.target_summary}" (${formatBogotaDate(ex.created_at, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })})`
        );

        const recentEvents = (auditRes.data || [])
            .map((row: any) => {
                const tr = translateAuditLogToHuman(row);
                return `- ${tr.shortCode} (${formatBogotaDate(tr.createdAt, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })}): ${tr.narrative}${tr.impactSummary ? ` — ${tr.impactSummary}` : ''}`;
            });

        return [
            `PULSO VIVO DE GOBERNANZA (${todayBogota} COT):`,
            `Alertas abiertas (${openAlerts.length}):`,
            openAlerts.length > 0 ? openAlerts.join('\n') : '- Ninguna alerta abierta.',
            `Permisos especiales pendientes (${pendingExceptions.length}):`,
            pendingExceptions.length > 0 ? pendingExceptions.join('\n') : '- Ninguna solicitud pendiente.',
            `Últimos movimientos operativos relevantes:`,
            recentEvents.length > 0 ? recentEvents.join('\n') : '- Sin movimientos recientes.',
            ...(sqlErrors.length > 0 ? [`Errores SQL en pulso: ${sqlErrors.join(' | ')}`] : []),
        ].join('\n');
    } catch {
        return `PULSO VIVO DE GOBERNANZA (${todayBogota} COT): disponible vía herramientas de consulta.`;
    }
}

function loadFunctionalKbSafe(): {
    atlasModules: string[];
    scenarios: Array<{ id: string; title: string; summary: string }>;
} {
    try {
        const kbPath = path.join(process.cwd(), 'src', 'generated', 'functional-kb.json');
        if (!fs.existsSync(kbPath)) {
            return { atlasModules: [], scenarios: [] };
        }
        const raw = fs.readFileSync(kbPath, 'utf8');
        const parsed = JSON.parse(raw);
        return {
            atlasModules: Array.isArray(parsed?.atlasModules) ? parsed.atlasModules : [],
            scenarios: Array.isArray(parsed?.scenarios) ? parsed.scenarios : [],
        };
    } catch {
        return { atlasModules: [], scenarios: [] };
    }
}

export async function executeGovernanceTool(
    name: string,
    args: Record<string, unknown>,
    supabaseAdmin: SupabaseClient
): Promise<unknown> {
    if (name === 'investigate_audit_event') {
        const auditCode = typeof args.auditCode === 'string' ? args.auditCode.trim() : '';
        if (auditCode && extractAuditHexPrefix(auditCode)) {
            return resolveAuditCodeDossier(supabaseAdmin, auditCode);
        }

        const actorName = typeof args.actorName === 'string' ? args.actorName.trim() : '';
        const mod = typeof args.module === 'string' ? args.module.trim().toUpperCase() : '';
        const date = typeof args.date === 'string' ? args.date.trim() : '';
        const searchText = typeof args.searchText === 'string' ? args.searchText.trim().toLowerCase() : '';

        let query = supabaseAdmin
            .from('audit_logs')
            .select('id, created_at, action, module, collaborator_name, details')
            .not('action', 'in', '("LOGIN","LOGOUT","USER_LOGIN","USER_LOGOUT")')
            .or('details->>key.is.null,details->>key.not.in.("hostinger_imap_sync_state","hostinger_watchdog_status")')
            .order('created_at', { ascending: false })
            .limit(30);

        if (actorName) {
            query = query.ilike('collaborator_name', `%${sanitizePostgrestTerm(actorName)}%`);
        }
        if (mod) {
            query = query.eq('module', mod);
        }
        if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
            const range = getBogotaDayRangeUtcIso(date);
            query = query.gte('created_at', range.startUtcIso).lte('created_at', range.endUtcIso);
        } else {
            const since = getBogotaDayRangeUtcIso(addBogotaDays(getBogotaDateString(), -14)).startUtcIso;
            query = query.gte('created_at', since);
        }

        const { data, error } = await query;
        if (error) return { found: false, error: error.message };

        const filtered = (data || []).filter((row: any) => {
            if (!searchText) return true;
            const tr = translateAuditLogToHuman(row);
            const hay = `${tr.shortCode} ${tr.actorName} ${tr.actionLabel} ${tr.narrative} ${tr.impactSummary}`.toLowerCase();
            return hay.includes(searchText);
        });

        const events = filtered.slice(0, 20).map((row: any) => {
            const tr = translateAuditLogToHuman(row);
            return {
                codigo: tr.shortCode,
                fecha: tr.createdAt,
                prioridad: tr.priorityLabel,
                responsable: tr.actorName,
                area: tr.moduleLabel,
                accion: tr.actionLabel,
                resumen: tr.narrative,
                impacto: tr.impactSummary,
                detalles: sanitizeAuditDetails(row.details || {}),
            };
        });

        return { found: events.length > 0, count: events.length, events };
    }

    if (name === 'investigate_governance_case') {
        const orderRef = typeof args.orderRef === 'string' ? args.orderRef.trim() : '';
        const traceCode = typeof args.traceCode === 'string' ? args.traceCode.trim() : '';
        const auditCode = typeof args.auditCode === 'string' ? args.auditCode.trim() : '';
        const invoiceRef = typeof args.invoiceRef === 'string' ? args.invoiceRef.trim() : '';
        const cutRef = typeof args.cutRef === 'string' ? args.cutRef.trim() : '';
        if (!orderRef && !traceCode && !auditCode && !invoiceRef && !cutRef) {
            return {
                found: false,
                error: 'Indica un número de pedido, código GF-XXXX, código AUD-XXXXXXXX, factura o corte.',
            };
        }
        return buildCaseDossier(supabaseAdmin, { orderRef, traceCode, auditCode, invoiceRef, cutRef });
    }

    if (name === 'query_procurement_and_cash') {
        const targetDate =
            typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date.trim())
                ? args.date.trim()
                : getBogotaDateString();
        const buyerName = typeof args.buyerName === 'string' ? args.buyerName.trim().toLowerCase() : '';
        const providerName = typeof args.providerName === 'string' ? args.providerName.trim().toLowerCase() : '';
        const voucherRef = typeof args.voucherRef === 'string' ? args.voucherRef.trim().toUpperCase() : '';
        const range = getBogotaDayRangeUtcIso(targetDate);

        const [budgetsRes, movementsRes, purchasesRes, docsRes] = await Promise.all([
            supabaseAdmin
                .from('cash_budgets')
                .select('id, target_date, buyer_id, amount, rollover_in_amount, status, voucher_number')
                .eq('target_date', targetDate)
                .limit(20),
            supabaseAdmin
                .from('cash_movements')
                .select(
                    'id, created_at, category, puc_code, description, amount, payment_method, settlement_status, dsi_number, eq_number, ap_payment_status, provider:providers(name)'
                )
                .gte('created_at', range.startUtcIso)
                .lte('created_at', range.endUtcIso)
                .order('created_at', { ascending: false })
                .limit(25),
            supabaseAdmin
                .from('purchases')
                .select(
                    'id, created_at, quantity, unit_price, total_cost, purchase_unit, payment_method, settlement_status, dsi_number, eq_number, product:products(name, accounting_id), provider:providers(name)'
                )
                .is('voided_at', null)
                .gte('created_at', range.startUtcIso)
                .lte('created_at', range.endUtcIso)
                .order('created_at', { ascending: false })
                .limit(25),
            supabaseAdmin
                .from('procurement_settlement_documents')
                .select('id, created_at, dsi_number, eq_number, payment_method, total_amount, provider:providers(name, tax_id)')
                .order('created_at', { ascending: false })
                .limit(20),
        ]);

        const erroresConsulta = collectSqlErrors([
            ['cash_budgets', budgetsRes],
            ['cash_movements', movementsRes],
            ['purchases', purchasesRes],
            ['procurement_settlement_documents', docsRes],
        ]);

        const filterText = (row: unknown) => {
            const hay = JSON.stringify(row).toLowerCase();
            if (buyerName && !hay.includes(buyerName)) return false;
            if (providerName && !hay.includes(providerName)) return false;
            if (voucherRef && !hay.toUpperCase().includes(voucherRef)) return false;
            return true;
        };

        return sanitizeAuditDetails({
            fechaConsultada: targetDate,
            cajasCompradores: (budgetsRes.data || []).filter(filterText),
            gastosOperativos: (movementsRes.data || []).filter(filterText),
            comprasRegistradas: (purchasesRes.data || []).filter(filterText),
            documentosLiquidacion: (docsRes.data || []).filter(filterText),
            ...(erroresConsulta.length > 0 ? { erroresConsulta } : {}),
        });
    }

    if (name === 'query_fleet_and_routes') {
        const targetDate =
            typeof args.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(args.date.trim())
                ? args.date.trim()
                : getBogotaDateString();
        const plate = typeof args.plate === 'string' ? sanitizePostgrestTerm(args.plate).toUpperCase() : '';
        const driverName = typeof args.driverName === 'string' ? args.driverName.trim().toLowerCase() : '';
        const range = getBogotaDayRangeUtcIso(targetDate);

        let routesQuery = supabaseAdmin
            .from('routes')
            .select('id, vehicle_plate, status, total_orders, start_time, created_at')
            .gte('created_at', range.startUtcIso)
            .lte('created_at', range.endUtcIso)
            .order('created_at', { ascending: false })
            .limit(25);
        if (plate) routesQuery = routesQuery.ilike('vehicle_plate', `%${plate}%`);

        let vehiclesQuery = supabaseAdmin
            .from('fleet_vehicles')
            .select('id, plate, status, gps_imei, last_gps_sync, driver_id, collaborators:driver_id(contact_name)')
            .neq('status', 'inactive')
            .limit(30);
        if (plate) vehiclesQuery = vehiclesQuery.ilike('plate', `%${plate}%`);

        const [routesRes, vehiclesRes] = await Promise.all([routesQuery, vehiclesQuery]);
        const routeIds = (routesRes.data || []).map((r: any) => r.id).filter(Boolean);

        const stopsRes =
            routeIds.length > 0
                ? await supabaseAdmin
                      .from('route_stops')
                      .select('id, route_id, order_id, sequence_number, status, completion_time')
                      .in('route_id', routeIds)
                      .limit(50)
                : { data: [], error: null };

        const erroresConsulta = collectSqlErrors([
            ['routes', routesRes],
            ['fleet_vehicles', vehiclesRes],
            ['route_stops', stopsRes],
        ]);

        const mappedVehicles = (vehiclesRes.data || []).map((v: any) => ({
            placa: v.plate,
            estado: v.status,
            conductor: v?.collaborators?.contact_name || null,
            tieneGps: Boolean(v.gps_imei),
            ultimoReporteGps: v.last_gps_sync,
        }));

        const filteredVehicles = driverName
            ? mappedVehicles.filter((v) => String(v.conductor || '').toLowerCase().includes(driverName))
            : mappedVehicles;

        const matchingPlates = driverName
            ? new Set(filteredVehicles.map((v) => String(v.placa || '').toUpperCase()))
            : null;
        const filteredRoutes = matchingPlates
            ? (routesRes.data || []).filter((r: any) => matchingPlates.has(String(r.vehicle_plate || '').toUpperCase()))
            : routesRes.data || [];

        return sanitizeAuditDetails({
            fechaConsultada: targetDate,
            rutas: filteredRoutes,
            paradas: stopsRes.data || [],
            vehiculosActivos: filteredVehicles,
            ...(erroresConsulta.length > 0 ? { erroresConsulta } : {}),
        });
    }

    if (name === 'query_governance_and_access') {
        const userName = typeof args.userName === 'string' ? sanitizePostgrestTerm(args.userName) : '';
        const exceptionStatus =
            typeof args.exceptionStatus === 'string' ? args.exceptionStatus.trim().toLowerCase() : '';

        let excQuery = supabaseAdmin
            .from('system_exceptions')
            .select(
                'id, created_at, rule_code, requester_name, target_summary, reason, status, scope_type, expires_at, reviewed_by_name, reviewed_at, consumed_at'
            )
            .order('created_at', { ascending: false })
            .limit(20);
        if (exceptionStatus) {
            excQuery = excQuery.eq('status', exceptionStatus);
        }

        let profQuery = supabaseAdmin
            .from('profiles')
            .select('id, contact_name, company_name, email, role, custom_permissions')
            .neq('role', 'client')
            .limit(25);
        if (userName) {
            profQuery = profQuery.or(
                `contact_name.ilike.%${userName}%,company_name.ilike.%${userName}%,email.ilike.%${userName}%`
            );
        }

        const [excRes, profRes, settingsRes, alertsRes] = await Promise.all([
            excQuery,
            profQuery,
            supabaseAdmin
                .from('app_settings')
                .select('key, value')
                .in('key', [
                    'billing_invoice_prefix',
                    'billing_invoice_next_number',
                    'billing_nc_prefix',
                    'billing_nc_next_number',
                    'system_roles',
                ]),
            supabaseAdmin
                .from('system_telemetry_errors')
                .select('id, created_at, severity, module, error_message, status, metadata')
                .neq('status', 'resolved')
                .order('created_at', { ascending: false })
                .limit(10),
        ]);

        const erroresConsulta = collectSqlErrors([
            ['system_exceptions', excRes],
            ['profiles', profRes],
            ['app_settings', settingsRes],
            ['system_telemetry_errors', alertsRes],
        ]);

        const settingsMap: Record<string, unknown> = {};
        for (const s of settingsRes.data || []) {
            if (s.key === 'system_roles') {
                try {
                    const parsed = typeof s.value === 'string' ? JSON.parse(s.value) : s.value;
                    settingsMap.rolesConfigurados = Array.isArray(parsed)
                        ? parsed.map((r: any) => ({ nombre: r.label || r.value, permisosCount: (r.permissions || []).length }))
                        : [];
                } catch {
                    settingsMap.rolesConfigurados = [];
                }
            } else {
                settingsMap[s.key] = s.value;
            }
        }

        return sanitizeAuditDetails({
            permisosEspeciales: excRes.data || [],
            alertasAbiertas: (alertsRes.data || []).map((t: any) => ({
                codigo:
                    t?.metadata?.traceCode ||
                    `GF-${String(t.id || '').replace(/-/g, '').slice(0, 4).toUpperCase()}`,
                fecha: t.created_at,
                clasificacion: classifyTelemetryIncident(t),
            })),
            usuariosInternos: profRes.data || [],
            parametrosOperativos: settingsMap,
            ...(erroresConsulta.length > 0 ? { erroresConsulta } : {}),
        });
    }

    if (name === 'lookup_business_rule') {
        const topic = typeof args.topic === 'string' ? args.topic.trim() : '';
        const kb = loadFunctionalKbSafe();
        const queryWords = topic
            .toLowerCase()
            .split(/\s+/)
            .filter((w) => w.length >= 3);

        const matchingRules = kb.scenarios
            .map((sc) => {
                const hay = `${sc.title} ${sc.summary}`.toLowerCase();
                let score = 0;
                for (const w of queryWords) {
                    if (hay.includes(w)) score += 2;
                }
                if (['477', '521', '644', '466', '482', '645'].includes(sc.id)) score += 1;
                return { id: sc.id, title: sc.title, summary: sc.summary, score };
            })
            .sort((a, b) => b.score - a.score)
            .slice(0, 12)
            .map(({ id, title, summary }) => ({ id, title, summary }));

        return {
            atlasModules: kb.atlasModules,
            matchingRules,
        };
    }

    return { error: `Herramienta de gobernanza desconocida: ${name}` };
}
