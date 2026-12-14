'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createClient } from '@/lib/supabase/client';
import { isAbortError } from '@/lib/errorUtils';
import { getOperationalTargetDate } from '@/lib/ops/operationalCells';
import { fetchActiveShortagesByDate, type ActiveShortageInfo } from '@/lib/ops/shortageAlertHelper';
import { getFamilyRootId, type FamilyCatalogProduct } from '@/lib/inventory/familyStockResolver';
import { addBogotaDays } from '@/lib/dateUtils';
import type { PlainDispatchForStage, PlainPurchaseForStage } from '@/lib/ops/truckRiskEngine';
import { LAUNCHED_OPERATIONAL_STATUSES } from '@/lib/constants';
import {
    buildOrderToTruckMap,
    computePickingBoardSnapshot,
    DEFAULT_PICKING_TEAM_CONFIG,
    OrderTruckAssignment,
    parsePickingCellTeamConfig,
    PickingBoardSnapshot,
    PickingCellTeamConfig,
    RawPickingOrder,
    RawPickingProduct,
    TEAM_CONFIG_KEY,
    TeamColorKey,
} from '@/lib/ops/pickingBoardEngine';

const supabase = createClient();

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
    const [orderToTruck, setOrderToTruck] = useState<Map<string, OrderTruckAssignment>>(
        () => new Map()
    );
    const [teamConfig, setTeamConfig] = useState<PickingCellTeamConfig>(DEFAULT_PICKING_TEAM_CONFIG);
    const [systemRoles, setSystemRoles] = useState<any[]>([]);
    const [shortagesByProduct, setShortagesByProduct] = useState<Record<string, ActiveShortageInfo>>({});
    const [familyCatalog, setFamilyCatalog] = useState<FamilyCatalogProduct[]>([]);
    const [stockMap, setStockMap] = useState<Record<string, number>>({});
    const [purchases, setPurchases] = useState<PlainPurchaseForStage[]>([]);
    const [dispatchesById, setDispatchesById] = useState<Record<string, PlainDispatchForStage>>({});
    const [lastBroadcastLatencyMs, setLastBroadcastLatencyMs] = useState<number | null>(null);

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
                            id, product_id, quantity, picked_quantity, unit, quality_status
                        )
                    `
                    )
                    .eq('delivery_date', resolvedDate)
                    .in('status', [...LAUNCHED_OPERATIONAL_STATUSES]);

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
                                  sequence_number,
                                  routes (
                                      id,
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
                                  id, name, category, buying_team, unit_of_measure, accounting_id, parent_id, weight_kg, web_conversion_factor, min_inventory_level,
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

                const shortagesPromise = fetchActiveShortagesByDate(supabase, resolvedDate);

                const transitCutoffIso = `${addBogotaDays(resolvedDate, -2)}T00:00:00-05:00`;
                const purchasesPromise = supabase
                    .from('purchases')
                    .select('id, product_id, status, pickup_dispatch_id, notes, voided_at')
                    .is('voided_at', null)
                    .in('status', ['pending_pickup', 'picked_up', 'partial_pickup', 'receiving'])
                    .gte('created_at', transitCutoffIso)
                    .abortSignal(signal as AbortSignal);

                const dispatchesPromise = supabase
                    .from('pickup_dispatches')
                    .select('id, status, assigned_to')
                    .in('status', ['assigned', 'accepted', 'delivered_awaiting_reception'])
                    .abortSignal(signal as AbortSignal);

                const [routeStopsRes, fleetRes, productsRes, teamConfigRes, activeShortages, purchasesRes, dispatchesRes] =
                    await Promise.all([
                        routeStopsPromise,
                        fleetPromise,
                        productsPromise,
                        teamConfigPromise,
                        shortagesPromise,
                        purchasesPromise,
                        dispatchesPromise,
                    ]);

                if (!isMounted.current) return;

                const nextOrderToTruck = buildOrderToTruckMap(
                    (routeStopsRes as any)?.data || [],
                    (fleetRes as any)?.data || [],
                    resolvedDate
                );

                const nextStockMap: Record<string, number> = {};
                const processedProducts: RawPickingProduct[] = ((productsRes as any)?.data || []).map((p: any) => {
                    const currentStock =
                        (p.inventory_stocks as any[])
                            ?.filter((s) => s.status === 'available')
                            .reduce((sum, s) => sum + (Number(s.quantity) || 0), 0) || 0;
                    nextStockMap[p.id] = currentStock;
                    return {
                        id: p.id,
                        name: p.name,
                        category: p.category,
                        buying_team: p.buying_team,
                        unit_of_measure: p.unit_of_measure,
                        accounting_id: p.accounting_id,
                        parent_id: p.parent_id,
                        weight_kg: p.weight_kg,
                        web_conversion_factor: p.web_conversion_factor,
                        min_inventory_level: p.min_inventory_level,
                        current_stock: currentStock,
                    };
                });

                const familyRootIds = Array.from(
                    new Set(
                        processedProducts.map((p) =>
                            getFamilyRootId({ id: p.id, parent_id: p.parent_id })
                        )
                    )
                );
                let nextFamilyCatalog: FamilyCatalogProduct[] = [];
                if (familyRootIds.length > 0) {
                    const { data: famRows } = await supabase
                        .from('products')
                        .select('id, name, accounting_id, parent_id, unit_of_measure, weight_kg, web_conversion_factor, inventory_stocks(quantity, status)')
                        .eq('is_active', true)
                        .or(`id.in.(${familyRootIds.join(',')}),parent_id.in.(${familyRootIds.join(',')})`);
                    const famSeen = new Set<string>();
                    const pushFamRow = (fr: any) => {
                        if (!fr?.id || famSeen.has(fr.id)) return;
                        famSeen.add(fr.id);
                        const st =
                            (fr.inventory_stocks as any[])
                                ?.filter((s) => s.status === 'available')
                                .reduce((sum, s) => sum + (Number(s.quantity) || 0), 0) || 0;
                        nextStockMap[fr.id] = st;
                        nextFamilyCatalog.push({
                            id: fr.id,
                            name: fr.name,
                            accounting_id: fr.accounting_id,
                            parent_id: fr.parent_id,
                            unit_of_measure: fr.unit_of_measure || 'Kg',
                            weight_kg: fr.weight_kg,
                            web_conversion_factor: fr.web_conversion_factor,
                        });
                    };
                    ((famRows || []) as any[]).forEach(pushFamRow);
                    for (let hop = 0; hop < 4; hop++) {
                        const missingAncestors = Array.from(
                            new Set(
                                nextFamilyCatalog
                                    .map((p) => p.parent_id)
                                    .filter((pid): pid is string => Boolean(pid) && !famSeen.has(pid!))
                            )
                        );
                        if (missingAncestors.length === 0) break;
                        const { data: ancRows } = await supabase
                            .from('products')
                            .select('id, name, accounting_id, parent_id, unit_of_measure, weight_kg, web_conversion_factor, inventory_stocks(quantity, status)')
                            .in('id', missingAncestors);
                        if (!ancRows || ancRows.length === 0) break;
                        (ancRows as any[]).forEach(pushFamRow);
                    }
                }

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

                const nextPurchases = ((purchasesRes as any)?.data || []) as PlainPurchaseForStage[];
                const nextDispatchesMap: Record<string, PlainDispatchForStage> = {};
                for (const d of ((dispatchesRes as any)?.data || []) as PlainDispatchForStage[]) {
                    nextDispatchesMap[d.id] = d;
                }

                setTargetOpDate(resolvedDate);
                setOrders(activeOrders);
                setOrderToTruck(nextOrderToTruck);
                setProducts(processedProducts);
                setTeamConfig(parsedConfig);
                setSystemRoles(parsedRoles);
                setShortagesByProduct(activeShortages || {});
                setFamilyCatalog(nextFamilyCatalog);
                setStockMap(nextStockMap);
                setPurchases(nextPurchases);
                setDispatchesById(nextDispatchesMap);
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
            .on('postgres_changes', { event: '*', schema: 'public', table: 'purchases' }, () => {
                debouncedLoadData();
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'pickup_dispatches' }, () => {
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
            .on('broadcast', { event: 'item-picked' }, (msg: any) => {
                const p = msg?.payload;
                if (typeof p?.sentAt === 'number') {
                    setLastBroadcastLatencyMs(Math.max(0, Date.now() - p.sentAt));
                }
                if (p?.order_item_id) {
                    setOrders((prev) =>
                        prev.map((ord) => ({
                            ...ord,
                            order_items: (ord.order_items || []).map((it) =>
                                it.id === p.order_item_id
                                    ? {
                                          ...it,
                                          picked_quantity: Number(p.picked_quantity ?? it.picked_quantity),
                                          quality_status: p.quality_status ?? it.quality_status,
                                      }
                                    : it
                            ),
                        }))
                    );
                }
            })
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
                shortagesByProduct,
                familyCatalog,
                stockMap,
                purchases,
                dispatchesById,
            }),
        [targetOpDate, orders, products, orderToTruck, teamConfig, shortagesByProduct, familyCatalog, stockMap, purchases, dispatchesById]
    );

    return {
        loading,
        isConnected,
        savingTeamConfig,
        teamConfig,
        systemRoles,
        snapshot,
        lastBroadcastLatencyMs,
        refreshNow: () => loadData(undefined, true),
        saveTeamConfig,
        confirmRelaySupport,
        clearRelaySupport,
    };
}
