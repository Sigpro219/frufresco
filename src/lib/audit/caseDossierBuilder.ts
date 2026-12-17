import type { SupabaseClient } from '@supabase/supabase-js';
import { sanitizeAuditDetails, translateAuditLogToHuman, classifyTelemetryIncident } from './governanceEngine';
import { getFriendlyOrderId } from '@/lib/orderUtils';
import { addBogotaDays, getBogotaDateString, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';

const BLACKBOX_ACTIVATION_DATE = '2026-12-07';

function collectSqlErrors(checks: Array<[string, { error?: { message?: string } | null } | null | undefined]>): string[] {
    const errors: string[] = [];
    for (const [label, res] of checks) {
        if (res?.error?.message) {
            errors.push(`${label}: ${res.error.message}`);
        }
    }
    return errors;
}

function resolveProfileName(o: any): string | null {
    const p = Array.isArray(o?.profiles) ? o.profiles[0] : o?.profiles;
    return p?.company_name || p?.contact_name || null;
}

export interface CaseDossierResult {
    found: boolean;
    lookupType: 'order' | 'trace_code' | 'audit_code' | 'invoice' | 'cut' | 'none';
    summaryLabel: string;
    blackboxNote: string | null;
    dossier: Record<string, any>;
}

export function extractAuditHexPrefix(raw: string): string | null {
    const m = String(raw || '').trim().match(/^AUD-([0-9a-f]{8})$/i);
    return m?.[1] ? m[1].toLowerCase() : null;
}

export async function resolveAuditCodeDossier(
    supabaseAdmin: SupabaseClient,
    auditCode: string
): Promise<CaseDossierResult> {
    const hex = extractAuditHexPrefix(auditCode);
    const normalized = String(auditCode || '').trim().toUpperCase();
    if (!hex) {
        return {
            found: false,
            lookupType: 'audit_code',
            summaryLabel: normalized || 'AUD',
            blackboxNote: `El código "${auditCode}" no tiene formato AUD-XXXXXXXX válido.`,
            dossier: {},
        };
    }

    const minUuid = `${hex}-0000-0000-0000-000000000000`;
    const maxUuid = `${hex}-ffff-ffff-ffff-ffffffffffff`;
    const auditRes = await supabaseAdmin
        .from('audit_logs')
        .select('id, created_at, action, module, collaborator_id, collaborator_name, details')
        .gte('id', minUuid)
        .lte('id', maxUuid)
        .order('created_at', { ascending: false })
        .limit(5);

    if (auditRes.error) {
        return {
            found: false,
            lookupType: 'audit_code',
            summaryLabel: normalized,
            blackboxNote: `Error SQL al consultar la bitácora (${normalized}): ${auditRes.error.message}`,
            dossier: { erroresConsulta: [`audit_logs: ${auditRes.error.message}`] },
        };
    }

    const rows = auditRes.data;
    const row = Array.isArray(rows) ? rows[0] : null;
    if (!row) {
        return {
            found: false,
            lookupType: 'audit_code',
            summaryLabel: normalized,
            blackboxNote: `No se encontró ningún registro en la bitácora con el código ${normalized}.`,
            dossier: {},
        };
    }

    const translated = translateAuditLogToHuman(row);
    const rawDetails = (row.details && typeof row.details === 'object' ? row.details : {}) as Record<string, any>;
    const sanitizedDetails = sanitizeAuditDetails(rawDetails);

    // Pivot to referenced orders if present in audit_logs.details
    const singleOrderId =
        typeof rawDetails.order_id === 'string'
            ? rawDetails.order_id
            : typeof rawDetails.orderId === 'string'
            ? rawDetails.orderId
            : null;
    const arrayOrderIds: string[] = Array.isArray(rawDetails.order_ids)
        ? rawDetails.order_ids.filter((x: unknown): x is string => typeof x === 'string').slice(0, 15)
        : [];
    const sequenceId =
        typeof rawDetails.sequence_id === 'number' || (typeof rawDetails.sequence_id === 'string' && /^\d+$/.test(rawDetails.sequence_id))
            ? Number(rawDetails.sequence_id)
            : null;

    let relatedOrders: any[] = [];
    const sqlChecks: Array<[string, { error?: { message?: string } | null } | null | undefined]> = [];
    if (singleOrderId) {
        const res = await supabaseAdmin
            .from('orders')
            .select('id, created_at, sequence_id, profile_id, status, delivery_date, total, invoice_id, billing_cut_id, profiles(company_name, contact_name)')
            .eq('id', singleOrderId)
            .limit(1);
        sqlChecks.push(['orders', res]);
        relatedOrders = res.data || [];
    } else if (arrayOrderIds.length > 0) {
        const res = await supabaseAdmin
            .from('orders')
            .select('id, created_at, sequence_id, profile_id, status, delivery_date, total, invoice_id, billing_cut_id, profiles(company_name, contact_name)')
            .in('id', arrayOrderIds)
            .limit(15);
        sqlChecks.push(['orders', res]);
        relatedOrders = res.data || [];
    } else if (sequenceId) {
        const res = await supabaseAdmin
            .from('orders')
            .select('id, created_at, sequence_id, profile_id, status, delivery_date, total, invoice_id, billing_cut_id, profiles(company_name, contact_name)')
            .eq('sequence_id', sequenceId)
            .order('created_at', { ascending: false })
            .limit(3);
        sqlChecks.push(['orders', res]);
        relatedOrders = res.data || [];
    }

    const erroresConsulta = collectSqlErrors(sqlChecks);

    const mappedOrders = relatedOrders.map((o: any) => ({
        friendlyId: getFriendlyOrderId({ created_at: o.created_at, sequence_id: o.sequence_id }),
        cliente: resolveProfileName(o),
        estado: o.status,
        fechaEntrega: o.delivery_date,
        total: o.total,
        facturado: Boolean(o.invoice_id || o.billing_cut_id),
    }));

    return {
        found: true,
        lookupType: 'audit_code',
        summaryLabel: `Movimiento ${translated.shortCode}`,
        blackboxNote: erroresConsulta.length > 0 ? `Error al cruzar pedidos: ${erroresConsulta.join(' | ')}` : null,
        dossier: {
            movimiento: {
                codigo: translated.shortCode,
                fecha: translated.createdAt,
                prioridad: translated.priorityLabel,
                responsable: translated.actorName,
                area: translated.moduleLabel,
                accion: translated.actionLabel,
                resumen: translated.narrative,
                impacto: translated.impactSummary,
                cambios: translated.changesList,
                detalles: sanitizedDetails,
            },
            pedidosRelacionados: mappedOrders,
            ...(erroresConsulta.length > 0 ? { erroresConsulta } : {}),
        },
    };
}

function parseOrderSearchRef(rawRef: string): { uuid: string | null; sequenceId: number | null } {
    const clean = String(rawRef || '').trim().replace(/^#/, '');
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clean)) {
        return { uuid: clean, sequenceId: null };
    }
    const seqMatch = clean.match(/^(?:rem[-_]?)?(?:\d{4}[_-])?(\d{1,7})$/i);
    if (seqMatch?.[1]) {
        const num = Number(seqMatch[1]);
        if (!Number.isNaN(num) && num > 0) {
            return { uuid: null, sequenceId: num };
        }
    }
    return { uuid: null, sequenceId: null };
}

/**
 * Reconstructs a complete, read-only case dossier across all 14 real operational tables
 * without a 90-day cutoff when looking up a specific order or GF-XXXX trace code.
 */
export async function buildCaseDossier(
    supabaseAdmin: SupabaseClient,
    params: { orderRef?: string; traceCode?: string; auditCode?: string; invoiceRef?: string; cutRef?: string }
): Promise<CaseDossierResult> {
    const orderRef = String(params.orderRef || '').trim();
    const traceCode = String(params.traceCode || '').trim().toUpperCase();
    const auditCode = String(params.auditCode || '').trim().toUpperCase();
    const invoiceRef = String(params.invoiceRef || '').trim().toUpperCase();
    const cutRef = String(params.cutRef || '').trim();

    // 0. Lookup by AUD-XXXXXXXX (explicit auditCode or passed inside orderRef)
    const effectiveAuditCode = extractAuditHexPrefix(auditCode)
        ? auditCode
        : extractAuditHexPrefix(orderRef)
        ? orderRef
        : '';
    if (effectiveAuditCode) {
        return resolveAuditCodeDossier(supabaseAdmin, effectiveAuditCode);
    }

    // 0b. Lookup by invoiceRef (FV-... or DMC-...)
    const effectiveInvoiceRef =
        invoiceRef || (/^(FV|DMC)[-_]?\d+/i.test(orderRef) ? orderRef.toUpperCase() : '');
    if (effectiveInvoiceRef) {
        const invRes = await supabaseAdmin
            .from('billing_invoices')
            .select(
                'id, invoice_number, invoice_prefix, invoice_number_raw, cut_id, order_id, total_base, payment_status, worldoffice_sync_status, created_at, orders:orders!billing_invoices_order_id_fkey(sequence_id, created_at, profiles(company_name, contact_name))'
            )
            .ilike('invoice_number', `%${effectiveInvoiceRef}%`)
            .order('created_at', { ascending: false })
            .limit(5);

        if (invRes.error) {
            return {
                found: false,
                lookupType: 'invoice',
                summaryLabel: effectiveInvoiceRef,
                blackboxNote: `Error SQL al consultar facturación (${effectiveInvoiceRef}): ${invRes.error.message}`,
                dossier: { erroresConsulta: [`billing_invoices: ${invRes.error.message}`] },
            };
        }

        const inv = Array.isArray(invRes.data) ? invRes.data[0] : null;
        if (!inv) {
            return {
                found: false,
                lookupType: 'invoice',
                summaryLabel: effectiveInvoiceRef,
                blackboxNote: `No se encontró ninguna factura o nota crédito con referencia "${effectiveInvoiceRef}".`,
                dossier: {},
            };
        }

        const [cutRes, returnsRes, orderRes] = await Promise.all([
            inv.cut_id
                ? supabaseAdmin
                      .from('billing_cuts')
                      .select('id, cut_number, status, created_at')
                      .eq('id', inv.cut_id)
                      .maybeSingle()
                : Promise.resolve({ data: null, error: null }),
            inv.order_id
                ? supabaseAdmin
                      .from('billing_returns')
                      .select('id, created_at, status, source, calculated_amount, quantity_returned, credit_note_number, reason, notes')
                      .eq('order_id', inv.order_id)
                : Promise.resolve({ data: [], error: null }),
            inv.order_id
                ? supabaseAdmin
                      .from('orders')
                      .select('id, created_at, sequence_id, profile_id, status, delivery_date, total, profiles(company_name, contact_name)')
                      .eq('id', inv.order_id)
                      .maybeSingle()
                : Promise.resolve({ data: null, error: null }),
        ]);

        const erroresConsulta = collectSqlErrors([
            ['billing_cuts', cutRes],
            ['billing_returns', returnsRes],
            ['orders', orderRes],
        ]);

        return {
            found: true,
            lookupType: 'invoice',
            summaryLabel: `Documento ${inv.invoice_number}`,
            blackboxNote: erroresConsulta.length > 0 ? `Errores parciales de consulta: ${erroresConsulta.join(' | ')}` : null,
            dossier: sanitizeAuditDetails({
                documentoFacturacion: inv,
                corteAsociado: cutRes.data || null,
                pedidoAsociado: orderRes.data
                    ? {
                          ...orderRes.data,
                          friendlyId: getFriendlyOrderId({
                              created_at: orderRes.data.created_at,
                              sequence_id: orderRes.data.sequence_id,
                          }),
                      }
                    : null,
                devoluciones: returnsRes.data || [],
                ...(erroresConsulta.length > 0 ? { erroresConsulta } : {}),
            }),
        };
    }

    // 0c. Lookup by billing cut reference
    if (cutRef) {
        const numMatch = cutRef.match(/^(?:#|corte\s*#?\s*)?(\d+)$/i);
        const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(cutRef);
        if (!numMatch && !isUuid) {
            return {
                found: false,
                lookupType: 'cut',
                summaryLabel: `Corte ${cutRef}`,
                blackboxNote: `La referencia "${cutRef}" no corresponde a un número de corte válido.`,
                dossier: {},
            };
        }

        const cutQ = supabaseAdmin
            .from('billing_cuts')
            .select('id, cut_number, status, created_at')
            .order('created_at', { ascending: false })
            .limit(1);
        const cutRes = numMatch ? await cutQ.eq('cut_number', Number(numMatch[1])) : await cutQ.eq('id', cutRef);
        if (cutRes.error) {
            return {
                found: false,
                lookupType: 'cut',
                summaryLabel: `Corte ${cutRef}`,
                blackboxNote: `Error SQL al consultar corte "${cutRef}": ${cutRes.error.message}`,
                dossier: { erroresConsulta: [`billing_cuts: ${cutRes.error.message}`] },
            };
        }

        const cut = Array.isArray(cutRes.data) ? cutRes.data[0] : null;
        if (!cut) {
            return {
                found: false,
                lookupType: 'cut',
                summaryLabel: `Corte ${cutRef}`,
                blackboxNote: `No se encontró el corte de facturación "${cutRef}".`,
                dossier: {},
            };
        }
        const cutInvRes = await supabaseAdmin
            .from('billing_invoices')
            .select(
                'id, invoice_number, total_base, payment_status, worldoffice_sync_status, orders:orders!billing_invoices_order_id_fkey(sequence_id, created_at, profiles(company_name, contact_name))'
            )
            .eq('cut_id', cut.id)
            .limit(150);

        const erroresConsulta = collectSqlErrors([['billing_invoices', cutInvRes]]);

        return {
            found: true,
            lookupType: 'cut',
            summaryLabel: `Corte #${cut.cut_number}`,
            blackboxNote: erroresConsulta.length > 0 ? `Errores parciales de consulta: ${erroresConsulta.join(' | ')}` : null,
            dossier: sanitizeAuditDetails({
                corte: cut,
                totalCount: (cutInvRes.data || []).length,
                cantidadDocumentos: (cutInvRes.data || []).length,
                documentosMuestra: cutInvRes.data || [],
                ...(erroresConsulta.length > 0 ? { erroresConsulta } : {}),
            }),
        };
    }

    // 1. Lookup by traceCode (GF-XXXX) if provided without orderRef
    if (!orderRef && traceCode) {
        const telRes = await supabaseAdmin
            .from('system_telemetry_errors')
            .select('id, created_at, source, severity, module, route, error_message, status, metadata')
            .order('created_at', { ascending: false })
            .limit(200);

        if (telRes.error) {
            return {
                found: false,
                lookupType: 'trace_code',
                summaryLabel: traceCode,
                blackboxNote: `Error SQL al consultar alertas (${traceCode}): ${telRes.error.message}`,
                dossier: { erroresConsulta: [`system_telemetry_errors: ${telRes.error.message}`] },
            };
        }

        const matched = (telRes.data || []).filter((r) => {
            const tc = String(r?.metadata?.traceCode || '').toUpperCase();
            const fallbackTc = `GF-${String(r.id || '').replace(/-/g, '').slice(0, 4).toUpperCase()}`;
            return tc === traceCode || fallbackTc === traceCode;
        });

        if (matched.length === 0) {
            return {
                found: false,
                lookupType: 'trace_code',
                summaryLabel: traceCode,
                blackboxNote: `No se encontró el código de caso ${traceCode} en la bandeja de alertas.`,
                dossier: {},
            };
        }

        return {
            found: true,
            lookupType: 'trace_code',
            summaryLabel: traceCode,
            blackboxNote: null,
            dossier: {
                traceCode,
                incidents: matched.map((m) => ({
                    createdAt: m.created_at,
                    status: m.status || 'open',
                    severity: m.severity,
                    classified: classifyTelemetryIncident(m),
                })),
            },
        };
    }

    if (!orderRef) {
        return {
            found: false,
            lookupType: 'none',
            summaryLabel: 'Consulta general',
            blackboxNote: null,
            dossier: {},
        };
    }

    // 2. Locate order across all history (no 90-day limit)
    const parsedRef = parseOrderSearchRef(orderRef);
    let orderRes: { data: any[] | null; error: { message?: string } | null };
    const orderSelect =
        'id, created_at, sequence_id, profile_id, status, delivery_date, subtotal, total, total_weight_kg, billing_cut_id, invoice_id, logistics_data, admin_notes, profiles(company_name, contact_name)';

    if (parsedRef.uuid) {
        orderRes = await supabaseAdmin.from('orders').select(orderSelect).eq('id', parsedRef.uuid);
    } else if (parsedRef.sequenceId) {
        orderRes = await supabaseAdmin
            .from('orders')
            .select(orderSelect)
            .eq('sequence_id', parsedRef.sequenceId)
            .order('created_at', { ascending: false })
            .limit(3);
    } else {
        const cleanTerm = orderRef.replace(/[,()*%]/g, '').trim();
        if (!cleanTerm) {
            orderRes = { data: [], error: null };
        } else {
            const profRes = await supabaseAdmin
                .from('profiles')
                .select('id')
                .or(`company_name.ilike.%${cleanTerm}%,contact_name.ilike.%${cleanTerm}%`)
                .limit(10);
            if (profRes.error) {
                orderRes = { data: null, error: profRes.error };
            } else {
                const matchedIds = (profRes.data || []).map((p: any) => p.id).filter(Boolean);
                orderRes =
                    matchedIds.length > 0
                        ? await supabaseAdmin
                              .from('orders')
                              .select(orderSelect)
                              .in('profile_id', matchedIds)
                              .order('created_at', { ascending: false })
                              .limit(1)
                        : { data: [], error: null };
            }
        }
    }
    if (orderRes.error) {
        return {
            found: false,
            lookupType: 'order',
            summaryLabel: orderRef,
            blackboxNote: `Error SQL al consultar pedidos ("${orderRef}"): ${orderRes.error.message}`,
            dossier: { erroresConsulta: [`orders: ${orderRes.error.message}`] },
        };
    }

    const orderRows = orderRes.data;
    const order = Array.isArray(orderRows) ? orderRows[0] : null;

    if (!order) {
        return {
            found: false,
            lookupType: 'order',
            summaryLabel: orderRef,
            blackboxNote: `No se encontró ningún pedido con referencia "${orderRef}".`,
            dossier: {},
        };
    }

    const friendlyId = getFriendlyOrderId({ created_at: order.created_at, sequence_id: order.sequence_id });
    const orderCreatedDate = order.created_at ? getBogotaDateString(order.created_at) : '';
    const auditWindowStartUtc = orderCreatedDate
        ? getBogotaDayRangeUtcIso(addBogotaDays(orderCreatedDate, -7)).startUtcIso
        : getBogotaDayRangeUtcIso(addBogotaDays(getBogotaDateString(), -30)).startUtcIso;
    const blackboxFloorUtc = getBogotaDayRangeUtcIso(BLACKBOX_ACTIVATION_DATE).startUtcIso;
    const telWindowStart = orderCreatedDate
        ? getBogotaDayRangeUtcIso(addBogotaDays(orderCreatedDate, -1)).startUtcIso
        : blackboxFloorUtc;
    const telStartUtc = telWindowStart > blackboxFloorUtc ? telWindowStart : blackboxFloorUtc;
    const telEndUtc = orderCreatedDate
        ? getBogotaDayRangeUtcIso(addBogotaDays(orderCreatedDate, 3)).endUtcIso
        : getBogotaDayRangeUtcIso(getBogotaDateString()).endUtcIso;
    const blackboxNote =
        orderCreatedDate && orderCreatedDate < BLACKBOX_ACTIVATION_DATE
            ? `Nota honesta: este pedido es del ${orderCreatedDate}, anterior a la activación de la Caja Negra de errores (${BLACKBOX_ACTIVATION_DATE}), por lo que podrían no existir registros de fallos técnicos de esa fecha.`
            : null;

    // 3. Cross-reference remaining 13 tables in parallel (read-only)
    const [
        itemsRes,
        draftsRes,
        auditLogsRes,
        auditLogsArrayRes,
        orderAuditRes,
        routeStopsRes,
        deliveryEventsRes,
        pqrsRes,
        returnsRes,
        redBoxRes,
        quotesRes,
        specialClientsRes,
        telemetryRes,
    ] = await Promise.all([
        supabaseAdmin
            .from('order_items')
            .select('id, product_id, quantity, unit_price, unit, variant_label, nickname, products(name, accounting_id, weight_kg)')
            .eq('order_id', order.id),
        order.profile_id
            ? supabaseAdmin
                  .from('order_drafts')
                  .select('id, profile_id, client_detected_name, source_email, email_subject, status, created_at')
                  .eq('profile_id', order.profile_id)
                  .order('created_at', { ascending: false })
                  .limit(5)
            : Promise.resolve({ data: [], error: null }),
        supabaseAdmin
            .from('audit_logs')
            .select('id, created_at, action, module, collaborator_name, details')
            .gte('created_at', auditWindowStartUtc)
            .or(`details->>id.eq.${order.id},details->>order_id.eq.${order.id},details->>sequence_id.eq.${order.sequence_id || 0}`)
            .order('created_at', { ascending: false })
            .limit(40),
        supabaseAdmin
            .from('audit_logs')
            .select('id, created_at, action, module, collaborator_name, details')
            .gte('created_at', auditWindowStartUtc)
            .contains('details', { order_ids: [order.id] })
            .order('created_at', { ascending: false })
            .limit(20),
        supabaseAdmin
            .from('order_audit_logs')
            .select('id, order_id, action, old_data, new_data, created_at')
            .eq('order_id', order.id)
            .order('created_at', { ascending: true })
            .limit(40),
        supabaseAdmin
            .from('route_stops')
            .select('id, route_id, sequence_number, status, completion_time')
            .eq('order_id', order.id),
        supabaseAdmin
            .from('delivery_events')
            .select('id, stop_id, order_id, created_at, event_type, description, evidence_url, metadata')
            .eq('order_id', order.id)
            .order('created_at', { ascending: true }),
        supabaseAdmin
            .from('customer_service_pqrs')
            .select('id, created_at, type, category, subject, description, status, priority, resolved_at, resolution_notes')
            .eq('order_id', order.id),
        supabaseAdmin
            .from('billing_returns')
            .select('id, created_at, status, source, calculated_amount, quantity_returned, credit_note_number, reason, notes')
            .eq('order_id', order.id),
        supabaseAdmin
            .from('red_box_items')
            .select('id, created_at, status, reason, notes')
            .eq('order_id', order.id),
        order.profile_id
            ? supabaseAdmin
                  .from('quotes')
                  .select('id, quote_number, status, start_date, valid_until, model_snapshot_name, created_at')
                  .eq('client_id', order.profile_id)
                  .order('created_at', { ascending: false })
                  .limit(5)
            : Promise.resolve({ data: [], error: null }),
        order.profile_id
            ? supabaseAdmin
                  .from('special_agreement_model_clients')
                  .select('model_id, special_agreement_models(id, name)')
                  .eq('client_id', order.profile_id)
            : Promise.resolve({ data: [], error: null }),
        telEndUtc >= telStartUtc
            ? supabaseAdmin
                  .from('system_telemetry_errors')
                  .select('id, created_at, severity, module, error_message, status, metadata')
                  .gte('created_at', telStartUtc)
                  .lte('created_at', telEndUtc)
                  .order('created_at', { ascending: false })
                  .limit(20)
            : Promise.resolve({ data: [], error: null }),
    ]);

    const routeIds = Array.from(new Set((routeStopsRes.data || []).map((s: any) => s.route_id).filter(Boolean)));
    const redBoxIds = Array.from(new Set((redBoxRes.data || []).map((r: any) => r.id).filter(Boolean)));

    const [routesRes, redBoxTransRes] = await Promise.all([
        routeIds.length > 0
            ? supabaseAdmin
                  .from('routes')
                  .select('id, created_at, start_time, status, vehicle_plate, total_orders')
                  .in('id', routeIds)
            : Promise.resolve({ data: [], error: null }),
        redBoxIds.length > 0
            ? supabaseAdmin
                  .from('red_box_transitions')
                  .select('id, created_at, red_box_id, from_stage, to_stage, action, notes')
                  .in('red_box_id', redBoxIds)
                  .order('created_at', { ascending: true })
            : Promise.resolve({ data: [], error: null }),
    ]);

    const erroresConsulta = collectSqlErrors([
        ['order_items', itemsRes],
        ['order_drafts', draftsRes],
        ['audit_logs', auditLogsRes],
        ['audit_logs_batch', auditLogsArrayRes],
        ['order_audit_logs', orderAuditRes],
        ['route_stops', routeStopsRes],
        ['delivery_events', deliveryEventsRes],
        ['customer_service_pqrs', pqrsRes],
        ['billing_returns', returnsRes],
        ['red_box_items', redBoxRes],
        ['quotes', quotesRes],
        ['special_agreement_model_clients', specialClientsRes],
        ['system_telemetry_errors', telemetryRes],
        ['routes', routesRes],
        ['red_box_transitions', redBoxTransRes],
    ]);

    const mergedAuditMap = new Map<string, any>();
    for (const row of [...(auditLogsRes.data || []), ...(auditLogsArrayRes.data || [])]) {
        if (row?.id && !mergedAuditMap.has(row.id)) {
            mergedAuditMap.set(row.id, row);
        }
    }
    const mergedAuditRows = Array.from(mergedAuditMap.values()).sort((a, b) =>
        String(a.created_at || '').localeCompare(String(b.created_at || ''))
    );

    const postLaunchAdjustments = order?.logistics_data?.post_launch_adjustments || null;

    const dossier = sanitizeAuditDetails({
        pedido: {
            friendlyId,
            sequenceId: order.sequence_id,
            createdAt: order.created_at,
            deliveryDate: order.delivery_date,
            status: order.status,
            customerName: resolveProfileName(order),
            subtotal: order.subtotal,
            total: order.total,
            totalWeightKg: order.total_weight_kg,
            invoiced: Boolean(order.invoice_id || order.billing_cut_id),
            adminNotes: order.admin_notes || null,
            postLaunchAdjustments,
        },
        productosCount: (itemsRes.data || []).length,
        productosMuestra: (itemsRes.data || []).slice(0, 100),
        borradorOrigen: draftsRes.data || [],
        movimientosAuditoria: mergedAuditRows.map((l: any) => {
            const tr = translateAuditLogToHuman(l);
            return {
                codigo: tr.shortCode,
                fecha: tr.createdAt,
                responsable: tr.actorName,
                accion: tr.narrative,
                impacto: tr.impactSummary,
            };
        }),
        bitacoraPedido: orderAuditRes.data || [],
        rutasYParadas: {
            rutas: routesRes.data || [],
            paradas: routeStopsRes.data || [],
            eventosEntrega: deliveryEventsRes.data || [],
        },
        pqrsYDevoluciones: {
            pqrs: pqrsRes.data || [],
            devolucionesFacturacion: returnsRes.data || [],
            cajaRoja: redBoxRes.data || [],
            transicionesCajaRoja: redBoxTransRes.data || [],
        },
        acuerdosCliente: {
            acuerdos: quotesRes.data || [],
            modelosEspeciales: specialClientsRes.data || [],
        },
        incidentesCajaNegra: (telemetryRes.data || [])
            .filter((t: any) => !traceCode || String(t?.metadata?.traceCode || '').toUpperCase() === traceCode)
            .slice(0, 5)
            .map((t: any) => ({
                fecha: t.created_at,
                codigo: t?.metadata?.traceCode || `GF-${String(t.id).replace(/-/g, '').slice(0, 4).toUpperCase()}`,
                clasificacion: classifyTelemetryIncident(t),
            })),
        ...(erroresConsulta.length > 0 ? { erroresConsulta } : {}),
    });

    const combinedNote = [
        blackboxNote,
        erroresConsulta.length > 0 ? `Errores parciales de consulta: ${erroresConsulta.join(' | ')}` : null,
    ]
        .filter(Boolean)
        .join(' ');

    return {
        found: true,
        lookupType: 'order',
        summaryLabel: `Pedido #${friendlyId}`,
        blackboxNote: combinedNote || null,
        dossier,
    };
}
