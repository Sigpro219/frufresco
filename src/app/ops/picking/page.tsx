'use client';

import { useState, useEffect, useCallback, useRef } from 'react';
import { supabase, fetchAllRows } from '@/lib/supabase';
import { useRouter } from 'next/navigation';
import { isAbortError } from '@/lib/errorUtils';
import { PICKING_PIPELINE_STATUSES } from '@/lib/constants';
import { RealtimeChannel } from '@supabase/supabase-js';
import { useAuth } from '@/lib/authContext';
import SpecialClientBadge from '@/components/SpecialClientBadge';
import RedBoxDrawerButton from '@/components/ops/RedBoxDrawerButton';
import { buildSpecialAttentionByProfileMap, SpecialAttentionState } from '@/lib/specialClientAttention';
import { getOperationalTargetDate, OPERATIONAL_CELLS, normalizeOperationalCell } from '@/lib/ops/operationalCells';
import { addBogotaDays, formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import { getOrderSpaceDisplayLabel } from '@/lib/stagingSpaceAllocator';
import { resolvePhysicalInstruction } from '@/lib/orderUtils';
import { fetchActiveShortagesByDate, type ActiveShortageInfo } from '@/lib/ops/shortageAlertHelper';
import {
    getFamilyRootId,
    resolveFamilyStockSummary,
    formatFamilyStockBadgeText,
    type FamilyCatalogProduct
} from '@/lib/inventory/familyStockResolver';
import { 
    Calendar, 
    GraduationCap, 
    Search, 
    X, 
    ClipboardList, 
    Filter, 
    Layers, 
    User, 
    CheckCircle, 
    AlertTriangle, 
    Check, 
    Scale, 
    XCircle,
    AlertCircle,
    Grid,
    ChevronUp,
    RefreshCw,
    Sparkles
} from 'lucide-react';


interface PickingItem {
    id: string;
    product_id: string;
    product_name: string;
    quantity: number;
    picked_quantity: number;
    unit: string;
    quality_status?: 'green' | 'yellow' | 'red' | null;
    quality_notes?: string;
    category?: string;
    available_stock?: number;
    family_stock_badge?: string | null;
}

interface PickingTask {
    id: string; // client id
    company_name: string;
    assigned_space: string | null;
    zone: string;
    items: PickingItem[];
    status: 'pending' | 'partial' | 'ready';
    hasAlert?: boolean;
    special_attention?: SpecialAttentionState | null;
}

export default function PickingExecutionPage() {
    const { profile } = useAuth();
    const [showCompleted, setShowCompleted] = useState(false);
    const [viewMode, setViewMode] = useState<'client' | 'product'>('client');
    const [searchTerm, setSearchTerm] = useState('');
    const [loading, setLoading] = useState(true);
    const [categories, setCategories] = useState<string[]>([]);
    const [selectedCategory, setSelectedCategory] = useState<string>('TODAS');
    const [showFilterGrid, setShowFilterGrid] = useState(false);
    const [tasks, setTasks] = useState<PickingTask[]>([]);
    const [shortagesByProduct, setShortagesByProduct] = useState<Record<string, ActiveShortageInfo>>({});
    
    const [exceptionItem, setExceptionItem] = useState<PickingItem | null>(null);
    const [exceptionQty, setExceptionQty] = useState('');
    const [exceptionQuality, setExceptionQuality] = useState<'green' | 'yellow' | 'red' | null>(null);
    const [exceptionReason, setExceptionReason] = useState<string>('');

    const REJECTION_REASONS = [
        "Producto Dañado",
        "Madurez Incorrecta",
        "Presencia de Plagas",
        "Embalaje Roto",
        "Color/Tamaño No Cumple",
        "Faltante"
    ];

    // Validation Flow States
    const [isQuantityValidated, setIsQuantityValidated] = useState(false);
    const [isSaving, setIsSaving] = useState(false);
    const [realtimeChannel, setRealtimeChannel] = useState<RealtimeChannel | null>(null);
    
    const router = useRouter();
    const isMounted = useRef(true);

    const fetchTasks = useCallback(async (signal?: AbortSignal) => {
        try {
            // Check Global Cutoff Switch
            const { data: settings, error: settingsError } = await supabase
                .from('app_settings')
                .select('value')
                .eq('key', 'enable_cutoff_rules')
                .single();

            if (settingsError && !isAbortError(settingsError) && settingsError.code !== 'PGRST116') {
                console.warn('Error reading enable_cutoff_rules:', settingsError.message);
            }

            const cutoffEnabled = settings?.value !== 'false';
            const targetDate = cutoffEnabled ? getOperationalTargetDate(20) : null;
            if (!cutoffEnabled) {
                console.log("Cutoff Rules DISABLED: Fetching ALL active orders for Picking.");
            }

            const { data: activeOrders, error: orderError } = await fetchAllRows<any>((from, to) => {
                let query = supabase
                    .from('orders')
                    .select(`
                        id, status, warehouse_spaces, crates_count, delivery_date, created_at, profile_id, logistics_data,
                        profiles:profiles(id, company_name, contact_name, role, id_zr, logistics_data),
                        order_items (
                            id, product_id, quantity, picked_quantity, unit, selected_options, quality_status, quality_notes, nickname, variant_label,
                            products (name, category, unit_of_measure, buying_team, accounting_id, parent_id)
                        )
                    `)
                    .in('status', [...PICKING_PIPELINE_STATUSES])
                    .range(from, to);

                if (targetDate) {
                    query = query.eq('delivery_date', targetDate);
                }
                if (signal) {
                    query = query.abortSignal(signal);
                }
                return query;
            });

            if (orderError) {
                if (isAbortError(orderError)) return;
                const errMsg = orderError instanceof Error
                    ? orderError.message
                    : (orderError as { message?: string })?.message || String(orderError);
                console.error('Database Error (orders):', errMsg);
                return;
            }

            // Build Special Client Attention Map for Logistics & Picking
            const profileIds = Array.from(new Set((activeOrders || []).map((o: any) => o.profile_id || o.profiles?.id).filter(Boolean)));
            const sixtyDaysAgo = addBogotaDays(getBogotaDateString(), -60);

            const [histOrdersRes, histPqrsRes, activeShortages] = await Promise.all([
                profileIds.length > 0
                    ? supabase.from('orders').select('id, profile_id, status, delivery_date, created_at, total, subtotal, logistics_data').in('profile_id', profileIds).gte('delivery_date', sixtyDaysAgo)
                    : Promise.resolve({ data: [], error: null }),
                profileIds.length > 0
                    ? supabase.from('customer_service_pqrs').select('id, client_id, order_id, subject, created_at, status, primary_photo_url').in('client_id', profileIds).gte('created_at', sixtyDaysAgo)
                    : Promise.resolve({ data: [], error: null }),
                fetchActiveShortagesByDate(supabase, targetDate || activeOrders?.[0]?.delivery_date || getOperationalTargetDate(20))
            ]);
            setShortagesByProduct(activeShortages);

            if (histOrdersRes.error && !isAbortError(histOrdersRes.error)) {
                console.warn('Error fetching historical orders:', histOrdersRes.error.message);
            }
            if (histPqrsRes.error && !isAbortError(histPqrsRes.error)) {
                console.warn('Error fetching historical PQRS:', histPqrsRes.error.message);
            }

            const profilesByProfileId: Record<string, any> = {};
            (activeOrders || []).forEach((o: any) => {
                const pid = o.profile_id || o.profiles?.id;
                if (pid && o.profiles) {
                    profilesByProfileId[pid] = {
                        ...o.profiles,
                        logistics_data: {
                            ...(o.profiles?.logistics_data || {}),
                            ...(o.logistics_data?.special_attention ? { special_attention: o.logistics_data.special_attention } : {})
                        }
                    };
                }
            });

            const specialAttentionMap = buildSpecialAttentionByProfileMap(
                profileIds as string[],
                (histOrdersRes.data || []) as any[],
                (histPqrsRes.data || []) as any[],
                profilesByProfileId
            );

            // Fetch inventory stocks for all products in active orders
            const productIds = Array.from(new Set(
                (activeOrders || []).flatMap(order => 
                    ((order.order_items as unknown as any[]) || []).map(item => item.product_id)
                )
            )).filter(Boolean);

            const stockMap: Record<string, number> = {};
            let familyCatalog: FamilyCatalogProduct[] = [];
            if (productIds.length > 0) {
                const familyRootIds = Array.from(new Set(
                    (activeOrders || []).flatMap((o: any) =>
                        (o.order_items || []).map((it: any) => {
                            const prod = Array.isArray(it.products) ? it.products[0] : it.products;
                            return it.product_id ? getFamilyRootId({ id: it.product_id, parent_id: prod?.parent_id }) : null;
                        })
                    ).filter(Boolean) as string[]
                ));
                try {
                    const [stockRes, famRes] = await Promise.all([
                        fetch(`/api/inventory/stocks?t=${Date.now()}`, { 
                            signal,
                            cache: 'no-store',
                            headers: {
                                'Cache-Control': 'no-cache',
                                'Pragma': 'no-cache'
                            }
                        }),
                        familyRootIds.length > 0
                            ? supabase
                                .from('products')
                                .select('id, name, accounting_id, parent_id, unit_of_measure')
                                .eq('is_active', true)
                                .or(`id.in.(${familyRootIds.join(',')}),parent_id.in.(${familyRootIds.join(',')})`)
                            : Promise.resolve({ data: [] })
                    ]);
                    if (stockRes.ok) {
                        const allStocks = await stockRes.json();
                        Object.entries(allStocks || {}).forEach(([pIdStr, qty]) => {
                            stockMap[pIdStr] = Number(qty || 0);
                        });
                    }
                    familyCatalog = ((famRes as any)?.data || []) as FamilyCatalogProduct[];
                } catch (err) {
                    console.error('Error fetching inventory stocks via API:', err);
                }
            }

            // Helper: deriva el nombre del cliente del perfil unido
            const getOrderName = (order: any): string => {
                const p = order.profiles;
                if (!p) return '';
                if (p.role === 'b2b_client') return p.company_name || 'Sin Razón Social';
                return p.contact_name || p.company_name || 'Cliente';
            };

            // Local fallback map for zones
            const ZONE_NAMES: Record<string, string> = {
                '0': 'CENTRO',
                '1': 'NORTE',
                '2': 'SUR',
                '3': 'ORIENTE',
                '4': 'OCCIDENTE'
            };

            const getZoneName = (idZr: string | null | undefined): string => {
                if (!idZr) return 'GENERAL';
                if (ZONE_NAMES[idZr]) return ZONE_NAMES[idZr];
                return `RUTA ${idZr}`;
            };

            // Build unique client list from orders
            const seenClients = new Map<string, { name: string; zone: string }>();
            (activeOrders || []).forEach(order => {
                const name = getOrderName(order);
                if (name && !seenClients.has(name)) {
                    const idZr = (order as any).profiles?.id_zr;
                    const zone = getZoneName(idZr);
                    seenClients.set(name, { name, zone });
                }
            });

            const clientList = Array.from(seenClients.values()).sort((a, b) => {
                const zA = a.zone.toUpperCase();
                const zB = b.zone.toUpperCase();
                if (zA !== zB) return zA.localeCompare(zB);
                return a.name.toUpperCase().localeCompare(b.name.toUpperCase());
            });

            const formattedTasks: Record<string, PickingTask> = {};
            (activeOrders || [])
                .forEach(order => {
                    const clientName = getOrderName(order);
                    if (!clientName) return;

                    const items = (order.order_items as unknown as any[]) || [];
                    
                    const customPerms = profile?.custom_permissions || [];

                    const isDenied = (cat: string) => {
                        const cleanCat = cat.toUpperCase();
                        return customPerms.includes(`-ops.picking.category:${cleanCat}`) || 
                               customPerms.includes(`-ops.picking.category:${cat.toLowerCase()}`) ||
                               customPerms.includes(`-ops.picking.category:${cat}`);
                    };

                    const hasExplicitAllows = customPerms.some(p => 
                        (p.startsWith('ops.picking.category:') || p.startsWith('+ops.picking.category:')) && !p.startsWith('-')
                    );

                    const isAllowedExplicitly = (cat: string) => {
                        const cleanCat = cat.toUpperCase();
                        return customPerms.includes(`ops.picking.category:${cleanCat}`) ||
                               customPerms.includes(`+ops.picking.category:${cleanCat}`) ||
                               customPerms.includes(`ops.picking.category:${cat.toLowerCase()}`) ||
                               customPerms.includes(`+ops.picking.category:${cat.toLowerCase()}`) ||
                               customPerms.includes(`ops.picking.category:${cat}`) ||
                               customPerms.includes(`+ops.picking.category:${cat}`);
                    };

                    const normalizedSelectedCategory = selectedCategory === 'TODAS' ? 'TODAS' : normalizeOperationalCell(selectedCategory);

                    const itemsInCategory = items
                        .filter(item => {
                            const product = Array.isArray(item.products) ? item.products[0] : item.products;
                            const resolvedCell = normalizeOperationalCell(product?.buying_team, product?.category);

                            const isCatAllowed = (() => {
                                if (customPerms.includes('*') || customPerms.includes('+*') || profile?.role === 'admin' || profile?.role === 'sys_admin') {
                                    return true;
                                }
                                if (isDenied(resolvedCell)) {
                                    return false;
                                }
                                if (hasExplicitAllows) {
                                    return isAllowedExplicitly(resolvedCell);
                                }
                                return true;
                            })();

                            if (!isCatAllowed) return false;

                            return normalizedSelectedCategory === 'TODAS' || resolvedCell === normalizedSelectedCategory;
                        })
                        .map(item => {
                            const product = Array.isArray(item.products) ? item.products[0] : item.products;
                            const resolvedCell = normalizeOperationalCell(product?.buying_team, product?.category);
                            const variant = item.variant_label || item.nickname || '';
                            const baseName = product?.accounting_id ? `#${product.accounting_id} ${product?.name || 'Producto'}` : (product?.name || 'Producto Desconocido');
                            const itemUnit = item.unit || product?.unit_of_measure || 'un';
                            const physicalInst = resolvePhysicalInstruction({
                                quantity: item.quantity,
                                unit: itemUnit,
                                variant_label: item.variant_label,
                                nickname: item.nickname,
                                selected_options: item.selected_options
                            });
                            const dispName = physicalInst ? `${baseName} (${physicalInst})` : (variant ? `${baseName} (${variant})` : baseName);
                            const childStock = Number(stockMap[item.product_id] || 0);
                            const resolvedStock = childStock > 0 ? childStock : (product?.parent_id ? Number(stockMap[product.parent_id] || 0) : 0);
                            const famBadge = formatFamilyStockBadgeText(resolveFamilyStockSummary({
                                product: {
                                    id: item.product_id,
                                    name: product?.name || 'Producto',
                                    accounting_id: product?.accounting_id,
                                    parent_id: product?.parent_id,
                                    unit_of_measure: itemUnit
                                },
                                allFamilyProducts: familyCatalog,
                                stockMap
                            }));
                            return {
                                id: item.id,
                                product_id: item.product_id,
                                product_name: dispName,
                                quantity: item.quantity,
                                picked_quantity: item.picked_quantity || 0,
                                quality_status: item.quality_status,
                                quality_notes: item.quality_notes,
                                unit: itemUnit,
                                category: resolvedCell,
                                available_stock: resolvedStock,
                                family_stock_badge: famBadge
                            };
                        });

                    if (itemsInCategory.length > 0) {
                        const idZr = (order as any).profiles?.id_zr;
                        const zone = getZoneName(idZr);
                        const spaceLabel = order.warehouse_spaces && order.warehouse_spaces.length > 0
                            ? getOrderSpaceDisplayLabel(order, activeOrders || [])
                            : '-';
                        formattedTasks[order.id] = {
                            id: order.id,
                            company_name: clientName,
                            assigned_space: spaceLabel,
                                                        zone: zone,
                            items: itemsInCategory,
                            status: 'pending',
                            special_attention: ((order as any).profiles?.id || order.profile_id) ? specialAttentionMap[(order as any).profiles?.id || order.profile_id] : null
                        };
                    }
                });

            let finalTasks = Object.values(formattedTasks);

            finalTasks = finalTasks.map(task => {
                const completed = task.items.filter(i => i.picked_quantity >= i.quantity && i.quality_status !== 'red').length;
                const hasAlert = task.items.some(i => i.quality_status === 'red' || i.quality_status === 'yellow');
                const isAllProcessed = task.items.every(i => i.picked_quantity > 0 || i.quality_status === 'red');
                
                let status: 'pending' | 'partial' | 'ready' = 'pending';
                if (completed === task.items.length) status = 'ready';
                else if (completed > 0 || hasAlert || isAllProcessed) status = 'partial';
                
                return { ...task, status, hasAlert };
            });

            if (isMounted.current) {
                setTasks(finalTasks.sort((a, b) => {
                    if (a.hasAlert && !b.hasAlert) return -1;
                    if (!a.hasAlert && b.hasAlert) return 1;
                    if (a.status !== 'ready' && b.status === 'ready') return -1;
                    if (a.status === 'ready' && b.status !== 'ready') return 1;
                    
                    const spaceA = parseInt(a.assigned_space?.split(',')?.[0]) || 999;
                    const spaceB = parseInt(b.assigned_space?.split(',')?.[0]) || 999;
                    return spaceA - spaceB;
                }));
            }
        } catch (err: unknown) {
            if (isAbortError(err)) return;
            console.error('Error in fetchTasks:', err);
        }
    }, [selectedCategory, profile]);

    const fetchInitialData = useCallback(async (signal?: AbortSignal) => {
        setLoading(true);
        try {
            const { data: prods, error: prodsError } = await fetchAllRows<{ buying_team: string | null }>((from, to) =>
                supabase
                    .from('products')
                    .select('buying_team')
                    .range(from, to)
                    .abortSignal(signal as any)
            );
            if (prodsError) {
                if (isAbortError(prodsError)) return;
                throw prodsError;
            }
            const normalizedSet = new Set<string>(OPERATIONAL_CELLS);
            (prods || []).forEach((p: { buying_team?: string | null }) => {
                if (p.buying_team) normalizedSet.add(normalizeOperationalCell(p.buying_team));
            });
            const uniqueCats = Array.from(normalizedSet).filter(Boolean);
            
            if (isMounted.current) {
                setCategories(uniqueCats);
            }
        } catch (err: unknown) {
            if (isAbortError(err)) return;
            console.error('Error fetching initial picking data:', err);
        } finally {
            if (isMounted.current) setLoading(false);
        }
    }, []);

    useEffect(() => {
        isMounted.current = true;
        const controller = new AbortController();
        fetchInitialData(controller.signal);
        return () => {
            isMounted.current = false;
            controller.abort();
        };
    }, [fetchInitialData]);

    useEffect(() => {
        if (selectedCategory) {
            const controller = new AbortController();
            fetchTasks(controller.signal);
            return () => controller.abort();
        }
    }, [selectedCategory, showCompleted, fetchTasks]);

    // Establish persistent Realtime Channel for broadcasting
    useEffect(() => {
        console.log('Estableciendo canal de comunicación...');
        const channel = supabase.channel('picking-realtime');
        channel.subscribe((status) => {
             console.log('Estado de conexión (Capitán):', status);
        });
        setRealtimeChannel(channel);

        return () => {
            console.log('Desconectando canal...');
            supabase.removeChannel(channel);
        };
    }, []);

    const quickComplete = (item: PickingItem) => {
        const available = item.available_stock ?? 0;
        // SDD DT-17: Restricción estricta de existencias (available_stock >= picked_quantity)
        if (item.quantity > 0 && available < item.quantity - 0.0001) {
            alert(`Restricción de Inventario (DT-17): "${item.product_name}" solo tiene ${available} ${item.unit || ''} disponibles en bodega (se requieren ${item.quantity}). Debe recibirse primero en /ops/recepcion o ajustarse a la cantidad real disponible.`);
            return;
        }
        setExceptionItem({
            id: item.id,
            product_id: item.product_id,
            product_name: item.product_name || '',
            quantity: item.quantity,
            picked_quantity: item.picked_quantity || 0,
            unit: item.unit || '',
            available_stock: item.available_stock
        });
        setExceptionQty(item.quantity.toString());
        setExceptionQuality('green');
        setIsQuantityValidated(true);
    };

    // Group tasks by product for the 'product' view (Producto)
    interface ProductGroup {
        name: string;
        unit: string;
        category?: string;
        available_stock?: number;
        family_stock_badge?: string | null;
        clients: {
            id: string;
            order_id: string;
            company_name: string;
            space: string;
            quantity: number;
            picked_quantity: number;
            quality_status: 'green' | 'yellow' | 'red' | null;
            quality_notes: string;
            isDone: boolean;
            available_stock?: number;
        }[];
    }
    const productGroups: ProductGroup[] = [];
    if (viewMode === 'product') {
        const tempGroups: Record<string, ProductGroup> = {};
        tasks.forEach(task => {
            task.items.forEach(item => {
                const hasAlert = item.quality_status === 'red' || item.quality_status === 'yellow';
                const isItemDone = item.picked_quantity >= item.quantity && item.quality_status !== 'red';
                
                const shouldShow = showCompleted || !isItemDone || hasAlert;
                if (!shouldShow) return;

                if (!tempGroups[item.product_name]) {
                    tempGroups[item.product_name] = {
                        name: item.product_name,
                        unit: item.unit,
                        category: item.category,
                        available_stock: item.available_stock,
                        family_stock_badge: item.family_stock_badge,
                        clients: []
                    };
                }
                
                tempGroups[item.product_name].clients.push({
                    id: item.id,
                    order_id: task.id,
                    company_name: task.company_name,
                    space: task.assigned_space || '-',
                    quantity: item.quantity,
                    picked_quantity: item.picked_quantity,
                    quality_status: item.quality_status || null,
                    quality_notes: item.quality_notes || '',
                    isDone: isItemDone,
                    available_stock: item.available_stock
                });
            });
        });
        
        Object.keys(tempGroups).sort().forEach(key => {
            const group = tempGroups[key];
            group.clients.sort((a, b) => {
                if (a.quality_status === 'red' && b.quality_status !== 'red') return -1;
                if (a.quality_status !== 'red' && b.quality_status === 'red') return 1;
                if (a.quality_status === 'yellow' && b.quality_status !== 'yellow') return -1;
                if (a.quality_status !== 'yellow' && b.quality_status === 'yellow') return 1;
                if (!a.isDone && b.isDone) return -1;
                if (a.isDone && !b.isDone) return 1;
                const spaceA = parseInt(a.space?.split(',')?.[0]) || 999;
                const spaceB = parseInt(b.space?.split(',')?.[0]) || 999;
                return spaceA - spaceB;
            });
            productGroups.push(group);
        });
    }

    const openExceptionModal = (item: PickingItem) => {
        setExceptionItem(item);
        setExceptionQty('');
        setExceptionQuality(null);
        setIsQuantityValidated(false);
    };

    const handleValidateQuantity = () => {
        if (!exceptionItem || !exceptionQty) return;
        const qty = parseFloat(exceptionQty);
        if (isNaN(qty) || qty < 0) return alert('Cantidad inválida');
        
        const available = exceptionItem.available_stock ?? 0;
        // SDD DT-17: Restricción estricta de existencias en Alistamiento (available_stock >= picked_quantity)
        if (qty > 0 && exceptionQuality !== 'red' && available < qty - 0.0001) {
            return alert(`Restricción de Inventario (DT-17): "${exceptionItem.product_name}" tiene ${available} ${exceptionItem.unit || ''} en bodega y no permite despachar ${qty}. Debe recibirse en /ops/recepcion o despacharse máximo lo disponible.`);
        }
        setIsQuantityValidated(true);
    };

    const handleExceptionSave = async () => {
        if (!exceptionItem) return;
        const qty = parseFloat(exceptionQty);
        if (isNaN(qty) || qty < 0) return alert('Cantidad inválida');
        
        const available = exceptionItem.available_stock ?? 0;
        // SDD DT-17: Restricción estricta de existencias en Alistamiento (available_stock >= picked_quantity)
        if (qty > 0 && exceptionQuality !== 'red' && available < qty - 0.0001) {
            return alert(`Restricción de Inventario (DT-17): "${exceptionItem.product_name}" tiene ${available} ${exceptionItem.unit || ''} en bodega y no permite despachar ${qty}.`);
        }
        
        setIsSaving(true);
        try {
            const { error: orderItemError } = await supabase.from('order_items').update({ 
                picked_quantity: qty,
                quality_status: exceptionQuality,
                quality_notes: exceptionReason
            }).eq('id', exceptionItem.id);

            if (orderItemError) throw orderItemError;

            // SDD DT-17 (Ex-DT-15): Desacople del Maestro SKU y Cable Pelado hacia Facturación (Col P por defecto; Facturación arbitra Col M vs Col P por Pedido + Producto)
            if (qty > exceptionItem.quantity && exceptionQuality !== 'red') {
                const deltaOverweight = Number((qty - exceptionItem.quantity).toFixed(2));
                if (deltaOverweight > 0) {
                    const [{ data: warehouseData }, { data: prodMeta }] = await Promise.all([
                        supabase.from('warehouses').select('id').limit(1).maybeSingle(),
                        supabase.from('products').select('name, accounting_id').eq('id', exceptionItem.product_id).maybeSingle()
                    ]);
                    if (warehouseData?.id) {
                        const prodTag = prodMeta?.accounting_id ? `#${prodMeta.accounting_id}` : exceptionItem.product_name;
                        const noteTag = `[EXCEDENTE BÁSCULA - CABLE PELADO FACTURACIÓN] ${prodTag} (+${deltaOverweight} ${exceptionItem.unit}) | Picking #${exceptionItem.id}`;
                        await supabase.from('inventory_movements').delete().eq('reference_id', exceptionItem.id).in('reference_type', ['waste_weighing', 'additional_sale']);
                        await supabase.from('inventory_movements').insert([{
                            product_id: exceptionItem.product_id,
                            warehouse_id: warehouseData.id,
                            quantity: -deltaOverweight,
                            type: 'exit',
                            status_to: 'available',
                            notes: noteTag,
                            reference_type: 'waste_weighing',
                            reference_id: exceptionItem.id
                        }]);
                    }
                }
            }

            // Inventory Integration: Si el producto es rechazado (rojo), registramos movimiento a cuarentena.
            // Los movimientos normales de alistamiento (exits) se manejan automáticamente vía trigger de base de datos.
            if (exceptionQuality === 'red') {
                const { data: warehouseData } = await supabase.from('warehouses').select('id').limit(1).single();
                if (warehouseData) {
                    await supabase.from('inventory_movements').insert([{
                        product_id: exceptionItem.product_id,
                        warehouse_id: warehouseData.id,
                        quantity: -exceptionItem.quantity,
                        type: 'adjustment',
                        status_to: 'in_process',
                        notes: `Rechazo por calidad en picking: ${exceptionReason || 'No especificado'}`,
                        reference_type: 'order_picking',
                        reference_id: exceptionItem.id
                    }]);
                }
            }

            if (realtimeChannel) {
                realtimeChannel.send({
                    type: 'broadcast',
                    event: 'refresh',
                    payload: { id: exceptionItem.id, qty }
                }).then(() => console.log('Broadcast enviado con éxito'));
            }
            
            handleCloseExceptionModal();
            fetchTasks();
            window.showToast?.('Picking actualizado e inventario sincronizado', 'success');
        } catch (err: unknown) {
            console.error('Error in handleExceptionSave:', err);
            const message = err instanceof Error ? err.message : 'Error desconocido';
            (window as any).showToast?.('Error al guardar: ' + message, 'error');
        } finally {
            setIsSaving(false);
        }
    };

    const handleCloseExceptionModal = () => {
        setExceptionItem(null);
        setExceptionQty('');
        setExceptionQuality(null);
        setExceptionReason('');
        setIsQuantityValidated(false);
    };

    // Dashboard Metrics
    const pendingTasks = tasks.filter(t => t.status === 'pending' && !t.hasAlert).length;
    const partialTasks = tasks.filter(t => t.status === 'partial' && !t.hasAlert).length;
    const alertTasks = tasks.filter(t => t.hasAlert).length;
    const readyTasks = tasks.filter(t => t.status === 'ready').length;
    const totalTasks = tasks.length;
    
    const progress = totalTasks > 0 ? Math.round((readyTasks / totalTasks) * 100) : 0;
    const readyPct = totalTasks > 0 ? (readyTasks / totalTasks) * 100 : 0;
    const partialPct = totalTasks > 0 ? (partialTasks / totalTasks) * 100 : 0;
    const alertPct = totalTasks > 0 ? (alertTasks / totalTasks) * 100 : 0;

    return (
        <div style={{ fontFamily: 'Inter, sans-serif', backgroundColor: 'var(--ops-bg)', minHeight: '100vh', paddingBottom: '7rem', color: 'var(--ops-text)' }}>
            
            {/* Título y Botón (No pegajosos, se ocultan al hacer scroll) */}
            <div
                className="no-print"
                style={{
                    paddingTop: "0.5rem",
                    paddingBottom: "0.5rem",
                    backgroundColor: "var(--ops-bg)",
                }}
            >
                <div
                    style={{
                        display: "flex",
                        justifyContent: "space-between",
                        alignItems: "center",
                        marginBottom: "0.5rem",
                        padding: "0 1rem",
                        flexWrap: "wrap",
                        gap: "0.5rem"
                    }}
                >
                    <div>
                        <h1 
                            className="header-title-container"
                            onClick={() => router.push('/ops')}
                            style={{ fontSize: "clamp(1.15rem, 4.5vw, 1.5rem)", fontWeight: "900", margin: 0, cursor: "pointer", display: "flex", alignItems: "center", gap: "0.6rem", flexWrap: "wrap" }}
                        >
                            <span style={{ whiteSpace: "nowrap" }}>Alistamiento <span style={{ color: "#0D7A57" }}>Bodega</span></span>
                            <span className="header-date-badge" style={{ fontSize: "0.8rem", color: "#F59E0B", fontWeight: "800", backgroundColor: "rgba(245, 158, 11, 0.12)", padding: "2px 8px", borderRadius: "6px", whiteSpace: "nowrap", display: "inline-flex", alignItems: "center", gap: "4px" }}>
                                <Calendar size={14} /> {formatBogotaDate(new Date(), { weekday: "long", day: "numeric", month: "short" })}
                            </span>
                        </h1>
                    </div>
                    <div style={{ display: "flex", gap: "0.5rem", alignItems: "center" }}>
                        <button
                            onClick={() => router.push('/ops')}
                            className="header-tutor-btn"
                            style={{
                                backgroundColor: 'var(--ops-surface)', color: '#0D7A57', border: '1px solid #0D7A57',
                                padding: '0.5rem 0.75rem', borderRadius: '8px', fontSize: '0.75rem', fontWeight: '900', cursor: 'pointer',
                                display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap'
                            }}
                        >
                            <GraduationCap size={14} /> TUTOR
                        </button>
                    </div>
                </div>
            </div>
            {totalTasks > 0 && (
                <div
                    className="no-print"
                    style={{
                        position: "sticky",
                        top: "57px",
                        zIndex: 50,
                        backgroundColor: "var(--ops-bg)",
                        padding: "0 1rem 0.8rem 1rem",
                        marginBottom: "1rem",
                        borderBottom: "1px solid var(--ops-border)",
                    }}
                >
                    {/* Barra de Progreso Lineal (General) */}
                    <div style={{ width: "100%", marginTop: "0.4rem", marginBottom: "1rem" }}>
                        <div style={{
                            width: "100%",
                            height: "8px",
                            backgroundColor: "var(--ops-surface)",
                            borderRadius: "4px",
                            overflow: "hidden",
                            border: "1px solid var(--ops-border)",
                            display: 'flex'
                        }}>
                            <div style={{ width: `${readyPct}%`, height: '100%', backgroundColor: '#0D7A57', transition: 'width 0.5s ease-out' }} />
                            <div style={{ width: `${partialPct}%`, height: '100%', backgroundColor: '#EAB308', transition: 'width 0.5s ease-out' }} />
                            <div style={{ width: `${alertPct}%`, height: '100%', backgroundColor: '#EF4444', transition: 'width 0.5s ease-out' }} />
                        </div>
                    </div>

                    {/* Dashboard de Estados (Semáforo) */}
                    <div
                        style={{
                            backgroundColor: "var(--ops-surface)",
                            padding: "0.6rem 0.8rem",
                            borderRadius: "16px",
                            border: "1px solid var(--ops-border)",
                            boxShadow: "0 4px 12px rgba(0,0,0,0.05)",
                            display: "flex",
                            justifyContent: "space-evenly",
                            alignItems: "center",
                            marginBottom: "1rem"
                        }}
                    >
                        {/* Pendiente */}
                        <div style={{ textAlign: "center" }}>
                            <div style={{ fontSize: "1.1rem", fontWeight: "900", color: "var(--ops-text-muted)" }}>
                                {pendingTasks}
                            </div>
                            <div style={{ fontSize: "0.75rem", fontWeight: "bold", color: "#64748B", textTransform: "uppercase" }}>
                                PENDIENTE
                            </div>
                        </div>

                        {/* Parcial */}
                        <div style={{ textAlign: "center" }}>
                            <div style={{ fontSize: "1.1rem", fontWeight: "900", color: "#EAB308" }}>
                                {partialTasks}
                            </div>
                            <div style={{ fontSize: "0.75rem", fontWeight: "bold", color: "#64748B", textTransform: "uppercase" }}>
                                PARCIAL
                            </div>
                        </div>

                        {/* Alertas */}
                        <div style={{ textAlign: "center", position: "relative" }}>
                            <div style={{ fontSize: "1.1rem", fontWeight: "900", color: "#EF4444" }}>
                                {alertTasks}
                            </div>
                            <div style={{ fontSize: "0.75rem", fontWeight: "bold", color: "#EF4444", textTransform: "uppercase" }}>
                                ALERTAS
                            </div>
                            {alertTasks > 0 && (
                                <div style={{ position: "absolute", top: -4, right: -4, width: "5px", height: "5px", borderRadius: "50%", background: "#EF4444" }} />
                            )}
                        </div>

                        {/* Listo */}
                        <div style={{ textAlign: "center" }}>
                            <div style={{ fontSize: "1.1rem", fontWeight: "900", color: "#0D7A57" }}>
                                {readyTasks}
                            </div>
                            <div style={{ fontSize: "0.75rem", fontWeight: "bold", color: "#64748B", textTransform: "uppercase" }}>
                                LISTO
                            </div>
                        </div>

                        {/* Avance Badge */}
                        <div
                            style={{
                                textAlign: "center",
                                borderLeft: "1px solid var(--ops-border)",
                                paddingLeft: "0.8rem",
                                marginLeft: "0.2rem",
                                display: "flex",
                                alignItems: "center",
                                gap: "0.4rem"
                            }}
                        >
                            <div
                                style={{
                                    backgroundColor: "rgba(13, 122, 87, 0.15)",
                                    padding: "0.4rem 0.6rem",
                                    borderRadius: "10px",
                                    border: "1px solid rgba(13, 122, 87, 0.3)",
                                    boxShadow: progress > 0 ? "0 0 15px rgba(13, 122, 87, 0.2)" : "none",
                                    transition: "all 0.4s ease",
                                }}
                            >
                                <div style={{ fontSize: "1.2rem", fontWeight: "900", color: "var(--ops-text)", lineHeight: "1" }}>
                                    {progress}%
                                </div>
                                <div style={{ fontSize: "0.75rem", fontWeight: "900", color: "var(--ops-text)", opacity: 0.85, marginTop: "2px", textTransform: "uppercase", letterSpacing: "0.04em" }}>
                                    AVANCE
                                </div>
                            </div>
                            <button
                                onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
                                style={{
                                    background: 'var(--ops-border)',
                                    border: '1px solid var(--ops-border)',
                                    color: 'var(--ops-text)',
                                    borderRadius: '8px',
                                    width: '28px',
                                    height: '28px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                    fontSize: '0.8rem',
                                    transition: 'all 0.2s',
                                    flexShrink: 0
                                }}
                                title="Subir al inicio"
                            >
                                <ChevronUp size={16} />
                            </button>
                        </div>
                    </div>

                    {/* Category Filter — Colapsable */}
                    <div style={{ marginBottom: "0.6rem" }}>
                        {/* Barra activa: siempre visible */}
                        <div style={{ display: "flex", alignItems: "center", gap: "0.5rem" }}>
                            {/* Pill de categoría activa */}
                            <div
                                style={{
                                    flex: 1,
                                    height: "40px",
                                    boxSizing: "border-box",
                                    padding: "0 1rem",
                                    borderRadius: "12px",
                                    backgroundColor: "rgba(13, 122, 87, 0.12)",
                                    border: "1px solid #0D7A57",
                                    color: "var(--ops-text)",
                                    fontSize: "0.75rem",
                                    fontWeight: "800",
                                    textTransform: "uppercase",
                                    letterSpacing: "0.05em",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "space-between",
                                }}
                            >
                                <span style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
                                    <ClipboardList size={14} />
                                    {selectedCategory ? selectedCategory.toUpperCase() : 'SELECCIONAR EQUIPO'}
                                </span>
                                <span style={{ opacity: 0.7, fontSize: "0.65rem" }}>activo</span>
                            </div>

                            {/* Botón toggle del grid */}
                            <button
                                onClick={() => setShowFilterGrid(v => !v)}
                                title={showFilterGrid ? "Ocultar filtros" : "Cambiar categoría"}
                                style={{
                                    width: "40px",
                                    height: "40px",
                                    borderRadius: "12px",
                                    border: `1px solid ${showFilterGrid ? "#0D7A57" : "var(--ops-border)"}`,
                                    backgroundColor: showFilterGrid ? "rgba(13, 122, 87, 0.15)" : "var(--ops-surface)",
                                    color: showFilterGrid ? "#0D7A57" : "var(--ops-text-muted)",
                                    fontSize: "1rem",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    cursor: "pointer",
                                    flexShrink: 0,
                                    transition: "all 0.2s ease",
                                }}
                            >
                                {showFilterGrid ? <X size={16} /> : <Grid size={16} />}
                            </button>
                        </div>

                        {/* Grid de Filtros */}
                        {showFilterGrid && (
                            <div
                                style={{
                                    display: "grid",
                                    gridTemplateColumns: "1fr 1fr",
                                    gap: "0.4rem",
                                    marginTop: "0.5rem",
                                    animation: "slideDown 0.18s ease-out",
                                }}
                            >
                                {(() => {
                                    const customPerms = profile?.custom_permissions || [];
                                    const hasCategoryRestrictions = customPerms.some(p => p.startsWith('ops.picking.category:'));
                                    const allowedCategories = categories.filter(cat => {
                                        if (!hasCategoryRestrictions) return true;
                                        return customPerms.includes(`ops.picking.category:${cat}`) || 
                                               customPerms.includes(`ops.picking.category:${cat.toUpperCase()}`) || 
                                               customPerms.includes(`ops.picking.category:${cat.toLowerCase()}`) ||
                                               customPerms.includes('*') || 
                                               customPerms.includes('ops.picking') || 
                                               customPerms.includes('ops.picking.*') ||
                                               customPerms.includes('ops.picking.terminal');
                                    });

                                    return ['TODAS', ...allowedCategories].map((cat) => {
                                        const isActive = selectedCategory === cat;
                                        return (
                                            <button
                                                key={cat}
                                                onClick={() => {
                                                    setSelectedCategory(cat);
                                                    setShowFilterGrid(false);
                                                }}
                                                style={{
                                                    padding: "0.55rem 0.75rem",
                                                    borderRadius: "10px",
                                                    border: `1px solid ${isActive ? "#0D7A57" : "var(--ops-border)"}`,
                                                    backgroundColor: isActive
                                                        ? "rgba(13, 122, 87, 0.12)"
                                                        : "var(--ops-surface)",
                                                    color: isActive ? "var(--ops-text)" : "var(--ops-text-muted)",
                                                    fontSize: "0.7rem",
                                                    fontWeight: "700",
                                                    textAlign: "left",
                                                    cursor: "pointer",
                                                    display: "flex",
                                                    flexDirection: "column",
                                                    gap: "2px",
                                                    transition: "all 0.15s ease",
                                                }}
                                            >
                                                <span style={{ textTransform: "uppercase", letterSpacing: "0.03em", lineHeight: 1.2, display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                    {cat === 'TODAS' && <Sparkles size={12} style={{ color: '#FACC15' }} />}
                                                    {cat === 'TODAS' ? 'MOSTRAR TODAS' : cat}
                                                </span>
                                            </button>
                                        );
                                    });
                                })()}
                            </div>
                        )}
                    </div>

                    {/* Intelligent Search Bar */}
                    <div style={{ position: 'relative', marginBottom: '0.65rem' }}>
                        <input 
                            type="text"
                            placeholder={viewMode === 'client' ? "Buscar cliente o espacio..." : "Buscar producto..."}
                            value={searchTerm}
                            onChange={(e) => setSearchTerm(e.target.value)}
                            style={{
                                width: '100%', height: '40px', padding: '0 1rem 0 2.5rem', borderRadius: '12px', border: '1px solid var(--ops-border)',
                                backgroundColor: 'var(--ops-surface)', color: 'var(--ops-text)', fontSize: '0.9rem', outline: 'none', transition: 'all 0.2s',
                                boxSizing: 'border-box'
                            }}
                        />
                        <Search size={16} strokeWidth={2.5} style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', opacity: 0.5, color: 'var(--ops-text-muted)' }} />
                        {searchTerm && (
                            <button 
                                onClick={() => setSearchTerm('')}
                                style={{ position: 'absolute', right: '1rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: 'var(--ops-text-muted)', fontSize: '1.2rem', cursor: 'pointer', display: 'flex', alignItems: 'center' }}>
                                <X size={16} />
                            </button>
                        )}
                    </div>

                    {/* Sub-filter row (Espacio & Producto) */}
                    <div style={{ 
                        background: 'rgba(18, 29, 45, 0.6)',
                        backdropFilter: 'blur(12px)',
                        WebkitBackdropFilter: 'blur(12px)',
                        padding: '4px',
                        borderRadius: '12px',
                        display: 'grid',
                        gridTemplateColumns: '1fr 1fr',
                        border: '1px solid var(--ops-border)',
                        boxShadow: '0 4px 15px rgba(0, 0, 0, 0.15)',
                    }}>
                        <button
                            onClick={() => setViewMode('client')}
                            style={{
                                height: '32px',
                                boxSizing: 'border-box',
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: viewMode === 'client' ? '#0D7A57' : 'transparent',
                                color: viewMode === 'client' ? 'white' : 'var(--ops-text-muted)',
                                fontWeight: '900',
                                fontSize: '0.8rem',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.4rem',
                                transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                            }}
                        >
                            <User size={14} strokeWidth={2.5} /> Espacio
                        </button>
                        <button
                            onClick={() => setViewMode('product')}
                            style={{
                                height: '32px',
                                boxSizing: 'border-box',
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: viewMode === 'product' ? '#0D7A57' : 'transparent',
                                color: viewMode === 'product' ? 'white' : 'var(--ops-text-muted)',
                                fontWeight: '900',
                                fontSize: '0.8rem',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                gap: '0.4rem',
                                transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                            }}
                        >
                            <Layers size={14} strokeWidth={2.5} /> Producto
                        </button>
                    </div>
                </div>
            )}

            {/* MAIN CONTENT AREA */}
            <div style={{ padding: '0.5rem 1rem' }}>
                {loading ? (
                    <div style={{ textAlign: "center", padding: "4rem 2rem", animation: "pulse 2s infinite", display: "flex", flexDirection: "column", alignItems: "center", gap: "1rem" }}>
                        <RefreshCw size={36} style={{ color: "#0D7A57", animation: "spin 2s linear infinite" }} />
                        <p style={{ color: "var(--ops-text-muted)", fontWeight: "700", letterSpacing: "0.05em" }}>
                            BUSCANDO PEDIDOS...
                        </p>
                    </div>
                ) : (
                    <>
                        {/* VIEW 1: BY CLIENT (ESPACIO) */}
                        {viewMode === 'client' && (() => {
                    const hasAnyTasks = tasks.length > 0;
                    const filteredTasks = tasks
                        .filter(t => (showCompleted || t.status !== 'ready'))
                        .filter(t => !searchTerm || t.company_name?.toLowerCase().includes(searchTerm.toLowerCase()) || t.assigned_space?.toLowerCase().includes(searchTerm.toLowerCase()));
                    
                    if (filteredTasks.length === 0) {
                        return (
                            <div style={{
                                textAlign: 'center',
                                padding: '4rem 2rem',
                                backgroundColor: 'var(--ops-surface)',
                                border: '1px solid var(--ops-border)',
                                borderRadius: '16px',
                                color: 'var(--ops-text-muted)',
                                boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.3)',
                                marginTop: '1rem',
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center'
                            }}>
                                <CheckCircle size={48} strokeWidth={1.5} style={{ color: '#0D7A57', marginBottom: '1rem' }} />
                                <h3 style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--ops-text)', margin: '0 0 0.5rem 0' }}>
                                    {hasAnyTasks ? '¡Todo alistado!' : 'Sin pedidos'}
                                </h3>
                                <p style={{ fontSize: '0.85rem', margin: 0 }}>
                                    {hasAnyTasks 
                                        ? `Has completado todos los pedidos de la categoría ${selectedCategory === 'TODAS' ? 'TODAS LAS CATEGORÍAS' : selectedCategory?.toUpperCase()}.` 
                                        : `No hay pedidos para la categoría ${selectedCategory === 'TODAS' ? 'TODAS LAS CATEGORÍAS' : selectedCategory?.toUpperCase()} el día de hoy.`}
                                </p>
                            </div>
                        );
                    }

                    return (
                        <div style={{ display: 'grid', gap: '1rem' }}>
                            {filteredTasks.map(task => (
                            <div key={task.id} style={{
                                backgroundColor: 'var(--ops-surface)', borderRadius: '16px', overflow: 'hidden',
                                borderTop: '1px solid var(--ops-border)',
                                borderRight: '1px solid var(--ops-border)',
                                borderBottom: '1px solid var(--ops-border)',
                                borderLeft: `6px solid ${task.status === 'ready' ? '#0D7A57' : (task.status === 'partial' ? '#EAB308' : '#64748B')}`,
                                boxShadow: '0 4px 15px rgba(0, 0, 0, 0.2)',
                                opacity: task.status === 'ready' ? 0.6 : 1,
                                transition: 'all 0.2s ease-in-out'
                            }} className="client-card">
                                <div style={{ 
                                    padding: '1rem', borderBottom: '1px solid var(--ops-border)', display: 'flex', alignItems: 'center', gap: '1rem', 
                                    backgroundColor: task.hasAlert ? 'rgba(239, 68, 68, 0.05)' : 'rgba(255,255,255,0.01)',
                                }}>
                                    <div style={{ padding: '0.5rem', minWidth: '80px', height: '45px', backgroundColor: 'var(--ops-bg)', borderRadius: '12px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontWeight: '900', color: '#0D7A57', border: '1px solid var(--ops-border)' }}>
                                        <div style={{ fontSize: '0.6rem', opacity: 0.6, lineHeight: 1 }}>ESPACIO</div>
                                        <div style={{ fontSize: '1.4rem', lineHeight: 1 }}>{task.assigned_space}</div>
                                    </div>
                                    <div style={{ flex: 1 }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                    <div style={{ fontSize: '1rem', fontWeight: '800', color: 'var(--ops-text)' }}>{task.company_name?.toUpperCase() || 'CLIENTE SIN NOMBRE'}</div>
                                                    <SpecialClientBadge state={task.special_attention} darkMode />
                                                </div>
                                        {task.zone && <div style={{ fontSize: '0.7rem', color: 'var(--ops-text-muted)', fontWeight: 'bold' }}>RUTA: {task.zone.toUpperCase()}</div>}
                                    </div>
                                    <button 
                                        onClick={() => setShowCompleted(!showCompleted)}
                                        style={{ fontSize: '0.65rem', backgroundColor: 'var(--ops-border)', color: 'var(--ops-text-muted)', padding: '0.4rem 0.6rem', borderRadius: '8px', border: 'none', fontWeight: 'bold', cursor: 'pointer' }}>
                                        {showCompleted ? 'OCULTAR LISTOS' : 'VER LISTOS'}
                                    </button>
                                </div>
                                <div style={{ padding: '0.5rem 1rem' }}>
                                    {task.items.map(item => {
                                        const isDone = item.picked_quantity >= item.quantity;
                                        return (
                                            <div key={item.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '0.8rem 0', borderBottom: '1px solid var(--ops-border)' }}>
                                                <div onClick={() => openExceptionModal(item)} style={{ flex: 1, cursor: 'pointer' }}>
                                                    <div style={{ fontSize: '0.95rem', fontWeight: '700', color: isDone ? 'var(--ops-text-muted)' : 'var(--ops-text)', display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                                                        {item.product_name} 
                                                        {selectedCategory === 'TODAS' && item.category && (
                                                            <span style={{ fontSize: '0.65rem', color: '#38BDF8', backgroundColor: 'rgba(56, 189, 248, 0.12)', padding: '1px 6px', borderRadius: '4px', fontWeight: 'bold' }}>
                                                                {item.category.toUpperCase()}
                                                            </span>
                                                        )}
                                                        {item.quality_status === 'red' && <span style={{ color: '#EF4444', fontSize: '0.7rem', display: 'flex', alignItems: 'center', gap: '2px' }}><AlertCircle size={10} /> RECHAZADO</span>}
                                                        {item.quality_status === 'yellow' && <span style={{ color: '#EAB308', fontSize: '0.7rem', display: 'flex', alignItems: 'center', gap: '2px' }}><AlertTriangle size={10} /> VERIFICAR</span>}
                                                        {shortagesByProduct[item.product_id] && (
                                                            <span
                                                                title={`Declarado escaso en plaza: ${shortagesByProduct[item.product_id].reason}`}
                                                                style={{ fontSize: '0.68rem', color: '#FCA5A5', backgroundColor: 'rgba(239, 68, 68, 0.16)', border: '1px solid rgba(239, 68, 68, 0.45)', padding: '1px 6px', borderRadius: '4px', fontWeight: 900, display: 'inline-flex', alignItems: 'center', gap: '3px' }}
                                                            >
                                                                <AlertTriangle size={10} /> ESCASO EN PLAZA
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div style={{ fontSize: '0.8rem', color: item.quality_status === 'red' ? '#EF4444' : (isDone ? '#0D7A57' : '#EAB308'), fontWeight: '800', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                        <span>{item.quality_status === 'red' ? `RECHAZADO: ${item.quality_notes}` : (isDone ? 'COMPLETO' : `${item.quantity} ${item.unit}`)}</span>
                                                        {item.picked_quantity > 0 && !isDone && item.quality_status !== 'red' && <span>(Llevas: {item.picked_quantity})</span>}
                                                        {!isDone && (
                                                            <span style={{ 
                                                                fontSize: '0.75rem', 
                                                                color: (item.available_stock || 0) === 0 ? '#EF4444' : 'var(--ops-text-muted)',
                                                                backgroundColor: (item.available_stock || 0) === 0 ? 'rgba(239, 68, 68, 0.1)' : 'var(--ops-border)',
                                                                padding: '2px 6px',
                                                                borderRadius: '4px',
                                                                fontWeight: 'bold',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '3px'
                                                            }}>
                                                                Stock: {(item.available_stock || 0).toLocaleString('es-CO')} {item.unit}
                                                                {(item.available_stock || 0) === 0 && <AlertCircle size={10} />}
                                                            </span>
                                                        )}
                                                        {item.family_stock_badge && (
                                                            <span style={{
                                                                fontSize: '0.68rem',
                                                                color: '#D97706',
                                                                backgroundColor: 'rgba(245, 158, 11, 0.14)',
                                                                border: '1px solid rgba(245, 158, 11, 0.35)',
                                                                padding: '2px 6px',
                                                                borderRadius: '4px',
                                                                fontWeight: '800'
                                                            }}>
                                                                {item.family_stock_badge}
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                                {!isDone ? (() => {
                                                    const isInsufficient = (item.available_stock || 0) < item.quantity;
                                                    if (isInsufficient) {
                                                        return (
                                                            <button 
                                                                onClick={(e) => { e.stopPropagation(); openExceptionModal(item); }} 
                                                                style={{ 
                                                                    backgroundColor: '#1E293B', 
                                                                    color: 'var(--ops-text-muted)', 
                                                                    border: '1px solid var(--ops-border)', 
                                                                    padding: '0.5rem 1rem', 
                                                                    borderRadius: '10px', 
                                                                    fontWeight: '900', 
                                                                    fontSize: '0.75rem', 
                                                                    cursor: 'pointer' 
                                                                }}
                                                            >
                                                                {(item.available_stock || 0) === 0 ? 'SIN STOCK' : 'AJUSTAR'}
                                                            </button>
                                                        );
                                                    }
                                                    return (
                                                        <button onClick={(e) => { e.stopPropagation(); quickComplete(item); }} style={{ backgroundColor: '#0D7A57', color: 'white', border: 'none', padding: '0.5rem 1.2rem', borderRadius: '10px', fontWeight: '900', fontSize: '0.8rem', cursor: 'pointer' }}>
                                                            LISTO
                                                        </button>
                                                    );
                                                })() : <div onClick={() => openExceptionModal(item)} style={{ cursor: 'pointer', display: 'flex', alignItems: 'center' }}><CheckCircle size={20} className="text-emerald-500" /></div>}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                            ))}
                        </div>
                    );
                })()}

                {/* VIEW 2: BY PRODUCT (PRODUCTO) */}
                {viewMode === 'product' && (() => {
                    const hasAnyGroups = productGroups.length > 0;
                    const filteredProductGroups = productGroups
                        .filter(g => !searchTerm || g.name?.toLowerCase().includes(searchTerm.toLowerCase()));
                    
                    if (filteredProductGroups.length === 0) {
                        return (
                            <div style={{
                                textAlign: 'center',
                                padding: '4rem 2rem',
                                backgroundColor: 'var(--ops-surface)',
                                border: '1px solid var(--ops-border)',
                                borderRadius: '16px',
                                color: 'var(--ops-text-muted)',
                                boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.3)',
                                marginTop: '1rem',
                                display: 'flex',
                                flexDirection: 'column',
                                alignItems: 'center'
                            }}>
                                <CheckCircle size={48} strokeWidth={1.5} style={{ color: '#0D7A57', marginBottom: '1rem' }} />
                                <h3 style={{ fontSize: '1.2rem', fontWeight: '800', color: 'var(--ops-text)', margin: '0 0 0.5rem 0' }}>
                                    {hasAnyGroups ? '¡Todo alistado!' : 'Sin pedidos'}
                                </h3>
                                <p style={{ fontSize: '0.85rem', margin: 0 }}>
                                    {hasAnyGroups 
                                        ? `Has completado todos los pedidos de la categoría ${selectedCategory === 'TODAS' ? 'TODAS LAS CATEGORÍAS' : selectedCategory?.toUpperCase()}.` 
                                        : `No hay pedidos para la categoría ${selectedCategory === 'TODAS' ? 'TODAS LAS CATEGORÍAS' : selectedCategory?.toUpperCase()} el día de hoy.`}
                                </p>
                            </div>
                        );
                    }

                    return (
                        <div style={{ display: 'grid', gap: '1.5rem' }}>
                            {filteredProductGroups.map(group => (
                            <div key={group.name} style={{ backgroundColor: 'var(--ops-surface)', borderRadius: '16px', overflow: 'hidden', border: '1px solid var(--ops-border)', boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.3)' }}>
                                <div style={{ padding: '1.2rem', backgroundColor: '#0D7A57', color: 'white', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                            <h2 style={{ fontSize: '1.2rem', fontWeight: '900', margin: 0 }}>{group.name.toUpperCase()}</h2>
                                            {group.clients?.some((c: any) => shortagesByProduct[c.product_id]) && (
                                                <span style={{ fontSize: '0.72rem', color: '#FEE2E2', backgroundColor: 'rgba(185, 28, 28, 0.85)', border: '1px solid rgba(254, 202, 202, 0.5)', padding: '2px 8px', borderRadius: '6px', fontWeight: 900, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    <AlertTriangle size={12} /> ESCASO EN PLAZA
                                                </span>
                                            )}
                                        </div>
                                        <p style={{ margin: 0, fontSize: '0.75rem', fontWeight: 'bold', opacity: 0.8 }}>REPARTIR A {group.clients.filter((c:any) => !c.isDone).length} RECINTOS</p>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <span style={{
                                            fontSize: '0.8rem',
                                            backgroundColor: (group.available_stock || 0) === 0 ? '#EF4444' : 'var(--ops-surface)',
                                            color: 'white',
                                            padding: '4px 10px',
                                            borderRadius: '8px',
                                            fontWeight: 'bold',
                                            border: '1px solid rgba(255,255,255,0.1)'
                                        }}>
                                            Stock: {(group.available_stock || 0).toLocaleString('es-CO')} {group.unit}
                                        </span>
                                        {group.family_stock_badge && (
                                            <span style={{
                                                fontSize: '0.75rem',
                                                backgroundColor: '#FEF3C7',
                                                color: '#92400E',
                                                padding: '4px 9px',
                                                borderRadius: '8px',
                                                fontWeight: '900',
                                                border: '1px solid #F59E0B'
                                            }}>
                                                {group.family_stock_badge}
                                            </span>
                                        )}
                                        {selectedCategory === 'TODAS' && group.category && (
                                            <span style={{ fontSize: '0.7rem', color: 'white', backgroundColor: 'rgba(255, 255, 255, 0.15)', padding: '4px 10px', borderRadius: '20px', fontWeight: 'bold', textTransform: 'uppercase', border: '1px solid rgba(255,255,255,0.2)', whiteSpace: 'nowrap' }}>
                                                {group.category}
                                            </span>
                                        )}
                                    </div>
                                </div>
                                <div style={{ padding: '1rem' }}>
                                    {group.clients.map((target: any) => (
                                        <div 
                                            key={target.id} 
                                            onClick={() => openExceptionModal({ ...target, product_name: group.name, unit: group.unit })}
                                            style={{ 
                                                display: 'flex', alignItems: 'center', gap: '1rem', padding: '1rem 0.5rem', 
                                                borderRadius: '16px',
                                                borderBottom: '1px solid var(--ops-border)', 
                                                opacity: (target.isDone && !target.quality_status) ? 0.4 : 1,
                                                backgroundColor: target.quality_status === 'red' ? 'rgba(239, 68, 68, 0.15)' : (target.quality_status === 'yellow' ? 'rgba(234, 179, 8, 0.15)' : 'transparent'),
                                                border: target.quality_status === 'red' ? '2px solid rgba(239, 68, 68, 0.5)' : (target.quality_status === 'yellow' ? '2px solid rgba(234, 179, 8, 0.5)' : '1px solid transparent'),
                                                marginBottom: '5px',
                                                transition: 'all 0.2s'
                                            }}
                                        >
                                            <div style={{ padding: '0.3rem', minWidth: '60px', height: '40px', backgroundColor: 'var(--ops-bg)', borderRadius: '10px', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', fontWeight: '900', color: target.quality_status === 'red' ? '#EF4444' : '#0D7A57', border: '1px solid var(--ops-border)' }}>
                                                <div style={{ fontSize: '0.5rem', opacity: 0.6, lineHeight: 1 }}>ESP</div>
                                                <div style={{ fontSize: '1.1rem', lineHeight: 1 }}>{target.space}</div>
                                            </div>
                                            <div style={{ flex: 1 }}>
                                                <div style={{ fontSize: '0.9rem', fontWeight: 'bold', color: 'var(--ops-text)', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                                    {target.company_name}
                                                    {target.quality_status === 'red' && <span style={{ color: '#EF4444', fontSize: '0.6rem', display: 'flex', alignItems: 'center', gap: '2px' }}><AlertCircle size={10} /> RECHAZO</span>}
                                                    {target.quality_status === 'yellow' && <span style={{ color: '#EAB308', fontSize: '0.6rem', display: 'flex', alignItems: 'center', gap: '2px' }}><AlertTriangle size={10} /> VERIF</span>}
                                                </div>
                                                <div style={{ fontSize: '0.85rem', fontWeight: '900', color: target.quality_status === 'red' ? '#EF4444' : (target.isDone ? '#0D7A57' : '#EAB308') }}>
                                                    {target.quality_status === 'red' ? `RECHAZADO: ${target.quality_notes}` : `${target.quantity} ${group.unit}`}
                                                    {target.picked_quantity > 0 && !target.isDone && target.quality_status !== 'red' && ` (Llevas: ${target.picked_quantity})`}
                                                </div>
                                            </div>
                                            {!target.isDone ? (() => {
                                                if (target.quality_status === 'red') {
                                                    return (
                                                        <button 
                                                            onClick={(e) => { e.stopPropagation(); quickComplete({ ...target, product_name: group.name, unit: group.unit }); }}
                                                            style={{ backgroundColor: '#EF4444', color: 'white', border: 'none', padding: '0.5rem 1rem', borderRadius: '8px', fontWeight: '800', cursor: 'pointer' }}
                                                        >
                                                            RE-ALISTAR
                                                        </button>
                                                    );
                                                }
                                                const isInsufficient = (target.available_stock || 0) < target.quantity;
                                                if (isInsufficient) {
                                                    return (
                                                        <button 
                                                            onClick={(e) => { e.stopPropagation(); openExceptionModal({ ...target, product_name: group.name, unit: group.unit }); }} 
                                                            style={{ 
                                                                backgroundColor: '#1E293B', 
                                                                color: 'var(--ops-text-muted)', 
                                                                border: '1px solid var(--ops-border)', 
                                                                padding: '0.5rem 1rem', 
                                                                borderRadius: '8px', 
                                                                fontWeight: '800', 
                                                                fontSize: '0.75rem', 
                                                                cursor: 'pointer' 
                                                            }}
                                                        >
                                                            {(target.available_stock || 0) === 0 ? 'SIN STOCK' : 'AJUSTAR'}
                                                        </button>
                                                    );
                                                }
                                                return (
                                                    <button 
                                                        onClick={(e) => { e.stopPropagation(); quickComplete({ ...target, product_name: group.name, unit: group.unit }); }}
                                                        style={{ backgroundColor: '#0D7A57', color: 'white', border: 'none', padding: '0.5rem 1rem', borderRadius: '8px', fontWeight: '800', cursor: 'pointer' }}>
                                                        LISTO
                                                    </button>
                                                );
                                            })() : (
                                                <div style={{ display: 'flex', alignItems: 'center' }}><CheckCircle size={20} className="text-emerald-500" /></div>
                                            )}
                                        </div>
                                    ))}
                                </div>
                            </div>
                            ))}
                        </div>
                    );
                })()}
                    </>
                )}
            </div>

            {/* VALIDATION MODAL (MOBILE BOTTOM SHEET LAYOUT) */}
            {exceptionItem && (
                <div style={{
                    position: 'fixed',
                    inset: 0,
                    backgroundColor: 'rgba(10, 17, 28, 0.85)',
                    backdropFilter: 'blur(8px)',
                    zIndex: 1000,
                    display: 'flex',
                    alignItems: 'flex-end',
                    justifyContent: 'center',
                }}>
                    <div style={{ 
                        backgroundColor: 'var(--ops-surface)',
                        width: '100%',
                        maxWidth: '500px',
                        borderTopLeftRadius: '24px',
                        borderTopRightRadius: '24px',
                        borderBottomLeftRadius: '0px',
                        borderBottomRightRadius: '0px',
                        padding: '2rem 1.5rem',
                        position: 'relative',
                        boxShadow: '0 -10px 25px rgba(0, 0, 0, 0.5)',
                        color: 'white',
                        maxHeight: '90vh',
                        overflowY: 'auto',
                        border: '1px solid var(--ops-border)',
                        borderBottom: 'none'
                    }}>
                        {/* Close Button */}
                        <button onClick={handleCloseExceptionModal} style={{ position: 'absolute', top: '1rem', right: '1rem', background: 'var(--ops-bg)', border: '1px solid var(--ops-border)', width: '36px', height: '36px', borderRadius: '50%', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ops-text-muted)' }}>
                            <X size={18} />
                        </button>

                        <h2 style={{ fontSize: '1.5rem', fontWeight: '900', color: 'white', margin: '0 0 0.5rem 0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <Scale size={20} strokeWidth={2.5} className="text-slate-400" />
                            Validar Alistamiento
                        </h2>
                        <button onClick={() => setExceptionQty('0')} style={{ background: 'none', border: 'none', color: '#EF4444', fontWeight: 'bold', fontSize: '0.85rem', padding: 0, marginBottom: '1.5rem', cursor: 'pointer', textDecoration: 'underline' }}>¿Reportar Faltante Total?</button>

                        {/* Product Info Chips */}
                        <div style={{ display: 'flex', gap: '10px', marginBottom: '1.5rem' }}>
                            <div style={{ backgroundColor: 'var(--ops-bg)', border: '1px solid var(--ops-border)', padding: '0.8rem 1rem', borderRadius: '16px', flex: 1 }}>
                                <div style={{ fontSize: '0.65rem', color: 'var(--ops-text-muted)', fontWeight: 'bold', marginBottom: '4px' }}>PRODUCTO</div>
                                <div style={{ fontSize: '0.95rem', fontWeight: '800', color: 'white' }}>{exceptionItem.product_name}</div>
                            </div>
                            <div style={{ backgroundColor: 'var(--ops-bg)', border: '1px dashed rgba(13, 122, 87, 0.4)', padding: '0.8rem 1rem', borderRadius: '16px', minWidth: '80px', textAlign: 'center' }}>
                                <div style={{ fontSize: '0.65rem', color: '#0D7A57', fontWeight: 'bold', marginBottom: '4px' }}>A ALISTAR</div>
                                <div style={{ fontSize: '1rem', fontWeight: '900', color: 'white' }}>{exceptionItem.quantity} <span style={{ fontSize: '0.7rem', color: 'var(--ops-text-muted)' }}>{exceptionItem.unit}</span></div>
                            </div>
                            <div style={{ 
                                backgroundColor: 'var(--ops-bg)', 
                                border: `1px solid ${(exceptionItem.available_stock || 0) === 0 ? '#EF4444' : 'var(--ops-border)'}`, 
                                padding: '0.8rem 1rem', 
                                borderRadius: '16px', 
                                minWidth: '80px', 
                                textAlign: 'center' 
                            }}>
                                <div style={{ fontSize: '0.65rem', color: (exceptionItem.available_stock || 0) === 0 ? '#EF4444' : 'var(--ops-text-muted)', fontWeight: 'bold', marginBottom: '4px' }}>STOCK DISP.</div>
                                <div style={{ fontSize: '1rem', fontWeight: '900', color: (exceptionItem.available_stock || 0) === 0 ? '#EF4444' : 'white' }}>{exceptionItem.available_stock || 0} <span style={{ fontSize: '0.7rem', color: 'var(--ops-text-muted)' }}>{exceptionItem.unit}</span></div>
                            </div>
                        </div>

                        {!isQuantityValidated ? (() => {
                            const qtyNum = parseFloat(exceptionQty);
                            const isQtyInvalid = isNaN(qtyNum) || qtyNum < 0;
                            return (
                                /* PHASE 1: QUANTITY VALIDATION - Mobile stacked layout */
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                                    <div style={{ 
                                        backgroundColor: 'rgba(13, 122, 87, 0.1)',
                                        color: 'white',
                                        padding: '1.5rem 1rem',
                                        borderRadius: '16px', 
                                        border: '1px solid #0D7A57',
                                        textAlign: 'center'
                                    }}>
                                        <div style={{ fontSize: '0.8rem', fontWeight: '900', color: '#0D7A57', marginBottom: '6px' }}>
                                            CANTIDAD ALISTADA ({exceptionQty || '0'} / {exceptionItem.quantity} {exceptionItem.unit})
                                        </div>
                                        <input 
                                            type="number"
                                            value={exceptionQty}
                                            onChange={(e) => setExceptionQty(e.target.value)}
                                            placeholder="0"
                                            autoFocus
                                            step="any"
                                            style={{ 
                                                background: 'none', border: 'none', width: '100%', textAlign: 'center', 
                                                fontSize: '2.4rem', fontWeight: '900', color: 'white', outline: 'none' 
                                            }}
                                        />
                                    </div>
                                    
                                    <button 
                                        onClick={handleValidateQuantity}
                                        disabled={!exceptionQty || isQtyInvalid}
                                        style={{ 
                                            width: '100%', 
                                            backgroundColor: isQtyInvalid ? '#475569' : ((qtyNum < exceptionItem.quantity) ? '#F59E0B' : '#0D7A57'), 
                                            color: 'white',
                                            padding: '1.1rem', 
                                            borderRadius: '16px',
                                            border: 'none',
                                            fontWeight: '900',
                                            fontSize: '1.1rem',
                                            cursor: isQtyInvalid ? 'not-allowed' : 'pointer',
                                            opacity: (!exceptionQty || isQtyInvalid) ? 0.5 : 1,
                                            transition: 'all 0.2s',
                                            boxShadow: '0 4px 12px rgba(0, 0, 0, 0.1)'
                                        }}
                                    >
                                        {isQtyInvalid ? 'Cantidad Excede Stock' : ((qtyNum < exceptionItem.quantity) ? 'Confirmar Parcial' : 'Validar Cantidad')}
                                    </button>

                                    {isQtyInvalid && (
                                        <div style={{ 
                                            padding: '1rem', borderRadius: '16px', backgroundColor: 'rgba(239,68,68,0.1)', 
                                            color: '#EF4444', fontWeight: 'bold', fontSize: '0.85rem',
                                            border: '1px solid rgba(239,68,68,0.3)', textAlign: 'center'
                                        }}>
                                            La cantidad supera el stock disponible en inventario ({exceptionItem.available_stock || 0} {exceptionItem.unit}).
                                        </div>
                                    )}

                                    {!isQtyInvalid && qtyNum < exceptionItem.quantity && (
                                        <div style={{ 
                                            padding: '1rem', borderRadius: '16px', backgroundColor: 'rgba(234,179,8,0.1)', 
                                            color: '#FBBF24', fontWeight: 'bold', fontSize: '0.85rem',
                                            border: '1px solid rgba(234,179,8,0.3)', textAlign: 'center'
                                        }}>
                                            Estás registrando una entrega parcial.
                                        </div>
                                    )}
                                </div>
                            );
                        })() : (
                            /* PHASE 2: QUALITY VALIDATION */
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                                <div style={{ 
                                    backgroundColor: 'rgba(13, 122, 87, 0.15)', color: 'white', padding: '0.8rem', borderRadius: '16px', 
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '10px', fontWeight: '900', 
                                    fontSize: '0.9rem', border: '1px solid #0D7A57'
                                }}>
                                    <CheckCircle size={18} className="text-emerald-500" /> Cantidad Correcta ({exceptionQty} {exceptionItem.unit})
                                </div>

                                <h3 style={{ textAlign: 'center', fontSize: '1rem', color: 'var(--ops-text-muted)', margin: '0.5rem 0' }}>Validar Calidad</h3>
                                
                                <div style={{ display: 'flex', justifyContent: 'center', gap: '20px', marginBottom: '1rem' }}>
                                    <button 
                                        onClick={() => setExceptionQuality('green')}
                                        style={{ 
                                            width: '64px', height: '64px', borderRadius: '50%', 
                                            backgroundColor: exceptionQuality === 'green' ? '#0D7A57' : 'var(--ops-bg)',
                                            color: exceptionQuality === 'green' ? 'white' : '#64748B',
                                            fontSize: '1.4rem', cursor: 'pointer', transition: 'all 0.2s',
                                            border: '1px solid var(--ops-border)',
                                            boxShadow: exceptionQuality === 'green' ? '0 10px 15px -3px rgba(13, 122, 87, 0.4)' : 'none',
                                            transform: exceptionQuality === 'green' ? 'scale(1.1)' : 'scale(1)',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center'
                                        }}
                                    >
                                        <Check size={28} strokeWidth={3} />
                                    </button>
                                    <button 
                                        onClick={() => setExceptionQuality('yellow')}
                                        style={{ 
                                            width: '64px', height: '64px', borderRadius: '50%', 
                                            backgroundColor: exceptionQuality === 'yellow' ? '#EAB308' : 'var(--ops-bg)',
                                            color: exceptionQuality === 'yellow' ? 'black' : '#64748B',
                                            fontSize: '1.4rem', cursor: 'pointer', transition: 'all 0.2s',
                                            border: '1px solid var(--ops-border)',
                                            boxShadow: exceptionQuality === 'yellow' ? '0 10px 15px -3px rgba(234, 179, 8, 0.4)' : 'none',
                                            transform: exceptionQuality === 'yellow' ? 'scale(1.1)' : 'scale(1)',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center'
                                        }}
                                    >
                                        <AlertTriangle size={26} strokeWidth={2.5} />
                                    </button>
                                    <button 
                                        onClick={() => setExceptionQuality('red')}
                                        style={{ 
                                            width: '64px', height: '64px', borderRadius: '50%', 
                                            backgroundColor: exceptionQuality === 'red' ? '#EF4444' : 'var(--ops-bg)',
                                            color: exceptionQuality === 'red' ? 'white' : '#64748B',
                                            fontSize: '1.4rem', cursor: 'pointer', transition: 'all 0.2s',
                                            border: '1px solid var(--ops-border)',
                                            boxShadow: exceptionQuality === 'red' ? '0 10px 15px -3px rgba(239, 68, 68, 0.4)' : 'none',
                                            transform: exceptionQuality === 'red' ? 'scale(1.1)' : 'scale(1)',
                                            display: 'flex', alignItems: 'center', justifyContent: 'center'
                                        }}
                                    >
                                        <XCircle size={28} strokeWidth={2.5} />
                                    </button>
                                </div>

                                {/* Rejection Reasons Chips */}
                                {exceptionQuality && exceptionQuality !== 'green' && (
                                    <div style={{ marginBottom: '1rem' }}>
                                        <h4 style={{ fontSize: '0.75rem', fontWeight: '800', color: 'var(--ops-text-muted)', marginBottom: '0.6rem', textAlign: 'center' }}>¿CUÁL ES EL MOTIVO?</h4>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', justifyContent: 'center' }}>
                                            {REJECTION_REASONS.map(reason => (
                                                <button
                                                    key={reason}
                                                    onClick={() => setExceptionReason(reason)}
                                                    style={{
                                                        padding: '0.5rem 0.8rem', borderRadius: '12px',
                                                        backgroundColor: exceptionReason === reason ? 'white' : 'var(--ops-bg)',
                                                        color: exceptionReason === reason ? 'black' : 'var(--ops-text-muted)',
                                                        fontSize: '0.7rem', fontWeight: '700', cursor: 'pointer',
                                                        transition: 'all 0.2s',
                                                        border: exceptionReason === reason ? '2px solid white' : '2px solid var(--ops-border)'
                                                    }}
                                                >
                                                    {reason}
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                <button 
                                    onClick={handleExceptionSave}
                                    disabled={!exceptionQuality || (exceptionQuality !== 'green' && !exceptionReason) || isSaving}
                                    style={{ 
                                        width: '100%', padding: '1.2rem', borderRadius: '16px', 
                                        color: 'white', border: 'none', 
                                        fontWeight: '900', fontSize: '1.1rem', cursor: 'pointer',
                                        background: (exceptionQuality === 'green' || (exceptionQuality && exceptionReason)) ? '#0D7A57' : '#475569',
                                        transition: 'all 0.2s',
                                        opacity: isSaving ? 0.7 : 1
                                    }}
                                >
                                    {isSaving ? 'GUARDANDO...' : 'FINALIZAR PICKING'}
                                </button>
                            </div>
                        )}
                    </div>
                </div>
            )}

            <style jsx>{`
                @keyframes slideDown {
                    from { opacity: 0; transform: translateY(-6px); }
                    to { opacity: 1; transform: translateY(0); }
                }
                @keyframes spin {
                    from { transform: rotate(0deg); }
                    to { transform: rotate(360deg); }
                }
                @keyframes pulse {
                    0% { opacity: 1; transform: scale(1); }
                    50% { opacity: 0.6; transform: scale(0.98); }
                    100% { opacity: 1; transform: scale(1); }
                }
                .client-card:hover {
                    border-color: rgba(13, 122, 87, 0.4) !important;
                    transform: translateY(-2px);
                }
            `}</style>
            <RedBoxDrawerButton stage="alistar" quarantineDefault floating />
        </div>
    );
}
