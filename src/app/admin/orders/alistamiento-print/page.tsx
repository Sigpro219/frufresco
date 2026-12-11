'use client';

import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { getFriendlyOrderId, formatStructuredSpecification, getCoherentDualUnitMeta } from '@/lib/orderUtils';
import { formatSpaceLabel, getOrderSpaceDisplayLabel, ensureUniversalStagingSpaces, triggerStagingSpaceRebalance } from '@/lib/stagingSpaceAllocator';
import { Printer, ArrowLeft, Filter, Layers, CheckSquare, Download, Columns } from 'lucide-react';
import GoldenPrintStyles from '@/components/print/GoldenPrintStyles';
import { printViaNewWindow, PrintDocumentSwitcher, getBogotaDate, DirectPdfSaveButton } from '@/components/print';
import { addBogotaDays, getBogotaDateString } from '@/lib/dateUtils';
import { compareFamilyProducts } from '@/lib/productHierarchyUtils';
import { buildSpecialAttentionByProfileMap, SpecialAttentionState } from '@/lib/specialClientAttention';
import SpecialClientBadge from '@/components/SpecialClientBadge';
import { resolveInitialInventory, type InventorySourceKind } from '@/lib/inventory/resolveInitialInventory';
import {
    getFamilyRootId,
    resolveFamilyStockSummary,
    normalizeFamilyBaseUnit,
    type FamilyCatalogProduct
} from '@/lib/inventory/familyStockResolver';

interface OrderItem {
    id: string;
    order_id: string;
    product_id: string;
    quantity: number;
    unit?: string;
    nickname?: string;
    variant_label?: string;
    selected_options?: Record<string, any> | null;
    product?: {
        id: string;
        name: string;
        sku?: string;
        accounting_id?: number | string | null;
        unit_of_measure?: string;
        buying_team?: string | null;
        category?: string | null;
        weight_kg?: number | null;
        parent_id?: string | null;
    };
}

interface OrderInfo {
    id: string;
    profile_id?: string;
    sequence_id?: number;
    delivery_date: string;
    delivery_slot?: string;
    shipping_address?: string;
    warehouse_spaces?: number[];
    client_name: string;
    branch_name: string;
    client_type: 'I' | 'H';
    order_num: string;
    space_label: string;
    first_space: number;
    special_attention?: SpecialAttentionState | null;
}

interface ProductInCell {
    id: string;
    name: string;
    familyKey: string;
    parentId?: string | null;
    accountingId?: number | string | null;
    unit: string;
    displayName: string;
    totalKg: number;
    inventoryKg: number | null;
    orderDemand: Record<string, { kgQuantity: number; displayQty: string; unit: string; note?: string; pickingNote?: string }>;
}

const KNOWN_CELLS = [
    '1. ALISTA SECO PAPAS',
    '2. ALISTA SECO PLATANOS',
    '3. ALISTA SECO TOMATE',
    '5. HIERBAS Y VEGETALES',
    '6. FRUTAS Y OTROS',
    '7. FRESAS Y MORA',
    '8. AGUACATES',
    '10. PROCESADOS',
    '11. LACTEOS CARNES FRIAS',
    '12. HORTALIZAS SELECCIONADAS',
    '14. FRUTA BAJA DEMANDA',
    '15. LECHUGA BATAVIA'
];

/**
 * Normaliza cualquier cantidad y unidad respetando la Unidad Maestra de Compra/Catálogo:
 * - Si el SKU se compra por 'Unidad' (o CJ/DOC) -> Fila 1 muestra 'UN' (o CJ/DOC).
 * - Si el SKU se compra por 'Kg' -> Fila 1 SIEMPRE muestra 'KG'.
 *   Calcula la masa neta en kg a partir de:
 *   1) Opciones estructuradas dual-unit (_original_qty * _unit_weight_gr)
 *   2) Presentación física en texto (ej. "Unidad 7000 gr", "Unidad 10000 gr", "Unidad 2000 gr")
 *   3) Peso nominal del producto (weight_kg)
 *   4) Libras (1 lb = 0.5 kg) o paquetes en gramos.
 */
function normalizeToKg(
    quantity: number, 
    rawUnit?: string, 
    productUom?: string,
    selectedOptions?: Record<string, any> | null,
    variantLabel?: string | null,
    productWeightKg?: number | null
): { kgQty: number; displayQty: string; unitStr: string; subNote?: string } {
    const cleanUom = (productUom || '').trim().toLowerCase();
    const cleanRaw = (rawUnit || '').trim().toLowerCase();
    const opts = selectedOptions || {};
    const presText = (opts['Presentación'] || opts['Presentacion'] || variantLabel || rawUnit || '') as string;

    // 1. REGLA MAESTRA: Si el producto en catálogo se comercializa/compra por 'Unidad', 'Caja' o 'Docena'
    const isMasterUnidad = cleanUom === 'unidad' || cleanUom === 'un' || cleanUom === 'und';
    const isMasterCaja = cleanUom.includes('caja') || cleanRaw.includes('caja');
    const isMasterDocena = cleanUom.includes('docena') || cleanRaw.includes('docena');

    if (isMasterUnidad) {
        return {
            kgQty: quantity,
            displayQty: quantity % 1 === 0 ? quantity.toString() : Number(quantity.toFixed(2)).toLocaleString('es-CO'),
            unitStr: 'UN'
        };
    }
    if (isMasterCaja) {
        return {
            kgQty: quantity,
            displayQty: quantity % 1 === 0 ? quantity.toString() : Number(quantity.toFixed(2)).toLocaleString('es-CO'),
            unitStr: 'CJ'
        };
    }
    if (isMasterDocena) {
        return {
            kgQty: quantity,
            displayQty: quantity % 1 === 0 ? quantity.toString() : Number(quantity.toFixed(2)).toLocaleString('es-CO'),
            unitStr: 'DOC'
        };
    }

    // 2. PRODUCTO CON UNIDAD DE COMPRA 'KG' (Frutas, verduras, carnes, granel):
    // La Fila 1 DEBE SER obligatoriamente 'KG'.
    let effectiveKg = quantity;

    // A. Detectar metadatos canónicos de doble unidad (Dual-Unit Engine) con compuerta de coherencia
    const dualMeta = getCoherentDualUnitMeta(quantity, rawUnit, opts);

    if (dualMeta.hasMeta) {
        if (dualMeta.coherent) {
            const calculatedKg = dualMeta.origQty * dualMeta.factor;
            effectiveKg = calculatedKg > 0 ? calculatedKg : quantity;
        } else {
            effectiveKg = quantity;
        }
    } else {
        // B. Detectar especificación de peso en texto de presentación (ej. "Unidad 7000 gr", "und de 160 gr")
        // SDD v1.9.259: Si rawUnit ya es 'kg'/'kilo', quantity ya viene convertido a kilos en BD (ej. 3.68 kg para 23 und de 160 gr) y NO debe multiplicarse de nuevo.
        const isRawAlreadyKg = /^(kg|kilo|kilos|kilogramo|kilogramos)$/i.test(cleanRaw);
        const cleanPresText = typeof presText === 'string' ? presText.replace(/\bplu\s*[:#\-]?\s*\d+\b/gi, ' ') : '';
        const matchGr = cleanPresText ? cleanPresText.match(/\b(?:Unidad(?:es)?|Und|U|Bandeja(?:s)?)\b\s*(?:de\s*)?(\d+(?:[.,]\d+)?)\s*(?:gr|g|gramos)\b/i) : null;
        const matchKg = !matchGr && cleanPresText ? cleanPresText.match(/\b(?:Unidad(?:es)?|Und|U)\b\s*(?:de\s*)?(\d+(?:[.,]\d+)?)\s*(?:kg|kilos)\b/i) : null;

        if (matchGr) {
            const gr = parseFloat(matchGr[1].replace(',', '.'));
            const kgPerUnit = gr / 1000;
            if (!isRawAlreadyKg && (cleanRaw.includes('unidad') || cleanRaw.includes('und') || /unidad|und/i.test(presText))) {
                effectiveKg = quantity * kgPerUnit;
            }
        } else if (matchKg) {
            const kgPerUnit = parseFloat(matchKg[1].replace(',', '.'));
            if (!isRawAlreadyKg && (cleanRaw.includes('unidad') || cleanRaw.includes('und') || /unidad|und/i.test(presText))) {
                effectiveKg = quantity * kgPerUnit;
            }
        } else if (!isRawAlreadyKg && (cleanRaw.includes('unidad') || cleanRaw.includes('und')) && productWeightKg && productWeightKg > 0 && productWeightKg !== 1) {
            // Fruto entero sin presentación explícita pero con peso estándar en catálogo (ej. Piña golden 2 kg, Tomate 0.2 kg)
            effectiveKg = quantity * productWeightKg;
        } else if (cleanRaw.includes('libra') || cleanRaw === 'lb' || cleanRaw === 'lbs') {
            effectiveKg = quantity * 0.5;
        } else if (/^1000\s*(g|gr|gramos)$/i.test(cleanRaw)) {
            effectiveKg = quantity;
        } else if (/500\s*(g|gr|gramos)/i.test(cleanRaw) || cleanUom.includes('paquete 500')) {
            effectiveKg = quantity * 0.5;
        } else if (/250\s*(g|gr|gramos)/i.test(cleanRaw) || cleanUom.includes('paquete 250')) {
            effectiveKg = quantity * 0.25;
        } else if (/^(\d+)\s*(g|gr|gramos)$/i.test(cleanRaw)) {
            const match = cleanRaw.match(/^(\d+)\s*(g|gr|gramos)$/i);
            const grams = parseFloat(match![1]);
            effectiveKg = (quantity * grams) / 1000;
        }
    }

    const disp = effectiveKg % 1 === 0 
        ? effectiveKg.toString() 
        : Number(effectiveKg.toFixed(2)).toLocaleString('es-CO');

    return {
        kgQty: effectiveKg,
        displayQty: disp,
        unitStr: 'KG'
    };
}

/**
 * Filtro Poka-Yoke de Notas:
 * Elimina basura de importación técnica de empaques (ej: "1000 gr 1000 gr", "kg kg", "50 und 50 und")
 * y suprime el "efecto espejo" (repetir el nombre del producto en la nota de su propia columna).
 * Conserva únicamente especificaciones operativas/culinarias reales (maduro, biche, pintón, tajadas, etc.)
 */
function filterMeaningfulNote(rawNote?: string, productName?: string): string {
    if (!rawNote) return '';
    const trimmed = rawNote.trim();

    // 1. Eliminar cadenas técnicas de empaque repetidas
    if (/^(\d+\s*(g|gr|kg|und|lb)\s*)+$/i.test(trimmed)) return '';
    if (/^(kg\s*)+$/i.test(trimmed)) return '';
    if (/^(x\s*kg\s*)+$/i.test(trimmed)) return '';
    if (/^(bca\s*x\s*kg\s*)+$/i.test(trimmed)) return '';
    if (/^(\d+\s*und\s*)+$/i.test(trimmed)) return '';
    if (/1000\s*gr\s*1000\s*gr/i.test(trimmed)) return '';

    // 2. Desduplicar palabras consecutivas
    const clean = trimmed.replace(/\b(\w+)\s+\1\b/gi, '$1').trim();

    // 3. Suprimir si la nota es idéntica o está contenida en el nombre del producto
    const pNorm = (productName || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const nNorm = clean.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

    if (pNorm === nNorm || (pNorm.length > 3 && pNorm.includes(nNorm))) {
        return '';
    }

    return clean;
}

/**
 * Normaliza la sucursal y el cliente para visualización inmediata en piso de bodega.
 * Elimina duplicidades de nombres y destaca la sede operativa sin confusiones.
 */
function extractBranchAndClient(orderRaw: any): { branchName: string; parentName: string } {
    const profile = orderRaw.profiles || {};
    const company = (profile.company_name || '').trim();
    const contact = (profile.contact_name || '').trim();
    const shipping = (orderRaw.shipping_address || '').trim();
    const customer = (orderRaw.customer_name || '').trim();

    // 1. Colsubsidio
    if (company.toUpperCase().includes('COLSUBSIDIO')) {
        if (company.includes('-')) {
            const branch = company.split('-').slice(1).join(' - ').trim();
            return {
                branchName: `COLSUBSIDIO - ${branch.toUpperCase()}`,
                parentName: ''
            };
        }
        if (shipping.toUpperCase().includes('GIRARDOT') || shipping.toUpperCase().includes('RICAURTE')) {
            return {
                branchName: 'COLSUBSIDIO - RICAURTE / GIRARDOT',
                parentName: ''
            };
        }
        if (contact && !contact.toUpperCase().includes('COLSUBSIDIO')) {
            return {
                branchName: `COLSUBSIDIO - ${contact.toUpperCase()}`,
                parentName: ''
            };
        }
        return {
            branchName: 'COLSUBSIDIO',
            parentName: ''
        };
    }

    // 2. Puerto Peñalisa: SIEMPRE limpio como PUERTO PEÑALISA (o Fundación si aplica)
    if (company.toUpperCase().includes('PENALISA') || company.toUpperCase().includes('PEÑALISA')) {
        if (company.toUpperCase().includes('FUNDACION') || company.toUpperCase().includes('FUNDACIÓN')) {
            return {
                branchName: 'PUERTO PEÑALISA (FUNDACIÓN)',
                parentName: ''
            };
        }
        if (company.toUpperCase().includes('MONJE')) {
            return {
                branchName: 'PUERTO PEÑALISA (MONJE)',
                parentName: ''
            };
        }
        if (company.toUpperCase().includes('SEDE')) {
            return {
                branchName: 'PUERTO PEÑALISA (SEDE)',
                parentName: ''
            };
        }
        return {
            branchName: 'PUERTO PEÑALISA',
            parentName: ''
        };
    }

    // 3. Aldimark: Eliminar doble "ALDIMARK"
    if (company.toUpperCase().includes('ALDIMARK')) {
        if (company.includes('-')) {
            const parts = company.split('-').slice(1).join(' - ').trim();
            const cleanBranch = parts.replace(/^ALDIMARK[- ]*/i, '').trim();
            return {
                branchName: `ALDIMARK - ${cleanBranch.toUpperCase()}`,
                parentName: ''
            };
        }
        if (contact && !contact.toUpperCase().includes('ALDIMARK') && !contact.toUpperCase().includes('BOBADILLA')) {
            return {
                branchName: `ALDIMARK - ${contact.toUpperCase()}`,
                parentName: ''
            };
        }
        return {
            branchName: 'ALDIMARK',
            parentName: ''
        };
    }

    // 4. Yanuba
    if (company.toUpperCase().includes('YANUBA') || company.toUpperCase().includes('MILSEN')) {
        if (company.toUpperCase().includes('150') || company.toUpperCase().includes('CEDRITOS')) {
            return {
                branchName: 'YANUBA - 150 CEDRITOS',
                parentName: ''
            };
        }
        if (company.toUpperCase().includes('122') || company.toUpperCase().includes('SANTA')) {
            return {
                branchName: 'YANUBA - 122 SANTA BÁRBARA',
                parentName: ''
            };
        }
        return {
            branchName: 'YANUBA',
            parentName: ''
        };
    }

    // 5. Club del Comercio
    if (company.toUpperCase().includes('CLUB DEL COMERCIO')) {
        if (company.includes('-')) {
            const branch = company.split('-').slice(1).join(' - ').trim().replace(/^CLUB DEL COMERCIO DE BOGOT[AÁ][- ]*/i, '');
            return {
                branchName: branch ? `CLUB DEL COMERCIO - ${branch.toUpperCase()}` : 'CLUB DEL COMERCIO',
                parentName: ''
            };
        }
        return {
            branchName: 'CLUB DEL COMERCIO',
            parentName: ''
        };
    }

    // 6. CESNE
    if (company.toUpperCase().includes('CESNE') || company.toUpperCase().includes('SUBOFICIALES')) {
        if (shipping.toUpperCase().includes('PONTEVEDRA') || shipping.toUpperCase().includes('80')) {
            return {
                branchName: 'CESNE - PONTEVEDRA',
                parentName: ''
            };
        }
        if (shipping.toUpperCase().includes('63')) {
            return {
                branchName: 'CESNE - CALLE 63',
                parentName: ''
            };
        }
        return {
            branchName: 'CESNE',
            parentName: ''
        };
    }

    // 7. General con guión: "MATRIZ - SUCURSAL"
    if (company.includes('-')) {
        const parts = company.split('-').map(s => s.trim());
        const main = parts[0].replace(/\s+S\.?A\.?S\.?/gi, '').trim();
        const branch = parts.slice(1).join(' - ').trim();
        return {
            branchName: branch.toUpperCase(),
            parentName: main.toUpperCase()
        };
    }

    const fallback = company || contact || customer || 'CLIENTE';
    return {
        branchName: fallback.toUpperCase().replace(/\s+S\.?A\.?S\.?/gi, ' SAS'),
        parentName: ''
    };
}

export default function AlistamientoSabanaPrintPage() {
    const searchParams = useSearchParams();
    const router = useRouter();
    const directOrderIds = typeof window !== 'undefined'
        ? (new URLSearchParams(window.location.search).get('orderIds') ||
           new URLSearchParams(window.location.search).get('ids') ||
           new URLSearchParams(window.location.search).get('orderId') ||
           new URLSearchParams(window.location.search).get('id') || '')
        : '';
    const rawOrderIds = (searchParams?.get('orderIds') || searchParams?.get('ids') || searchParams?.get('orderId') || searchParams?.get('id') || directOrderIds || '').trim();
    const directDate = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('date') : null;
    const paramDate = searchParams?.get('date') || directDate;
    const paramOrderIds = rawOrderIds;

    const getTomorrowDateStr = () => {
        return addBogotaDays(getBogotaDateString(), 1);
    };

    const [selectedDate, setSelectedDate] = useState<string>(() => {
        if (paramDate) return paramDate;
        return getBogotaDate(0);
    });

    const [selectedCellFilter, setSelectedCellFilter] = useState<string>('ALL');
    const [maxColsPerPage, setMaxColsPerPage] = useState<number>(10);
    const [orders, setOrders] = useState<OrderInfo[]>([]);
    const [items, setItems] = useState<OrderItem[]>([]);
    const [loading, setLoading] = useState(true);
    const [generationTime, setGenerationTime] = useState<string>('');
    const [inventoryMap, setInventoryMap] = useState<Record<string, number>>({});
    const [invSourceMeta, setInvSourceMeta] = useState<{ sourceDate: string | null; sourceKind: InventorySourceKind }>({ sourceDate: null, sourceKind: 'none' });
    const [parentNames, setParentNames] = useState<Record<string, string>>({});
    const [familyCatalog, setFamilyCatalog] = useState<FamilyCatalogProduct[]>([]);
    const printDocRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const now = new Date();
        setGenerationTime(now.toLocaleString('es-CO', {
            timeZone: 'America/Bogota',
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit',
            hour12: true
        }));
    }, []);

    // Fetch data
    useEffect(() => {
        fetchOrdersAndItems();
    }, [selectedDate, paramOrderIds]);

    const fetchOrdersAndItems = async () => {
        setLoading(true);
        try {
            // Compuerta Poka-Yoke de Alistamiento: Órdenes activas (incluye pendientes y aprobadas)
            const OPERATIONAL_STATUSES = ['pending_approval', 'pending', 'recibido', 'para_compra', 'approved', 'picking', 'shipped', 'delivered', 'completed'];

            let orderQuery = supabase
                .from('orders')
                .select(`
                    id, sequence_id, delivery_date, delivery_slot, shipping_address, warehouse_spaces, status, profile_id, type, total_weight_kg, logistics_data,
                    profiles:profile_id(id, created_at, parent_id, company_name, contact_name, address, role, logistics_data),
                    order_items(
                        id, order_id, product_id, quantity, unit, nickname, variant_label, selected_options,
                        products(id, name, sku, accounting_id, unit_of_measure, buying_team, category, weight_kg, parent_id)
                    )
                `);

            if (paramOrderIds) {
                const ids = paramOrderIds.split(',').map(s => s.trim()).filter(Boolean);
                orderQuery = orderQuery.in('id', ids).neq('status', 'cancelled');
            } else {
                orderQuery = orderQuery
                    .eq('delivery_date', selectedDate)
                    .in('status', OPERATIONAL_STATUSES);
            }

            const { data: rawOrders, error: oErr } = await orderQuery.order('created_at', { ascending: true });
            if (oErr) throw oErr;

            // Escenario 299: Garantía universal de asignación de bahías por cubicaje y clúster geográfico
            await ensureUniversalStagingSpaces(rawOrders, supabase);
            // Escenario 527: Sellar spaces_locked_at síncronamente dentro del mutex al entrar a impresión de alistamiento
            await triggerStagingSpaceRebalance(
                (rawOrders || []).map((o: any) => o.delivery_date),
                { lockOrderIds: (rawOrders || []).map((o: any) => o.id), lockReason: 'alistamiento_print' }
            );

            // Evaluar Atención Especial por Ciclo de Vida para los clientes de la tanda
            const clientProfileIds = Array.from(new Set(
                (rawOrders || []).map((o: any) => o.profile_id || o.profiles?.id).filter(Boolean)
            )) as string[];

            let attentionMap: Record<string, SpecialAttentionState> = {};
            if (clientProfileIds.length > 0) {
                const sixtyDaysAgoIso = addBogotaDays(getBogotaDateString(), -60);
                const [{ data: histOrders }, { data: recentPqrs }] = await Promise.all([
                    supabase
                        .from('orders')
                        .select('id, profile_id, created_at, delivery_date, status, total, logistics_data')
                        .in('profile_id', clientProfileIds)
                        .neq('status', 'cancelled')
                        .gte('delivery_date', sixtyDaysAgoIso),
                    supabase
                        .from('customer_service_pqrs')
                        .select('id, client_id, created_at, status, subject, order_id, primary_photo_url')
                        .in('client_id', clientProfileIds)
                        .gte('created_at', sixtyDaysAgoIso)
                ]);

                const profLookup: Record<string, any> = {};
                (rawOrders || []).forEach((o: any) => {
                    const pid = o.profile_id || o.profiles?.id;
                    if (pid && o.profiles) profLookup[pid] = o.profiles;
                });

                attentionMap = buildSpecialAttentionByProfileMap(
                    histOrders && histOrders.length > 0 ? histOrders : (rawOrders || []),
                    recentPqrs || [],
                    profLookup
                );
            }

            // Consultar características y notas de alistamiento maestras por cliente/matriz (product_nicknames)
            const allNicknameClientIds = Array.from(new Set(
                (rawOrders || []).flatMap((o: any) => [
                    o.profile_id,
                    o.profiles?.id,
                    o.profiles?.parent_id
                ]).filter(Boolean)
            )) as string[];

            const nicknamesMap: Record<string, { picking_note?: string | null; preferred_options?: Record<string, any> | null }> = {};
            if (allNicknameClientIds.length > 0) {
                const { data: nicknameRows } = await supabase
                    .from('product_nicknames')
                    .select('customer_id, product_id, picking_note, preferred_options')
                    .in('customer_id', allNicknameClientIds);

                (nicknameRows || []).forEach((row: any) => {
                    if (row.customer_id && row.product_id) {
                        nicknamesMap[`${row.customer_id}::${row.product_id}`] = row;
                    }
                });
            }

            // Recolectar familyRootIds únicos para mapear Familia y detectar hermanos solo-stock (Escenario 496)
            const familyRootIdSet = new Set<string>();
            (rawOrders || []).forEach((o: any) => {
                (o.order_items || []).forEach((it: any) => {
                    if (it.product_id) {
                        familyRootIdSet.add(getFamilyRootId({ id: it.product_id, parent_id: it.products?.parent_id }));
                    }
                });
            });

            const newParentNames: Record<string, string> = {};
            let famRowsList: FamilyCatalogProduct[] = [];
            if (familyRootIdSet.size > 0) {
                const rootIdsStr = Array.from(familyRootIdSet).join(',');
                const { data: famRows } = await supabase
                    .from('products')
                    .select('id, name, accounting_id, parent_id, unit_of_measure')
                    .eq('is_active', true)
                    .or(`id.in.(${rootIdsStr}),parent_id.in.(${rootIdsStr})`);
                famRowsList = (famRows || []) as FamilyCatalogProduct[];
                famRowsList.forEach((pr) => {
                    if (familyRootIdSet.has(pr.id)) {
                        newParentNames[pr.id] = pr.name;
                    }
                });
            }
            setParentNames(newParentNames);
            setFamilyCatalog(famRowsList);

            const parsedOrders: OrderInfo[] = [];
            const parsedItems: OrderItem[] = [];

            (rawOrders || []).forEach((o: any, idx: number) => {
                const { branchName, parentName } = extractBranchAndClient(o);

                const isB2B = (o.type?.toLowerCase().includes('b2b') ?? false) || 
                              o.profiles?.role === 'b2b_client' || 
                              o.profiles?.role === 'b2b';
                const clientType: 'I' | 'H' = isB2B ? 'I' : 'H';

                const spaceLabel = (o.warehouse_spaces && o.warehouse_spaces.length > 0)
                    ? getOrderSpaceDisplayLabel(o, rawOrders)
                    : 'S/A';

                const firstSpace = (o.warehouse_spaces && o.warehouse_spaces.length > 0)
                    ? o.warehouse_spaces[0]
                    : 999;

                const orderNum = getFriendlyOrderId(o);
                const pid = o.profile_id || o.profiles?.id;

                parsedOrders.push({
                    id: o.id,
                    profile_id: pid,
                    sequence_id: o.sequence_id,
                    delivery_date: o.delivery_date,
                    delivery_slot: o.delivery_slot,
                    shipping_address: o.shipping_address,
                    warehouse_spaces: o.warehouse_spaces,
                    client_name: parentName,
                    branch_name: branchName,
                    client_type: clientType,
                    order_num: orderNum,
                    space_label: spaceLabel,
                    first_space: firstSpace,
                    special_attention: pid ? (attentionMap[pid] || null) : null
                });

                const parentPid = o.profiles?.parent_id;

                (o.order_items || []).forEach((it: any) => {
                    if (!Number.isFinite(Number(it.quantity)) || Number(it.quantity) <= 0) return;
                    const resolvedProdId = it.product_id || it.products?.id;
                    const exc = (pid && resolvedProdId ? nicknamesMap[`${pid}::${resolvedProdId}`] : undefined)
                        || (parentPid && resolvedProdId ? nicknamesMap[`${parentPid}::${resolvedProdId}`] : undefined);

                    const mergedOpts: Record<string, any> = {
                        ...(exc?.preferred_options && typeof exc.preferred_options === 'object' ? exc.preferred_options : {}),
                        ...(it.selected_options && typeof it.selected_options === 'object' ? it.selected_options : {})
                    };
                    const hasExplicitNotaKey = Object.prototype.hasOwnProperty.call(mergedOpts, 'nota_alistamiento');
                    if (!hasExplicitNotaKey && exc?.picking_note && typeof exc.picking_note === 'string' && exc.picking_note.trim()) {
                        const hasPicking =
                            mergedOpts.nota_alistamiento ||
                            mergedOpts['Nota alistamiento'] ||
                            mergedOpts['Nota de alistamiento'] ||
                            mergedOpts.picking_note ||
                            mergedOpts.nota_picking;
                        if (!hasPicking) {
                            mergedOpts.nota_alistamiento = exc.picking_note.trim();
                        }
                    }

                    parsedItems.push({
                        id: it.id,
                        order_id: o.id,
                        product_id: resolvedProdId,
                        quantity: Number(it.quantity) || 0,
                        unit: (it.unit || it.products?.unit_of_measure || 'KG').toUpperCase(),
                        nickname: it.nickname,
                        variant_label: it.variant_label,
                        selected_options: Object.keys(mergedOpts).length > 0 ? mergedOpts : null,
                        product: it.products ? {
                            id: it.products.id,
                            name: it.products.name,
                            sku: it.products.sku,
                            accounting_id: it.products.accounting_id,
                            unit_of_measure: it.products.unit_of_measure,
                            buying_team: it.products.buying_team,
                            category: it.products.category,
                            weight_kg: it.products.weight_kg,
                            parent_id: it.products.parent_id
                        } : undefined
                    });
                });
            });

            // Ordenar pedidos por número de bahía física en suelo
            parsedOrders.sort((a, b) => a.first_space - b.first_space);

            // Fetch existencias de inventario inicial mediante Motor Canónico Único (SPEC.md Escenario 457: < selectedDate)
            const resolvedInv = await resolveInitialInventory({
                supabase,
                targetDate: selectedDate,
            });
            setInventoryMap(resolvedInv.stockMap);
            setInvSourceMeta({ sourceDate: resolvedInv.sourceDate, sourceKind: resolvedInv.sourceKind });

            setOrders(parsedOrders);
            setItems(parsedItems);

        } catch (err) {
            console.error('Error cargando alistamiento:', err);
        } finally {
            setLoading(false);
        }
    };

    // Agrupamiento por Célula (buying_team)
    const cellGroups = useMemo(() => {
        const groups: Record<string, {
            cellName: string;
            productsMap: Map<string, ProductInCell>;
            activeOrders: OrderInfo[];
        }> = {};

        const normalizeCell = (raw?: string | null) => {
            if (!raw || !raw.trim()) return 'SIN ASIGNAR';
            const clean = raw.trim();
            const matched = KNOWN_CELLS.find(k => k.toLowerCase() === clean.toLowerCase());
            return matched || clean;
        };

        items.forEach(it => {
            const cell = normalizeCell(it.product?.buying_team);
            if (!groups[cell]) {
                groups[cell] = {
                    cellName: cell,
                    productsMap: new Map(),
                    activeOrders: []
                };
            }

            const pId = it.product_id || it.product?.name || 'misc';
            const pName = it.product?.name || it.nickname || 'Producto';
            const pParentId = it.product?.parent_id;
            // Clave de la Familia / Producto Padre (Estiba en bodega)
            const familyKey = (pParentId && parentNames[pParentId]) ? parentNames[pParentId] : pName;
            
            // displayName = solo nombre limpio; el prefijo INV[kg] se añade al renderizar el <th>
            const displayName = pName;
            
            // Normalizar respetando Unidad Maestra de Compra/Catálogo
            const norm = normalizeToKg(
                it.quantity, 
                it.unit, 
                it.product?.unit_of_measure, 
                it.selected_options, 
                it.variant_label, 
                it.product?.weight_kg
            );
            // Especificación Culinaria/Operativa Estructurada (e.g. "12 und de 2 kg; Maduro")
            // Si no está estructurada o es redundante con el nombre del producto, DEBE APARECER VACÍO (cero ruido visual)
            const combinedNote = formatStructuredSpecification({
                ...it,
                product_name: pName
            }) || '';

            if (!groups[cell].productsMap.has(pId)) {
                groups[cell].productsMap.set(pId, {
                    id: pId,
                    name: pName,
                    familyKey,
                    parentId: pParentId,
                    accountingId: it.product?.accounting_id,
                    unit: norm.unitStr,
                    displayName,
                    totalKg: 0,
                    inventoryKg: inventoryMap[pId] ?? null,
                    orderDemand: {}
                });
            }

            const prodRec = groups[cell].productsMap.get(pId)!;
            prodRec.totalKg += norm.kgQty;

            const rawPickingNote = (
                it.selected_options?.nota_alistamiento ||
                it.selected_options?.['Nota alistamiento'] ||
                it.selected_options?.['Nota de alistamiento'] ||
                it.selected_options?.picking_note ||
                it.selected_options?.nota_picking ||
                null
            );
            const cleanPickingNote = typeof rawPickingNote === 'string' && rawPickingNote.trim().length > 0
                ? rawPickingNote.trim()
                : null;

            if (!prodRec.orderDemand[it.order_id]) {
                prodRec.orderDemand[it.order_id] = {
                    kgQuantity: norm.kgQty,
                    displayQty: norm.displayQty,
                    unit: norm.unitStr,
                    note: combinedNote,
                    pickingNote: cleanPickingNote || undefined
                };
            } else {
                prodRec.orderDemand[it.order_id].kgQuantity += norm.kgQty;
                const totalKgOrder = prodRec.orderDemand[it.order_id].kgQuantity;
                prodRec.orderDemand[it.order_id].displayQty = totalKgOrder % 1 === 0 
                    ? totalKgOrder.toString() 
                    : Number(totalKgOrder.toFixed(2)).toLocaleString('es-CO');

                if (combinedNote && !prodRec.orderDemand[it.order_id].note?.includes(combinedNote)) {
                    prodRec.orderDemand[it.order_id].note = `${prodRec.orderDemand[it.order_id].note || ''} ${combinedNote}`.trim();
                }
                if (cleanPickingNote && !prodRec.orderDemand[it.order_id].pickingNote?.includes(cleanPickingNote)) {
                    prodRec.orderDemand[it.order_id].pickingNote = `${prodRec.orderDemand[it.order_id].pickingNote || ''} ${cleanPickingNote}`.trim();
                }
            }
        });

        // Guardar pedidos activos globales para la célula
        Object.keys(groups).forEach(cell => {
            const prodMap = groups[cell].productsMap;
            const relevantOrderIds = new Set<string>();
            prodMap.forEach(prod => {
                Object.keys(prod.orderDemand).forEach(oId => {
                    if (prod.orderDemand[oId].kgQuantity > 0) {
                        relevantOrderIds.add(oId);
                    }
                });
            });
            groups[cell].activeOrders = orders.filter(o => relevantOrderIds.has(o.id));
        });

        return groups;
    }, [items, orders, inventoryMap, parentNames]);

    const availableCellNames = useMemo(() => {
        return Object.keys(cellGroups).sort();
    }, [cellGroups]);

    const filteredCellNames = useMemo(() => {
        if (selectedCellFilter === 'ALL') {
            return availableCellNames;
        }
        return availableCellNames.filter(c => c === selectedCellFilter);
    }, [availableCellNames, selectedCellFilter]);

    // Formatear fecha para el encabezado
    const formatDisplayDate = (dStr: string) => {
        try {
            const [y, m, d] = dStr.split('-');
            return `${d}/${m}/${y}`;
        } catch {
            return dStr;
        }
    };

    // Estructurar la lista global de hojas (Sheets) para el conteo de páginas total
    // FILTRANDO CERO FILAS VACÍAS: Cada hoja contiene ÚNICAMENTE los clientes con demanda > 0 en los productos de esa hoja
    const printableSheets = useMemo(() => {
        const sheets: Array<{
            cellName: string;
            chunkIdx: number;
            totalChunksForCell: number;
            chunkProducts: ProductInCell[];
            activeOrdersInCell: OrderInfo[];
            sheetTotalKg: number;
        }> = [];

        filteredCellNames.forEach(cellName => {
            const cellData = cellGroups[cellName];
            if (!cellData) return;

            // Ordenar columnas por Familia (Padre) contiguo + Producto Base primero + Variantes por Calibre Canónico (Cero > Mediana > Richy)
            const productsList = Array.from(cellData.productsMap.values()).sort(compareFamilyProducts);
            const allActiveOrders = cellData.activeOrders;

            // Capacidad de columnas optimizada para Oficio Landscape (10 por defecto, configurable)
            const maxCols = maxColsPerPage;
            const totalChunks = Math.ceil(productsList.length / maxCols) || 1;
            // Reparto balanceado anti-huérfanas: si son 13 productos reparte como 7 y 6, no 10 y 3
            const productsPerChunk = Math.ceil(productsList.length / totalChunks);

            for (let i = 0; i < totalChunks; i++) {
                const startIdx = i * productsPerChunk;
                const endIdx = Math.min((i + 1) * productsPerChunk, productsList.length);
                const chunkProducts = productsList.slice(startIdx, endIdx);
                if (chunkProducts.length === 0) continue;

                // FILTRO POKA-YOKE: Eliminar completamente las filas vacías
                // Solo incluir clientes que tengan pedido > 0 en alguno de los productos de ESTA hoja
                const chunkActiveOrders = allActiveOrders.filter(ord => {
                    return chunkProducts.some(prod => (prod.orderDemand[ord.id]?.kgQuantity || 0) > 0);
                });

                // Calcular Gran Total de Kilos de la Hoja
                let sheetTotalKg = 0;
                chunkProducts.forEach(prod => {
                    chunkActiveOrders.forEach(ord => {
                        sheetTotalKg += (prod.orderDemand[ord.id]?.kgQuantity || 0);
                    });
                });

                // Si la hoja tiene pedidos reales, añadirla a la impresión
                if (chunkActiveOrders.length > 0) {
                    sheets.push({
                        cellName,
                        chunkIdx: i,
                        totalChunksForCell: totalChunks,
                        chunkProducts,
                        activeOrdersInCell: chunkActiveOrders,
                        sheetTotalKg: Number(sheetTotalKg.toFixed(1))
                    });
                }
            }
        });

        return sheets;
    }, [filteredCellNames, cellGroups, maxColsPerPage]);

    return (
        <div style={{ minHeight: '100vh', backgroundColor: '#F1F5F9', paddingBottom: '3rem' }}>
            <GoldenPrintStyles paperSize="legal" />

            {/* Estilos Oficiales Tamaño Oficio (Legal Landscape) y Optimización B&W Industrial */}
            <style jsx global>{`
                @media print {
                    @page {
                        size: legal landscape !important;
                        margin: 0.45cm 0.9cm !important;
                    }
                    html, body {
                        background-color: #FFFFFF !important;
                        color: #000000 !important;
                        -webkit-print-color-adjust: exact !important;
                        print-color-adjust: exact !important;
                        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif !important;
                        margin: 0 !important;
                        padding: 0 !important;
                        min-height: auto !important;
                    }
                    .no-print {
                        display: none !important;
                    }
                    .print-doc-container {
                        max-width: 100% !important;
                        margin: 0 !important;
                        padding: 0 !important;
                        width: 100% !important;
                    }
                    .print-sheet {
                        page-break-after: always !important;
                        break-after: page !important;
                        border: none !important;
                        box-shadow: none !important;
                        margin: 0 !important;
                        padding: 0 !important;
                        width: 100% !important;
                    }
                    table {
                        page-break-inside: auto !important;
                    }
                    tr {
                        page-break-inside: avoid !important;
                        break-inside: avoid !important;
                    }
                    thead {
                        display: table-header-group !important;
                    }
                    tfoot {
                        display: table-row-group !important;
                    }
                }
            `}</style>

            {/* Barra de Control Superior (No Imprimible) - 100% Sticky */}
            <div className="no-print" style={{
                position: 'sticky',
                top: 0,
                zIndex: 9999,
                backgroundColor: '#FFFFFF',
                borderBottom: '1px solid #CBD5E1',
                padding: '0.35rem 1rem',
                boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <button
                        onClick={() => router.back()}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '3px 8px',
                            backgroundColor: '#F8FAFC',
                            border: '1px solid #CBD5E1',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.74rem',
                            fontWeight: '700',
                            color: '#334155'
                        }}
                    >
                        <ArrowLeft size={13} /> Volver
                    </button>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <h1 style={{ margin: 0, fontSize: '0.88rem', fontWeight: '900', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}>
                            <Layers size={16} color="#0D7A57" />
                            Sábana de Alistamiento
                        </h1>
                        <span style={{ fontSize: '0.68rem', fontWeight: '700', color: '#0D7A57', backgroundColor: '#ECFDF5', padding: '1px 6px', borderRadius: '12px', border: '1px solid #A7F3D0', whiteSpace: 'nowrap' }}>
                            {orders.length} ped.
                        </span>
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    {/* Selector de Documento Imprimible & Fecha con Persistencia */}
                    <PrintDocumentSwitcher
                        currentDoc="alistamiento"
                        selectedDate={selectedDate}
                        onDateChange={(newDate) => {
                            setSelectedDate(newDate);
                            const params = new URLSearchParams();
                            params.set('date', newDate);
                            if (paramOrderIds) params.set('orderIds', paramOrderIds);
                            router.replace(`/admin/orders/alistamiento-print?${params.toString()}`);
                        }}
                        orderIds={paramOrderIds || undefined}
                    />

                    {/* Filtro de Célula */}
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '6px', padding: '2px 8px' }}>
                        <Filter size={13} color="#64748B" />
                        <select
                            value={selectedCellFilter}
                            onChange={(e) => setSelectedCellFilter(e.target.value)}
                            style={{ border: 'none', background: 'transparent', fontSize: '0.76rem', fontWeight: '700', color: '#0F172A', outline: 'none', cursor: 'pointer' }}
                        >
                            <option value="ALL">Células ({availableCellNames.length})</option>
                            {availableCellNames.map(c => (
                                <option key={c} value={c}>{c}</option>
                            ))}
                        </select>
                    </div>

                    {/* Selector de Densidad de Columnas (Optimización de Hojas) */}
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '6px', padding: '2px 8px' }} title="Columnas por hoja">
                        <Columns size={13} color="#0D7A57" />
                        <span style={{ fontSize: '0.72rem', fontWeight: '700', color: '#475569' }}>Cols:</span>
                        <select
                            value={maxColsPerPage}
                            onChange={(e) => setMaxColsPerPage(Number(e.target.value))}
                            style={{ border: 'none', background: 'transparent', fontSize: '0.76rem', fontWeight: '800', color: '#0D7A57', outline: 'none', cursor: 'pointer' }}
                        >
                            <option value={8}>8 (Exp.)</option>
                            <option value={10}>10 (Std.)</option>
                            <option value={12}>12 (Comp.)</option>
                        </select>
                    </div>

                    <DirectPdfSaveButton docType="alistamiento" selectedDate={selectedDate} containerRef={printDocRef} />
                    {/* Botón Descargar PDF Oficio (Legacy Hidden) */}
                    {false && (
                    <button
                        onClick={() => {
                            printViaNewWindow({
                                element: printDocRef.current,
                                title: `Sabana_Alistamiento_Oficio_${selectedDate}`,
                                paperSize: 'legal',
                                orientation: 'landscape',
                                margin: '0.8cm 1.0cm'
                            });
                        }}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '4px 10px',
                            backgroundColor: '#FFFFFF',
                            color: '#0369A1',
                            border: '1px solid #0284C7',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.76rem',
                            fontWeight: '800',
                            boxShadow: '0 1px 3px rgba(2, 132, 199, 0.1)',
                            whiteSpace: 'nowrap'
                        }}
                        title="Abre la ventana aislada de impresión 1 a 1 para guardar como archivo PDF en formato Oficio" hidden
                    >
                        <Download size={14} /> PDF
                    </button>

                    )}
                    {/* Botón de Impresión en Oficio */}
                    <button
                        onClick={() => {
                            printViaNewWindow({
                                element: printDocRef.current,
                                title: `Sábana de Alistamiento (Oficio) - ${selectedDate}`,
                                paperSize: 'legal',
                                orientation: 'landscape',
                                margin: '0.8cm 1.0cm'
                            });
                        }}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '4px 12px',
                            backgroundColor: '#0D7A57',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.76rem',
                            fontWeight: '800',
                            boxShadow: '0 1px 4px rgba(13, 122, 87, 0.25)',
                            whiteSpace: 'nowrap'
                        }}
                    >
                        <Printer size={14} /> Imprimir ({printableSheets.length} Pág.)
                    </button>
                </div>
            </div>

            {/* Contenedor del Documento (Proporción Oficio Landscape: 14in x 8.5in) */}
            <div ref={printDocRef} className="print-doc-container" data-loading={loading ? "true" : undefined} style={{ maxWidth: '1350px', margin: '0.75rem auto', padding: '0 1rem' }}>
                {loading ? (
                    <div style={{ textAlign: 'center', padding: '4rem', color: '#64748B' }}>
                        <p style={{ fontWeight: '700' }}>Cargando matriz de alistamiento nocturno...</p>
                    </div>
                ) : printableSheets.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '4rem', backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #CBD5E1', boxShadow: '0 2px 8px rgba(0,0,0,0.05)' }}>
                        <div style={{ width: '48px', height: '48px', borderRadius: '50%', backgroundColor: '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center', margin: '0 auto 1rem' }}>
                            <Layers size={24} color="#64748B" />
                        </div>
                        <p style={{ fontSize: '1.05rem', fontWeight: '800', color: '#0F172A', margin: '0 0 6px' }}>
                            No hay operación de alistamiento montada para esta fecha
                        </p>
                        <p style={{ fontSize: '0.82rem', color: '#64748B', maxWidth: '540px', margin: '0 auto' }}>
                            La Sábana de Alistamiento se genera únicamente a partir de pedidos formalmente aprobados y lanzados al proceso logístico (COMPRAS / ALISTAMIENTO). Si existen pedidos por procesar, deben ser aprobados primero desde el módulo de pedidos.
                        </p>
                    </div>
                ) : (
                    printableSheets.map((sheet, sheetGlobalIdx) => {
                        const { cellName, chunkIdx, totalChunksForCell, chunkProducts, activeOrdersInCell, sheetTotalKg } = sheet;

                        return (
                            <div
                                key={`${cellName}-sheet-${chunkIdx}`}
                                className="print-sheet page-break"
                                style={{
                                    backgroundColor: '#FFFFFF',
                                    padding: '12px 14px',
                                    marginBottom: '20px',
                                    borderRadius: '6px',
                                    border: '1px solid #CBD5E1',
                                    boxShadow: '0 1px 4px rgba(0,0,0,0.05)'
                                }}
                            >
                                {/* Encabezado Institucional de la Hoja (Compactado para ahorrar espacio vertical) */}
                                {(() => {
                                    const pageFamilyMap = new Map<string, { key: string; parentName: string; familyStock: number; unit: string }>();
                                    const colFamilyMap = new Map<string, ReturnType<typeof resolveFamilyStockSummary>>();
                                    for (const prod of chunkProducts) {
                                        const famSummary = resolveFamilyStockSummary({
                                            product: {
                                                id: prod.id,
                                                name: prod.name,
                                                accounting_id: prod.accountingId,
                                                parent_id: prod.parentId,
                                                unit_of_measure: prod.unit
                                            },
                                            allFamilyProducts: familyCatalog,
                                            stockMap: inventoryMap
                                        });
                                        colFamilyMap.set(prod.id, famSummary);
                                        if (famSummary && famSummary.siblingsWithStock.length > 0 && famSummary.familyStock > 0) {
                                            const dedupKey = `${famSummary.familyRootId}::${famSummary.unit}`;
                                            if (!pageFamilyMap.has(dedupKey)) {
                                                pageFamilyMap.set(dedupKey, {
                                                    key: dedupKey,
                                                    parentName: parentNames[famSummary.familyRootId] || prod.name,
                                                    familyStock: famSummary.familyStock,
                                                    unit: famSummary.unit
                                                });
                                            }
                                        }
                                    }
                                    const pageFamilySummaries = Array.from(pageFamilyMap.values());

                                    return (
                                        <>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '5px', gap: '8px' }}>
                                    {/* Logo a la izquierda */}
                                    <div style={{ width: '110px', flexShrink: 0, display: 'flex', alignItems: 'center' }}>
                                        <img
                                            src="/logo.png"
                                            alt="FruFresco"
                                            style={{ height: '34px', width: 'auto', objectFit: 'contain' }}
                                        />
                                    </div>

                                    {/* Título Central */}
                                    <div style={{ textAlign: 'center', flex: 1 }}>
                                        <div style={{ fontSize: '11.5pt', fontWeight: 900, color: '#0D7A57', letterSpacing: '0.02em', textTransform: 'uppercase' }}>
                                            INVESTMENTS CORTES SAS
                                        </div>
                                        <div style={{ fontSize: '6.5pt', color: '#475569', fontWeight: 600, marginTop: '1px' }}>
                                            GENERADO EL: {generationTime} ·{' '}
                                            <span style={{ color: invSourceMeta.sourceKind === 'official_closing' ? '#065F46' : invSourceMeta.sourceKind === 'partial_closing' ? '#B45309' : '#B91C1C', fontWeight: 800 }}>
                                                {invSourceMeta.sourceKind === 'official_closing'
                                                    ? `BASE INV: CIERRE OFICIAL ${invSourceMeta.sourceDate}`
                                                    : invSourceMeta.sourceKind === 'partial_closing'
                                                        ? `BASE INV: CIERRE PARCIAL (${invSourceMeta.sourceDate})`
                                                        : invSourceMeta.sourceDate
                                                            ? `BASE INV: CONTEO SIN CIERRE (${invSourceMeta.sourceDate})`
                                                            : 'BASE INV: SIN CIERRE PREVIO (0)'}
                                            </span>
                                        </div>
                                        <div style={{ fontSize: '9.2pt', fontWeight: 900, color: '#0D7A57', marginTop: '1px', textTransform: 'uppercase' }}>
                                            FECHA {formatDisplayDate(selectedDate)} - {cellName}. Página: {chunkIdx + 1} de {totalChunksForCell}
                                        </div>
                                    </div>

                                    {/* Recuadro Stock Familia + Tag de formato a la derecha */}
                                    <div style={{ minWidth: '110px', maxWidth: '330px', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
                                        {pageFamilySummaries.length > 0 && (
                                            <div
                                                style={{
                                                    backgroundColor: '#FFFBEB',
                                                    border: '1px solid #F59E0B',
                                                    borderRadius: '4px',
                                                    padding: '3px 7px',
                                                    textAlign: 'left',
                                                    fontSize: '6.8pt',
                                                    lineHeight: 1.25,
                                                    color: '#78350F',
                                                }}
                                            >
                                                <div style={{ fontWeight: 900, fontSize: '6.3pt', textTransform: 'uppercase', letterSpacing: '0.03em', color: '#92400E', borderBottom: '1px solid #FDE68A', paddingBottom: '1px', marginBottom: '2px' }}>
                                                    Stock Familia (Hoja)
                                                </div>
                                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px 10px' }}>
                                                    {pageFamilySummaries.map(fs => {
                                                        const qtyStr = fs.familyStock % 1 === 0 ? String(fs.familyStock) : fs.familyStock.toFixed(1);
                                                        return (
                                                            <span key={fs.key} style={{ whiteSpace: 'nowrap', fontWeight: 700 }}>
                                                                {fs.parentName}: <strong>{qtyStr} {fs.unit}</strong>
                                                            </span>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        )}
                                        <span style={{ fontSize: '6pt', fontWeight: 800, border: '1px solid #CBD5E1', padding: '2px 5px', borderRadius: '4px', color: '#64748B', textTransform: 'uppercase', whiteSpace: 'nowrap' }}>
                                            FORMATO OFICIO
                                        </span>
                                    </div>
                                </div>

                                {/* Tabla Matriz Industrial (Filas = Clientes/Bahías, Columnas = Productos) */}
                                <table style={{
                                    width: '100%',
                                    borderCollapse: 'collapse',
                                    fontSize: '8pt',
                                    border: '2px solid #000000',
                                    backgroundColor: '#FFFFFF',
                                    color: '#000000'
                                }}>
                                    <thead>
                                        {/* Fila 1: Encabezados de Columna con ACCOUNTING ID Destacado */}
                                        <tr style={{ backgroundColor: '#E2E8F0', borderBottom: '2px solid #000000' }}>
                                            <th style={{ width: '44px', padding: '5px 2px', textAlign: 'center', fontWeight: 900, border: '1px solid #475569', color: '#000000', fontSize: '8pt' }}>
                                                LUGAR
                                            </th>
                                            <th style={{ width: '215px', padding: '5px 6px', textAlign: 'left', fontWeight: 900, border: '1px solid #475569', color: '#000000', fontSize: '8pt' }}>
                                                SUCURSAL / CLIENTE ({activeOrdersInCell.length})
                                            </th>
                                            <th style={{ width: '26px', padding: '5px 1px', textAlign: 'center', fontWeight: 900, border: '1px solid #475569', color: '#000000', fontSize: '8pt' }}>
                                                TIPO
                                            </th>
                                            {chunkProducts.map((prod) => {
                                                // null = sin registro en inventory_stocks → tratar como 0
                                                const invKg = prod.inventoryKg ?? 0;
                                                const invStr = invKg % 1 === 0 ? String(invKg) : invKg.toFixed(1);
                                                const famSummary = colFamilyMap.get(prod.id) || null;
                                                const hasFamStock = Boolean(famSummary && famSummary.siblingsWithStock.length > 0 && famSummary.familyStock > 0);
                                                const invColor = invKg > 0 ? '#15803D' : hasFamStock ? '#B45309' : '#B91C1C';
                                                return (
                                                    <th
                                                        key={prod.id}
                                                        style={{
                                                            padding: '4px 3px',
                                                            textAlign: 'center',
                                                            fontWeight: 900,
                                                            border: '1px solid #475569',
                                                            color: '#000000',
                                                            fontSize: '7.8pt',
                                                            lineHeight: '1.25'
                                                        }}
                                                    >
                                                        <span style={{ color: invColor, fontWeight: 900, fontSize: '7.5pt' }}>
                                                            {`INV[${invStr}]`}
                                                        </span>
                                                        {' '}{prod.displayName}
                                                    </th>
                                                );
                                            })}
                                        </tr>
                                    </thead>

                                    <tbody>
                                        {activeOrdersInCell.map((ord, oIdx) => {
                                            // Zebra striping industrial de alto contraste B/N para impresoras láser de planta
                                            const rowBg = oIdx % 2 === 0 ? '#FFFFFF' : '#CBD5E1';

                                            return (
                                                <tr key={ord.id} style={{ backgroundColor: rowBg, minHeight: '30px' }}>
                                                    {/* Bahía / Lugar en suelo (Numeración clara y prominente) */}
                                                    <td style={{ textAlign: 'center', padding: '4px 2px', border: '1px solid #64748B', fontWeight: 900, fontSize: '9.5pt', color: '#0F172A' }}>
                                                        {ord.space_label}
                                                    </td>

                                                    {/* Sucursal del Cliente (Estricto: nombre completo sin truncar + Sello Cuidado Especial) */}
                                                    <td style={{ textAlign: 'left', padding: '4px 6px', border: '1px solid #64748B', color: '#000000', width: '215px', minWidth: '190px', maxWidth: '230px' }} title={ord.branch_name}>
                                                        <div style={{ fontWeight: 800, fontSize: '8.3pt', lineHeight: '1.15', whiteSpace: 'normal', wordBreak: 'break-word', color: '#000000', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                                                            <span style={{ flex: 1, minWidth: 0 }}>{ord.branch_name}</span>
                                                            <span style={{ flexShrink: 0, display: 'inline-flex' }}>
                                                                <SpecialClientBadge state={ord.special_attention} variant="print-stamp" />
                                                            </span>
                                                        </div>
                                                    </td>

                                                    {/* Tipo (I = Institucional, H = Hogar) */}
                                                    <td style={{ textAlign: 'center', padding: '4px 1px', border: '1px solid #64748B', fontWeight: 800, fontSize: '8.2pt', color: '#000000' }}>
                                                        {ord.client_type}
                                                    </td>

                                                    {/* Columnas de Productos (NORMALIZADO A KG + CASILLA CHECK LEAN) */}
                                                    {chunkProducts.map((prod) => {
                                                        const demand = prod.orderDemand[ord.id];
                                                        if (demand && demand.kgQuantity > 0) {
                                                            return (
                                                                <td
                                                                    key={prod.id}
                                                                    style={{
                                                                        textAlign: 'center',
                                                                        padding: '3px 2px',
                                                                        border: '1px solid #64748B',
                                                                        color: '#000000',
                                                                        position: 'relative',
                                                                        verticalAlign: 'middle'
                                                                    }}
                                                                >
                                                                    {/* Casilla de marcación física con bolígrafo para el alistador [ ] */}
                                                                    <div style={{ position: 'absolute', top: '1px', right: '3px', fontSize: '6.5pt', color: '#64748B', fontWeight: 700 }}>
                                                                        [  ]
                                                                    </div>

                                                                    {/* Cantidad Prominente en KG / UN (con espacio tipográfico Lean y alto contraste) */}
                                                                    <div style={{ fontWeight: 900, fontSize: '9.5pt', marginTop: '2px', color: '#000000', letterSpacing: '0.01em' }}>
                                                                        {demand.displayQty} {demand.unit}
                                                                    </div>

                                                                    {/* Especificación Culinaria/Operativa Limpia con Badge Ambar de Atención */}
                                                                    {demand.note && (
                                                                        <div style={{ fontSize: '6.8pt', color: '#1E293B', lineHeight: '1.15', marginTop: '2px', fontWeight: 700, backgroundColor: '#FEF3C7', padding: '1px 3px', borderRadius: '3px', display: 'inline-block' }}>
                                                                            {demand.note}
                                                                        </div>
                                                                    )}

                                                                    {/* Badge 2: Nota Excepcional de Alistamiento Fisico */}
                                                                    {demand.pickingNote && (
                                                                        <div style={{ fontSize: '6.5pt', color: '#0F172A', lineHeight: '1.15', marginTop: '2px', fontWeight: 800, backgroundColor: '#F1F5F9', border: '1px solid #94A3B8', padding: '1px 4px', borderRadius: '3px', display: 'inline-block' }}>
                                                                            {demand.pickingNote}
                                                                        </div>
                                                                    )}
                                                                </td>
                                                            );
                                                        }
                                                        return (
                                                            <td
                                                                key={prod.id}
                                                                style={{
                                                                    border: '1px solid #CBD5E1',
                                                                    padding: '3px 2px',
                                                                    textAlign: 'center'
                                                                }}
                                                            />
                                                        );
                                                    })}
                                                </tr>
                                            );
                                        })}
                                    </tbody>

                                    {/* Fila de Totales por Producto + GRAN TOTAL DE HOJA POKA-YOKE */}
                                    <tfoot>
                                        <tr style={{ backgroundColor: '#E2E8F0', borderTop: '2px solid #000000', fontWeight: 900 }}>
                                            <td colSpan={3} style={{ textAlign: 'left', padding: '4px 6px', border: '1px solid #475569', fontSize: '8pt', color: '#000000', letterSpacing: '0.02em' }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                    <span>PRODUCTOS ({chunkProducts.length})</span>
                                                    <span style={{ fontWeight: 900, color: '#0D7A57', backgroundColor: '#FFFFFF', padding: '2px 6px', borderRadius: '4px', border: '1px solid #CBD5E1' }}>
                                                        TOTAL HOJA: {sheetTotalKg.toLocaleString('es-CO')} KG
                                                    </span>
                                                </div>
                                            </td>
                                            {chunkProducts.map((prod) => {
                                                const colSum = activeOrdersInCell.reduce((sum, ord) => sum + (prod.orderDemand[ord.id]?.kgQuantity || 0), 0);
                                                const sumStr = colSum > 0 
                                                    ? (colSum % 1 === 0 ? colSum.toString() : Number(colSum.toFixed(2)).toLocaleString('es-CO')) + ' ' + prod.unit 
                                                    : '-';

                                                return (
                                                    <td
                                                        key={prod.id}
                                                        style={{
                                                            textAlign: 'center',
                                                            padding: '4px 2px',
                                                            border: '1px solid #475569',
                                                            fontSize: '8.2pt',
                                                            color: '#000000',
                                                            fontWeight: 900,
                                                            backgroundColor: '#E2E8F0'
                                                        }}
                                                    >
                                                        {sumStr}
                                                    </td>
                                                );
                                            })}
                                        </tr>
                                    </tfoot>
                                </table>
                                        </>
                                    );
                                })()}

                                {(() => {
                                    const sheetProdIds = new Set(chunkProducts.map(p => p.id));
                                    const sheetFamilyRoots = new Set(chunkProducts.map(p => getFamilyRootId({ id: p.id, parent_id: p.parentId })));
                                    const seenExtraIds = new Set<string>();
                                    const stockOnlySiblings: Array<{ id: string; name: string; accountingId: number | string | null; stock: number; unit: string }> = [];
                                    familyCatalog.forEach(m => {
                                        if (!m?.id || seenExtraIds.has(m.id) || sheetProdIds.has(m.id)) return;
                                        seenExtraIds.add(m.id);
                                        if (!sheetFamilyRoots.has(getFamilyRootId(m))) return;
                                        const st = Number(inventoryMap[m.id] || 0);
                                        if (st > 0) {
                                            stockOnlySiblings.push({
                                                id: m.id,
                                                name: m.name,
                                                accountingId: m.accounting_id ?? null,
                                                stock: Number(st.toFixed(2)),
                                                unit: normalizeFamilyBaseUnit(m.unit_of_measure)
                                            });
                                        }
                                    });
                                    if (stockOnlySiblings.length === 0) return null;
                                    return (
                                        <div style={{
                                            marginTop: '3px',
                                            padding: '2px 6px',
                                            backgroundColor: '#FFFBEB',
                                            border: '1px solid #FCD34D',
                                            borderRadius: '3px',
                                            fontSize: '6.5pt',
                                            color: '#78350F',
                                            fontWeight: 700,
                                            whiteSpace: 'nowrap',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            WebkitPrintColorAdjust: 'exact',
                                            printColorAdjust: 'exact'
                                        }}>
                                            Bodega familia sin pedido en hoja:{' '}
                                            {stockOnlySiblings.map((s, idx) => (
                                                <span key={s.id}>
                                                    {idx > 0 ? ' · ' : ''}
                                                    <strong>{s.name}</strong>{s.accountingId ? ` #${s.accountingId}` : ''} ({s.stock % 1 === 0 ? s.stock : s.stock.toFixed(1)} {s.unit})
                                                </span>
                                            ))}
                                        </div>
                                    );
                                })()}

                                {/* Pie de Página con Control Relativo por Célula + Leyenda de Cuidado Especial */}
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px', fontSize: '6.3pt', color: '#475569', fontWeight: '600', gap: '8px' }}>
                                    <div>
                                        CÉLULA: <strong style={{ color: '#0F172A' }}>{cellName}</strong> &bull; Hoja {chunkIdx + 1} de {totalChunksForCell}
                                    </div>
                                    <div style={{ color: '#0F172A', fontWeight: 800, letterSpacing: '-0.01em' }}>
                                        [NUE] Nuevo (1-3) &bull; [PQR] Reclamo Reciente &bull; [SEG] Seguimiento Consumo &rarr; Cuidado 1A, Peso Exacto y Canastilla Limpia
                                    </div>
                                    <div>
                                        Pág. Global {sheetGlobalIdx + 1} de {printableSheets.length}
                                    </div>
                                </div>
                            </div>
                        );
                    })
                )}
            </div>
        </div>
    );
}
