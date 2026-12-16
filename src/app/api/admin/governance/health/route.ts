import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { resolveGovernanceActor } from '@/lib/audit/governanceAuth';
import { getCachedAiHealthSnapshot } from '@/app/api/ai/health/route';
import { isSandboxMode } from '@/lib/sandboxGuard';
import { classifyTelemetryIncident } from '@/lib/audit/governanceEngine';

export const dynamic = 'force-dynamic';

export type HealthLightColor = 'green' | 'amber' | 'red' | 'neutral';

export interface IntegrationHealthCard {
    key: 'database' | 'ai' | 'email_orders' | 'fleet_gps' | 'system_alerts';
    title: string;
    light: HealthLightColor;
    statusText: string;
    detailText: string;
    tooltip: string;
    lastCheckedAt: string | null;
    canManualTest?: boolean;
}

function parseJsonSafe(raw: unknown): any {
    if (!raw) return null;
    if (typeof raw === 'object') return raw;
    if (typeof raw === 'string') {
        try {
            return JSON.parse(raw);
        } catch {
            return null;
        }
    }
    return null;
}

export async function GET(req: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const actor = await resolveGovernanceActor(req, supabaseAdmin);
        if (!actor.ok) {
            return NextResponse.json({ error: actor.error }, { status: actor.status });
        }
        if (!actor.canViewAudit) {
            return NextResponse.json(
                { error: 'No tienes permiso para consultar la salud del sistema.' },
                { status: 403 }
            );
        }

        const nowMs = Date.now();
        const since24hIso = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();

        // 1. Base de Datos (lightweight SELECT + latency)
        const dbStart = Date.now();
        const [dbPing, settingsRes, fleetRes, telemetryRes] = await Promise.all([
            supabaseAdmin.from('app_settings').select('key').limit(1),
            supabaseAdmin
                .from('app_settings')
                .select('key, value, updated_at')
                .in('key', ['hostinger_watchdog_status', 'hostinger_imap_sync_state']),
            supabaseAdmin
                .from('fleet_vehicles')
                .select('id, last_gps_sync, gps_imei, status')
                .not('gps_imei', 'is', null)
                .neq('status', 'inactive'),
            supabaseAdmin
                .from('system_telemetry_errors')
                .select('id, created_at, severity, module, route, error_message, status, metadata')
                .gte('created_at', since24hIso)
                .neq('status', 'resolved'),
        ]);
        const dbLatencyMs = Date.now() - dbStart;

        const dbCard: IntegrationHealthCard = dbPing.error
            ? {
                  key: 'database',
                  title: 'Base de Datos',
                  light: 'red',
                  statusText: 'Sin conexión estable',
                  detailText: 'No fue posible consultar la base de datos en este momento.',
                  tooltip:
                      'Indica si la información de pedidos, clientes y precios responde a tiempo. Si está en rojo, espera 1 minuto y recarga; si persiste, avisa a desarrollo.',
                  lastCheckedAt: new Date().toISOString(),
              }
            : dbLatencyMs < 500
            ? {
                  key: 'database',
                  title: 'Base de Datos',
                  light: 'green',
                  statusText: 'Funcionando normal',
                  detailText: `Respuesta rápida (${dbLatencyMs} ms).`,
                  tooltip:
                      'Indica si la información de pedidos, clientes y precios responde a tiempo. Si está en rojo, espera 1 minuto y recarga; si persiste, avisa a desarrollo.',
                  lastCheckedAt: new Date().toISOString(),
              }
            : dbLatencyMs <= 1500
            ? {
                  key: 'database',
                  title: 'Base de Datos',
                  light: 'amber',
                  statusText: 'Respuesta lenta',
                  detailText: `El sistema tarda un poco más de lo normal (${dbLatencyMs} ms).`,
                  tooltip:
                      'Indica si la información de pedidos, clientes y precios responde a tiempo. Si está en rojo, espera 1 minuto y recarga; si persiste, avisa a desarrollo.',
                  lastCheckedAt: new Date().toISOString(),
              }
            : {
                  key: 'database',
                  title: 'Base de Datos',
                  light: 'red',
                  statusText: 'Respuesta muy lenta',
                  detailText: `Demora alta detectada (${dbLatencyMs} ms).`,
                  tooltip:
                      'Indica si la información de pedidos, clientes y precios responde a tiempo. Si está en rojo, espera 1 minuto y recarga; si persiste, avisa a desarrollo.',
                  lastCheckedAt: new Date().toISOString(),
              };

        // 2. Inteligencia Artificial (100% passive snapshot)
        const aiSnap = getCachedAiHealthSnapshot();
        let aiCard: IntegrationHealthCard;
        if (!aiSnap) {
            aiCard = {
                key: 'ai',
                title: 'Asistente e Inteligencia Artificial',
                light: 'neutral',
                statusText: 'Sin verificación reciente',
                detailText: 'Usa "Probar conexión ahora" si necesitas validar el servicio.',
                tooltip:
                    'Muestra el estado del motor inteligente que lee correos y apoya al Asistente. En lectura normal no consume cuota; usa el botón solo cuando quieras comprobarlo.',
                lastCheckedAt: null,
                canManualTest: true,
            };
        } else if (aiSnap.data.status === 'healthy') {
            aiCard = {
                key: 'ai',
                title: 'Asistente e Inteligencia Artificial',
                light: 'green',
                statusText: 'Disponible',
                detailText: `Última validación correcta (${aiSnap.data.latencyMs} ms).`,
                tooltip:
                    'Muestra el estado del motor inteligente que lee correos y apoya al Asistente. En lectura normal no consume cuota; usa el botón solo cuando quieras comprobarlo.',
                lastCheckedAt: aiSnap.data.timestamp || null,
                canManualTest: true,
            };
        } else if (aiSnap.data.status === 'degraded') {
            aiCard = {
                key: 'ai',
                title: 'Asistente e Inteligencia Artificial',
                light: 'amber',
                statusText: 'Con respaldo activo',
                detailText: aiSnap.data.message || 'El servicio principal está lento y opera en respaldo.',
                tooltip:
                    'Muestra el estado del motor inteligente que lee correos y apoya al Asistente. En lectura normal no consume cuota; usa el botón solo cuando quieras comprobarlo.',
                lastCheckedAt: aiSnap.data.timestamp || null,
                canManualTest: true,
            };
        } else {
            aiCard = {
                key: 'ai',
                title: 'Asistente e Inteligencia Artificial',
                light: 'red',
                statusText: 'Interrupción temporal',
                detailText: aiSnap.data.message || 'No respondió en la última verificación.',
                tooltip:
                    'Muestra el estado del motor inteligente que lee correos y apoya al Asistente. En lectura normal no consume cuota; usa el botón solo cuando quieras comprobarlo.',
                lastCheckedAt: aiSnap.data.timestamp || null,
                canManualTest: true,
            };
        }

        // 3. Correo de Pedidos (Hostinger) — 100% passive app_settings read
        const settingsRows = settingsRes.data || [];
        const watchdogRow = settingsRows.find((r) => r.key === 'hostinger_watchdog_status');
        const syncRow = settingsRows.find((r) => r.key === 'hostinger_imap_sync_state');
        const watchdogVal = parseJsonSafe(watchdogRow?.value);
        const syncVal = parseJsonSafe(syncRow?.value);
        const sandbox = isSandboxMode();

        let emailCard: IntegrationHealthCard;
        if (sandbox && !watchdogVal && !syncVal) {
            emailCard = {
                key: 'email_orders',
                title: 'Correo de Pedidos',
                light: 'neutral',
                statusText: 'Pausado en Sandbox',
                detailText: 'En ambiente de pruebas no se consulta el buzón real de pedidos.',
                tooltip:
                    'Vigila que los correos de clientes lleguen al módulo de borradores. Si aparece en rojo en producción, revisa que no haya pedidos represados en el correo.',
                lastCheckedAt: null,
            };
        } else {
            const lastCheckIso: string | null =
                watchdogVal?.lastCheckedAt || syncVal?.lastRunAt || watchdogRow?.updated_at || syncRow?.updated_at || null;
            const ageMin = lastCheckIso ? Math.round((nowMs - new Date(lastCheckIso).getTime()) / 60000) : null;
            const hasWatchdogError = Boolean(watchdogVal?.error);
            const missingCount = Number(watchdogVal?.missingCount || 0);

            if (sandbox) {
                emailCard = {
                    key: 'email_orders',
                    title: 'Correo de Pedidos',
                    light: 'neutral',
                    statusText: 'Pausado en Sandbox',
                    detailText: 'Lectura pasiva en entorno de pruebas.',
                    tooltip:
                        'Vigila que los correos de clientes lleguen al módulo de borradores. Si aparece en rojo en producción, revisa que no haya pedidos represados en el correo.',
                    lastCheckedAt: lastCheckIso,
                };
            } else if (hasWatchdogError || ageMin === null || ageMin > 90) {
                emailCard = {
                    key: 'email_orders',
                    title: 'Correo de Pedidos',
                    light: 'red',
                    statusText: hasWatchdogError ? 'Error en buzón de correo' : 'Sin sincronización reciente',
                    detailText: hasWatchdogError
                        ? 'El lector de correo reportó un inconveniente reciente.'
                        : ageMin === null
                        ? 'Sin registro reciente de lectura automática.'
                        : `Última lectura hace ${ageMin} minutos.`,
                    tooltip:
                        'Vigila que los correos de clientes lleguen al módulo de borradores. Si aparece en rojo en producción, revisa que no haya pedidos represados en el correo.',
                    lastCheckedAt: lastCheckIso,
                };
            } else if (ageMin > 30 || missingCount > 0) {
                emailCard = {
                    key: 'email_orders',
                    title: 'Correo de Pedidos',
                    light: 'amber',
                    statusText: missingCount > 0 ? `${missingCount} correo(s) pendiente(s)` : 'Lectura demorada',
                    detailText: `Última verificación hace ${ageMin} min.`,
                    tooltip:
                        'Vigila que los correos de clientes lleguen al módulo de borradores. Si aparece en rojo en producción, revisa que no haya pedidos represados en el correo.',
                    lastCheckedAt: lastCheckIso,
                };
            } else {
                emailCard = {
                    key: 'email_orders',
                    title: 'Correo de Pedidos',
                    light: 'green',
                    statusText: 'Sincronizado al día',
                    detailText: `Última revisión hace ${Math.max(0, ageMin)} min, sin correos represados.`,
                    tooltip:
                        'Vigila que los correos de clientes lleguen al módulo de borradores. Si aparece en rojo en producción, revisa que no haya pedidos represados en el correo.',
                    lastCheckedAt: lastCheckIso,
                };
            }
        }

        // 4. GPS de Flota — 100% passive fleet_vehicles read
        const vehicles = fleetRes.data || [];
        let gpsCard: IntegrationHealthCard;
        if (vehicles.length === 0) {
            gpsCard = {
                key: 'fleet_gps',
                title: 'GPS de Flota',
                light: 'neutral',
                statusText: 'Sin equipos GPS configurados',
                detailText: 'No hay vehículos activos con dispositivo GPS asignado.',
                tooltip:
                    'Muestra qué porcentaje de camiones con GPS reportó ubicación recientemente. Si baja a rojo, revisa con logística si los equipos están encendidos.',
                lastCheckedAt: null,
            };
        } else {
            let latestSyncIso: string | null = null;
            let recent30Count = 0;
            let recent120Count = 0;

            for (const v of vehicles) {
                if (!v.last_gps_sync) continue;
                const syncMs = new Date(v.last_gps_sync).getTime();
                if (Number.isNaN(syncMs)) continue;
                if (!latestSyncIso || syncMs > new Date(latestSyncIso).getTime()) {
                    latestSyncIso = v.last_gps_sync;
                }
                const diffMin = (nowMs - syncMs) / 60000;
                if (diffMin <= 30) recent30Count++;
                if (diffMin <= 120) recent120Count++;
            }

            const pct30 = Math.round((recent30Count / vehicles.length) * 100);
            const pct120 = Math.round((recent120Count / vehicles.length) * 100);

            if (pct30 >= 70) {
                gpsCard = {
                    key: 'fleet_gps',
                    title: 'GPS de Flota',
                    light: 'green',
                    statusText: `${pct30}% reportando al día`,
                    detailText: `${recent30Count} de ${vehicles.length} vehículo(s) activos en los últimos 30 min.`,
                    tooltip:
                        'Muestra qué porcentaje de camiones con GPS reportó ubicación recientemente. Si baja a rojo, revisa con logística si los equipos están encendidos.',
                    lastCheckedAt: latestSyncIso,
                };
            } else if (pct30 >= 30 || pct120 >= 30) {
                gpsCard = {
                    key: 'fleet_gps',
                    title: 'GPS de Flota',
                    light: 'amber',
                    statusText: `Reporte parcial (${pct30}%)`,
                    detailText: `${recent30Count} de ${vehicles.length} vehículo(s) reportaron en los últimos 30 min.`,
                    tooltip:
                        'Muestra qué porcentaje de camiones con GPS reportó ubicación recientemente. Si baja a rojo, revisa con logística si los equipos están encendidos.',
                    lastCheckedAt: latestSyncIso,
                };
            } else {
                gpsCard = {
                    key: 'fleet_gps',
                    title: 'GPS de Flota',
                    light: 'red',
                    statusText: 'Señal GPS baja o sin reporte',
                    detailText: `Solo ${recent30Count} de ${vehicles.length} vehículo(s) reportaron recientemente.`,
                    tooltip:
                        'Muestra qué porcentaje de camiones con GPS reportó ubicación recientemente. Si baja a rojo, revisa con logística si los equipos están encendidos.',
                    lastCheckedAt: latestSyncIso,
                };
            }
        }

        // 5. Alertas del Sistema (24h) — grouped system_bug incidents excluding resolved
        const openTelemetry = telemetryRes.data || [];
        const systemBugFingerprints = new Set<string>();
        let hasFatalOpen = false;
        let latestIncidentIso: string | null = null;

        for (const row of openTelemetry) {
            if (!latestIncidentIso || new Date(row.created_at) > new Date(latestIncidentIso)) {
                latestIncidentIso = row.created_at;
            }
            const classified = classifyTelemetryIncident(row);
            if (classified.category === 'system_bug') {
                const fp =
                    row?.metadata?.fingerprint ||
                    `${row.module || 'general'}|${row.route || ''}|${row.error_message || ''}`;
                systemBugFingerprints.add(String(fp));
                if (String(row.severity || '').toLowerCase() === 'fatal') {
                    hasFatalOpen = true;
                }
            }
        }

        const bugCount = systemBugFingerprints.size;
        const alertsCard: IntegrationHealthCard =
            hasFatalOpen || bugCount >= 4
                ? {
                      key: 'system_alerts',
                      title: 'Alertas del Sistema (24h)',
                      light: 'red',
                      statusText: `${bugCount} incidente(s) abierto(s)`,
                      detailText: hasFatalOpen
                          ? 'Hay al menos una alerta crítica pendiente de revisión.'
                          : 'Se registraron varios fallos técnicos en las últimas 24 horas.',
                      tooltip:
                          'Cuenta fallos técnicos del sistema abiertos en las últimas 24 horas (sin incluir errores simples de digitación).',
                      lastCheckedAt: latestIncidentIso,
                  }
                : bugCount >= 1
                ? {
                      key: 'system_alerts',
                      title: 'Alertas del Sistema (24h)',
                      light: 'amber',
                      statusText: `${bugCount} alerta(s) por revisar`,
                      detailText: 'Revisa la bandeja inferior para validar si bloquean la operación.',
                      tooltip:
                          'Cuenta fallos técnicos del sistema abiertos en las últimas 24 horas (sin incluir errores simples de digitación).',
                      lastCheckedAt: latestIncidentIso,
                  }
                : {
                      key: 'system_alerts',
                      title: 'Alertas del Sistema (24h)',
                      light: 'green',
                      statusText: 'Sin fallos abiertos',
                      detailText: 'No hay incidentes técnicos pendientes en las últimas 24 horas.',
                      tooltip:
                          'Cuenta fallos técnicos del sistema abiertos en las últimas 24 horas (sin incluir errores simples de digitación).',
                      lastCheckedAt: latestIncidentIso,
                  };

        return NextResponse.json({
            cards: [dbCard, aiCard, emailCard, gpsCard, alertsCard],
            sandboxMode: sandbox,
            generatedAt: new Date().toISOString(),
        });
    } catch (err: any) {
        console.error('[Governance Health API] Error:', err);
        return NextResponse.json(
            { error: err?.message || 'Error consultando la salud del sistema.' },
            { status: 500 }
        );
    }
}
