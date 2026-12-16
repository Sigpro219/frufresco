import type { SupabaseClient } from '@supabase/supabase-js';
import { sanitizeAuditDetails, translateAuditLogToHuman, classifyTelemetryIncident } from './governanceEngine';
import { getFriendlyOrderId } from '@/lib/orderUtils';

const BLACKBOX_ACTIVATION_DATE = '2026-12-07';

export interface CaseDossierResult {
    found: boolean;
    lookupType: 'order' | 'trace_code' | 'none';
    summaryLabel: string;
    blackboxNote: string | null;
    dossier: Record<string, any>;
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
    params: { orderRef?: string; traceCode?: string }
): Promise<CaseDossierResult> {
    const orderRef = String(params.orderRef || '').trim();
    const traceCode = String(params.traceCode || '').trim().toUpperCase();

    // 1. Lookup by traceCode (GF-XXXX) if provided without orderRef
    if (!orderRef && traceCode) {
        const { data: telemetryRows } = await supabaseAdmin
            .from('system_telemetry_errors')
            .select('id, created_at, source, severity, module, route, error_message, status, metadata')
            .order('created_at', { ascending: false })
            .limit(200);

        const matched = (telemetryRows || []).filter((r) => {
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
    let orderQuery = supabaseAdmin
        .from('orders')
        .select(
            'id, created_at, sequence_id, client_id, client_name, status, delivery_date, subtotal, total, total_weight_kg, billing_cut_id, invoice_id, logistics_data, admin_notes, cancellation_reason'
        );

    if (parsedRef.uuid) {
        orderQuery = orderQuery.eq('id', parsedRef.uuid);
    } else if (parsedRef.sequenceId) {
        orderQuery = orderQuery.eq('sequence_id', parsedRef.sequenceId).order('created_at', { ascending: false }).limit(3);
    } else {
        orderQuery = orderQuery.ilike('client_name', `%${orderRef}%`).order('created_at', { ascending: false }).limit(1);
    }

    const { data: orderRows } = await orderQuery;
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
    const orderCreatedDate = String(order.created_at || '').slice(0, 10);
    const blackboxNote =
        orderCreatedDate && orderCreatedDate < BLACKBOX_ACTIVATION_DATE
            ? `Nota honesta: este pedido es del ${orderCreatedDate}, anterior a la activación de la Caja Negra de errores (${BLACKBOX_ACTIVATION_DATE}), por lo que podrían no existir registros de fallos técnicos de esa fecha.`
            : null;

    // 3. Cross-reference remaining 13 tables in parallel (read-only)
    const [
        itemsRes,
        draftsRes,
        auditLogsRes,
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
            .select('id, product_id, product_name, quantity, unit_price, total_price, unit, weight_kg')
            .eq('order_id', order.id),
        supabaseAdmin
            .from('order_drafts')
            .select('id, created_at, status, source, delivery_date, processed_order_id')
            .eq('processed_order_id', order.id),
        supabaseAdmin
            .from('audit_logs')
            .select('id, created_at, action, module, collaborator_name, details')
            .or(`details->>order_id.eq.${order.id},details->>sequence_id.eq.${order.sequence_id || 0}`)
            .order('created_at', { ascending: true })
            .limit(40),
        supabaseAdmin
            .from('order_audit_logs')
            .select('id, created_at, action, actor_name, details')
            .eq('order_id', order.id)
            .order('created_at', { ascending: true })
            .limit(40),
        supabaseAdmin
            .from('route_stops')
            .select('id, route_id, stop_order, status, arrival_time, departure_time')
            .eq('order_id', order.id),
        supabaseAdmin
            .from('delivery_events')
            .select('id, created_at, event_type, notes, reason')
            .eq('order_id', order.id)
            .order('created_at', { ascending: true }),
        supabaseAdmin
            .from('customer_service_pqrs')
            .select('id, created_at, status, category, resolution_type, reason, resolved_at')
            .eq('order_id', order.id),
        supabaseAdmin
            .from('billing_returns')
            .select('id, created_at, status, return_type, total_amount, reason')
            .eq('order_id', order.id),
        supabaseAdmin
            .from('red_box_items')
            .select('id, created_at, status, reason, resolution_notes')
            .eq('order_id', order.id),
        order.client_id
            ? supabaseAdmin
                  .from('quotes')
                  .select('id, quote_number, status, start_date, valid_until, model_snapshot_name, created_at')
                  .eq('client_id', order.client_id)
                  .order('created_at', { ascending: false })
                  .limit(5)
            : Promise.resolve({ data: [] }),
        order.client_id
            ? supabaseAdmin
                  .from('special_agreement_model_clients')
                  .select('model_id, special_agreement_models(id, name)')
                  .eq('client_id', order.client_id)
            : Promise.resolve({ data: [] }),
        supabaseAdmin
            .from('system_telemetry_errors')
            .select('id, created_at, severity, module, error_message, status, metadata')
            .gte('created_at', BLACKBOX_ACTIVATION_DATE)
            .order('created_at', { ascending: false })
            .limit(20),
    ]);

    const routeIds = Array.from(new Set((routeStopsRes.data || []).map((s: any) => s.route_id).filter(Boolean)));
    const redBoxIds = Array.from(new Set((redBoxRes.data || []).map((r: any) => r.id).filter(Boolean)));
    const quoteIds = Array.from(new Set((quotesRes.data || []).map((q: any) => q.id).filter(Boolean)));

    const [routesRes, redBoxTransRes, agreementAuditRes] = await Promise.all([
        routeIds.length > 0
            ? supabaseAdmin
                  .from('routes')
                  .select('id, route_date, status, driver_name, vehicle_plate')
                  .in('id', routeIds)
            : Promise.resolve({ data: [] }),
        redBoxIds.length > 0
            ? supabaseAdmin
                  .from('red_box_transitions')
                  .select('id, created_at, from_status, to_status, notes')
                  .in('red_box_item_id', redBoxIds)
                  .order('created_at', { ascending: true })
            : Promise.resolve({ data: [] }),
        quoteIds.length > 0
            ? supabaseAdmin
                  .from('agreement_audit_logs')
                  .select('id, created_at, agreement_id, action, details')
                  .in('agreement_id', quoteIds)
                  .order('created_at', { ascending: false })
                  .limit(15)
            : Promise.resolve({ data: [] }),
    ]);

    const postLaunchAdjustments = order?.logistics_data?.post_launch_adjustments || null;

    const dossier = sanitizeAuditDetails({
        pedido: {
            friendlyId,
            sequenceId: order.sequence_id,
            createdAt: order.created_at,
            deliveryDate: order.delivery_date,
            status: order.status,
            clientName: order.client_name,
            subtotal: order.subtotal,
            total: order.total,
            totalWeightKg: order.total_weight_kg,
            invoiced: Boolean(order.invoice_id || order.billing_cut_id),
            cancellationReason: order.cancellation_reason || null,
            adminNotes: order.admin_notes || null,
            postLaunchAdjustments,
        },
        productosCount: (itemsRes.data || []).length,
        productosMuestra: (itemsRes.data || []).slice(0, 12),
        borradorOrigen: draftsRes.data || [],
        movimientosAuditoria: (auditLogsRes.data || []).map((l: any) => {
            const tr = translateAuditLogToHuman(l);
            return {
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
            auditoriaAcuerdos: agreementAuditRes.data || [],
        },
        incidentesCajaNegra: (telemetryRes.data || [])
            .filter((t: any) => !traceCode || String(t?.metadata?.traceCode || '').toUpperCase() === traceCode)
            .slice(0, 5)
            .map((t: any) => ({
                fecha: t.created_at,
                codigo: t?.metadata?.traceCode || `GF-${String(t.id).replace(/-/g, '').slice(0, 4).toUpperCase()}`,
                clasificacion: classifyTelemetryIncident(t),
            })),
    });

    return {
        found: true,
        lookupType: 'order',
        summaryLabel: `Pedido #${friendlyId}`,
        blackboxNote,
        dossier,
    };
}
