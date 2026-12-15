import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createClient } from '@supabase/supabase-js';
import { fetchApps360Fleet } from '@/lib/telemetry/apps360';
import { isSandboxMode, isSandboxGpsReadonlyAllowed } from '@/lib/sandboxGuard';
import { normalizeFleetOwnership } from '@/lib/transport/fleetOwnership';
import { verifySessionAndPermission } from '@/lib/auth';

// 1. Esquema Zod de Parámetros de Consulta (Mandamiento 1)
const SyncQuerySchema = z.object({
    key: z.string().min(5).max(256).optional(),
    force: z.enum(['true', 'false']).optional(),
    plate: z.string().min(5).max(10).optional()
});

function getSupabaseAdmin() {
    const supabaseUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL || '').trim().replace(/^["']|["']$/g, '');
    const serviceRoleKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim().replace(/^["']|["']$/g, '');
    if (!supabaseUrl || !serviceRoleKey) {
        throw new Error('MISSING_SERVICE_ROLE_KEY');
    }
    return createClient(supabaseUrl, serviceRoleKey, {
        auth: { persistSession: false }
    });
}

function sanitizeSyncErrorReason(reason: unknown): string {
    const errObj = reason && typeof reason === 'object' ? (reason as { code?: unknown; message?: unknown }) : null;
    const code = errObj?.code ? `[${String(errObj.code)}] ` : '';
    const rawMsg = errObj?.message ? String(errObj.message) : String(reason || 'Error desconocido');
    const clean = rawMsg.replace(/https?:\/\/\S+/gi, '[url]').replace(/\s+/g, ' ').trim();
    return `${code}${clean}`.slice(0, 200);
}

type MatchedFleetVehicle = {
    id: string;
    plate: string;
    gps_imei: string | null;
    gps_kit_id: string | null;
    vehicle_type: string | null;
};

async function queryVehicleByField(
    supabaseAdmin: ReturnType<typeof getSupabaseAdmin>,
    field: 'gps_imei' | 'plate',
    value: string
): Promise<MatchedFleetVehicle | null> {
    const baseQuery = supabaseAdmin
        .from('fleet_vehicles')
        .select('id, plate, gps_imei, gps_kit_id, vehicle_type')
        .neq('status', 'inactive');
    const { data, error } = await (field === 'gps_imei' ? baseQuery.eq('gps_imei', value) : baseQuery.ilike('plate', value)).maybeSingle();

    if (error && (error.code === '42703' || (error.message || '').includes('gps_kit_id'))) {
        const fbQuery = supabaseAdmin
            .from('fleet_vehicles')
            .select('id, plate, gps_imei, vehicle_type')
            .neq('status', 'inactive');
        const fallback = await (field === 'gps_imei' ? fbQuery.eq('gps_imei', value) : fbQuery.ilike('plate', value)).maybeSingle();
        if (fallback.error) throw fallback.error;
        return fallback.data ? { ...fallback.data, gps_kit_id: null } : null;
    }
    if (error) throw error;
    return data;
}

export async function GET(req: NextRequest) {
    const requestId = req.headers.get('x-request-id') || crypto.randomUUID();
    const startTime = Date.now();

    const cronSecret = (process.env.CRON_SECRET || '').trim();
    const authHeader = req.headers.get('authorization') || '';
    const isCronAuthorized = Boolean(cronSecret && authHeader === `Bearer ${cronSecret}`);

    if (!isCronAuthorized) {
        let auth = await verifySessionAndPermission(req, 'admin.transport.edit');
        if (!auth.authorized) {
            auth = await verifySessionAndPermission(req, 'admin.transport');
        }
        if (!auth.authorized) {
            return NextResponse.json({ success: false, message: auth.error || 'No autorizado' }, { status: 401 });
        }
    }

    if (isSandboxMode() && !isSandboxGpsReadonlyAllowed()) {
        return NextResponse.json(
            {
                success: true,
                skipped: true,
                sandbox: true,
                data: {
                    total_fetched: 0,
                    synced_count: 0,
                    synced_plates: [],
                    message: 'Apps-360 GPS polling disabled in Sandbox mode',
                },
                requestId,
            },
            { status: 200 }
        );
    }

    try {
        // 2. Validación de entrada con Zod
        const { searchParams } = new URL(req.url);
        const queryParams = Object.fromEntries(searchParams.entries());
        const parsedQuery = SyncQuerySchema.safeParse(queryParams);

        if (!parsedQuery.success) {
            return NextResponse.json({
                success: false,
                error: {
                    code: 'VALIDATION_ERROR',
                    message: 'Parámetros de consulta inválidos en /api/transport/sync-gps',
                    details: parsedQuery.error.issues.map(i => ({ field: i.path.join('.'), issue: i.message }))
                },
                requestId
            }, { status: 422 });
        }

        const customApiKey = parsedQuery.data.key;
        const targetPlate = parsedQuery.data.plate?.toUpperCase();
        const supabaseAdmin = getSupabaseAdmin();

        // 3. Consulta telemática satelital resiliente con timeout
        const liveObjects = await fetchApps360Fleet(customApiKey);

        if (liveObjects.length === 0) {
            return NextResponse.json({
                success: true,
                data: {
                    total_fetched: 0,
                    synced_count: 0,
                    synced_plates: [],
                    message: 'No se encontraron vehículos activos o credenciales no configuradas'
                },
                meta: {
                    timestamp: new Date().toISOString(),
                    requestId,
                    durationMs: Date.now() - startTime
                },
                // Retrocompatibilidad para vistas existentes
                total_fetched: 0,
                synced_count: 0,
                synced_plates: []
            }, { 
                status: 200,
                headers: { 'x-request-id': requestId }
            });
        }

        // 4. Procesamiento Paralelo Concurrente (Promise.allSettled) para máxima velocidad
        const updatePromises = liveObjects.map(async (item) => {
            let matchedVehicle: MatchedFleetVehicle | null = null;
            let matchedByImei = false;

            if (item.imei) {
                const byImei = await queryVehicleByField(supabaseAdmin, 'gps_imei', item.imei);
                if (byImei) {
                    matchedVehicle = byImei;
                    matchedByImei = true;
                }
            }

            if (!matchedVehicle && item.plate) {
                const byPlate = await queryVehicleByField(supabaseAdmin, 'plate', item.plate);
                if (byPlate) {
                    matchedVehicle = byPlate;
                }
            }

            if (!matchedVehicle) {
                return null;
            }

            const resolvedPlate = (matchedVehicle.plate || '').trim().toUpperCase();
            if (targetPlate && resolvedPlate !== targetPlate) {
                return null;
            }

            const isPortableOrThirdParty =
                Boolean(matchedVehicle.gps_kit_id) ||
                normalizeFleetOwnership(matchedVehicle.vehicle_type) === 'Tercero';

            const updatePayload: Record<string, string | number | boolean | null> = {
                last_latitude: item.latitude,
                last_longitude: item.longitude,
                speed: item.speed,
                heading: item.heading,
                ignition_status: item.ignition_status,
                last_gps_sync: item.last_gps_sync,
                tracking_source: 'hardware_gps'
            };

            if (!matchedByImei && item.imei && !matchedVehicle.gps_kit_id && !matchedVehicle.gps_imei) {
                const { data: existingOwner, error: ownerErr } = await supabaseAdmin
                    .from('fleet_vehicles')
                    .select('id')
                    .eq('gps_imei', item.imei)
                    .neq('id', matchedVehicle.id)
                    .maybeSingle();
                if (!ownerErr && !existingOwner) {
                    updatePayload.gps_imei = item.imei;
                }
            }

            if (item.odometer_km && !isPortableOrThirdParty) {
                updatePayload.current_odometer = item.odometer_km;
                updatePayload.last_odometer_update = item.last_gps_sync;
            }

            const { error } = await supabaseAdmin
                .from('fleet_vehicles')
                .update(updatePayload)
                .eq('id', matchedVehicle.id);

            if (error) {
                console.warn(`[Sync GPS API][${requestId}] Error actualizando ${resolvedPlate}:`, error.message);
                throw error;
            }

            // Registro histórico en vehicle_gps_logs (esperado antes de cerrar el Lambda, no-bloqueante)
            const { error: logErr } = await supabaseAdmin.from('vehicle_gps_logs').insert({
                vehicle_id: matchedVehicle.id,
                plate: matchedVehicle.plate,
                latitude: item.latitude,
                longitude: item.longitude,
                speed: item.speed,
                heading: item.heading,
                ignition_status: item.ignition_status,
                tracking_source: 'hardware_gps',
                created_at: item.last_gps_sync
            });
            if (logErr) {
                console.warn(`[Sync GPS API][${requestId}] Log GPS omitido (${resolvedPlate}):`, logErr.message);
            }

            return {
                resolvedPlate,
                speed: item.speed,
                heading: item.heading,
                ignition: item.ignition_status,
                lastSync: item.last_gps_sync
            };
        });

        const settledResults = await Promise.allSettled(updatePromises);
        const syncedVehicles: string[] = [];
        const syncedSummaries: Array<{ plate: string; speed: number; heading: number; ignition: boolean; lastSync: string }> = [];
        const errorSamples: string[] = [];
        let errorsCount = 0;

        for (const res of settledResults) {
            if (res.status === 'fulfilled' && res.value) {
                syncedVehicles.push(res.value.resolvedPlate);
                syncedSummaries.push({
                    plate: res.value.resolvedPlate,
                    speed: res.value.speed,
                    heading: res.value.heading,
                    ignition: res.value.ignition,
                    lastSync: res.value.lastSync
                });
            } else if (res.status === 'rejected') {
                errorsCount++;
                const sanitized = sanitizeSyncErrorReason(res.reason);
                console.warn(`[Sync GPS API][${requestId}] Fallo vehículo #${errorsCount}:`, sanitized);
                if (errorSamples.length < 5) {
                    errorSamples.push(sanitized);
                }
            }
        }

        const durationMs = Date.now() - startTime;
        const overallSuccess = syncedVehicles.length > 0 || errorsCount === 0;

        // 5. Estructura Canónica RFC 7807 y Retrocompatible
        return NextResponse.json({
            success: overallSuccess,
            ...(overallSuccess ? {} : { message: `Fallo sincronizando ${errorsCount} vehículos: ${errorSamples[0] || 'error desconocido'}` }),
            data: {
                total_fetched: liveObjects.length,
                synced_count: syncedVehicles.length,
                synced_plates: syncedVehicles,
                errors_count: errorsCount,
                ...(errorSamples.length > 0 ? { error_samples: errorSamples } : {}),
                vehicles: syncedSummaries
            },
            meta: {
                timestamp: new Date().toISOString(),
                requestId,
                durationMs
            },
            // Campos directos de retrocompatibilidad
            total_fetched: liveObjects.length,
            synced_count: syncedVehicles.length,
            synced_plates: syncedVehicles
        }, {
            status: 200,
            headers: { 'x-request-id': requestId }
        });

    } catch (err: any) {
        const durationMs = Date.now() - startTime;
        console.error(`[Sync GPS API Error][${requestId}]:`, err.message || err);

        const isMissingKey = err?.message === 'MISSING_SERVICE_ROLE_KEY';
        if (isMissingKey) {
            return NextResponse.json({
                success: false,
                error: {
                    code: 'MISSING_SERVICE_ROLE_KEY',
                    message: 'Configuración incompleta: falta SUPABASE_SERVICE_ROLE_KEY en el entorno.',
                    details: [{ reason: err.message || 'MISSING_SERVICE_ROLE_KEY' }]
                },
                meta: { timestamp: new Date().toISOString(), requestId, durationMs },
                requestId
            }, {
                status: 500,
                headers: { 'x-request-id': requestId }
            });
        }

        const reason = err?.message || 'Error externo en proveedor satelital Apps-360.';
        return NextResponse.json({
            success: false,
            degraded: true,
            skipped: true,
            message: reason,
            meta: {
                timestamp: new Date().toISOString(),
                requestId,
                durationMs
            },
            requestId
        }, {
            status: 200,
            headers: { 'x-request-id': requestId }
        });
    }
}

export async function POST(req: NextRequest) {
    return GET(req);
}
