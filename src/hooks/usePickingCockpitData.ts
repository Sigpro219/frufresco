'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { createClient } from '@/lib/supabase/client';
import { isAbortError } from '@/lib/errorUtils';
import { fetchAllRows } from '@/lib/supabase';
import { PICKING_PIPELINE_STATUSES } from '@/lib/constants';
import { addBogotaDays, getBogotaDateString, getBogotaDayRangeUtcIso, parseBogotaDate } from '@/lib/dateUtils';
import { getOperationalTargetDate, normalizeOperationalCell } from '@/lib/ops/operationalCells';
import { fetchActiveShortagesByDate, type ActiveShortageInfo } from '@/lib/ops/shortageAlertHelper';
import { getOrderSpaceDisplayLabel } from '@/lib/stagingSpaceAllocator';
import { buildSpecialAttentionByProfileMap, type SpecialClientAttentionState } from '@/lib/specialClientAttention';
import {
    getFamilyRootId,
    resolveFamilyStockSummary,
    resolveFamilyRoot,
    convertQtyToFamilyRoot,
    type FamilyCatalogProduct,
    type FamilyHierarchyProduct,
    type FamilyStockSummary,
} from '@/lib/inventory/familyStockResolver';
import { isSandboxMode } from '@/lib/sandboxGuard';
import {
    buildOrderToTruckMap,
    computePickingBoardSnapshot,
    DEFAULT_PICKING_TEAM_CONFIG,
    parsePickingCellTeamConfig,
    TEAM_CONFIG_KEY,
    UNASSIGNED_TRUCK_KEY,
    type ColorTeamSummary,
    type OrderTruckAssignment,
    type RawPickingOrder,
    type RawPickingProduct,
    type RelayRecommendation,
    type TeamColorKey,
} from '@/lib/ops/pickingBoardEngine';
import {
    appendSinStockQualityNote,
    buildSabanaSpecTags,
    extractBranchAndClient,
    resolveOrderClientTypeCode,
} from '@/lib/ops/pickingDisplayHelpers';
import {
    classifySupplyStage,
    computeTruckRisks,
    type PlainDispatchForStage,
    type PlainProcurementTaskForStage,
    type PlainPurchaseForStage,
    type SupplyStageResult,
    type TruckRiskReport,
} from '@/lib/ops/truckRiskEngine';
import {
    buildNicknamesMap,
    lookupNicknameException,
    resolveEffectiveSelectedOptions,
    type NicknamesMap,
} from '@/lib/procurement/nicknameOptions';

const supabase = createClient();

export type CockpitTrayKey = 'ready' | 'missing' | 'completed';

export interface CockpitItem {
    id: string;
    orderId: string;
    orderStatus: string;
    clientId: string | null;
    productId: string;
    accountingId: number | string | null;
    productName: string;
    cellName: string;
    remisionUnit: string;
    productUnit: string;
    quantity: number;
    pickedQuantity: number;
    qualityStatus: string | null;
    qualityNotes: string | null;
    pickedAt: string | null;
    ownStock: number;
    familyStock: number;
    familySummary: FamilyStockSummary | null;
    usesFamilyStock: boolean;
    hasNoStock: boolean;
    isComplete: boolean;
    tray: CockpitTrayKey;
    spaceLabel: string;
    branchName: string;
    parentName: string;
    clientType: 'I' | 'H';
    specialAttention?: SpecialClientAttentionState;
    structuredSpec: string | null;
    pickingNote: string | null;
    plazaShortage: ActiveShortageInfo | null;
    supplyStage: SupplyStageResult | null;
    routeId: string | null;
    truckKey: string;
    departureTime: string;
    departureMs: number | null;
    sequenceNumber: number;
}

export interface CockpitToast {
    id: number;
    message: string;
    tone: 'success' | 'warning' | 'error';
}

export type CockpitTeamFilter = TeamColorKey | 'TODOS' | 'SIN_EQUIPO';

export function usePickingCockpitData(params: {
    userCustomPermissions: string[];
    userRole: string;
    selectedCell: string;
    selectedTeam?: CockpitTeamFilter;
}) {
    const { userCustomPermissions, userRole, selectedCell, selectedTeam = 'TODOS' } = params;
    const isMounted = useRef(true);
    const boardChannelRef = useRef<RealtimeChannel | null>(null);
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [targetOpDate, setTargetOpDate] = useState<string>(() => getOperationalTargetDate(20));
    const [loading, setLoading] = useState(true);
    const [savingId, setSavingId] = useState<string | null>(null);
    const inFlightPickIdsRef = useRef<Set<string>>(new Set());
    const [allItems, setAllItems] = useState<CockpitItem[]>([]);
    const [colorTeams, setColorTeams] = useState<ColorTeamSummary[]>([]);
    const [truckOrder, setTruckOrder] = useState<string[]>([]);
    const [unassignedCells, setUnassignedCells] = useState<string[]>([]);
    const [relayRecommendations, setRelayRecommendations] = useState<RelayRecommendation[]>([]);
    const [toasts, setToasts] = useState<CockpitToast[]>([]);
    const [pickedAtSupported, setPickedAtSupported] = useState(true);
    const familyCatalogMapRef = useRef<Map<string, FamilyHierarchyProduct>>(new Map());

    const pushToast = useCallback((message: string, tone: CockpitToast['tone'] = 'success') => {
        const id = Date.now() + Math.floor(Math.random() * 1000);
        setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
        setTimeout(() => {
            if (isMounted.current) {
                setToasts((prev) => prev.filter((t) => t.id !== id));
            }
        }, 4200);
    }, []);

    useEffect(() => {
        isMounted.current = true;
        return () => {
            isMounted.current = false;
            if (debounceRef.current) clearTimeout(debounceRef.current);
        };
    }, []);

    const isCellAllowed = useCallback(
        (cell: string) => {
            const perms = userCustomPermissions || [];
            if (
                perms.includes('*') ||
                perms.includes('+*') ||
                userRole === 'admin' ||
                userRole === 'sys_admin'
            ) {
                return true;
            }
            const up = cell.toUpperCase();
            const low = cell.toLowerCase();
            if (
                perms.includes(`-ops.picking.category:${up}`) ||
                perms.includes(`-ops.picking.category:${low}`) ||
                perms.includes(`-ops.picking.category:${cell}`)
            ) {
                return false;
            }
            const hasExplicitAllows = perms.some(
                (p) => (p.startsWith('ops.picking.category:') || p.startsWith('+ops.picking.category:')) && !p.startsWith('-')
            );
            if (!hasExplicitAllows) return true;
            return (
                perms.includes(`ops.picking.category:${up}`) ||
                perms.includes(`+ops.picking.category:${up}`) ||
                perms.includes(`ops.picking.category:${low}`) ||
                perms.includes(`+ops.picking.category:${low}`) ||
                perms.includes(`ops.picking.category:${cell}`) ||
                perms.includes(`+ops.picking.category:${cell}`)
            );
        },
        [userCustomPermissions, userRole]
    );

    const loadData = useCallback(
        async (signal?: AbortSignal, silent = false) => {
            if (!silent) setLoading(true);
            try {
                const buildOrdersSelect = (includePickedAt: boolean) => `
                    id, status, warehouse_spaces, crates_count, sequence_id, delivery_date, created_at,
                    profile_id, shipping_address, logistics_data,
                    profiles:profiles(id, parent_id, company_name, contact_name, role, id_zr, logistics_data),
                    order_items (
                        id, product_id, quantity, picked_quantity, unit, selected_options,
                        quality_status, quality_notes, nickname, variant_label${includePickedAt ? ', picked_at' : ''},
                        products (id, name, category, unit_of_measure, buying_team, accounting_id, parent_id, weight_kg, web_conversion_factor)
                    )
                `;

                const runOrdersFetch = (includePickedAt: boolean) =>
                    fetchAllRows<any>((from, to) => {
                        let q = supabase
                            .from('orders')
                            .select(buildOrdersSelect(includePickedAt))
                            .eq('delivery_date', targetOpDate)
                            .in('status', [...PICKING_PIPELINE_STATUSES])
                            .range(from, to);
                        if (signal) q = q.abortSignal(signal);
                        return q;
                    });

                let { data: activeOrders, error: orderError } = await runOrdersFetch(pickedAtSupported);

                if (orderError && pickedAtSupported && String((orderError as any)?.message || '').includes('picked_at')) {
                    setPickedAtSupported(false);
                    const retry = await runOrdersFetch(false);
                    activeOrders = retry.data;
                    orderError = retry.error;
                }

                if (orderError) {
                    if (isAbortError(orderError)) return;
                    throw orderError;
                }

                const ordersList = (activeOrders || []) as any[];
                const orderIds = ordersList.map((o) => o.id).filter(Boolean);
                const profileIds = Array.from(
                    new Set(ordersList.map((o) => o.profile_id || o.profiles?.id).filter(Boolean))
                ) as string[];
                const nicknameProfileIds = Array.from(
                    new Set(
                        ordersList
                            .flatMap((o) => [o.profile_id || o.profiles?.id, o.profiles?.parent_id])
                            .filter(Boolean)
                    )
                ) as string[];
                const productIds = Array.from(
                    new Set(
                        ordersList.flatMap((o) => (o.order_items || []).map((it: any) => it.product_id)).filter(Boolean)
                    )
                ) as string[];
                const familyRootIds = Array.from(
                    new Set(
                        ordersList
                            .flatMap((o) =>
                                (o.order_items || []).map((it: any) => {
                                    const prod = Array.isArray(it.products) ? it.products[0] : it.products;
                                    return it.product_id
                                        ? getFamilyRootId({ id: it.product_id, parent_id: prod?.parent_id })
                                        : null;
                                })
                            )
                            .filter(Boolean)
                    )
                ) as string[];

                const sixtyDaysAgo = addBogotaDays(getBogotaDateString(), -60);

                const [
                    histOrdersRes,
                    histPqrsRes,
                    activeShortages,
                    routeStopsRes,
                    fleetRes,
                    stockRes,
                    famRes,
                    nickRes,
                    teamCfgRes,
                    purchasesRes,
                    dispatchesRes,
                    tasksRes,
                    operatorsRes,
                ] = await Promise.all([
                    profileIds.length > 0
                        ? supabase
                              .from('orders')
                              .select('id, profile_id, status, delivery_date, created_at, total, subtotal, logistics_data')
                              .in('profile_id', profileIds)
                              .gte('delivery_date', sixtyDaysAgo)
                        : Promise.resolve({ data: [], error: null }),
                    profileIds.length > 0
                        ? supabase
                              .from('customer_service_pqrs')
                              .select('id, client_id, order_id, subject, created_at, status, primary_photo_url')
                              .in('client_id', profileIds)
                              .gte('created_at', sixtyDaysAgo)
                        : Promise.resolve({ data: [], error: null }),
                    fetchActiveShortagesByDate(supabase, targetOpDate),
                    orderIds.length > 0
                        ? supabase
                              .from('route_stops')
                              .select('order_id, sequence_number, routes(id, vehicle_plate, logic_parameters_snapshot)')
                              .in('order_id', orderIds)
                        : Promise.resolve({ data: [], error: null }),
                    orderIds.length > 0
                        ? supabase.from('fleet_vehicles').select('plate, collaborators:driver_id(contact_name)')
                        : Promise.resolve({ data: [], error: null }),
                    productIds.length > 0
                        ? fetch(`/api/inventory/stocks?t=${Date.now()}`, {
                              signal,
                              cache: 'no-store',
                              headers: { 'Cache-Control': 'no-cache', Pragma: 'no-cache' },
                          })
                        : Promise.resolve(null),
                    familyRootIds.length > 0
                        ? supabase
                              .from('products')
                              .select('id, name, accounting_id, parent_id, unit_of_measure, weight_kg, web_conversion_factor')
                              .eq('is_active', true)
                              .or(`id.in.(${familyRootIds.join(',')}),parent_id.in.(${familyRootIds.join(',')})`)
                        : Promise.resolve({ data: [], error: null }),
                    nicknameProfileIds.length > 0 && productIds.length > 0
                        ? supabase
                              .from('product_nicknames')
                              .select('customer_id, product_id, picking_note, preferred_options')
                              .in('customer_id', nicknameProfileIds)
                              .in('product_id', productIds)
                        : Promise.resolve({ data: [], error: null }),
                    supabase.from('app_settings').select('key, value').eq('key', TEAM_CONFIG_KEY).maybeSingle(),
                    productIds.length > 0
                        ? supabase
                              .from('purchases')
                              .select('id, product_id, status, pickup_dispatch_id, voided_at, notes')
                              .in('product_id', productIds)
                              .is('voided_at', null)
                              .in('status', ['pending_pickup', 'picked_up', 'partial_pickup', 'receiving'])
                              .gte('created_at', getBogotaDayRangeUtcIso(addBogotaDays(targetOpDate, -1)).startUtcIso)
                        : Promise.resolve({ data: [], error: null }),
                    supabase
                        .from('pickup_dispatches')
                        .select('id, status, assigned_to')
                        .in('status', ['assigned', 'accepted', 'delivered_awaiting_reception'])
                        .gte('assigned_at', getBogotaDayRangeUtcIso(addBogotaDays(targetOpDate, -1)).startUtcIso),
                    productIds.length > 0
                        ? supabase
                              .from('procurement_tasks')
                              .select('product_id, status')
                              .eq('delivery_date', targetOpDate)
                              .in('product_id', productIds)
                        : Promise.resolve({ data: [], error: null }),
                    supabase
                        .from('profiles')
                        .select('id, contact_name, company_name')
                        .not('contact_name', 'is', null)
                        .limit(500),
                ]);

                if (!isMounted.current) return;

                const stockMap: Record<string, number> = {};
                if (stockRes && stockRes.ok) {
                    const allStocks = await stockRes.json();
                    Object.entries(allStocks || {}).forEach(([k, v]) => {
                        stockMap[k] = Number(v || 0);
                    });
                }

                const familyCatalog = ((famRes as any)?.data || []) as FamilyCatalogProduct[];
                const nextFamilyMap = new Map<string, FamilyHierarchyProduct>();
                familyCatalog.forEach((fc) => {
                    if (fc?.id) nextFamilyMap.set(fc.id, fc);
                });
                ordersList.forEach((o) => {
                    (o.order_items || []).forEach((it: any) => {
                        const prod = Array.isArray(it.products) ? it.products[0] : it.products;
                        if (prod?.id && !nextFamilyMap.has(prod.id)) {
                            nextFamilyMap.set(prod.id, prod);
                        }
                    });
                });
                for (let hop = 0; hop < 4; hop++) {
                    const missingAncestors = Array.from(
                        new Set(
                            Array.from(nextFamilyMap.values())
                                .map((p) => p.parent_id)
                                .filter((pid): pid is string => Boolean(pid) && !nextFamilyMap.has(pid!))
                        )
                    );
                    if (missingAncestors.length === 0) break;
                    const { data: ancRows } = await supabase
                        .from('products')
                        .select('id, name, accounting_id, parent_id, unit_of_measure, weight_kg, web_conversion_factor')
                        .in('id', missingAncestors);
                    if (!ancRows || ancRows.length === 0) break;
                    for (const ar of ancRows as FamilyCatalogProduct[]) {
                        if (ar?.id && !nextFamilyMap.has(ar.id)) {
                            nextFamilyMap.set(ar.id, ar);
                            familyCatalog.push(ar);
                        }
                    }
                }
                familyCatalogMapRef.current = nextFamilyMap;

                const nicknamesMap: NicknamesMap = buildNicknamesMap((nickRes as any)?.data || []);

                const profilesById: Record<string, any> = {};
                ordersList.forEach((o) => {
                    const pid = o.profile_id || o.profiles?.id;
                    if (pid && o.profiles) {
                        profilesById[pid] = {
                            ...o.profiles,
                            logistics_data: {
                                ...(o.profiles?.logistics_data || {}),
                                ...(o.logistics_data?.special_attention
                                    ? { special_attention: o.logistics_data.special_attention }
                                    : {}),
                            },
                        };
                    }
                });

                const specialAttentionMap = buildSpecialAttentionByProfileMap(
                    profileIds,
                    (histOrdersRes as any)?.data || [],
                    (histPqrsRes as any)?.data || [],
                    profilesById
                );

                const activePurchasesList = ((purchasesRes as any)?.data || []) as PlainPurchaseForStage[];
                const dispatchesById: Record<string, PlainDispatchForStage> = {};
                ((dispatchesRes as any)?.data || []).forEach((d: PlainDispatchForStage) => {
                    if (d?.id) dispatchesById[d.id] = d;
                });
                const tasksList = ((tasksRes as any)?.data || []) as PlainProcurementTaskForStage[];
                const operatorNamesById: Record<string, string> = {};
                ((operatorsRes as any)?.data || []).forEach((op: any) => {
                    if (op?.id && (op.contact_name || op.company_name)) {
                        operatorNamesById[op.id] = String(op.contact_name || op.company_name).trim();
                    }
                });

                const orderToTruck: Map<string, OrderTruckAssignment> = buildOrderToTruckMap(
                    (routeStopsRes as any)?.data || [],
                    (fleetRes as any)?.data || [],
                    targetOpDate
                );

                // Relevo solo lectura desde el motor compartido
                const teamConfig = parsePickingCellTeamConfig((teamCfgRes as any)?.data?.value);
                const rawBoardProducts: RawPickingProduct[] = [];
                const seenProd = new Set<string>();
                ordersList.forEach((o) => {
                    (o.order_items || []).forEach((it: any) => {
                        const prod = Array.isArray(it.products) ? it.products[0] : it.products;
                        if (it.product_id && prod && !seenProd.has(it.product_id)) {
                            seenProd.add(it.product_id);
                            rawBoardProducts.push({
                                id: it.product_id,
                                name: prod.name,
                                category: prod.category,
                                buying_team: prod.buying_team,
                                unit_of_measure: prod.unit_of_measure,
                                accounting_id: prod.accounting_id ?? null,
                                parent_id: prod.parent_id ?? null,
                                current_stock: stockMap[it.product_id] ?? 0,
                            });
                        }
                    });
                });
                const boardSnap = computePickingBoardSnapshot({
                    targetOpDate,
                    orders: ordersList as RawPickingOrder[],
                    products: rawBoardProducts,
                    orderToTruck,
                    teamConfig: teamConfig || DEFAULT_PICKING_TEAM_CONFIG,
                });
                setColorTeams(boardSnap.colorTeams || []);
                setTruckOrder((boardSnap.trucks || []).map((t) => t.truckKey));
                setUnassignedCells(
                    (boardSnap.cells || [])
                        .filter((c) => c.isUnassigned && c.pendingQty > 0)
                        .map((c) => c.cellName)
                );
                setRelayRecommendations(boardSnap.relayRecommendations || []);

                const nextItems: CockpitItem[] = [];
                ordersList.forEach((order) => {
                    const { branchName, parentName } = extractBranchAndClient(order);
                    const spaceLabel = getOrderSpaceDisplayLabel(order, ordersList);
                    const clientType = resolveOrderClientTypeCode(order.profiles);
                    const clientId = order.profile_id || order.profiles?.id || null;
                    const parentProfileId = order.profiles?.parent_id || null;
                    const specialAttention = clientId ? specialAttentionMap[clientId] : undefined;
                    const truck = orderToTruck.get(order.id);
                    const routeId = truck?.routeId ?? null;
                    const truckKey = truck?.truckKey || UNASSIGNED_TRUCK_KEY;
                    const departureTime = truck?.departureTime || '';
                    const departureMs = truck?.departureMs ?? null;
                    const sequenceNumber = truck?.sequenceNumber ?? 9999;

                    (order.order_items || []).forEach((item: any) => {
                        const prod = Array.isArray(item.products) ? item.products[0] : item.products;
                        if (!prod) return;

                        const cellName = normalizeOperationalCell(prod.buying_team, prod.category);
                        const ownStock = Number(stockMap[item.product_id] || 0);
                        const productUnit = prod.unit_of_measure || item.unit || 'Kg';
                        const remisionUnit = item.unit || prod.unit_of_measure || 'Kg';

                        const familySummary =
                            familyCatalog.length > 0
                                ? resolveFamilyStockSummary({
                                      product: {
                                          id: item.product_id,
                                          name: prod.name,
                                          accounting_id: prod.accounting_id,
                                          parent_id: prod.parent_id,
                                          unit_of_measure: productUnit,
                                      },
                                      allFamilyProducts: familyCatalog,
                                      stockMap,
                                  })
                                : null;
                        const familyStock = Number(familySummary?.familyStock || 0);
                        const usesFamilyStock = ownStock <= 0 && familyStock > 0;
                        const hasNoStock = ownStock <= 0 && familyStock <= 0;

                        const pickedQuantity = Number(item.picked_quantity || 0);
                        const quantity = Number(item.quantity || 0);
                        const isComplete =
                            pickedQuantity >= quantity ||
                            item.quality_status === 'red' ||
                            (hasNoStock && item.quality_status === 'yellow' && pickedQuantity === 0);
                        const tray: CockpitTrayKey = isComplete ? 'completed' : hasNoStock ? 'missing' : 'ready';

                        const exc = lookupNicknameException(nicknamesMap, clientId, parentProfileId, item.product_id);
                        const mergedOpts = resolveEffectiveSelectedOptions(item.selected_options, exc);
                        const masterPickingNote = exc?.picking_note ? String(exc.picking_note).trim() : null;

                        const { structuredSpec, pickingNote } = buildSabanaSpecTags({
                            selectedOptions: Object.keys(mergedOpts).length > 0 ? mergedOpts : null,
                            variantLabel: item.variant_label,
                            productName: prod.name,
                            masterPickingNote,
                        });

                        const plazaShortage = activeShortages[item.product_id] || null;
                        const supplyStage = hasNoStock
                            ? classifySupplyStage({
                                  productId: item.product_id,
                                  plazaShortage,
                                  purchases: activePurchasesList,
                                  dispatchesById,
                                  tasks: tasksList,
                                  operatorNamesById,
                              })
                            : null;

                        nextItems.push({
                            id: item.id,
                            orderId: order.id,
                            orderStatus: order.status,
                            clientId,
                            productId: item.product_id,
                            accountingId: prod.accounting_id ?? null,
                            productName: prod.name,
                            cellName,
                            remisionUnit,
                            productUnit,
                            quantity,
                            pickedQuantity,
                            qualityStatus: item.quality_status || null,
                            qualityNotes: item.quality_notes || null,
                            pickedAt: item.picked_at || null,
                            ownStock,
                            familyStock,
                            familySummary,
                            usesFamilyStock,
                            hasNoStock,
                            isComplete,
                            tray,
                            spaceLabel,
                            branchName,
                            parentName,
                            clientType,
                            specialAttention,
                            structuredSpec,
                            pickingNote,
                            plazaShortage,
                            supplyStage,
                            routeId,
                            truckKey,
                            departureTime,
                            departureMs,
                            sequenceNumber,
                        });
                    });
                });

                // Orden determinístico: departureMs (SIN CAMIÓN al final) -> sequence_number -> bahía -> accounting_id
                nextItems.sort((a, b) => {
                    const aUnassigned = a.truckKey === UNASSIGNED_TRUCK_KEY;
                    const bUnassigned = b.truckKey === UNASSIGNED_TRUCK_KEY;
                    if (aUnassigned !== bUnassigned) return aUnassigned ? 1 : -1;
                    const dA = a.departureMs ?? Number.MAX_SAFE_INTEGER;
                    const dB = b.departureMs ?? Number.MAX_SAFE_INTEGER;
                    if (dA !== dB) return dA - dB;
                    if (a.sequenceNumber !== b.sequenceNumber) return a.sequenceNumber - b.sequenceNumber;
                    const bayCmp = a.spaceLabel.localeCompare(b.spaceLabel, 'es', { numeric: true });
                    if (bayCmp !== 0) return bayCmp;
                    const accA = Number(a.accountingId ?? 999999);
                    const accB = Number(b.accountingId ?? 999999);
                    if (accA !== accB) return accA - accB;
                    return a.productName.localeCompare(b.productName, 'es');
                });

                setAllItems(nextItems);
            } catch (err: any) {
                if (isAbortError(err)) return;
                pushToast(`Error cargando cockpit: ${err?.message || 'reintenta'}`, 'error');
            } finally {
                if (isMounted.current) setLoading(false);
            }
        },
        [targetOpDate, pickedAtSupported, pushToast]
    );

    useEffect(() => {
        const controller = new AbortController();
        loadData(controller.signal);
        return () => controller.abort();
    }, [loadData]);

    // Realtime único: broadcast a TVs ('picking-dual-board-realtime') + postgres_changes con debounce
    useEffect(() => {
        const channel = supabase
            .channel('picking-dual-board-realtime', { config: { broadcast: { ack: true } } })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'order_items' }, () => {
                if (debounceRef.current) clearTimeout(debounceRef.current);
                debounceRef.current = setTimeout(() => {
                    if (isMounted.current) loadData(undefined, true);
                }, 350);
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'inventory_stocks' }, () => {
                if (debounceRef.current) clearTimeout(debounceRef.current);
                debounceRef.current = setTimeout(() => {
                    if (isMounted.current) loadData(undefined, true);
                }, 350);
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'purchases' }, () => {
                if (debounceRef.current) clearTimeout(debounceRef.current);
                debounceRef.current = setTimeout(() => {
                    if (isMounted.current) loadData(undefined, true);
                }, 350);
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'pickup_dispatches' }, () => {
                if (debounceRef.current) clearTimeout(debounceRef.current);
                debounceRef.current = setTimeout(() => {
                    if (isMounted.current) loadData(undefined, true);
                }, 350);
            })
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'app_settings', filter: `key=eq.${TEAM_CONFIG_KEY}` },
                () => {
                    if (debounceRef.current) clearTimeout(debounceRef.current);
                    debounceRef.current = setTimeout(() => {
                        if (isMounted.current) loadData(undefined, true);
                    }, 350);
                }
            )
            .subscribe();

        boardChannelRef.current = channel;
        return () => {
            supabase.removeChannel(channel);
            boardChannelRef.current = null;
        };
    }, [loadData]);

    const allowedItems = useMemo(() => {
        return allItems.filter((it) => isCellAllowed(it.cellName));
    }, [allItems, isCellAllowed]);

    const teamAllowedCellSet = useMemo(() => {
        if (selectedTeam === 'TODOS') return null;
        if (selectedTeam === 'SIN_EQUIPO') {
            return new Set(unassignedCells.map((c) => normalizeOperationalCell(c)));
        }
        const team = colorTeams.find((t) => t.colorKey === selectedTeam);
        if (!team) return null;
        return new Set([...team.primaryCells, ...team.supportCells].map((c) => normalizeOperationalCell(c)));
    }, [selectedTeam, colorTeams, unassignedCells]);

    const visibleItems = useMemo(() => {
        const normSel = selectedCell === 'TODAS' ? 'TODAS' : normalizeOperationalCell(selectedCell);
        return allowedItems.filter((it) => {
            if (teamAllowedCellSet && !teamAllowedCellSet.has(it.cellName)) return false;
            if (normSel !== 'TODAS' && it.cellName !== normSel) return false;
            return true;
        });
    }, [allowedItems, teamAllowedCellSet, selectedCell]);

    const truckRiskReport: TruckRiskReport = useMemo(() => {
        return computeTruckRisks({
            items: allowedItems,
            nowMs: Date.now(),
        });
    }, [allowedItems]);

    const confirmPickItem = useCallback(
        async (args: {
            item: CockpitItem;
            pickedQuantity: number;
            qualityStatus: 'green' | 'yellow' | 'red';
            qualityNoteInput?: string;
        }): Promise<boolean> => {
            const { item, pickedQuantity, qualityStatus, qualityNoteInput } = args;
            if (inFlightPickIdsRef.current.has(item.id) || savingId === item.id) return false;

            inFlightPickIdsRef.current.add(item.id);
            setSavingId(item.id);
            try {
                const isSandbox = isSandboxMode();

                // Escenario 619: Reversión rojo -> verde/amarillo frente a Caja Roja
                if (item.qualityStatus === 'red' && qualityStatus !== 'red') {
                    const { data: crRows, error: crErr } = await supabase
                        .from('red_box_items')
                        .select('id, red_box_code, status')
                        .eq('order_item_id', item.id)
                        .neq('status', 'voided')
                        .order('created_at', { ascending: false })
                        .limit(1);
                    if (crErr) throw crErr;

                    const activeCr = crRows?.[0];
                    if (activeCr) {
                        if (activeCr.status !== 'open_quarantine') {
                            pushToast(
                                `Este rechazo ya fue cerrado en Calidad (${activeCr.red_box_code}). No puede revertirse.`,
                                'error'
                            );
                            return false;
                        }
                        const voidRes = await fetch(`/api/ops/red-box/${activeCr.id}/transition`, {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                action: 'voided',
                                toStage: 'cerrado',
                                isSandbox,
                                notes: 'Revertido a apto desde picking',
                            }),
                        });
                        if (!voidRes.ok) {
                            const voidJson = await voidRes.json().catch(() => ({}));
                            pushToast(
                                `No se pudo anular Caja Roja (${activeCr.red_box_code}): ${voidJson?.error || `HTTP ${voidRes.status}`}`,
                                'error'
                            );
                            return false;
                        }
                    }
                }

                const nowIso = new Date().toISOString();
                let nextNotes = (qualityNoteInput || '').trim() || item.qualityNotes || null;
                if (item.hasNoStock) {
                    nextNotes = appendSinStockQualityNote(nextNotes);
                }

                const basePayload = {
                    picked_quantity: pickedQuantity,
                    quality_status: qualityStatus,
                    quality_notes: nextNotes,
                };

                if (pickedAtSupported) {
                    const { error: updErr } = await supabase
                        .from('order_items')
                        .update({ ...basePayload, picked_at: nowIso })
                        .eq('id', item.id);
                    if (updErr) {
                        if (updErr.message?.includes('picked_at')) {
                            setPickedAtSupported(false);
                            const { error: retryErr } = await supabase
                                .from('order_items')
                                .update(basePayload)
                                .eq('id', item.id);
                            if (retryErr) throw retryErr;
                        } else {
                            throw updErr;
                        }
                    }
                } else {
                    const { error: retryErr } = await supabase
                        .from('order_items')
                        .update(basePayload)
                        .eq('id', item.id);
                    if (retryErr) throw retryErr;
                }

                // Portabilidad cliente/[id]: transición approved -> in_preparation
                if (item.orderStatus === 'approved') {
                    const { error: orderStErr } = await supabase
                        .from('orders')
                        .update({ status: 'in_preparation' })
                        .eq('id', item.orderId)
                        .eq('status', 'approved');
                    if (orderStErr) throw orderStErr;
                }

                // Limpieza idempotente de los 6 reference_type antes de escribir Kardex
                const { error: delMovErr } = await supabase
                    .from('inventory_movements')
                    .delete()
                    .eq('reference_id', item.id)
                    .in('reference_type', [
                        'waste_weighing',
                        'additional_sale',
                        'order_picking',
                        'sandbox_waste_weighing',
                        'sandbox_additional_sale',
                        'sandbox_order_picking',
                    ]);
                if (delMovErr) throw delMovErr;

                const opCreatedAt = parseBogotaDate(targetOpDate).toISOString();

                if (pickedQuantity > item.quantity) {
                    const { data: wh, error: whErr } = await supabase
                        .from('warehouses')
                        .select('id')
                        .eq('is_active', true)
                        .eq('is_inventory_enabled', true)
                        .order('id', { ascending: true })
                        .limit(1)
                        .maybeSingle();
                    if (whErr) throw whErr;
                    if (!wh?.id) throw new Error('No se encontró bodega activa para registrar Kardex.');

                    const prodNode: FamilyHierarchyProduct = familyCatalogMapRef.current.get(item.productId) || {
                        id: item.productId,
                        name: item.productName,
                        accounting_id: item.accountingId,
                        unit_of_measure: item.productUnit,
                    };
                    const resolvedRoot = resolveFamilyRoot(item.productId, familyCatalogMapRef.current);
                    const delta = Number((pickedQuantity - item.quantity).toFixed(2));
                    if (delta > 0) {
                        const convDelta = convertQtyToFamilyRoot(delta, prodNode, resolvedRoot.rootProduct);
                        const { error: insErr } = await supabase.from('inventory_movements').insert([
                            {
                                product_id: convDelta.targetProductId,
                                warehouse_id: wh.id,
                                quantity: -convDelta.qty,
                                type: 'exit',
                                status_from: null,
                                status_to: null,
                                notes: `[EXCEDENTE BÁSCULA COCKPIT] ${item.productName} (+${delta} ${item.remisionUnit})${convDelta.targetProductId !== item.productId ? ` [Hijo: #${item.accountingId ?? item.productId}]` : ''}`,
                                reference_type: isSandbox ? 'sandbox_waste_weighing' : 'waste_weighing',
                                reference_id: item.id,
                                created_at: opCreatedAt,
                            },
                        ]);
                        if (insErr) throw insErr;
                    }
                }

                // Escenario 619 Opción B: Picking delega cuarentena available -> in_process 100% en Caja Roja
                if (qualityStatus === 'red') {
                    try {
                        const rbRes = await fetch('/api/ops/red-box', {
                            method: 'POST',
                            headers: { 'Content-Type': 'application/json' },
                            body: JSON.stringify({
                                productId: item.productId,
                                quantity: item.quantity,
                                unit: item.remisionUnit,
                                originStage: 'alistar',
                                reason: 'calidad_fuera_estandar',
                                orderId: item.orderId,
                                orderItemId: item.id,
                                notes: nextNotes || `Rechazo por calidad en alistamiento (${item.branchName})`,
                                quarantineFromAvailableStock: true,
                                isSandbox,
                            }),
                        });
                        if (!rbRes.ok && rbRes.status !== 409) {
                            const rbJson = await rbRes.json().catch(() => ({}));
                            pushToast(
                                `Rechazo guardado; aviso Caja Roja: ${rbJson?.error || `HTTP ${rbRes.status}`}`,
                                'warning'
                            );
                        }
                    } catch (rbErr: unknown) {
                        pushToast(
                            `Rechazo guardado; aviso Caja Roja: ${rbErr instanceof Error ? rbErr.message : 'Error de red'}`,
                            'warning'
                        );
                    }
                }

                // Portabilidad cliente/[id]: PQR automática no bloqueante solo si es faltante real (no rechazo calidad)
                if (qualityStatus !== 'red' && pickedQuantity < item.quantity) {
                    const missingQty = Number((item.quantity - pickedQuantity).toFixed(2));
                    const subjectPrefix = `[Faltante Alistamiento - Escasez]: ${item.productName} (`;
                    const { data: existingPqrs, error: pqrQueryErr } = await supabase
                        .from('customer_service_pqrs')
                        .select('id')
                        .eq('order_id', item.orderId)
                        .ilike('subject', `${subjectPrefix}%`)
                        .limit(1);

                    if (pqrQueryErr) {
                        pushToast(`Alistado guardado; aviso: no se pudo verificar PQR (${pqrQueryErr.message})`, 'warning');
                    } else if (!existingPqrs || existingPqrs.length === 0) {
                        const { error: pqrInsErr } = await supabase.from('customer_service_pqrs').insert([
                            {
                                order_id: item.orderId,
                                client_id: item.clientId || null,
                                category: 'producto',
                                type: 'queja',
                                priority: 'urgent',
                                status: 'pending',
                                subject: `${subjectPrefix}${missingQty} ${item.remisionUnit})`,
                                description: `Durante el alistamiento de ${item.branchName} se alistaron ${pickedQuantity} ${item.remisionUnit} de ${item.quantity} ${item.remisionUnit} solicitados. Faltante: ${missingQty} ${item.remisionUnit}.`,
                                defect_category_l1: 'comercial_cliente',
                                defect_subtype_l2: 'producto_agotado_plaza',
                                imputed_responsible: 'proveedor',
                            },
                        ]);
                        if (pqrInsErr) {
                            pushToast(`Alistado guardado; aviso: PQR no creada (${pqrInsErr.message})`, 'warning');
                        } else {
                            pushToast(`PQR creada por faltante (-${missingQty} ${item.remisionUnit})`, 'warning');
                        }
                    } else {
                        pushToast(`Faltante guardado · PQR previa vigente (sin duplicar)`, 'warning');
                    }
                }

                // Optimistic local update
                setAllItems((prev) =>
                    prev.map((row) => {
                        if (row.id !== item.id) return row;
                        const nextComplete =
                            pickedQuantity >= row.quantity ||
                            qualityStatus === 'red' ||
                            (row.hasNoStock && qualityStatus === 'yellow' && pickedQuantity === 0);
                        return {
                            ...row,
                            pickedQuantity,
                            qualityStatus,
                            qualityNotes: nextNotes,
                            pickedAt: nowIso,
                            isComplete: nextComplete,
                            tray: nextComplete ? 'completed' : row.hasNoStock ? 'missing' : 'ready',
                        };
                    })
                );

                // Broadcast delta a TV1 / TV2
                if (boardChannelRef.current) {
                    const sentAt = Date.now();
                    boardChannelRef.current.send({
                        type: 'broadcast',
                        event: 'item-picked',
                        payload: {
                            order_item_id: item.id,
                            order_id: item.orderId,
                            product_id: item.productId,
                            picked_quantity: pickedQuantity,
                            quality_status: qualityStatus,
                            sentAt,
                        },
                    });
                    boardChannelRef.current.send({
                        type: 'broadcast',
                        event: 'refresh',
                        payload: { sentAt },
                    });
                }

                if (qualityStatus === 'red') {
                    pushToast(`RECHAZO registrado: ${item.productName} (${item.branchName})`, 'error');
                } else if (qualityStatus === 'yellow') {
                    pushToast(
                        `Confirmado con OBSERVACIÓN: ${item.productName} (${pickedQuantity} ${item.remisionUnit})`,
                        'warning'
                    );
                } else if (pickedQuantity > item.quantity) {
                    const delta = Number((pickedQuantity - item.quantity).toFixed(2));
                    pushToast(
                        `Confirmado con SOBREPESO (+${delta} ${item.remisionUnit}): ${item.productName}`,
                        'warning'
                    );
                } else {
                    pushToast(
                        `${item.productName}: ${pickedQuantity} ${item.remisionUnit} confirmado (${item.branchName})`,
                        'success'
                    );
                }
                void loadData(undefined, true);
                return true;
            } catch (err: any) {
                pushToast(`Error guardando alistamiento: ${err?.message || 'reintenta'}`, 'error');
                return false;
            } finally {
                inFlightPickIdsRef.current.delete(item.id);
                if (isMounted.current) setSavingId(null);
            }
        },
        [savingId, pickedAtSupported, targetOpDate, pushToast, loadData]
    );

    return {
        targetOpDate,
        setTargetOpDate,
        loading,
        savingId,
        allItems,
        visibleItems,
        colorTeams,
        truckOrder,
        unassignedCells,
        isCellAllowed,
        truckRiskReport,
        relayRecommendations,
        toasts,
        pushToast,
        loadData,
        confirmPickItem,
    };
}
