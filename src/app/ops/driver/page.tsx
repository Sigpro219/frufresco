'use client';

import { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { isAbortError } from '@/lib/errorUtils';
import ActivityLog from '@/components/ActivityLog';
import RedBoxDrawerButton from '@/components/ops/RedBoxDrawerButton';
import { getOperationalTargetDate } from '@/lib/ops/operationalCells';
import {
    addBogotaDays,
    getBogotaDateString,
    diffBogotaDays,
    getBogotaDayRangeUtcIso,
    formatBogotaDate,
} from '@/lib/dateUtils';
import { reportErrorToBlackBox } from '@/lib/telemetry/gembaBlackBox';
import {
    Truck,
    Gauge,
    AlertTriangle,
    AlertOctagon,
    MapPin,
    ChevronRight,
    Search,
    CheckCircle2,
    Navigation,
    PackageCheck,
    Clock,
    X,
    RefreshCw,
} from 'lucide-react';

interface MaintenanceAlert {
    status: 'urgent' | 'upcoming' | 'ok';
    task_name: string;
    estimated: string;
}

interface FleetMeta {
    plate: string;
    driverName: string;
    currentOdometer: number;
    maintenance: MaintenanceAlert | null;
}

interface DriverRouteCard {
    id: string;
    vehicle_plate: string;
    driver_name: string;
    status: string;
    start_time: string | null;
    created_at: string;
    total_orders: number;
    total_kilos: number;
    stops_total: number;
    stops_done: number;
    is_certified_complete: boolean;
    has_shortages: boolean;
    current_odometer: number;
    maintenance: MaintenanceAlert | null;
}

type DriverFilter = 'all' | 'ready' | 'in_transit' | 'dock';

function evaluateMaintenance(
    currentOdo: number,
    tasks: Array<{
        task_name?: string;
        task_type?: string;
        next_due_km?: number | null;
        next_due_date?: string | null;
    }>
): MaintenanceAlert | null {
    if (!tasks || tasks.length === 0) return null;
    const todayStr = getBogotaDateString();
    let best: MaintenanceAlert = { status: 'ok', task_name: '', estimated: '' };

    for (const t of tasks) {
        let taskStatus: 'urgent' | 'upcoming' | 'ok' = 'ok';
        let est = '';

        if (t.task_type === 'date' && t.next_due_date) {
            const diffDays = diffBogotaDays(todayStr, t.next_due_date);
            if (diffDays < 0) {
                taskStatus = 'urgent';
                est = `Vencido hace ${Math.abs(diffDays)} días`;
            } else if (diffDays < 30) {
                taskStatus = 'upcoming';
                est = `Faltan ${diffDays} días`;
            }
        } else if (t.task_type === 'km' && t.next_due_km) {
            const remaining = t.next_due_km - currentOdo;
            if (remaining < 0) {
                taskStatus = 'urgent';
                est = `Vencido hace ${Math.abs(remaining).toLocaleString('es-CO')} KM`;
            } else if (remaining < 1500) {
                taskStatus = 'upcoming';
                est = `Faltan ${remaining.toLocaleString('es-CO')} KM`;
            }
        }

        if (taskStatus === 'urgent') {
            return { status: 'urgent', task_name: t.task_name || 'Mantenimiento', estimated: est };
        }
        if (taskStatus === 'upcoming' && best.status === 'ok') {
            best = { status: 'upcoming', task_name: t.task_name || 'Mantenimiento', estimated: est };
        }
    }

    return best.status === 'ok' ? null : best;
}

export default function DriverDashboard() {
    const router = useRouter();
    const [routes, setRoutes] = useState<DriverRouteCard[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [activeFilter, setActiveFilter] = useState<DriverFilter>('all');
    const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

    // Modal de odómetro con contexto al despachar una ruta pre-salida
    const [selectedRouteForOdo, setSelectedRouteForOdo] = useState<DriverRouteCard | null>(null);
    const [inputOdometer, setInputOdometer] = useState('');
    const [odoModalError, setOdoModalError] = useState<string | null>(null);
    const [isUpdatingOdo, setIsUpdatingOdo] = useState(false);

    const isMounted = useRef(true);
    const opTargetDate = getOperationalTargetDate(20);

    const fetchFleetRoutes = useCallback(async () => {
        try {
            setLoading(true);
            const windowStartDate = addBogotaDays(opTargetDate, -2);
            const cutoffCreatedIso = getBogotaDayRangeUtcIso(windowStartDate).startUtcIso;

            const [fleetRes, routesRes] = await Promise.all([
                supabase
                    .from('fleet_vehicles')
                    .select(`
                        plate,
                        status,
                        current_odometer,
                        collaborators:driver_id (contact_name),
                        maintenance_schedules (task_name, task_type, next_due_km, next_due_date)
                    `)
                    .neq('status', 'inactive'),
                supabase
                    .from('routes')
                    .select(`
                        id,
                        vehicle_plate,
                        driver_name,
                        status,
                        start_time,
                        created_at,
                        total_orders,
                        total_kilos,
                        is_certified_complete,
                        has_shortages,
                        route_stops (
                            id,
                            status,
                            orders:order_id (delivery_date)
                        )
                    `)
                    .not('status', 'in', '(completed,cancelled)')
                    .order('created_at', { ascending: false })
                    .limit(80),
            ]);

            if (fleetRes.error) throw fleetRes.error;
            if (routesRes.error) throw routesRes.error;

            const fleetMap = new Map<string, FleetMeta>();
            (fleetRes.data || []).forEach((v: any) => {
                const plate = (v.plate || '').toUpperCase().trim();
                if (!plate) return;
                const odo = Number(v.current_odometer || 0);
                const collab = Array.isArray(v.collaborators) ? v.collaborators[0] : v.collaborators;
                fleetMap.set(plate, {
                    plate,
                    driverName: collab?.contact_name || 'Conductor Asignado',
                    currentOdometer: odo,
                    maintenance: evaluateMaintenance(odo, v.maintenance_schedules || []),
                });
            });

            const activeRoutes: DriverRouteCard[] = (routesRes.data || [])
                .filter((r: any) => {
                    if (r.status === 'rectified' || r.status === 'in_transit') return true;
                    const stops = Array.isArray(r.route_stops) ? r.route_stops : [];
                    if (stops.length > 0) {
                        return stops.some((s: any) => !s?.orders?.delivery_date || s.orders.delivery_date >= windowStartDate);
                    }
                    return !r.created_at || r.created_at >= cutoffCreatedIso;
                })
                .map((r: any) => {
                    const plate = (r.vehicle_plate || '').toUpperCase().trim() || 'SIN PLACA';
                    const meta = fleetMap.get(plate);
                    const stops = Array.isArray(r.route_stops) ? r.route_stops : [];
                    const stopsDone = stops.filter((s: any) => s.status === 'delivered' || s.status === 'failed').length;
                    return {
                        id: r.id,
                        vehicle_plate: plate,
                        driver_name: r.driver_name || meta?.driverName || 'Conductor Asignado',
                        status: r.status || 'loading',
                        start_time: r.start_time || null,
                        created_at: r.created_at,
                        total_orders: r.total_orders || stops.length || 0,
                        total_kilos: Math.round(Number(r.total_kilos || 0)),
                        stops_total: stops.length,
                        stops_done: stopsDone,
                        is_certified_complete: Boolean(r.is_certified_complete),
                        has_shortages: Boolean(r.has_shortages),
                        current_odometer: meta?.currentOdometer || 0,
                        maintenance: meta?.maintenance || null,
                    };
                });

            if (isMounted.current) {
                setRoutes(activeRoutes);
            }
        } catch (err: unknown) {
            if (isAbortError(err)) return;
            console.error('Error fetching driver fleet routes:', err);
            reportErrorToBlackBox({ source: 'ops', module: 'ops_driver', route: '/ops/driver', error: err });
            if (isMounted.current) {
                setFeedbackBanner({ type: 'error', text: 'No se pudo cargar la flota activa del día.' });
            }
        } finally {
            if (isMounted.current) setLoading(false);
        }
    }, [opTargetDate]);

    useEffect(() => {
        isMounted.current = true;
        fetchFleetRoutes();
        return () => {
            isMounted.current = false;
        };
    }, [fetchFleetRoutes]);

    const stats = useMemo(() => {
        const ready = routes.filter((r) => r.status === 'rectified').length;
        const inTransit = routes.filter((r) => r.status === 'in_transit').length;
        const dock = routes.filter((r) => r.status !== 'rectified' && r.status !== 'in_transit').length;
        const maintAlerts = routes.filter((r) => r.maintenance && r.maintenance.status !== 'ok').length;
        return { total: routes.length, ready, inTransit, dock, maintAlerts };
    }, [routes]);

    const filteredRoutes = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return routes.filter((r) => {
            const matchesSearch =
                !q ||
                r.vehicle_plate.toLowerCase().includes(q) ||
                r.driver_name.toLowerCase().includes(q);
            if (!matchesSearch) return false;
            if (activeFilter === 'ready') return r.status === 'rectified';
            if (activeFilter === 'in_transit') return r.status === 'in_transit';
            if (activeFilter === 'dock') return r.status !== 'rectified' && r.status !== 'in_transit';
            return true;
        });
    }, [routes, searchQuery, activeFilter]);

    const openRouteGate = (route: DriverRouteCard) => {
        if (route.status === 'in_transit') {
            router.push(`/ops/driver/route-map/${route.id}`);
            return;
        }
        setSelectedRouteForOdo(route);
        setInputOdometer(route.current_odometer > 0 ? String(route.current_odometer) : '');
        setOdoModalError(null);
        setFeedbackBanner(null);
    };

    const handleConfirmOdometerAndStart = async () => {
        if (!selectedRouteForOdo) return;
        const val = parseInt(inputOdometer, 10);
        if (isNaN(val) || val <= 0) {
            setOdoModalError('Ingresa un kilometraje válido mayor a 0.');
            return;
        }
        if (val < selectedRouteForOdo.current_odometer) {
            setOdoModalError(
                `El kilometraje (${val.toLocaleString('es-CO')} KM) no puede ser menor al último registro (${selectedRouteForOdo.current_odometer.toLocaleString('es-CO')} KM).`
            );
            return;
        }

        try {
            setIsUpdatingOdo(true);
            setOdoModalError(null);
            const { data: sessionData } = await supabase.auth.getSession();
            const accessToken = sessionData?.session?.access_token;
            const odoRes = await fetch('/api/transport/driver-odometer', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
                },
                body: JSON.stringify({
                    plate: selectedRouteForOdo.vehicle_plate,
                    odometer: val,
                }),
            });

            if (!odoRes.ok) {
                const errBody = await odoRes.json().catch(() => ({}));
                throw new Error(errBody?.error || 'Error al actualizar el kilometraje.');
            }

            const targetId = selectedRouteForOdo.id;
            setSelectedRouteForOdo(null);
            router.push(`/ops/driver/route/${targetId}`);
        } catch (err) {
            console.error('Error updating odometer:', err);
            reportErrorToBlackBox({ source: 'ops', module: 'ops_driver', route: '/ops/driver', error: err });
            setOdoModalError(err instanceof Error && err.message ? err.message : 'Error al actualizar el kilometraje.');
        } finally {
            setIsUpdatingOdo(false);
        }
    };

    return (
        <div style={{ padding: '1rem', paddingBottom: '6rem', maxWidth: '1200px', margin: '0 auto', minHeight: '100vh', backgroundColor: 'var(--ops-bg)' }}>
            {feedbackBanner && (
                <div
                    style={{
                        marginBottom: '1rem',
                        padding: '0.75rem 0.95rem',
                        borderRadius: '12px',
                        border: `1px solid ${feedbackBanner.type === 'error' ? 'rgba(239, 68, 68, 0.4)' : 'rgba(16, 185, 129, 0.4)'}`,
                        backgroundColor: feedbackBanner.type === 'error' ? 'rgba(239, 68, 68, 0.1)' : 'rgba(16, 185, 129, 0.1)',
                        color: feedbackBanner.type === 'error' ? '#FCA5A5' : '#6EE7B7',
                        fontWeight: 800,
                        fontSize: '0.84rem',
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: '0.5rem',
                    }}
                >
                    <span>{feedbackBanner.text}</span>
                    <button
                        type="button"
                        onClick={() => setFeedbackBanner(null)}
                        style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer' }}
                    >
                        <X size={15} />
                    </button>
                </div>
            )}

            {/* Header Operativo + KPIs */}
            <div
                style={{
                    backgroundColor: 'var(--ops-surface)',
                    padding: '1.25rem',
                    borderRadius: '20px',
                    border: '1px solid var(--ops-border)',
                    marginBottom: '1.25rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '1rem',
                }}
            >
                <div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: 'var(--ops-primary)', fontWeight: '800', fontSize: '0.78rem', letterSpacing: '0.06em' }}>
                        <Truck size={16} /> TORRE DE SALIDA & TRANSPORTE · {formatBogotaDate(opTargetDate)}
                    </div>
                    <h1 style={{ fontSize: '1.45rem', fontWeight: '900', margin: '0.25rem 0 0 0', color: 'var(--ops-text)' }}>
                        Despacho de Flota
                    </h1>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                    <div style={{ backgroundColor: 'rgba(16, 185, 129, 0.1)', border: '1px solid rgba(16, 185, 129, 0.25)', padding: '0.45rem 0.85rem', borderRadius: '12px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                        <div style={{ fontSize: '1.15rem', fontWeight: '900', color: '#10B981' }}>{stats.ready}</div>
                        <div style={{ fontSize: '0.62rem', fontWeight: '800', color: 'var(--ops-text-muted)', textTransform: 'uppercase' }}>Listos Salida</div>
                    </div>
                    <div style={{ backgroundColor: 'rgba(37, 99, 235, 0.1)', border: '1px solid rgba(37, 99, 235, 0.25)', padding: '0.45rem 0.85rem', borderRadius: '12px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                        <div style={{ fontSize: '1.15rem', fontWeight: '900', color: '#60A5FA' }}>{stats.inTransit}</div>
                        <div style={{ fontSize: '0.62rem', fontWeight: '800', color: 'var(--ops-text-muted)', textTransform: 'uppercase' }}>En Ruta</div>
                    </div>
                    <div style={{ backgroundColor: 'rgba(245, 158, 11, 0.1)', border: '1px solid rgba(245, 158, 11, 0.25)', padding: '0.45rem 0.85rem', borderRadius: '12px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                        <div style={{ fontSize: '1.15rem', fontWeight: '900', color: '#FBBF24' }}>{stats.dock}</div>
                        <div style={{ fontSize: '0.62rem', fontWeight: '800', color: 'var(--ops-text-muted)', textTransform: 'uppercase' }}>En Muelle</div>
                    </div>
                    {stats.maintAlerts > 0 && (
                        <div style={{ backgroundColor: 'rgba(239, 68, 68, 0.1)', border: '1px solid rgba(239, 68, 68, 0.25)', padding: '0.45rem 0.85rem', borderRadius: '12px', textAlign: 'center', fontVariantNumeric: 'tabular-nums' }}>
                            <div style={{ fontSize: '1.15rem', fontWeight: '900', color: '#F87171' }}>{stats.maintAlerts}</div>
                            <div style={{ fontSize: '0.62rem', fontWeight: '800', color: 'var(--ops-text-muted)', textTransform: 'uppercase' }}>Alerta Mto.</div>
                        </div>
                    )}
                    <button
                        type="button"
                        onClick={fetchFleetRoutes}
                        title="Actualizar flota"
                        style={{
                            padding: '0.55rem',
                            borderRadius: '12px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-bg)',
                            color: 'var(--ops-text-muted)',
                            cursor: 'pointer',
                        }}
                    >
                        <RefreshCw size={16} />
                    </button>
                </div>
            </div>

            {/* Buscador + Chips de Filtro */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', marginBottom: '1.25rem', flexWrap: 'wrap' }}>
                <div style={{ position: 'relative', flex: '1', minWidth: '240px', maxWidth: '400px' }}>
                    <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: 'var(--ops-text-muted)' }} />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Buscar por placa o conductor..."
                        style={{
                            width: '100%',
                            padding: '0.65rem 1rem 0.65rem 2.3rem',
                            borderRadius: '12px',
                            border: '1px solid var(--ops-border)',
                            backgroundColor: 'var(--ops-surface)',
                            color: 'var(--ops-text)',
                            fontSize: '0.85rem',
                            fontWeight: '600',
                            outline: 'none',
                        }}
                    />
                </div>

                <div style={{ display: 'flex', gap: '6px', backgroundColor: 'var(--ops-surface)', padding: '4px', borderRadius: '12px', border: '1px solid var(--ops-border)', flexWrap: 'wrap' }}>
                    {[
                        { key: 'all', label: `Todos (${stats.total})`, bg: 'var(--ops-primary)' },
                        { key: 'ready', label: `Listos (${stats.ready})`, bg: '#10B981' },
                        { key: 'in_transit', label: `En Ruta (${stats.inTransit})`, bg: '#2563EB' },
                        { key: 'dock', label: `En Muelle (${stats.dock})`, bg: '#D97706' },
                    ].map((tab) => (
                        <button
                            key={tab.key}
                            type="button"
                            onClick={() => setActiveFilter(tab.key as DriverFilter)}
                            style={{
                                padding: '0.45rem 0.8rem',
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: activeFilter === tab.key ? tab.bg : 'transparent',
                                color: activeFilter === tab.key ? 'white' : 'var(--ops-text-muted)',
                                fontWeight: '800',
                                fontSize: '0.75rem',
                                cursor: 'pointer',
                            }}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>
            </div>

            {/* Grid de Flota */}
            {loading ? (
                <div style={{ padding: '3rem', textAlign: 'center', color: 'var(--ops-text-muted)', fontWeight: '700' }}>
                    Cargando flota del día...
                </div>
            ) : filteredRoutes.length === 0 ? (
                <div style={{ padding: '3rem', textAlign: 'center', backgroundColor: 'var(--ops-surface)', borderRadius: '20px', border: '1px solid var(--ops-border)', color: 'var(--ops-text-muted)' }}>
                    <MapPin size={40} style={{ opacity: 0.35, marginBottom: '0.5rem' }} />
                    <p style={{ margin: 0, fontWeight: '700' }}>No hay rutas activas en este filtro.</p>
                </div>
            ) : (
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '1.15rem' }}>
                    {filteredRoutes.map((route) => {
                        const isReady = route.status === 'rectified';
                        const isInTransit = route.status === 'in_transit';

                        let badgeText = 'EN MUELLE / ALISTAMIENTO';
                        let badgeBg = 'rgba(245, 158, 11, 0.15)';
                        let badgeColor = '#FBBF24';
                        let borderColor = 'var(--ops-border)';

                        if (isReady) {
                            badgeText = 'LISTO PARA SALIR';
                            badgeBg = 'rgba(16, 185, 129, 0.16)';
                            badgeColor = '#34D399';
                            borderColor = 'rgba(16, 185, 129, 0.45)';
                        } else if (isInTransit) {
                            badgeText = 'EN RUTA';
                            badgeBg = 'rgba(37, 99, 235, 0.16)';
                            badgeColor = '#60A5FA';
                            borderColor = 'rgba(37, 99, 235, 0.45)';
                        }

                        const pctStops =
                            route.stops_total > 0 ? Math.round((route.stops_done / route.stops_total) * 100) : 0;

                        return (
                            <div
                                key={route.id}
                                style={{
                                    backgroundColor: 'var(--ops-surface)',
                                    borderRadius: '20px',
                                    border: `1px solid ${borderColor}`,
                                    padding: '1.2rem',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    justifyContent: 'space-between',
                                    gap: '0.9rem',
                                    boxShadow: '0 4px 20px rgba(0,0,0,0.08)',
                                }}
                            >
                                <div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginBottom: '0.65rem' }}>
                                        <span style={{ fontSize: '0.68rem', fontWeight: '900', padding: '0.25rem 0.65rem', borderRadius: '8px', backgroundColor: badgeBg, color: badgeColor }}>
                                            {badgeText}
                                        </span>
                                        {route.has_shortages && (
                                            <span style={{ fontSize: '0.66rem', fontWeight: '800', padding: '0.2rem 0.55rem', borderRadius: '8px', backgroundColor: 'rgba(245, 158, 11, 0.15)', color: '#FCD34D' }}>
                                                CON NOVEDADES MUELLE
                                            </span>
                                        )}
                                    </div>

                                    <div style={{ fontSize: '1.35rem', fontWeight: '900', color: 'var(--ops-text)', letterSpacing: '-0.02em' }}>
                                        {route.vehicle_plate}
                                    </div>
                                    <div style={{ fontSize: '0.82rem', color: 'var(--ops-text-muted)', fontWeight: '600', marginTop: '2px' }}>
                                        {route.driver_name}
                                    </div>

                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '0.5rem', marginTop: '0.9rem', fontVariantNumeric: 'tabular-nums' }}>
                                        <div style={{ backgroundColor: 'var(--ops-bg)', padding: '0.6rem', borderRadius: '10px', border: '1px solid var(--ops-border)' }}>
                                            <div style={{ fontSize: '0.6rem', color: 'var(--ops-text-muted)', fontWeight: '800' }}>PARADAS</div>
                                            <div style={{ fontSize: '1rem', fontWeight: '900', color: 'var(--ops-text)' }}>
                                                {route.stops_done}/{route.stops_total || route.total_orders}
                                            </div>
                                        </div>
                                        <div style={{ backgroundColor: 'var(--ops-bg)', padding: '0.6rem', borderRadius: '10px', border: '1px solid var(--ops-border)' }}>
                                            <div style={{ fontSize: '0.6rem', color: 'var(--ops-text-muted)', fontWeight: '800' }}>PESO</div>
                                            <div style={{ fontSize: '1rem', fontWeight: '900', color: 'var(--ops-text)' }}>{route.total_kilos} KG</div>
                                        </div>
                                        <div style={{ backgroundColor: 'var(--ops-bg)', padding: '0.6rem', borderRadius: '10px', border: '1px solid var(--ops-border)' }}>
                                            <div style={{ fontSize: '0.6rem', color: 'var(--ops-text-muted)', fontWeight: '800' }}>ODÓMETRO</div>
                                            <div style={{ fontSize: '0.88rem', fontWeight: '900', color: 'var(--ops-text)' }}>
                                                {route.current_odometer > 0 ? `${route.current_odometer.toLocaleString('es-CO')}` : 'S/R'}
                                            </div>
                                        </div>
                                    </div>

                                    {isInTransit && (
                                        <div style={{ marginTop: '0.7rem' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.68rem', fontWeight: '800', color: 'var(--ops-text-muted)', marginBottom: '3px' }}>
                                                <span>Avance Entregas</span>
                                                <span>{pctStops}%</span>
                                            </div>
                                            <div style={{ height: '6px', backgroundColor: 'var(--ops-bg)', borderRadius: '999px', overflow: 'hidden' }}>
                                                <div style={{ height: '100%', width: `${pctStops}%`, backgroundColor: '#2563EB' }} />
                                            </div>
                                        </div>
                                    )}

                                    {route.maintenance && (
                                        <div
                                            style={{
                                                marginTop: '0.75rem',
                                                padding: '0.45rem 0.65rem',
                                                borderRadius: '10px',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '8px',
                                                backgroundColor: route.maintenance.status === 'urgent' ? 'rgba(239, 68, 68, 0.12)' : 'rgba(245, 158, 11, 0.12)',
                                                color: route.maintenance.status === 'urgent' ? '#FCA5A5' : '#FCD34D',
                                                fontSize: '0.72rem',
                                                fontWeight: '700',
                                            }}
                                        >
                                            {route.maintenance.status === 'urgent' ? <AlertOctagon size={14} /> : <AlertTriangle size={14} />}
                                            <span>{route.maintenance.task_name} · {route.maintenance.estimated}</span>
                                        </div>
                                    )}
                                </div>

                                <div style={{ display: 'flex', gap: '8px' }}>
                                    <button
                                        type="button"
                                        onClick={() => openRouteGate(route)}
                                        style={{
                                            flex: 1,
                                            padding: '0.75rem 0.9rem',
                                            borderRadius: '12px',
                                            border: 'none',
                                            backgroundColor: isReady ? '#10B981' : isInTransit ? '#2563EB' : 'rgba(255,255,255,0.08)',
                                            color: isReady || isInTransit ? 'white' : 'var(--ops-text)',
                                            fontWeight: '800',
                                            fontSize: '0.82rem',
                                            cursor: 'pointer',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            gap: '6px',
                                        }}
                                    >
                                        {isInTransit ? (
                                            <>
                                                <Navigation size={15} /> CONTINUAR RUTA
                                            </>
                                        ) : isReady ? (
                                            <>
                                                <CheckCircle2 size={15} /> INICIAR SALIDA
                                            </>
                                        ) : (
                                            <>
                                                <Clock size={15} /> REVISAR CARGUE
                                            </>
                                        )}
                                        <ChevronRight size={15} />
                                    </button>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Modal Odómetro con Contexto */}
            {selectedRouteForOdo && (
                <div
                    style={{
                        position: 'fixed',
                        inset: 0,
                        backgroundColor: 'rgba(0,0,0,0.72)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 90,
                        padding: '1rem',
                    }}
                >
                    <div
                        style={{
                            width: '100%',
                            maxWidth: '460px',
                            backgroundColor: 'var(--ops-surface)',
                            border: '1px solid var(--ops-border)',
                            borderRadius: '20px',
                            padding: '1.35rem',
                        }}
                    >
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontWeight: '900', color: 'var(--ops-text)', fontSize: '1.05rem' }}>
                                <Gauge size={20} color="#10B981" /> Salida de Ruta · {selectedRouteForOdo.vehicle_plate}
                            </div>
                            <button
                                type="button"
                                onClick={() => {
                                    setSelectedRouteForOdo(null);
                                    setOdoModalError(null);
                                }}
                                style={{ background: 'none', border: 'none', color: 'var(--ops-text-muted)', cursor: 'pointer' }}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <p style={{ fontSize: '0.82rem', color: 'var(--ops-text-muted)', margin: '0 0 0.85rem 0', lineHeight: '1.4' }}>
                            Último odómetro registrado:{' '}
                            <strong style={{ color: 'var(--ops-text)', fontVariantNumeric: 'tabular-nums' }}>
                                {selectedRouteForOdo.current_odometer.toLocaleString('es-CO')} KM
                            </strong>
                            . Confirma el kilometraje actual para iniciar despacho.
                        </p>

                        {odoModalError && (
                            <div
                                role="alert"
                                style={{
                                    marginBottom: '0.85rem',
                                    padding: '0.65rem 0.8rem',
                                    borderRadius: '10px',
                                    border: '1px solid rgba(239, 68, 68, 0.45)',
                                    backgroundColor: 'rgba(239, 68, 68, 0.14)',
                                    color: '#FCA5A5',
                                    fontSize: '0.78rem',
                                    fontWeight: '800',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                }}
                            >
                                <AlertOctagon size={16} style={{ flexShrink: 0 }} />
                                <span>{odoModalError}</span>
                            </div>
                        )}

                        <div style={{ position: 'relative', marginBottom: '1rem' }}>
                            <input
                                type="text"
                                inputMode="numeric"
                                value={inputOdometer}
                                onChange={(e) => {
                                    setInputOdometer(e.target.value.replace(/[^0-9]/g, '').replace(/^0+(?=\d)/, ''));
                                    if (odoModalError) setOdoModalError(null);
                                }}
                                placeholder="Ej: 45000"
                                style={{
                                    width: '100%',
                                    padding: '0.95rem 3rem 0.95rem 1rem',
                                    borderRadius: '14px',
                                    backgroundColor: 'var(--ops-bg)',
                                    border: '1px solid var(--ops-border)',
                                    color: 'var(--ops-text)',
                                    fontSize: '1.3rem',
                                    fontWeight: '900',
                                    textAlign: 'center',
                                    fontVariantNumeric: 'tabular-nums',
                                    outline: 'none',
                                }}
                            />
                            <span style={{ position: 'absolute', right: '1rem', top: '50%', transform: 'translateY(-50%)', color: '#10B981', fontWeight: '900', fontSize: '0.85rem' }}>
                                KM
                            </span>
                        </div>

                        <div style={{ marginBottom: '1rem' }}>
                            <ActivityLog plate={selectedRouteForOdo.vehicle_plate} />
                        </div>

                        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                            <button
                                type="button"
                                onClick={handleConfirmOdometerAndStart}
                                disabled={isUpdatingOdo}
                                style={{
                                    flex: 1,
                                    padding: '0.85rem 1rem',
                                    borderRadius: '12px',
                                    border: 'none',
                                    backgroundColor: '#10B981',
                                    color: 'white',
                                    fontWeight: '900',
                                    fontSize: '0.86rem',
                                    cursor: 'pointer',
                                }}
                            >
                                {isUpdatingOdo ? 'ACTUALIZANDO...' : 'CONFIRMAR E INICIAR'}
                            </button>
                            <Link
                                href={`/ops/driver/route/${selectedRouteForOdo.id}`}
                                style={{
                                    padding: '0.85rem 1rem',
                                    borderRadius: '12px',
                                    border: '1px solid var(--ops-border)',
                                    backgroundColor: 'var(--ops-bg)',
                                    color: 'var(--ops-text-muted)',
                                    fontWeight: '800',
                                    fontSize: '0.8rem',
                                    textDecoration: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                }}
                            >
                                <PackageCheck size={15} /> Modo Supervisión
                            </Link>
                        </div>
                    </div>
                </div>
            )}

            <RedBoxDrawerButton stage="transporte" floating />
        </div>
    );
}
