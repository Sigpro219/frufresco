'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { isAbortError } from '@/lib/errorUtils';
import { getOperationalTargetDate } from '@/lib/ops/operationalCells';
import { PICKING_PIPELINE_STATUSES } from '@/lib/constants';
import {
    computePickingBoardSnapshot,
    DEFAULT_PICKING_TEAM_CONFIG,
    parsePickingCellTeamConfig,
    PickingBoardSnapshot,
    PickingCellTeamConfig,
    RawPickingOrder,
    RawPickingProduct,
    TeamColorKey,
} from '@/lib/ops/pickingBoardEngine';

const supabase = createClient();
const TEAM_CONFIG_KEY = 'picking_cell_teams_config';

export function usePickingBoardData(explicitDate?: string | null) {
    const isMounted = useRef(true);
    const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [loading, setLoading] = useState(true);
    const [isConnected, setIsConnected] = useState(false);
    const [savingTeamConfig, setSavingTeamConfig] = useState(false);

    const [targetOpDate, setTargetOpDate] = useState<string>(() =>
        explicitDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitDate) ? explicitDate : getOperationalTargetDate(20)
    );
    const [orders, setOrders] = useState<RawPickingOrder[]>([]);
    const [products, setProducts] = useState<RawPickingProduct[]>([]);
    const [orderToTruck, setOrderToTruck] = useState<Map<string, { truckKey: string; departureTime: string }>>(
        () => new Map()
    );
    const [teamConfig, setTeamConfig] = useState<PickingCellTeamConfig>(DEFAULT_PICKING_TEAM_CONFIG);
    const [systemRoles, setSystemRoles] = useState<any[]>([]);

    useEffect(() => {
        isMounted.current = true;
        return () => {
            isMounted.current = false;
        };
    }, []);

    const loadData = useCallback(
        async (signal?: AbortSignal, silent = false) => {
            if (!silent) setLoading(true);
            try {
                const resolvedDate =
                    explicitDate && /^\d{4}-\d{2}-\d{2}$/.test(explicitDate)
                        ? explicitDate
                        : getOperationalTargetDate(20);

                let ordersQuery = supabase
                    .from('orders')
                    .select(
                        `
                        id, status, warehouse_spaces, crates_count, sequence_id, delivery_date,
                        profiles:profile_id (
                            id, company_name, contact_name, role, id_zr
                        ),
                        order_items (
                            id, product_id, quantity, picked_quantity, quality_status
                        )
                    `
                    )
                    .eq('delivery_date', resolvedDate)
                    .in('status', [...PICKING_PIPELINE_STATUSES]);

                if (signal) ordersQuery = ordersQuery.abortSignal(signal);
                const { data: fetchedOrders } = await ordersQuery;

                const activeOrders = ((fetchedOrders || []) as RawPickingOrder[]).filter(
                    (o) => o.order_items && o.order_items.length > 0
                );
                const orderIds = activeOrders.map((o) => o.id);
                const activeProductIds = Array.from(
                    new Set(activeOrders.flatMap((o) => (o.order_items || []).map((i) => i.product_id)))
                ).filter(Boolean);

                const routeStopsPromise =
                    orderIds.length > 0
                        ? supabase
                              .from('route_stops')
                              .select(
                                  `
                                  order_id,
                                  routes (
                                      vehicle_plate,
                                      logic_parameters_snapshot
                                  )
                              `
                              )
                              .in('order_id', orderIds)
                              .abortSignal(signal as AbortSignal)
                        : Promise.resolve({ data: [] as any[] });

                const fleetPromise =
                    orderIds.length > 0
                        ? supabase
                              .from('fleet_vehicles')
                              .select('plate, collaborators:driver_id(contact_name)')
                              .abortSignal(signal as AbortSignal)
                        : Promise.resolve({ data: [] as any[] });

                const productsPromise =
                    activeProductIds.length > 0
                        ? supabase
                              .from('products')
                              .select(
                                  `
                                  id, name, category, buying_team, unit_of_measure, min_inventory_level,
                                  inventory_stocks (quantity, status)
                              `
                              )
                              .in('id', activeProductIds)
                              .order('buying_team')
                              .order('name')
                              .abortSignal(signal as AbortSignal)
                        : Promise.resolve({ data: [] as any[] });

                const teamConfigPromise = supabase
                    .from('app_settings')
                    .select('key, value')
                    .in('key', [TEAM_CONFIG_KEY, 'system_roles'])
                    .abortSignal(signal as AbortSignal);

                const [routeStopsRes, fleetRes, productsRes, teamConfigRes] = await Promise.all([
                    routeStopsPromise,
                    fleetPromise,
                    productsPromise,
                    teamConfigPromise,
                ]);

                if (!isMounted.current) return;

                const plateToDriver = new Map<string, string>();
                ((fleetRes as any)?.data || []).forEach((f: any) => {
                    if (f.plate && f.collaborators?.contact_name) {
                        const parts = String(f.collaborators.contact_name).split(' ').filter(Boolean);
                        const shortName = parts.length >= 3 ? `${parts[0]} ${parts[2]}` : parts[0];
                        plateToDriver.set(f.plate, shortName);
                    }
                });

                const nextOrderToTruck = new Map<string, { truckKey: string; departureTime: string }>();
                ((routeStopsRes as any)?.data || []).forEach((stop: any) => {
                    if (stop.routes?.vehicle_plate) {
                        const plate = String(stop.routes.vehicle_plate);
                        const driverName = plateToDriver.get(plate);
                        const truckKey = driverName ? `${plate} (${driverName})` : plate;
                        const snap = stop.routes.logic_parameters_snapshot;
                        const depTime = String(snap?.fleet_start_time || snap?.routeStartTimes?.[plate] || '');
                        nextOrderToTruck.set(stop.order_id, { truckKey, departureTime: depTime });
                    }
                });

                const processedProducts: RawPickingProduct[] = ((productsRes as any)?.data || []).map((p: any) => {
                    const currentStock =
                        (p.inventory_stocks as any[])
                            ?.filter((s) => s.status === 'available')
                            .reduce((sum, s) => sum + (Number(s.quantity) || 0), 0) || 0;
                    return {
                        id: p.id,
                        name: p.name,
                        category: p.category,
                        buying_team: p.buying_team,
                        unit_of_measure: p.unit_of_measure,
                        min_inventory_level: p.min_inventory_level,
                        current_stock: currentStock,
                    };
                });

                const settingsRows = ((teamConfigRes as any)?.data || []) as { key: string; value: string }[];
                const rawTeamVal = settingsRows.find((r) => r.key === TEAM_CONFIG_KEY)?.value ?? null;
                const parsedConfig = parsePickingCellTeamConfig(rawTeamVal);

                const rawRolesVal = settingsRows.find((r) => r.key === 'system_roles')?.value ?? null;
                let parsedRoles: any[] = [];
                if (rawRolesVal) {
                    try {
                        const obj = JSON.parse(rawRolesVal);
                        if (Array.isArray(obj)) parsedRoles = obj;
                    } catch {
                        // ignore
                    }
                }

                setTargetOpDate(resolvedDate);
                setOrders(activeOrders);
                setOrderToTruck(nextOrderToTruck);
                setProducts(processedProducts);
                setTeamConfig(parsedConfig);
                setSystemRoles(parsedRoles);
            } catch (err: unknown) {
                if (!isMounted.current || isAbortError(err)) return;
                console.error('Error loading picking board data:', err);
            } finally {
                if (isMounted.current && !silent) setLoading(false);
            }
        },
        [explicitDate]
    );

    const debouncedLoadData = useCallback(() => {
        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = setTimeout(() => {
            loadData(undefined, true);
        }, 1500);
    }, [loadData]);

    useEffect(() => {
        const controller = new AbortController();
        loadData(controller.signal, false);

        const channel = supabase
            .channel('picking-dual-board-realtime', {
                config: { broadcast: { ack: true } },
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => {
                debouncedLoadData();
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'orders' }, () => {
                debouncedLoadData();
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_stocks' }, () => {
                debouncedLoadData();
            })
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'app_settings', filter: `key=eq.${TEAM_CONFIG_KEY}` },
                (payload: any) => {
                    const nextVal = payload?.new?.value;
                    if (typeof nextVal === 'string') {
                        setTeamConfig(parsePickingCellTeamConfig(nextVal));
                    } else {
                        debouncedLoadData();
                    }
                }
            )
            .on('broadcast', { event: 'refresh' }, () => {
                debouncedLoadData();
            })
            .subscribe((status) => {
                if (isMounted.current) {
                    setIsConnected(status === 'SUBSCRIBED');
                }
            });

        return () => {
            controller.abort();
            if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
            supabase.removeChannel(channel);
        };
    }, [loadData, debouncedLoadData]);

    const saveTeamConfig = useCallback(
        async (nextConfig: PickingCellTeamConfig): Promise<{ ok: boolean; error?: string }> => {
            setSavingTeamConfig(true);
            const previous = teamConfig;
            const stamped: PickingCellTeamConfig = {
                ...nextConfig,
                version: 1,
                updatedAt: new Date().toISOString(),
            };
            setTeamConfig(stamped);
            try {
                const { error } = await supabase.from('app_settings').upsert(
                    {
                        key: TEAM_CONFIG_KEY,
                        value: JSON.stringify(stamped),
                        updated_at: stamped.updatedAt,
                    },
                    { onConflict: 'key' }
                );
                if (error) {
                    setTeamConfig(previous);
                    return { ok: false, error: error.message };
                }
                return { ok: true };
            } catch (e: any) {
                setTeamConfig(previous);
                return { ok: false, error: e?.message || 'Error guardando configuración de equipos' };
            } finally {
                if (isMounted.current) setSavingTeamConfig(false);
            }
        },
        [teamConfig]
    );

    const confirmRelaySupport = useCallback(
        async (colorKey: TeamColorKey, cellName: string) => {
            const nextTeams = teamConfig.teams.map((t) => {
                if (t.colorKey !== colorKey) return t;
                if (t.supportCells.includes(cellName)) return t;
                return { ...t, supportCells: [...t.supportCells, cellName] };
            });
            return saveTeamConfig({ ...teamConfig, teams: nextTeams });
        },
        [teamConfig, saveTeamConfig]
    );

    const clearRelaySupport = useCallback(
        async (colorKey: TeamColorKey, cellName: string) => {
            const nextTeams = teamConfig.teams.map((t) => {
                if (t.colorKey !== colorKey) return t;
                return { ...t, supportCells: t.supportCells.filter((c) => c !== cellName) };
            });
            return saveTeamConfig({ ...teamConfig, teams: nextTeams });
        },
        [teamConfig, saveTeamConfig]
    );

    const snapshot: PickingBoardSnapshot = useMemo(
        () =>
            computePickingBoardSnapshot({
                targetOpDate,
                orders,
                products,
                orderToTruck,
                teamConfig,
            }),
        [targetOpDate, orders, products, orderToTruck, teamConfig]
    );

    return {
        loading,
        isConnected,
        savingTeamConfig,
        teamConfig,
        systemRoles,
        snapshot,
        refreshNow: () => loadData(undefined, true),
        saveTeamConfig,
        confirmRelaySupport,
        clearRelaySupport,
    };
}
