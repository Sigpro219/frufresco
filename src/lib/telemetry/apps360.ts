/**
 * FruFresco ERP/TMS - Telemetry & GPS M2M Connector
 * Integración de Alta Resiliencia con Apps-360.online (GPSWOX / Traccar Engine)
 * Estandarizado bajo especialista-api (SPEC.md Dominio 6 - TMS)
 */

import { isSandboxMode, isSandboxGpsReadonlyAllowed } from '@/lib/sandboxGuard';

export interface NormalizedTelemetry {
    plate: string | null;
    imei?: string;
    latitude: number;
    longitude: number;
    speed: number;
    heading: number;
    ignition_status: boolean;
    odometer_km?: number;
    last_gps_sync: string;
    tracking_source: 'hardware_gps' | 'mobile_app';
}

export function sanitizeGpsImei(raw?: string | number | null): string | undefined {
    if (raw === undefined || raw === null) return undefined;
    const digits = String(raw).replace(/\D/g, '');
    return digits.length >= 10 && digits.length <= 20 ? digits : undefined;
}

export interface Apps360RawDevice {
    id?: number | string;
    name?: string;
    plate_number?: string;
    lat?: number | string;
    lng?: number | string;
    speed?: number | string;
    course?: number | string;
    altitude?: number | string;
    time?: string;
    online?: string;
    timestamp?: number;
    moved_timestamp?: number;
    device_data?: {
        id?: number | string;
        imei?: string;
        plate_number?: string;
        name?: string;
        time?: string;
        traccar?: {
            time?: string;
            speed?: string | number;
            course?: string | number;
            [key: string]: any;
        };
        [key: string]: any;
    };
    sensors?: Array<{
        id?: number;
        type?: string;
        name?: string;
        value?: any;
        val?: any;
    }>;
    params?: {
        acc?: string | number | boolean;
        ignition?: string | number | boolean;
        [key: string]: any;
    };
    [key: string]: any;
}

/**
 * Cliente HTTP resiliente con AbortController y timeout defensivo (Mandamiento 4)
 */
async function fetchWithTimeout(url: string, options: RequestInit & { timeoutMs?: number } = {}) {
    const { timeoutMs = 12000, ...fetchOpts } = options;
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), timeoutMs);

    try {
        const res = await fetch(url, {
            ...fetchOpts,
            signal: controller.signal
        });
        return res;
    } catch (err: any) {
        if (err.name === 'AbortError' || err.code === 20) {
            throw new Error(`Upstream timeout: El servidor de Apps-360 (${url.split('?')[0]}) no respondió en ${timeoutMs}ms`);
        }
        throw err;
    } finally {
        clearTimeout(timeoutId);
    }
}

/**
 * Validador de sanidad temporal para telemetría satelital
 * Descarta fechas anteriores al año 2020 (ej. año 1970 por batería CMOS agotada)
 * y fechas con deriva superior a 24 horas a futuro.
 */
export function isValidTelemetryTimestamp(date: Date): boolean {
    const time = date.getTime();
    if (isNaN(time)) return false;
    const now = Date.now();
    const minValidTime = Date.UTC(2020, 0, 1);
    const maxValidTime = now + 24 * 60 * 60 * 1000;
    return time >= minValidTime && time <= maxValidTime;
}

/**
 * Parsea fechas de telemetría provenientes de GPSWOX/Traccar a ISO UTC
 * Soporta DD-MM-YYYY HH:mm:ss, ISO strings y timestamps Unix con descarte de fechas muertas
 */
export function parseTelemetryDate(raw: any, fallbackTimestamp?: number): string {
    if (typeof raw === 'number' && !isNaN(raw)) {
        const d = new Date(raw * 1000);
        if (isValidTelemetryTimestamp(d)) return d.toISOString();
    }
    if (typeof raw === 'string' && raw.trim()) {
        const str = raw.trim();
        // Formato Bogotá local "DD-MM-YYYY HH:mm:ss" (ej. "07-10-2026 12:20:54")
        const ddmmyyyyMatch = str.match(/^(\d{2})-(\d{2})-(\d{4})\s+(\d{2}):(\d{2}):(\d{2})$/);
        if (ddmmyyyyMatch) {
            const [_, day, month, year, hours, minutes, seconds] = ddmmyyyyMatch;
            const isoStr = `${year}-${month}-${day}T${hours}:${minutes}:${seconds}-05:00`;
            const parsed = new Date(isoStr);
            if (isValidTelemetryTimestamp(parsed)) return parsed.toISOString();
        }
        // Formato estándar ISO o "YYYY-MM-DD HH:mm:ss"
        const standardDate = new Date(str.includes('T') ? str : str.replace(' ', 'T') + 'Z');
        if (isValidTelemetryTimestamp(standardDate)) return standardDate.toISOString();
    }
    if (fallbackTimestamp && typeof fallbackTimestamp === 'number') {
        const fallbackDate = new Date(fallbackTimestamp * 1000);
        if (isValidTelemetryTimestamp(fallbackDate)) return fallbackDate.toISOString();
    }
    return new Date().toISOString();
}

/**
 * Extrae y limpia la placa vehicular colombiana (ej. 'WFW369', 'WFW-369', 'Camión 1 WFW369' -> 'WFW369')
 */
export function extractCleanPlate(rawStr: string): string | null {
    if (!rawStr) return null;
    const cleanStr = rawStr.toUpperCase().trim();
    const match = cleanStr.match(/[A-Z]{3}[-\s]?[0-9]{3}/);
    if (match) {
        return match[0].replace(/[-\s]/g, '');
    }
    const alphanumeric = cleanStr.replace(/[^A-Z0-9]/g, '');
    return alphanumeric.length >= 5 ? alphanumeric : null;
}

/**
 * Normaliza los datos crudos del API de GPSWOX / Apps-360 a la estructura canónica de FruFresco
 */
export function normalizeApps360Device(obj: Apps360RawDevice): NormalizedTelemetry | null {
    const rawLat = typeof obj.lat === 'string' ? parseFloat(obj.lat) : obj.lat;
    const rawLng = typeof obj.lng === 'string' ? parseFloat(obj.lng) : obj.lng;

    if (rawLat === undefined || rawLng === undefined || isNaN(rawLat) || isNaN(rawLng)) {
        return null;
    }

    // Poka-Yoke: Descartar "Null Island" (0,0) - Típico fallo de inicio de hardware GPS sin 3D Fix
    if (rawLat === 0 && rawLng === 0) {
        return null;
    }

    // Poka-Yoke: Coordenadas terrestres válidas WGS84
    if (rawLat < -90 || rawLat > 90 || rawLng < -180 || rawLng > 180) {
        return null;
    }

    const imei = sanitizeGpsImei(obj.device_data?.imei ?? (obj as Record<string, unknown>).imei as string | number | undefined);
    const candidateName = obj.device_data?.plate_number || obj.plate_number || obj.name || (obj as any).plate || '';
    const plate = extractCleanPlate(candidateName);
    if (!plate && !imei) return null;

    const rawSpeed = typeof obj.speed === 'string' ? parseFloat(obj.speed) : (obj.speed || 0);
    const safeSpeed = Math.max(0, Number.isFinite(rawSpeed) ? rawSpeed : 0);
    const heading = typeof obj.course === 'string' ? parseFloat(obj.course) : (obj.course || 0);
    
    // Extracción de estado de ignición (ACC): sin sensor explícito, solo encendido si hay movimiento real
    let isIgnitionOn = safeSpeed > 0;
    if (Array.isArray(obj.sensors) && obj.sensors.length > 0) {
        const accSensor = obj.sensors.find(s => {
            const t = (s.type || '').toLowerCase();
            const n = (s.name || '').toLowerCase();
            return t === 'acc' || t === 'ignition' || n.includes('motor') || n.includes('ignici') || n.includes('acc');
        });
        if (accSensor) {
            const rawVal = accSensor.val !== undefined ? accSensor.val : accSensor.value;
            const strVal = String(rawVal || '').toLowerCase().trim();
            isIgnitionOn = rawVal === true || rawVal === 1 || rawVal === '1' || strVal === 'on' || strVal === 'true';
        }
    } else if (obj.params?.acc !== undefined) {
        isIgnitionOn = obj.params.acc === '1' || obj.params.acc === 1 || obj.params.acc === true;
    } else if (obj.params?.ignition !== undefined) {
        isIgnitionOn = obj.params.ignition === '1' || obj.params.ignition === 1 || obj.params.ignition === true;
    }

    // Odómetro si viene reportado en sensores o en el objeto raíz
    let odometer: number | undefined;
    if (Array.isArray(obj.sensors)) {
        const odoSensor = obj.sensors.find(s => (s.type || '').toLowerCase() === 'odometer' || (s.name || '').toLowerCase().includes('od'));
        if (odoSensor && odoSensor.val !== undefined) {
            odometer = typeof odoSensor.val === 'string' ? parseFloat(odoSensor.val) : odoSensor.val;
        }
    }
    if (odometer === undefined && (obj as any).odometer !== undefined) {
        const rawOdo = (obj as any).odometer;
        odometer = typeof rawOdo === 'string' ? parseFloat(rawOdo) : rawOdo;
    }

    const rawTimeCandidate = obj.device_data?.traccar?.time || obj.time || obj.device_data?.time || (obj as any).dt_tracker || (obj as any).dt_server;
    const lastGpsSync = parseTelemetryDate(rawTimeCandidate, obj.timestamp || obj.moved_timestamp);

    return {
        plate,
        imei,
        latitude: rawLat,
        longitude: rawLng,
        speed: safeSpeed,
        heading: Math.max(0, Math.min(360, isNaN(heading) ? 0 : heading)),
        ignition_status: isIgnitionOn,
        odometer_km: odometer && !isNaN(odometer) ? odometer : undefined,
        last_gps_sync: lastGpsSync,
        tracking_source: 'hardware_gps'
    };
}

// Token en memoria para reutilizar sesión durante el ciclo de vida del servidor
let cachedUserApiHash: { hash: string; expiresAt: number } | null = null;

/**
 * Autentica contra la API REST moderna de Apps-360 (GPSWOX Engine) y obtiene el user_api_hash
 */
export async function loginApps360(email?: string, password?: string, baseUrl?: string): Promise<string | null> {
    if (isSandboxMode() && !isSandboxGpsReadonlyAllowed()) {
        return null;
    }

    const userEmail = email || process.env.APPS360_EMAIL;
    const userPass = password || process.env.APPS360_PASSWORD;
    const host = baseUrl || process.env.APPS360_BASE_URL || 'https://plataforma.apps-360.online';

    if (!userEmail || !userPass) {
        return null;
    }

    if (cachedUserApiHash && cachedUserApiHash.expiresAt > Date.now()) {
        return cachedUserApiHash.hash;
    }

    try {
        const res = await fetchWithTimeout(`${host}/api/login`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Accept': 'application/json'
            },
            body: JSON.stringify({ email: userEmail.trim(), password: userPass.trim() }),
            next: { revalidate: 0 },
            timeoutMs: 10000
        });

        if (!res.ok) {
            console.warn(`[Apps-360 Login] Falló autenticación HTTP ${res.status}: ${res.statusText}`);
            return null;
        }

        let data: any;
        try {
            data = await res.json();
        } catch {
            console.warn('[Apps-360 Login] Respuesta no-JSON del servidor de autenticación');
            return null;
        }
        if (data.status === 1 && data.user_api_hash) {
            cachedUserApiHash = {
                hash: data.user_api_hash,
                expiresAt: Date.now() + 24 * 60 * 60 * 1000 // Cache 24 horas
            };
            return data.user_api_hash;
        } else {
            console.warn(`[Apps-360 Login] Credenciales no aceptadas:`, data.message || data);
            return null;
        }
    } catch (err: any) {
        console.error(`[Apps-360 Login] Error de conexión:`, err.message);
        return null;
    }
}

/**
 * Consulta la API REST oficial de apps-360.online y obtiene el estado en vivo de todos los vehículos
 */
export async function fetchApps360Fleet(userHashOrKey?: string, baseUrl?: string): Promise<NormalizedTelemetry[]> {
    if (isSandboxMode() && !isSandboxGpsReadonlyAllowed()) {
        return [];
    }

    const host = baseUrl || process.env.APPS360_BASE_URL || 'https://plataforma.apps-360.online';
    
    let apiHash = userHashOrKey || process.env.APPS360_USER_API_HASH || process.env.APPS360_API_KEY || process.env.NEXT_PUBLIC_APPS360_API_KEY;
    let usedLoginCache = false;

    if (!apiHash) {
        apiHash = await loginApps360(undefined, undefined, host) || undefined;
        usedLoginCache = Boolean(apiHash);
    }

    if (!apiHash) {
        console.warn('[Telemetry Apps-360] No se pudo autenticar (configure APPS360_USER_API_HASH o APPS360_EMAIL y APPS360_PASSWORD)');
        return [];
    }

    try {
        let devicesUrl = `${host}/api/get_devices?user_api_hash=${encodeURIComponent(apiHash)}`;
        let res = await fetchWithTimeout(devicesUrl, {
            method: 'GET',
            headers: {
                'Accept': 'application/json'
            },
            next: { revalidate: 0 },
            timeoutMs: 12000
        });

        if (res.status === 401 || res.status === 403) {
            cachedUserApiHash = null;
            const freshHash = await loginApps360(undefined, undefined, host);
            if (freshHash) {
                apiHash = freshHash;
                devicesUrl = `${host}/api/get_devices?user_api_hash=${encodeURIComponent(apiHash)}`;
                res = await fetchWithTimeout(devicesUrl, {
                    method: 'GET',
                    headers: {
                        'Accept': 'application/json'
                    },
                    next: { revalidate: 0 },
                    timeoutMs: 12000
                });
            }
        }

        if (res.ok) {
            let data: any;
            try {
                data = await res.json();
            } catch {
                throw new Error('Apps-360 API devolvió una respuesta no-JSON en /api/get_devices');
            }
            const normalized: NormalizedTelemetry[] = [];

            const extractItems = (input: any): any[] => {
                if (Array.isArray(input)) {
                    const items: any[] = [];
                    for (const entry of input) {
                        if (entry && Array.isArray(entry.items)) {
                            items.push(...entry.items);
                        } else if (entry && typeof entry === 'object') {
                            items.push(entry);
                        }
                    }
                    return items;
                } else if (input && Array.isArray(input.items)) {
                    return input.items;
                }
                return [];
            };

            const deviceList = extractItems(data);
            for (const dev of deviceList) {
                if (dev && typeof dev === 'object') {
                    const norm = normalizeApps360Device(dev);
                    if (norm) normalized.push(norm);
                }
            }

            return normalized;
        }

        // Fallback retrocompatible con GPS-Server.net clásico (/api/api.php)
        const legacyUrl = `${host}/api/api.php?api=user&key=${encodeURIComponent(apiHash)}&cmd=USER_GET_OBJECTS`;
        const legacyRes = await fetchWithTimeout(legacyUrl, {
            method: 'GET',
            headers: { 'Accept': 'application/json' },
            next: { revalidate: 0 },
            timeoutMs: 10000
        });

        if (legacyRes.ok) {
            let data: any;
            try {
                data = await legacyRes.json();
            } catch {
                throw new Error('Apps-360 API devolvió una respuesta no-JSON en /api/api.php');
            }
            const rawObjects = Array.isArray(data) ? data : (data.objects || Object.values(data) || []);
            const normalized: NormalizedTelemetry[] = [];
            for (const raw of rawObjects) {
                if (raw && typeof raw === 'object') {
                    const norm = normalizeApps360Device(raw);
                    if (norm) normalized.push(norm);
                }
            }
            return normalized;
        }

        throw new Error(`Apps-360 API error HTTP ${res.status}: ${res.statusText}`);
    } catch (err: any) {
        console.error('[Telemetry Apps-360] Error obteniendo telemetría satelital:', err.message);
        throw err;
    }
}
