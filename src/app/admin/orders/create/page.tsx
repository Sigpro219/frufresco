'use client';

import { useState, useEffect, Suspense, useRef, useMemo } from 'react';
import { isInsidePolygon, Point } from '@/lib/geoUtils';
import { translations, Locale } from '@/lib/translations';
import { supabase } from '@/lib/supabase';
import { useRouter, useSearchParams } from 'next/navigation';
import { formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import {
    formatShortDeliveryDateLabel,
    hasNonWorkingDayJump,
    normalizeDateOnly,
} from '@/lib/orders/deliveryDatePrintGuard';
import { triggerStagingSpaceRebalance } from '@/lib/stagingSpaceAllocator';
import { sanitizeDocText, resolveClientProfile, findBestProductMatch, findBestProductMatchDetails, recordLearningMemory } from '@/lib/orders/order-parser-engine';
import { GENERAL_INSTITUCIONAL_ID, CLIENTES_HOGAR_ID } from '@/lib/pricingUtils';
import { formatTimeWindow, LogisticsData } from '@/lib/logistics-parser';
import Link from 'next/link';
import { resolvePhysicalInstruction, buildDualUnitMetadata, cleanPhysicalInstruction, getStructuredSpecKey, isColsubsidioProfile } from '@/lib/orderUtils';
import {
    matchItemsToTextLines,
    scrollChildIntoContainer,
    type StagingAuditItemLike
} from '@/lib/orders/stagingHighlightMatcher';
import {
    resolveCanonicalConversion,
    computeLineWeightKg,
    getSafeProductMinSaleKg,
    extractPackWeightKgFromText,
    normalizeCanonicalUnit,
    isKgUnitName,
    hasExplicitLibraWord,
    hasWholeWord
} from '@/lib/orders/unitConversionEngine';
import { Map as GoogleMapComponent, Marker } from '@vis.gl/react-google-maps';
import { 
    MapPin, 
    X, 
    CheckCircle2, 
    Map as MapIcon, 
    Loader2,
    FileText,
    Building2,
    Home,
    RefreshCw,
    RotateCcw,
    AlertTriangle,
    Info,
    Calculator,
    FolderOpen,
    Sparkles,
    Settings,
    ChevronLeft,
    ChevronDown,
    ArrowLeft,
    Trash2,
    Plus,
    Check,
    MessageSquare,
    Phone,
    Mail,
    Globe,
    Coins,
    Scale,
    User,
    UserPlus,
    UploadCloud,
    Maximize2,
    Minimize2,
    Pencil,
    Package,
    PackageX,
    ShieldCheck,
    Tag,
    Zap,
    AlertCircle,
    FileCheck,
    ShoppingCart,
    Pin,
    Search,
    Truck,
    Eye,
    ExternalLink,
    Link2,
    Gift,
    Star,
    Users,
    Clipboard,
    Lock,
    Unlock,
    Calendar,
    Flame,
    Siren
} from 'lucide-react';
import { THEME, formatNumber, formatMoney } from '@/lib/adminTheme';
import VariantModal from '@/components/VariantModal';
import PdfCanvasViewer from '@/components/PdfCanvasViewer';
import ExcelTableViewer from '@/components/ExcelTableViewer';
import { getNextValidDeliveryDate, isValidDeliveryDate, calculateStandardMinDeliveryDate, formatDateToYYYYMMDD, getBogotaNow, parseStoreVacationConfig, StoreVacationConfig, isB2BSameDayExpressAvailable, getMaxFutureDeliveryDate } from '@/lib/colombianHolidays';
import { isSpreadsheetFile } from '@/lib/spreadsheets';

export const normalizeDocUnit = (unitStr: string): string => {
    if (!unitStr) return '';
    const u = unitStr.toLowerCase().trim().replace(/[^a-z0-9]/g, '');
    
    // Kilos / Kilogramos (KL, KLS, KG, KGS, KILO, KILOS, KILOGRAMO, KILOGRAMOS)
    if (u === 'kl' || u === 'kls' || u === 'kg' || u === 'kgs' || u.startsWith('kilo') || u.startsWith('kilogram')) {
        return 'Kg';
    }
    
    // Gramos (GR, GRS, G, GRAMO, GRAMOS)
    if (u === 'gr' || u === 'grs' || u === 'g' || u.startsWith('gram')) {
        return 'g';
    }
    
    // Libras (LB, LBS, LIBRA, LIBRAS)
    if (u === 'lb' || u === 'lbs' || u.startsWith('libra')) {
        return 'Libra';
    }
    
    // Unidades (UN, UND, UNDS, UD, UDS, UNI, UNIDAD, UNIDADES, PZA, PZAS, PIEZA)
    if (u === 'un' || u === 'und' || u === 'unds' || u === 'ud' || u === 'uds' || u === 'uni' || u.startsWith('unidad') || u.startsWith('pieza') || u === 'pza' || u === 'pzas') {
        return 'Unidad';
    }
    
    // Cubetas / Panales
    if (u.startsWith('cubeta') || u === 'cub' || u.startsWith('panal')) {
        return 'Cubeta';
    }
    
    // Paquetes / Atados / Manojo
    if (u.startsWith('paquet') || u === 'paq' || u === 'pqt' || u === 'pq' || u.startsWith('atado') || u.startsWith('manojo')) {
        return 'Paquete';
    }
    
    // Bolsas / Mallas
    if (u.startsWith('bolsa') || u === 'bol' || u.startsWith('malla')) {
        return 'Bolsa';
    }
    
    // Cajas / Canastillas
    if (u.startsWith('caja') || u === 'caj' || u.startsWith('canast')) {
        return 'Caja';
    }
    
    // Litros
    if (u === 'lt' || u === 'lts' || u === 'l' || u.startsWith('litro')) {
        return 'Litro';
    }
    
    // Docenas
    if (u.startsWith('docena') || u === 'doc') {
        return 'Docena';
    }
    
    return unitStr.trim();
};

const formatDetectedUnit = (qty: number, unit: string) => {
    const norm = normalizeDocUnit(unit);
    let cleanUnit = norm.toLowerCase();
    let suffix = qty === 1 ? 'detectado' : 'detectados';
    
    if (norm === 'Kg') {
        cleanUnit = qty === 1 ? 'kilo' : 'kilos';
        suffix = qty === 1 ? 'detectado' : 'detectados';
    } else if (norm === 'Unidad') {
        cleanUnit = qty === 1 ? 'unidad' : 'unidades';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Cubeta') {
        cleanUnit = qty === 1 ? 'cubeta' : 'cubetas';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Libra' || norm === 'Lb') {
        cleanUnit = qty === 1 ? 'libra' : 'libras';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'g') {
        cleanUnit = qty === 1 ? 'gramo' : 'gramos';
        suffix = qty === 1 ? 'detectado' : 'detectados';
    } else if (norm === 'Paquete') {
        cleanUnit = qty === 1 ? 'paquete' : 'paquetes';
        suffix = qty === 1 ? 'detectado' : 'detectados';
    } else if (norm === 'Bolsa') {
        cleanUnit = qty === 1 ? 'bolsa' : 'bolsas';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Caja') {
        cleanUnit = qty === 1 ? 'caja' : 'cajas';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Atado') {
        cleanUnit = qty === 1 ? 'atado' : 'atados';
        suffix = qty === 1 ? 'detectado' : 'detectados';
    } else if (norm === 'Canasta') {
        cleanUnit = qty === 1 ? 'canasta' : 'canastas';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Bandeja') {
        cleanUnit = qty === 1 ? 'bandeja' : 'bandejas';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Litro') {
        cleanUnit = qty === 1 ? 'litro' : 'litros';
        suffix = qty === 1 ? 'detectado' : 'detectados';
    } else if (norm === 'Docena') {
        cleanUnit = qty === 1 ? 'docena' : 'docenas';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else {
        cleanUnit = cleanUnit || (qty === 1 ? 'unidad' : 'unidades');
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    }
    
    return `${qty} ${cleanUnit} ${suffix}`;
};

const getAccountingIdDisplay = (product: any) => {
    if (!product) return '';
    if (product.accounting_id) {
        if (typeof product.accounting_id === 'number') {
            return product.accounting_id.toString();
        }
        const match = String(product.accounting_id).match(/\d+/);
        if (match) {
            return parseInt(match[0], 10).toString();
        }
        return String(product.accounting_id);
    }
    if (product.sku) {
        const skuMatch = product.sku.match(/^[A-Z]{2}-(\d+)/i);
        if (skuMatch) {
            return parseInt(skuMatch[1], 10).toString();
        }
    }
    return product.id || '';
};

const getParsedWeight = (text: string): number | null => {
    return extractPackWeightKgFromText(text);
};

export const formatWeightKg = (val: number | null | undefined): string => {
    if (val === null || val === undefined || isNaN(val)) return '0';
    const num = Number(val);
    const rounded = Math.round(num * 1000) / 1000;
    return rounded.toLocaleString('es-CO', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 3
    });
};

const getProductMinSaleKg = (product: any): number | null => {
    return getSafeProductMinSaleKg(product);
};

function CreateOrderContent() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const [loading, setLoading] = useState(false);
    const [isConfirmingImport, setIsConfirmingImport] = useState(false);
    const [isDirectConfirming, setIsDirectConfirming] = useState(false);
    const [showFormulaTooltip, setShowFormulaTooltip] = useState(false);

    // Safe math expression evaluator for Excel-style formulas (+900/24, =900/24, 15*12, etc.)
    const evaluateMathExpression = (val: string | number | null | undefined): number => {
        if (val === undefined || val === null || val === '') return 0;
        if (typeof val === 'number') return isNaN(val) ? 0 : val;
        
        let str = String(val).trim();
        if (!str) return 0;

        if (str.startsWith('=') || str.startsWith('+')) {
            str = str.substring(1).trim();
        }

        str = str.replace(/,/g, '.').replace(/x/gi, '*');

        if (!/^[\d\s.+\-*/()]+$/.test(str)) {
            const fallback = parseFloat(str.replace(/[^0-9.]/g, ''));
            return isNaN(fallback) ? 0 : fallback;
        }

        try {
            const result = new Function(`'use strict'; return (${str});`)();
            if (typeof result === 'number' && !isNaN(result) && isFinite(result)) {
                return parseFloat(result.toFixed(4));
            }
        } catch {
            const sanitized = str.replace(/[+\-*/]+$/, '');
            try {
                const result = new Function(`'use strict'; return (${sanitized});`)();
                if (typeof result === 'number' && !isNaN(result) && isFinite(result)) {
                    return parseFloat(result.toFixed(4));
                }
            } catch {
                const fallback = parseFloat(str);
                return isNaN(fallback) ? 0 : fallback;
            }
        }

        const fallback = parseFloat(str);
        return isNaN(fallback) ? 0 : fallback;
    };

    // Helpers to format inputs with thousands separator (.) and decimal (,)
    const formatQuantityDisplay = (qtyStr: string | number | undefined | null): string => {
        if (qtyStr === undefined || qtyStr === null || qtyStr === '') return '';
        
        if (typeof qtyStr === 'string' && (/[+\-*/=xX()]/.test(qtyStr) || qtyStr.endsWith(',') || qtyStr.endsWith('.'))) {
            return qtyStr;
        }

        let num: number;
        if (typeof qtyStr === 'number') {
            num = qtyStr;
        } else {
            const cleanStr = String(qtyStr).replace(/\./g, '').replace(',', '.');
            num = parseFloat(cleanStr);
        }

        if (isNaN(num)) return String(qtyStr);

        // Decimal precision: up to 3 digits after comma (supports 0.125 kg, etc.)
        const rounded = Math.round(num * 1000) / 1000;
        return rounded.toLocaleString('es-CO', {
            minimumFractionDigits: 0,
            maximumFractionDigits: 3
        });
    };

    const formatPriceDisplay = (price: number | string | undefined | null): string => {
        if (price === undefined || price === null || price === '') return '';
        
        if (typeof price === 'number') {
            const parts = price.toString().split('.');
            const integerPart = parts[0];
            const decimalPart = parts[1];
            const formattedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
            return decimalPart !== undefined ? `${formattedInteger},${decimalPart}` : formattedInteger;
        }

        const str = price.toString();
        const hasComma = str.includes(',');
        const hasDot = str.includes('.');

        if (hasComma) {
            const parts = str.replace(/\./g, '').split(',');
            const integerPart = parts[0];
            const decimalPart = parts[1];
            const formattedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
            return decimalPart !== undefined ? `${formattedInteger},${decimalPart}` : formattedInteger;
        } else if (hasDot) {
            const parts = str.split('.');
            const integerPart = parts[0];
            const decimalPart = parts[1];
            const formattedInteger = integerPart.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
            return decimalPart !== undefined ? `${formattedInteger},${decimalPart}` : formattedInteger;
        } else {
            return str.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
        }
    };

    // Data Sources
    const [clients, setClients] = useState<any[]>([]); // B2B Profiles
    const [b2cClients, setB2cClients] = useState<any[]>([]); // B2C Profiles
    const [products, setProducts] = useState<any[]>([]);
    const [conversions, setConversions] = useState<any[]>([]);
    const conversionsByProductMap = useMemo(() => {
        const map = new Map<string, any[]>();
        for (const c of conversions) {
            if (!c?.product_id) continue;
            const list = map.get(c.product_id);
            if (list) list.push(c);
            else map.set(c.product_id, [c]);
        }
        return map;
    }, [conversions]);
    const [contractPrices, setContractPrices] = useState<Record<string, number>>({});
    const [customPriceIds, setCustomPriceIds] = useState<Set<string>>(new Set());
    const [campaignPrices, setCampaignPrices] = useState<Record<string, { value: number; type: string; name: string }>>({});
    const [activePricingModel, setActivePricingModel] = useState<any>(null);
    const [isB2CDefault, setIsB2CDefault] = useState(false);
    const [isContractExpired, setIsContractExpired] = useState(false);
    const [activeEquivalenceRow, setActiveEquivalenceRow] = useState<number | null>(null);

    // Escenario 544: Colaboradores FruFresco (5% único + solo Deducción de Nómina + Modalidad Bodega/Domicilio)
    const [collaboratorsList, setCollaboratorsList] = useState<any[]>([]);
    const [isCollaboratorOrder, setIsCollaboratorOrder] = useState(false);
    const [selectedCollaboratorInfo, setSelectedCollaboratorInfo] = useState<any>(null);
    const [collabFulfillmentMode, setCollabFulfillmentMode] = useState<'delivery' | 'warehouse_pickup'>('delivery');

    // Form State
    const [clientType, setClientType] = useState(searchParams.get('type')?.toUpperCase() === 'B2C' ? 'B2C' : 'B2B');
    const isB2B = clientType === 'B2B';
    
    // B2B State
    const [selectedClient, setSelectedClient] = useState('');
    const [clientSearch, setClientSearch] = useState('');
    const [focusedClientIndex, setFocusedClientIndex] = useState(-1);
    const [branchFilterQuery, setBranchFilterQuery] = useState('');
    const [isBranchDropdownOpen, setIsBranchDropdownOpen] = useState(false);

    // B2C State
    const [b2cMode, setB2CMode] = useState<'search' | 'new'>('new');
    const [clientSearchB2C, setClientSearchB2C] = useState('');
    const [selectedClientB2C, setSelectedClientB2C] = useState('');
    const [loadingLastOrderB2C, setLoadingLastOrderB2C] = useState(false);
    const [focusedClientIndexB2C, setFocusedClientIndexB2C] = useState<number>(-1);
    const [guestInfo, setGuestInfo] = useState({ name: '', phone: '', address: '', city: 'Bogotá', email: '', nit: '', saveToDirectory: true }); // For B2C New

    // Client Exceptions (Product Nicknames & Notes) and Frequent Demand History
    const [clientExceptions, setClientExceptions] = useState<any[]>([]);
    const [clientFrequentProductMap, setClientFrequentProductMap] = useState<Record<string, { count: number; totalQty: number; nickname?: string }>>({});
    const [clientFrequentProductIds, setClientFrequentProductIds] = useState<string[]>([]);

    const activeCustomerId = selectedClient || (clientType === 'B2C' && selectedClientB2C ? selectedClientB2C : null);

    // SDD §21.3 / §39.3: Detección de sucursal o cliente con Remisión Obsequio (gift_remission -> $0 COP)
    const isGiftRemissionClient = useMemo(() => {
        if (clientType === 'B2B' && selectedClient) {
            const c = clients.find((cl: any) => cl.id === selectedClient);
            if (!c) return false;
            if (c.document_type === 'gift_remission' || c.logistics_data?.is_gift_remission || /\bOBSEQUIO\b/i.test(c.company_name || '')) return true;
            if (c.parent_id) {
                const parent = clients.find((cl: any) => cl.id === c.parent_id);
                if (parent?.document_type === 'gift_remission' || parent?.logistics_data?.is_gift_remission || /MATRIZ\s+OBSEQUIOS/i.test(parent?.company_name || '')) return true;
            }
            return false;
        }
        if (clientType === 'B2C' && b2cMode === 'search' && selectedClientB2C) {
            const c = b2cClients.find((cl: any) => cl.id === selectedClientB2C);
            return Boolean(c?.document_type === 'gift_remission' || c?.logistics_data?.is_gift_remission);
        }
        return false;
    }, [clientType, selectedClient, clients, b2cMode, selectedClientB2C, b2cClients]);

        // SDD §7.5.8 / §39.3: Naturaleza del Pedido (Venta Ordinaria, Reposición $0 COP o Formato Obsequio con Precio Interno)
    const [orderNature, setOrderNature] = useState<'regular' | 'replacement' | 'gift'>(
        (searchParams.get('replacement') === 'true' || searchParams.get('isReplacement') === 'true')
            ? 'replacement'
            : (searchParams.get('gift') === 'true' || searchParams.get('isGift') === 'true')
                ? 'gift'
                : 'regular'
    );
    const [giftRecipientName, setGiftRecipientName] = useState('');
    const [giftRecipientPhone, setGiftRecipientPhone] = useState('');
    const [giftMessage, setGiftMessage] = useState('');
    const isGiftOrder = orderNature === 'gift' || isGiftRemissionClient;
    const [parentOrderId, setParentOrderId] = useState<string | null>(
        searchParams.get('parentOrderId') || searchParams.get('parent_order_id') || null
    );
    const [parentOrderFriendlyId, setParentOrderFriendlyId] = useState<string | null>(
        searchParams.get('parentOrderSequence') || searchParams.get('parent_sequence') || null
    );
    const [clientPastOrders, setClientPastOrders] = useState<any[]>([]);
    const [loadingPastOrders, setLoadingPastOrders] = useState(false);

    useEffect(() => {
        if (!activeCustomerId) {
            setClientExceptions([]);
            setClientFrequentProductMap({});
            setClientFrequentProductIds([]);
            return;
        }
        async function fetchClientData() {
            try {
                // 1. Fetch exceptions/nicknames
                const { data: nicknames } = await supabase
                    .from('product_nicknames')
                    .select('*')
                    .eq('customer_id', activeCustomerId);
                if (nicknames) setClientExceptions(nicknames);

                // 2. Fetch purchase history stats for this client
                const { data: clientOrders } = await supabase
                    .from('orders')
                    .select('id')
                    .eq('profile_id', activeCustomerId)
                    .order('created_at', { ascending: false })
                    .limit(50);
                
                if (clientOrders && clientOrders.length > 0) {
                    const orderIds = clientOrders.map(o => o.id);
                    const { data: items } = await supabase
                        .from('order_items')
                        .select('product_id, quantity, nickname')
                        .in('order_id', orderIds);
                    
                    if (items) {
                        const freqMap: Record<string, { count: number; totalQty: number; nickname?: string }> = {};
                        items.forEach(it => {
                            if (!it.product_id) return;
                            if (!freqMap[it.product_id]) {
                                freqMap[it.product_id] = { count: 0, totalQty: 0, nickname: it.nickname || undefined };
                            }
                            freqMap[it.product_id].count += 1;
                            freqMap[it.product_id].totalQty += (Number(it.quantity) || 0);
                        });
                        setClientFrequentProductMap(freqMap);
                        const sortedIds = Object.keys(freqMap).sort((a, b) => freqMap[b].count - freqMap[a].count);
                        setClientFrequentProductIds(sortedIds);
                    }
                } else {
                    setClientFrequentProductMap({});
                    setClientFrequentProductIds([]);
                }
            } catch (err) {
                console.warn('Error loading client purchase history frequency:', err);
                setClientFrequentProductMap({});
                setClientFrequentProductIds([]);
            }
        }
        fetchClientData();
    }, [activeCustomerId]);

    // SDD §7.5.8: Carga de pedidos anteriores para vinculación obligatoria de reposición
    useEffect(() => {
        if (!activeCustomerId || orderNature !== 'replacement') {
            setClientPastOrders([]);
            return;
        }
        let isMounted = true;
        async function fetchPastOrders() {
            setLoadingPastOrders(true);
            try {
                const { data, error } = await supabase
                    .from('orders')
                    .select('id, sequence_id, created_at, delivery_date, total, status, admin_notes, order_items(id, product_id, quantity, unit, unit_price, nickname, variant_label, products(id, name, unit_of_measure, weight_kg))')
                    .eq('profile_id', activeCustomerId)
                    .order('created_at', { ascending: false })
                    .limit(20);
                if (!error && data && isMounted) {
                    setClientPastOrders(data);
                    if (parentOrderId) {
                        const matched = data.find((o: any) => o.id === parentOrderId || String(o.sequence_id) === String(parentOrderId));
                        if (matched) {
                            if (parentOrderId !== matched.id) setParentOrderId(matched.id);
                            setParentOrderFriendlyId(String(matched.sequence_id));
                        }
                    }
                }
            } catch (err) {
                console.error('Error fetching client past orders for replacement:', err);
            } finally {
                if (isMounted) setLoadingPastOrders(false);
            }
        }
        fetchPastOrders();
        return () => { isMounted = false; };
    }, [activeCustomerId, orderNature, parentOrderId]);

    const handleToggleOrderNature = (nature: 'regular' | 'replacement' | 'gift') => {
        setOrderNature(nature);
        if (nature === 'replacement') {
            // Forzar $0 COP únicamente en Reposiciones por Garantía
            setCart(prev => prev.map(item => ({
                ...item,
                price: 0,
                observations: item.observations ? item.observations : 'Reposición de Garantía ($0 COP)'
            })));
            showToast('Modo Reposición Activo: Todos los productos se liquidarán a $0 COP.', 'info');
        } else {
            // Restaurar precios reales de catálogo/acuerdo tanto en Venta Ordinaria como en Formato Obsequio
            setParentOrderId(null);
            setParentOrderFriendlyId(null);
            setCart(prev => prev.map(item => {
                const p = item.product;
                const rePrice = (contractPrices[p.id] !== undefined && contractPrices[p.id] !== null && contractPrices[p.id] > 0)
                    ? contractPrices[p.id]
                    : 0;
                return {
                    ...item,
                    price: rePrice,
                    observations: nature === 'gift' ? 'Formato Obsequio (Precio interno registrado · Imprime $0 en puerta)' : ''
                };
            }));
            if (nature === 'gift') {
                showToast('Modo Formato Obsequio Activo: Se registra el precio interno real y la remisión de entrega saldrá sin precios ($0 en puerta).', 'info');
            } else {
                showToast('Modo Venta Ordinaria Restaurado.', 'info');
            }
        }
    };

    const handleImportItemsFromParentOrder = (pOrder: any) => {
        if (!pOrder?.order_items || pOrder.order_items.length === 0) {
            showToast('El pedido seleccionado no tiene artículos registrados.', 'info');
            return;
        }
        const itemsToAdd: any[] = [];
        for (const oi of pOrder.order_items) {
            const prod = oi.products || products.find((p: any) => p.id === oi.product_id);
            if (!prod) continue;
            itemsToAdd.push({
                product: prod,
                qty: Number(oi.quantity || 1),
                originalQty: Number(oi.quantity || 1),
                originalUnit: oi.unit || prod.unit_of_measure || 'Kg',
                conversion_factor: 1,
                price: 0,
                variant_label: oi.variant_label || undefined,
                nickname: oi.nickname || prod.name,
                observations: `Reposición ampara Pedido #${pOrder.sequence_id}`
            });
        }
        if (itemsToAdd.length === 0) {
            showToast('No se pudieron vincular los artículos del pedido con el catálogo activo.', 'error');
            return;
        }
        setCart(itemsToAdd);
        showToast(`Se cargaron ${itemsToAdd.length} artículos del Pedido #${pOrder.sequence_id} a $0 COP. Elimina los ítems conformes y ajusta cantidades de los averiados.`, 'success');
    };

    // --- CUSTOMER STRUCTURED PREFERENCES (PINNED COMBINATIONS) ---
    const [savingPreference, setSavingPreference] = useState(false);

    const handleSaveCustomerOptionPreference = async (productId: string, optionsToSave: Record<string, string>, clear: boolean = false) => {
        if (!activeCustomerId) {
            alert('Debe seleccionar un cliente antes de fijar una preferencia.');
            return;
        }
        setSavingPreference(true);
        try {
            const exc = clientExceptions.find(e => e.product_id === productId);
            const targetProd = products.find(p => p.id === productId) || selectedProductForModal;
            const validConfigNames = new Set<string>(
                Array.isArray(targetProd?.options_config)
                    ? targetProd.options_config.map((o: { name?: string }) => String(o.name || '').toLowerCase())
                    : []
            );
            const filteredOptions: Record<string, string> = {};
            if (!clear && optionsToSave && typeof optionsToSave === 'object') {
                Object.entries(optionsToSave).forEach(([k, v]) => {
                    if (
                        !k.startsWith('_') &&
                        k !== 'nota_alistamiento' &&
                        k !== 'Nota alistamiento' &&
                        k !== 'Nota de alistamiento' &&
                        validConfigNames.has(k.toLowerCase()) &&
                        typeof v === 'string' &&
                        v.trim() &&
                        !(k.toLowerCase().includes('madura') && /^madur[oa]$/i.test(v.trim()))
                    ) {
                        filteredOptions[k] = v.trim();
                    }
                });
            }
            const optionsPayload = clear ? {} : filteredOptions;
            
            let newRecord: Record<string, unknown> | null = null;
            if (exc?.id) {
                const rawNote = (exc.picking_note || '').trim();
                const shouldClearRedundantNote = !clear && Object.keys(optionsPayload).length > 0 && (
                    /^(madur[oa]s?|pint[oó]n[ae]?s?|verdes?|muy\s*verde|grandes?|muy\s*grande|med|median[oa]s?|peq|peque[ñn][oa]s?|jumbo|bandeja|a\s*granel|unidad|(?:und(?:\.|idad)?\s*[x*]?\s*|de\s*|[x*]\s*)?\d{2,4}\s*(?:grs?\.?|gramos?|g)?|(?:mad\s*)?und\s*x\s*1\.8\s*kg)$/i.test(rawNote)
                );
                const updateFields: Record<string, unknown> = { preferred_options: optionsPayload };
                if (shouldClearRedundantNote) updateFields.picking_note = null;
                const { data, error } = await supabase
                    .from('product_nicknames')
                    .update(updateFields)
                    .eq('id', exc.id)
                    .select()
                    .single();
                if (error) throw error;
                newRecord = data;
            } else {
                const { data, error } = await supabase
                    .from('product_nicknames')
                    .insert({
                        customer_id: activeCustomerId,
                        product_id: productId,
                        preferred_options: optionsPayload,
                        nickname: null,
                        picking_note: null
                    })
                    .select()
                    .single();
                if (error) throw error;
                newRecord = data;
            }

            // Update local React state immediately
            setClientExceptions(prev => {
                const idx = prev.findIndex(e => e.product_id === productId);
                if (idx >= 0) {
                    const copy = [...prev];
                    copy[idx] = newRecord || { ...copy[idx], preferred_options: optionsPayload };
                    return copy;
                }
                return [...prev, newRecord];
            });

            if (clear) {
                // If cleared, inform operator
            }
        } catch (err: any) {
            console.error('Error saving customer preference:', err);
            alert('Error al guardar preferencia de cliente: ' + (err.message || err));
        } finally {
            setSavingPreference(false);
        }
    };

    const [focusedProductIndex, setFocusedProductIndex] = useState(-1);
    const productSuggestionsListRef = useRef<HTMLDivElement>(null);

    // Auto-scroll the suggestions list so the keyboard-focused item is always in view
    useEffect(() => {
        if (focusedProductIndex >= 0 && productSuggestionsListRef.current) {
            const container = productSuggestionsListRef.current;
            const targetItem = container.children[focusedProductIndex] as HTMLElement;
            if (targetItem) {
                targetItem.scrollIntoView({
                    block: 'nearest',
                    behavior: 'smooth'
                });
            }
        }
    }, [focusedProductIndex]);

    const [latitude, setLatitude] = useState<number | null>(null);
    const [longitude, setLongitude] = useState<number | null>(null);
    const [isGettingLocation, setIsGettingLocation] = useState(false);
    const [showMapPicker, setShowMapPicker] = useState(false);
    const [lastGeocodedAddress, setLastGeocodedAddress] = useState('');
    const [editableAddress, setEditableAddress] = useState('');
    const [hasCoverageOverride, setHasCoverageOverride] = useState(false);
    const [coverageOverrideReason, setCoverageOverrideReason] = useState('');
    const [isOverrideMode, setIsOverrideMode] = useState(false);
    const [createdB2CProfileId, setCreatedB2CProfileId] = useState<string | null>(null);
    const [draftClientType, setDraftClientType] = useState('b2c_client');


    // Scarcity Locked SKUs State
    const [scarcityLockedMap, setScarcityLockedMap] = useState<Record<string, any>>({});

    useEffect(() => {
        const fetchScarcityMap = async () => {
            try {
                const { data } = await supabase
                    .from('app_settings')
                    .select('value')
                    .eq('key', 'scarcity_locked_skus')
                    .single();
                if (data?.value) {
                    const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
                    setScarcityLockedMap(parsed || {});
                }
            } catch (err) {
                console.error('Error fetching scarcity map in orders create:', err);
            }
        };
        fetchScarcityMap();
    }, []);

    // Payment Method State
    const [paymentMethod, setPaymentMethod] = useState('contra_entrega');
    const [maxOrderHogarCod, setMaxOrderHogarCod] = useState(400000);

    // Search States
    const [productSearch, setProductSearch] = useState('');

    const [originSource, setOriginSource] = useState(searchParams.get('source') || 'phone'); // phone, whatsapp, email
    const [allowSundaysDelivery, setAllowSundaysDelivery] = useState(false);
    const [allowHolidaysDelivery, setAllowHolidaysDelivery] = useState(false);
    const [storeVacationConfig, setStoreVacationConfig] = useState<StoreVacationConfig | null>(null);
    const [cutoffRulesEnabled, setCutoffRulesEnabled] = useState(true);
    const [minDeliveryDate, setMinDeliveryDate] = useState(() => {
        return calculateStandardMinDeliveryDate(true, 20, false, false);
    });
    const [deliveryDate, setDeliveryDate] = useState(minDeliveryDate);

    useEffect(() => {
        async function fetchDeliverySettings() {
            try {
                const { data: settingsData } = await supabase
                    .from('app_settings')
                    .select('key, value')
                    .in('key', ['enable_cutoff_rules', 'cutoff_hour_admin', 'allow_sunday_deliveries', 'allow_holiday_deliveries', 'max_order_hogar_cod', 'store_vacation_config', 'b2c_delivery_allowed_days', 'max_future_delivery_days']);

                const cutoffEnabled = settingsData?.find(s => s.key === 'enable_cutoff_rules')?.value !== 'false';
                const cutoffHourAdminSetting = settingsData?.find(s => s.key === 'cutoff_hour_admin')?.value;
                const cutoffHourAdmin = cutoffHourAdminSetting ? parseInt(cutoffHourAdminSetting, 10) : 20;
                const allowSundays = settingsData?.find(s => s.key === 'allow_sunday_deliveries')?.value === 'true';
                const allowHolidays = settingsData?.find(s => s.key === 'allow_holiday_deliveries')?.value === 'true';
                const parsedVac = parseStoreVacationConfig(settingsData?.find(s => s.key === 'store_vacation_config')?.value);
                const maxCodVal = settingsData?.find(s => s.key === 'max_order_hogar_cod')?.value;
                if (maxCodVal) {
                    const parsed = parseInt(maxCodVal, 10);
                    if (!isNaN(parsed) && parsed > 0) setMaxOrderHogarCod(parsed);
                }

                setAllowSundaysDelivery(allowSundays);
                setAllowHolidaysDelivery(allowHolidays);
                setStoreVacationConfig(parsedVac);
                setCutoffRulesEnabled(cutoffEnabled);

                const dateStr = calculateStandardMinDeliveryDate(cutoffEnabled, cutoffHourAdmin, allowSundays, allowHolidays, parsedVac);

                setMinDeliveryDate(dateStr);
                setDeliveryDate(dateStr);
            } catch (err) {
                console.error("Error fetching delivery settings in manual orders:", err);
            }
        }
        fetchDeliverySettings();
    }, []);
    const [isSameDayExpress, setIsSameDayExpress] = useState(false);
    const [deliverySlot, setDeliverySlot] = useState('AM'); // AM or PM
    const [isManualDelivery, setIsManualDelivery] = useState(false);
    const [manualDeliveryTime, setManualDeliveryTime] = useState('');
    const [manualDeliveryMargin, setManualDeliveryMargin] = useState(15);
    const [manualDeliveryNote, setManualDeliveryNote] = useState('');
    const [dayRestrictionExceptionDate, setDayRestrictionExceptionDate] = useState<string | null>(null);
    const [b2cAllowedDays, setB2cAllowedDays] = useState<number[]>([1, 2, 3, 4, 5, 6]);
    const [maxFutureDays, setMaxFutureDays] = useState<number>(30);

    // Estilos para ocultar flechas del input number
    const hideSpinnersStyle = `
        input[type=number]::-webkit-inner-spin-button, 
        input[type=number]::-webkit-outer-spin-button { 
            -webkit-appearance: none; 
            margin: 0; 
        }
        input[type=number] {
            -moz-appearance: textfield;
        }
    `;
    const [adminNotes, setAdminNotes] = useState('');
    const [purchaseOrderNumber, setPurchaseOrderNumber] = useState('');
    const [solpedNumber, setSolpedNumber] = useState('');

    // MODAL STATE (For Product Variants)
    const [selectedProductForModal, setSelectedProductForModal] = useState<any | null>(null);
    const [substitutedFromProduct, setSubstitutedFromProduct] = useState<{ id: string; name: string; [key: string]: unknown } | null>(null);
    const [manageConversionsProduct, setManageConversionsProduct] = useState<any | null>(null);
    const [variantConfigProduct, setVariantConfigProduct] = useState<any | null>(null);
    const [modalQuantity, setModalQuantity] = useState<string | number>(1);
    const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
    const [modalUnit, setModalUnit] = useState('Kg');
    const [modalFactor, setModalFactor] = useState(1);
    const [editingCartIndex, setEditingCartIndex] = useState<number | null>(null);
    const [editingStagedItemId, setEditingStagedItemId] = useState<string | null>(null);
    const [editingStagedItemIdx, setEditingStagedItemIdx] = useState<number | null>(null);
    const firstSelectRef = useRef<HTMLSelectElement | null>(null);
    const productSearchInputRef = useRef<HTMLInputElement | null>(null);
    const [masterAttributes, setMasterAttributes] = useState<any[]>([]);
    const [allowOffAgreementPurchases, setAllowOffAgreementPurchases] = useState<boolean>(true);
    const [agreementProductIds, setAgreementProductIds] = useState<Set<string>>(new Set());

    // Staging Pareto Dropdown States
    const [activeDropdownRowIndex, setActiveDropdownRowIndex] = useState<number | null>(null);
    const [focusedDropdownItemIndex, setFocusedDropdownItemIndex] = useState(0);
    const [activeRowSearchQuery, setActiveRowSearchQuery] = useState<string | null>(null);
    const searchQueryCacheRef = useRef<Map<string, any[]>>(new Map());
    const stagedProductInputRefs = useRef<(HTMLInputElement | null)[]>([]);
    const skipNextStagedBlurRef = useRef(false);
    const skipNextStagedQtyBlurRef = useRef<string | null>(null);

    // Escenario 494: Sincronización Visual de Auditoría Lado a Lado (Fondo + Borde + Rastro de Revisadas)
    const [activeAuditItemKey, setActiveAuditItemKey] = useState<string | null>(null);
    const [reviewedAuditItemKeys, setReviewedAuditItemKeys] = useState<Set<string>>(new Set());
    const whatsappPreviewScrollRef = useRef<HTMLDivElement>(null);

    const markAuditItemReviewed = (key: string) => {
        if (!key) return;
        setReviewedAuditItemKeys(prev => {
            if (prev.has(key)) return prev;
            const next = new Set(prev);
            next.add(key);
            return next;
        });
    };

    const focusRightStagedRowByKey = (key: string) => {
        setActiveAuditItemKey(key);
        const container = document.getElementById('staged-table-scroll-container');
        const targetRow = container?.querySelector(`[data-staged-key="${key}"]`) as HTMLElement | null;
        scrollChildIntoContainer(container, targetRow);
    };

    const getScoredProductsForQuery = (query: string) => {
        let raw = (query || '').trim();
        let extractedId = '';
        const idMatch = raw.match(/\(([^)]+)\)$/);
        if (idMatch) {
            extractedId = idMatch[1].trim().replace(/^#/, '').toLowerCase();
        }
        const cleanQuery = raw.replace(/\s*\([^)]*\)$/, '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        const directIdQuery = !extractedId && /^#?\d{1,6}$/.test(raw)
            ? raw.replace(/^#/, '').toLowerCase()
            : '';

        const isStrictAgreement = !allowOffAgreementPurchases && !isGiftRemissionClient && agreementProductIds.size > 0;
        const isB2CHogarMode = clientType === 'B2C' && !isGiftRemissionClient;
        const basePool = isB2CHogarMode ? products.filter(p => (p as any).show_on_web !== false) : products;
        const eligibleProducts = isStrictAgreement
            ? basePool.filter(p => agreementProductIds.has(p.id))
            : basePool;

        const cacheKey = `${cleanQuery}_${extractedId}_${eligibleProducts.length}_${clientExceptions.length}_${isStrictAgreement ? 'strict' : 'open'}_${isB2CHogarMode ? 'hogar' : 'b2b'}`;
        if (searchQueryCacheRef.current.has(cacheKey)) {
            return searchQueryCacheRef.current.get(cacheKey)!;
        }

        if (!cleanQuery && !extractedId) {
            const defaultResults = [...eligibleProducts].sort((a, b) => {
                const freqA = clientFrequentProductMap[a.id]?.count || 0;
                const freqB = clientFrequentProductMap[b.id]?.count || 0;
                if (freqB !== freqA) return freqB - freqA;
                return (a.name || '').localeCompare(b.name || '');
            }).slice(0, 12);
            searchQueryCacheRef.current.set(cacheKey, defaultResults);
            return defaultResults;
        }

        const phoneticQuery = cleanQuery.replace(/z/g, 's').replace(/ce/g, 'se').replace(/ci/g, 'si');
        const queryTokens = phoneticQuery.split(/\s+/).filter(Boolean);

        const matched = eligibleProducts.filter(p => {
            const normName = (p.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const phoneticName = normName.replace(/z/g, 's').replace(/ce/g, 'se').replace(/ci/g, 'si');
            const normSku = (p.sku || '').toLowerCase();
            const normAcc = (getAccountingIdDisplay(p) || '').toLowerCase();
            const normKeywords = ((p as any).keywords || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/z/g, 's');
            const exc = clientExceptions.find(e => e.product_id === p.id);
            const normNickname = exc?.nickname ? exc.nickname.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") : '';
            const phoneticNickname = normNickname.replace(/z/g, 's').replace(/ce/g, 'se').replace(/ci/g, 'si');

            if (extractedId && (normAcc === extractedId || normSku === extractedId)) {
                return true;
            }

            if (directIdQuery && (normAcc === directIdQuery || normAcc.startsWith(directIdQuery) || normSku === directIdQuery)) {
                return true;
            }

            if (!cleanQuery) return false;

            // 1. Coincidencia contigua directa
            if (
                normName.includes(cleanQuery) ||
                normSku.includes(cleanQuery) ||
                normAcc.includes(cleanQuery) ||
                normNickname.includes(cleanQuery)
            ) {
                return true;
            }

            // 2. Coincidencia fonética (ej. tusa <-> tuza)
            if (
                phoneticName.includes(phoneticQuery) ||
                phoneticNickname.includes(phoneticQuery) ||
                normKeywords.includes(phoneticQuery)
            ) {
                return true;
            }

            // 3. Coincidencia multi-token (todas las palabras coinciden en cualquier orden)
            if (queryTokens.length > 0) {
                const matchesAll = queryTokens.every(tok => 
                    phoneticName.includes(tok) ||
                    phoneticNickname.includes(tok) ||
                    normKeywords.includes(tok) ||
                    normSku.includes(tok) ||
                    normAcc.includes(tok)
                );
                if (matchesAll) return true;
            }

            return false;
        });

        if (matched.length === 0) {
            return [];
        }

        const finalResults = matched.sort((a, b) => {
            const excA = clientExceptions.find(e => e.product_id === a.id);
            const excB = clientExceptions.find(e => e.product_id === b.id);
            const freqA = clientFrequentProductMap[a.id];
            const freqB = clientFrequentProductMap[b.id];

            let scoreA = 0;
            let scoreB = 0;

            const normNameA = (a.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
            const normNameB = (b.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

            const wordsA = normNameA.split(/\s+/).filter(Boolean);
            const wordsB = normNameB.split(/\s+/).filter(Boolean);
            const queryWords = cleanQuery.split(/\s+/).filter(Boolean);

            const phoneticA = normNameA.replace(/z/g, 's').replace(/ce/g, 'se').replace(/ci/g, 'si');
            const phoneticB = normNameB.replace(/z/g, 's').replace(/ce/g, 'se').replace(/ci/g, 'si');
            const phoneticWordsA = phoneticA.split(/\s+/).filter(Boolean);
            const phoneticWordsB = phoneticB.split(/\s+/).filter(Boolean);

            if (queryWords.length > 0) {
                const hasAllWordsA = queryWords.every(qw => wordsA.includes(qw)) || queryTokens.every(qt => phoneticWordsA.includes(qt));
                const hasAllWordsB = queryWords.every(qw => wordsB.includes(qw)) || queryTokens.every(qt => phoneticWordsB.includes(qt));
                if (hasAllWordsA) scoreA += 10000;
                if (hasAllWordsB) scoreB += 10000;

                if (wordsA[0] === queryWords[0] || (phoneticWordsA[0] && phoneticWordsA[0] === queryTokens[0])) scoreA += 5000;
                if (wordsB[0] === queryWords[0] || (phoneticWordsB[0] && phoneticWordsB[0] === queryTokens[0])) scoreB += 5000;
            }

            const targetIdMatch = extractedId || directIdQuery || (/^\d{1,6}$/.test(cleanQuery) ? cleanQuery : '');
            if (targetIdMatch) {
                const accA = (getAccountingIdDisplay(a) || '').toLowerCase();
                const accB = (getAccountingIdDisplay(b) || '').toLowerCase();
                const skuA = (a.sku || '').toLowerCase();
                const skuB = (b.sku || '').toLowerCase();
                if (accA === targetIdMatch || skuA === targetIdMatch) scoreA += 100000;
                if (accB === targetIdMatch || skuB === targetIdMatch) scoreB += 100000;
            }

            if (cleanQuery && normNameA === cleanQuery) scoreA += 3000;
            if (cleanQuery && normNameB === cleanQuery) scoreB += 3000;

            if (cleanQuery && normNameA.startsWith(cleanQuery)) scoreA += 1000;
            if (cleanQuery && normNameB.startsWith(cleanQuery)) scoreB += 1000;

            if (agreementProductIds.has(a.id)) scoreA += 4000;
            if (agreementProductIds.has(b.id)) scoreB += 4000;

            if (excA) scoreA += 500;
            if (excB) scoreB += 500;

            if (freqA) scoreA += Math.min(freqA.count * 20, 300) + Math.min(freqA.totalQty, 100);
            if (freqB) scoreB += Math.min(freqB.count * 20, 300) + Math.min(freqB.totalQty, 100);

            if (scoreB !== scoreA) {
                return scoreB - scoreA;
            }
            return normNameA.localeCompare(normNameB);
        }).slice(0, 12);

        searchQueryCacheRef.current.set(cacheKey, finalResults);
        return finalResults;
    };

    useEffect(() => {
        if (focusedClientIndex >= 0) {
            const el = document.getElementById(`b2b-client-item-${focusedClientIndex}`);
            if (el) {
                el.scrollIntoView({ block: 'nearest' });
            }
        }
    }, [focusedClientIndex]);

    useEffect(() => {
        if (focusedClientIndexB2C >= 0) {
            const el = document.getElementById(`b2c-client-item-${focusedClientIndexB2C}`);
            if (el) {
                el.scrollIntoView({ block: 'nearest' });
            }
        }
    }, [focusedClientIndexB2C]);

    useEffect(() => {
        if (focusedProductIndex >= 0) {
            const el = document.getElementById(`main-product-suggestion-${focusedProductIndex}`);
            if (el) {
                el.scrollIntoView({ block: 'nearest' });
            }
        }
    }, [focusedProductIndex]);

    // Auto-scroll para el dropdown flotante de SKUs en la Mesa de Trabajo
    useEffect(() => {
        if (activeDropdownRowIndex !== null && focusedDropdownItemIndex >= 0) {
            const el = document.getElementById(`dropdown-item-${activeDropdownRowIndex}-${focusedDropdownItemIndex}`);
            if (el) {
                el.scrollIntoView({
                    block: 'nearest',
                    behavior: 'smooth'
                });
            }
        }
    }, [activeDropdownRowIndex, focusedDropdownItemIndex]);

    useEffect(() => {
        if (manageConversionsProduct) {
            setTimeout(() => {
                const qty1 = document.getElementById('new-conv-qty-1') as HTMLInputElement | null;
                if (qty1) {
                    qty1.focus();
                    qty1.select();
                }
            }, 100);
        }
    }, [manageConversionsProduct]);

    useEffect(() => {
        if (selectedProductForModal) {
            // Re-fetch latest conversions for this product to prevent stale cache
            supabase
                .from('product_conversions')
                .select('*')
                .eq('product_id', selectedProductForModal.id)
                .then(({ data, error }) => {
                    if (!error && data) {
                        setConversions(prev => {
                            const filtered = prev.filter(c => c.product_id !== selectedProductForModal.id);
                            return [...filtered, ...data];
                        });
                    }
                });

            // Auto-focus the first visible select or the quantity input (Parity with EmailDraftsModule)
            setTimeout(() => {
                const firstDomSelect = firstSelectRef.current || (document.getElementById('modal-select-0') as HTMLSelectElement | null);
                if (firstDomSelect) {
                    firstDomSelect.focus();
                } else {
                    const qtyInput = document.getElementById('modal-qty-input') as HTMLInputElement | null;
                    if (qtyInput) {
                        qtyInput.focus();
                        qtyInput.select();
                    }
                }
            }, 60);

            // Only reset modal states to defaults if we are NOT in editing mode or staging mode!
            if (editingCartIndex !== null || editingStagedItemId !== null) {
                return;
            }

            setModalQuantity('1');

            const baseUnit = selectedProductForModal.unit_of_measure || 'Kg';
            const isKgProduct = baseUnit.toLowerCase() === 'kg' || baseUnit.toLowerCase() === 'kilo' || baseUnit.toLowerCase() === 'kilogramo';
            const nominalWeight = !isKgProduct && selectedProductForModal.weight_kg && Number(selectedProductForModal.weight_kg) > 0
                ? Number(selectedProductForModal.weight_kg)
                : 1;
            setModalUnit(baseUnit);
            setModalFactor(nominalWeight);

            const initialOptions: Record<string, string> = {};
            if (selectedProductForModal.options_config) {
                selectedProductForModal.options_config.forEach((opt: any) => {
                    const isPresentation = opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad');
                    if (isPresentation) {
                        let matchedValue = opt.values?.find((v: string) => {
                            const clean = (v.includes('|') ? v.split('|')[0] : v).trim().toLowerCase();
                            return clean === baseUnit.toLowerCase() || (isKgProduct && (clean === 'kg' || clean === 'kilo' || clean === 'kilogramo'));
                        });

                        if (!matchedValue && isKgProduct) {
                            matchedValue = 'Kg';
                        }

                        if (!matchedValue) {
                            matchedValue = opt.values?.filter((v: string) => {
                                const clean = v.toLowerCase();
                                return !clean.includes('libra') && !clean.includes('pound') && !clean.includes('unidad web');
                            })[0] || '';
                        }
                        if (matchedValue) initialOptions[opt.name] = matchedValue;
                    }
                });
            }
            // Pre-populate with customer's structured preferred options and picking note if exist!
            const exc = clientExceptions.find(e => e.product_id === selectedProductForModal.id);
            if (exc?.preferred_options && typeof exc.preferred_options === 'object') {
                Object.entries(exc.preferred_options).forEach(([k, v]) => {
                    if (v) initialOptions[k] = String(v);
                });
            }
            if (exc?.picking_note && typeof exc.picking_note === 'string' && exc.picking_note.trim()) {
                initialOptions.nota_alistamiento = exc.picking_note.trim();
            }

            // SDD v1.9.177 / v1.9.305 (Escenario 324): 'Maduro'/'Madura' es la maduración implícita por defecto; nunca se preselecciona ni se persiste como variante
            Object.keys(initialOptions).forEach(k => {
                const cleanK = (String(initialOptions[k]).includes('|') ? String(initialOptions[k]).split('|')[0] : String(initialOptions[k])).toLowerCase().trim();
                if (k.toLowerCase().includes('madura') && (cleanK === 'maduro' || cleanK === 'madura')) {
                    delete initialOptions[k];
                }
            });

            setSelectedOptions(initialOptions);
        }
    }, [selectedProductForModal, editingCartIndex, editingStagedItemId, clientExceptions]);

    // Cart Logic
    const [cart, setCart] = useState<{
        product: any;
        qty: any;
        variant_label?: string;
        selected_options?: any;
        price?: number;
        originalQty?: number;
        originalUnit?: string;
        conversion_factor?: number;
        nickname?: string;
        picking_note?: string;
        delivery_note?: string;
        is_from_last_order?: boolean;
        observations?: string;
        deliverySchedule?: string;
        substituted_from?: { id: string; name: string; [key: string]: unknown };
    }[]>([]);
    const [deleteConfirm, setDeleteConfirm] = useState<{
        isOpen: boolean;
        productName: string;
        onConfirm: () => void;
    } | null>(null);

    const [duplicateConfirm, setDuplicateConfirm] = useState<{
        isOpen: boolean;
        product: any;
        qty: number;
        existingQty?: number;
        variantLabel?: string;
        optionsRaw?: any;
        unit?: string;
        factor?: number;
        existingIndex: number;
        substitutedFrom?: { id: string; name: string; [key: string]: unknown } | null;
    } | null>(null);

    const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
    const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => { setToast({ message, type }); };
    useEffect(() => {
        if (toast) {
            const timer = setTimeout(() => setToast(null), 5000);
            return () => clearTimeout(timer);
        }
    }, [toast]);

    // --- STAGING AREA STATE (Mesa de Trabajo) ---
    const [isStaging, setIsStaging] = useState(false);
    const [stagedItems, setStagedItems] = useState<any[]>([]);
    const [sortStagedAlpha, setSortStagedAlpha] = useState(false);
    const [duplicateStagedMatchConfirm, setDuplicateStagedMatchConfirm] = useState<{
        isOpen: boolean;
        product: any;
        stagedItemId: string;
        rowIndex: number;
        duplicateIndex: number;
        duplicateId?: string;
        pendingOptions?: any;
        pendingQty?: number;
        pendingUnit?: string;
        pendingFactor?: number;
        pendingVariantLabel?: string;
        openModalAfterKeep?: boolean;
        pendingSubstitutedFrom?: { id: string; name: string; [key: string]: unknown } | null;
    } | null>(null);
    const [selectedStagedIds, setSelectedStagedIds] = useState<string[]>([]);
    useEffect(() => {
        setSelectedStagedIds([]);
    }, [isStaging, stagedItems.length]);
    const [b2cGeofence, setB2cGeofence] = useState<Point[]>([]);
    const [outOfZone, setOutOfZone] = useState(false);
    const [parsingFile, setParsingFile] = useState(false);
    const [importValidation, setImportValidation] = useState<{
        clientInDocument: string,
        isMatch: boolean,
        documentType: 'PDF' | 'EXCEL' | 'CSV' | null,
        poNumber?: string | null,
        solpedNumber?: string | null,
        orderTypeLabel?: string | null,
        referencedCodes?: string[],
        deliveryDateInDocument?: string | null
    }>({ clientInDocument: '', isMatch: true, documentType: null });
    const [duplicateOrderMatch, setDuplicateOrderMatch] = useState<{
        order: any;
        matchedCode: string;
        matchType: 'OC' | 'SOLPED' | 'REFERENCE';
    } | null>(null);
    const [isCheckingDuplicates, setIsCheckingDuplicates] = useState(false);
    const [isLinkingDuplicate, setIsLinkingDuplicate] = useState(false);
    const [showMultiOrderModal, setShowMultiOrderModal] = useState(false);
    const [multiOrderDate1, setMultiOrderDate1] = useState('');
    const [multiOrderDate2, setMultiOrderDate2] = useState('');
    const [isCreatingMultiOrders, setIsCreatingMultiOrders] = useState(false);
    const [multiOrderSuccess, setMultiOrderSuccess] = useState<{ order1Id: string; order2Id: string } | null>(null);
    const [uploadedFileUrl, setUploadedFileUrl] = useState<string | null>(null);
    const [uploadedFile, setUploadedFile] = useState<File | null>(null);
    const [permanentDocumentUrl, setPermanentDocumentUrl] = useState<string | null>(null);
    const [showSideDocPreview, setShowSideDocPreview] = useState(true);
    const [showFloatingDoc, setShowFloatingDoc] = useState(false);
    const [isFloatingDocExpanded, setIsFloatingDocExpanded] = useState(false);
    const [digestionDuration, setDigestionDuration] = useState<string | null>(null);
    const [digestionModel, setDigestionModel] = useState<string | null>(null);
    const [aiInputTab, setAiInputTab] = useState<'file' | 'text'>('file');
    const [whatsappInputText, setWhatsappInputText] = useState<string>('');

    useEffect(() => {
        setActiveAuditItemKey(null);
        setReviewedAuditItemKeys(new Set());
    }, [uploadedFileUrl, whatsappInputText]);

    useEffect(() => {
        if (stagedItems.length === 0) {
            setActiveAuditItemKey(null);
            setReviewedAuditItemKeys(new Set());
        }
    }, [stagedItems.length]);

    const stagingAuditItems = useMemo<StagingAuditItemLike[]>(() => {
        return stagedItems.map((it: any) => ({
            key: it.id,
            label: it.originalName || it.rawText || it.productName || it.suggestedProduct?.name || '',
            quantity: it.originalQtyInFile ?? it.quantity,
            accountingId: it.suggestedProduct?.accounting_id || null,
            productName: it.suggestedProduct?.name || null
        }));
    }, [stagedItems]);

    const whatsappLineMatch = useMemo(
        () => matchItemsToTextLines(stagingAuditItems, whatsappInputText || ''),
        [stagingAuditItems, whatsappInputText]
    );

    const activeAuditLineIndex = activeAuditItemKey
        ? (whatsappLineMatch.itemKeyToLineIndex.get(activeAuditItemKey) ?? null)
        : null;

    useEffect(() => {
        if (activeAuditLineIndex === null || !whatsappPreviewScrollRef.current) return;
        const targetLine = whatsappPreviewScrollRef.current.querySelector(`[data-wa-line="${activeAuditLineIndex}"]`) as HTMLElement | null;
        scrollChildIntoContainer(whatsappPreviewScrollRef.current, targetLine);
    }, [activeAuditLineIndex]);

    // Global keyboard shortcuts: Alt+E → Editar Equivalencias, Alt+V → Editar Variantes, ESC → cerrar modales
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            // ── ESC: cierra modales en orden de prioridad (más específico → más general) ──
            if (e.key === 'Escape') {
                if (variantConfigProduct) { setVariantConfigProduct(null); return; }
                if (manageConversionsProduct) { setManageConversionsProduct(null); return; }
                if (selectedProductForModal) { e.preventDefault(); closeProductModal(); return; }
                if (showMapPicker) { setShowMapPicker(false); return; }
                if (showFloatingDoc) { setShowFloatingDoc(false); return; }
                if (deleteConfirm) { setDeleteConfirm(null); return; }
                if (duplicateConfirm) { setDuplicateConfirm(null); return; }
                if (duplicateStagedMatchConfirm) { setDuplicateStagedMatchConfirm(null); return; }
                return;
            }

            // ── ENTER: confirma modales de duplicados o eliminación rápida (Paridad con EmailDraftsModule) ──
            if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
                if (duplicateConfirm && duplicateConfirm.isOpen) {
                    e.preventDefault();
                    handleMergeDuplicateItem();
                    setTimeout(() => productSearchInputRef.current?.focus(), 60);
                    return;
                }
                if (duplicateStagedMatchConfirm && duplicateStagedMatchConfirm.isOpen) {
                    e.preventDefault();
                    handleMergeStagedDuplicateMatch();
                    return;
                }
                if (deleteConfirm && deleteConfirm.isOpen) {
                    e.preventDefault();
                    deleteConfirm.onConfirm();
                    setDeleteConfirm(null);
                    return;
                }
            }

            // Los atajos Alt solo aplican cuando el modal de producto está abierto
            if (!selectedProductForModal) return;

            // Alt+V → Editar Variantes
            if (e.altKey && (e.code === 'KeyV' || e.key === 'v' || e.key === 'V')) {
                if (!variantConfigProduct && !manageConversionsProduct) {
                    e.preventDefault();
                    setVariantConfigProduct(selectedProductForModal);
                }
                return;
            }

            // Alt+E → Editar Equivalencias
            if (e.altKey && (e.code === 'KeyE' || e.key === 'e' || e.key === 'E')) {
                if (!variantConfigProduct && !manageConversionsProduct) {
                    e.preventDefault();
                    setManageConversionsProduct(selectedProductForModal);
                }
                return;
            }
        };

        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [selectedProductForModal, variantConfigProduct, manageConversionsProduct, showMapPicker, showFloatingDoc, deleteConfirm, duplicateConfirm, duplicateStagedMatchConfirm]);

    useEffect(() => {
        loadData();
    }, []);

    useEffect(() => {
        async function fetchGeofence() {
            const { data } = await supabase.from('app_settings').select('value').eq('key', 'geofence_b2c_poly').single();
            if (data) setB2cGeofence(JSON.parse(data.value));
        }
        fetchGeofence();
    }, []);

    // Perform validation whenever coordinates change
    useEffect(() => {
        if (latitude && longitude && b2cGeofence.length > 0) {
            const inside = isInsidePolygon({ lat: latitude, lng: longitude }, b2cGeofence);
            setOutOfZone(!inside);
            if (inside) {
                setHasCoverageOverride(false);
                setCoverageOverrideReason('');
                setIsOverrideMode(false);
            }
        }
    }, [latitude, longitude, b2cGeofence]);

    // Resolve Contract / Pricing Model reactively via ultra-fast consolidated endpoint
    useEffect(() => {
        let isCancelled = false;

        async function resolveContract() {
            const isB2B = clientType === 'B2B';
            const activeId = isB2B ? selectedClient : selectedClientB2C;
            const todayBogota = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
            const checkDate = deliveryDate ? deliveryDate.split('T')[0] : todayBogota;

            // En B2B se exige cliente seleccionado para conocer acuerdo/lista; en B2C siempre aplica la lista minorista oficial de Hogar
            if (isB2B && !activeId) {
                setActivePricingModel(null);
                setIsB2CDefault(false);
                setIsContractExpired(false);
                setAllowOffAgreementPurchases(true);
                setContractPrices({});
                setAgreementProductIds(new Set());
                setCustomPriceIds(new Set());
                setCampaignPrices({});
                return;
            }

            try {
                const res = await fetch(`/api/orders/resolve-agreement-pricing?client_id=${activeId || ''}&order_date=${todayBogota}&delivery_date=${checkDate}&client_type=${clientType}`);
                if (!res.ok) throw new Error('Error en resolución de precios');
                const data = await res.json();
                if (isCancelled) return;

                if (data.success) {
                    const resolvedAllowOff = Boolean(data.allowOffAgreementPurchases);
                    const resolvedAgrSet = new Set<string>(data.agreementProductIds || []);
                    setActivePricingModel(data.resolvedModel);
                    setIsB2CDefault(Boolean(data.isB2CDefault));
                    setIsContractExpired(Boolean(data.isExpired));
                    setAllowOffAgreementPurchases(resolvedAllowOff);
                    setContractPrices(data.contractPrices || {});
                    setAgreementProductIds(resolvedAgrSet);
                    setCustomPriceIds(new Set(data.customPriceIds || []));
                    setCampaignPrices(data.campaignPrices || {});

                    if (isB2B && !resolvedAllowOff && !isGiftRemissionClient && resolvedAgrSet.size > 0) {
                        setStagedItems(prev => prev.map(st => {
                            if (st?.suggestedProduct && !resolvedAgrSet.has(st.suggestedProduct.id)) {
                                return { ...st, suggestedProduct: null, status: 'PENDING' };
                            }
                            return st;
                        }));
                    }
                }
            } catch (err) {
                console.error("Error al resolver acuerdo comercial:", err);
            }
        }

        resolveContract();

        return () => {
            isCancelled = true;
        };
    }, [clientType, selectedClient, selectedClientB2C, deliveryDate]);

    // Reactively update prices in cart and staged items when contractPrices change (Escenario 437 & 521 F5)
    useEffect(() => {
        const hasPrices = Object.keys(contractPrices).length > 0;
        setCart(prev => prev.map(item => {
            if (!hasPrices) {
                return clientType === 'B2B' ? { ...item, price: 0 } : item;
            }
            const resolvedPrice = (contractPrices[item.product.id] !== undefined && contractPrices[item.product.id] !== null)
                ? contractPrices[item.product.id]
                : 0;
            return {
                ...item,
                price: resolvedPrice
            };
        }));
        setStagedItems(prev => prev.map(st => {
            if (!st.suggestedProduct) return st;
            if (!hasPrices) {
                return clientType === 'B2B' ? { ...st, price: 0 } : st;
            }
            if (contractPrices[st.suggestedProduct.id] !== undefined && contractPrices[st.suggestedProduct.id] !== null) {
                return {
                    ...st,
                    price: contractPrices[st.suggestedProduct.id]
                };
            }
            return clientType === 'B2B' ? { ...st, price: 0 } : st;
        }));
    }, [contractPrices, clientType]);

    const loadData = async () => {
        try {
            console.log("Iniciando carga de datos Maestro...");

            // 1. Clientes B2B & B2C (Parallel Fetch)
            const fetchB2B = supabase
                .from('profiles')
                .select('id, company_name, contact_name, nit, address, contact_phone, latitude, longitude, email, city, municipality, parent_id, is_corporate_parent, branch_id, address_complement, allow_off_agreement_purchases, override_parent_off_agreement, logistics_data, delivery_restrictions, document_type, remission_with_prices, pricing_model_id, payment_days')
                .eq('role', 'b2b_client')
                .eq('is_active', true)
                .order('company_name', { ascending: true });

            const fetchB2C = supabase
                .from('profiles')
                .select('id, company_name, contact_name, nit, address, contact_phone, phone, latitude, longitude, email, city, municipality, delivery_restrictions, geocoding_status, document_type, remission_with_prices, pricing_model_id')
                .eq('role', 'b2c_client') // Matched with Admin Drivers Core
                .eq('is_active', true)
                .order('contact_name', { ascending: true });

            const fetchConversions = (async () => {
                let allConvs: any[] = [];
                let hasMore = true;
                let from = 0;
                const limit = 1000;
                while (hasMore) {
                    const { data, error } = await supabase
                        .from('product_conversions')
                        .select('*')
                        .range(from, from + limit - 1);
                    if (error) return { data: null, error };
                    if (data && data.length > 0) {
                        allConvs = [...allConvs, ...data];
                        from += limit;
                        if (data.length < limit) hasMore = false;
                    } else {
                        hasMore = false;
                    }
                }
                return { data: allConvs, error: null };
            })();

            const fetchCollaborators = supabase
                .from('collaborators')
                .select('id, contact_name, document_id, role, specialty, phone, email, is_active')
                .eq('is_active', true)
                .order('contact_name', { ascending: true });

            const [resB2B, resB2C, resConvs, resCollabs] = await Promise.all([fetchB2B, fetchB2C, fetchConversions, fetchCollaborators]);

            if (resB2B.error) console.error("Error B2B:", resB2B.error);
            else if (resB2B.data) setClients(resB2B.data);

            if (resB2C.error) console.error("Error B2C:", resB2C.error);
            else if (resB2C.data) setB2cClients(resB2C.data);

            if (resConvs.error) console.error("Error Conversions:", resConvs.error);
            else if (resConvs.data) setConversions(resConvs.data);

            if (resCollabs?.data) setCollaboratorsList(resCollabs.data);

            // 2. Productos
            const { data: prods, error: errorProds } = await supabase
                .from('products')
                .select('id, accounting_id, sku, name, unit_of_measure, image_url, options_config, weight_kg, web_unit, web_conversion_factor, iva_rate')
                .eq('is_active', true)
                .order('name');

            if (errorProds) console.error("Error cargando productos:", errorProds);
            if (prods) setProducts(prods);

            // 2.1 Atributos Maestros de Gobernanza (para notas de alistamiento y variantes)
            const { data: mAttrs } = await supabase
                .from('product_attributes_master')
                .select('*')
                .order('name');
            if (mAttrs) setMasterAttributes(mAttrs);

            // 3. Cargar Borrador de Correo si viene draft_id
            const draftId = searchParams.get('draft_id');
            if (draftId && prods) {
                console.log("Cargando borrador de pedido:", draftId);
                const { data: draft, error: draftErr } = await supabase
                    .from('order_drafts')
                    .select('*')
                    .eq('id', draftId)
                    .single();
                
                if (draftErr) {
                    console.error("Error cargando borrador:", draftErr);
                } else if (draft) {
                    // Cargar observaciones
                    if (draft.email_subject || draft.email_body) {
                        setAdminNotes(`[PEDIDO CORREO] Asunto: ${draft.email_subject || ''}\n---\n${draft.email_body || ''}\n---\n`);
                    }
                    
                    // Cargar fecha de entrega y OC si viene en la metadata del borrador
                    const items = draft.extracted_items || [];
                    const metadataItem = items.find((i: any) => i.isMetadata);
                    if (metadataItem?.deliveryDate) {
                        const rawD = String(metadataItem.deliveryDate).split('T')[0];
                        const check = isValidDeliveryDate(rawD, allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig);
                        if (rawD < minDeliveryDate || !check.valid) {
                            const target = rawD < minDeliveryDate ? minDeliveryDate : rawD;
                            const nextV = getNextValidDeliveryDate(target, allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig);
                            setDeliveryDate(formatDateToYYYYMMDD(nextV));
                        } else {
                            setDeliveryDate(rawD);
                        }
                    }
                    if (draft.purchase_order || metadataItem?.poNumber) {
                        setPurchaseOrderNumber(draft.purchase_order || metadataItem?.poNumber);
                    }
                    if (metadataItem?.solpedNumber) {
                        setSolpedNumber(metadataItem.solpedNumber);
                    }
                    
                    // Asociar cliente si existe
                    if (draft.profile_id) {
                        const b2bMatch = (resB2B.data || []).find(c => c.id === draft.profile_id);
                        if (b2bMatch) {
                            setClientType('B2B');
                            setSelectedClient(b2bMatch.id);
                            if (b2bMatch.latitude && b2bMatch.longitude) {
                                setLatitude(b2bMatch.latitude);
                                setLongitude(b2bMatch.longitude);
                            }
                        } else {
                            const b2cMatch = (resB2C.data || []).find(c => c.id === draft.profile_id);
                            const detectedName = draft.client_detected_name || '';
                            const namesMatch = (detName: string, profName: string): boolean => {
                                if (!detName || !profName) return false;
                                const norm1 = detName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
                                const norm2 = profName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
                                const words1 = norm1.split(/\s+/).filter(w => w.length > 2);
                                const words2 = norm2.split(/\s+/).filter(w => w.length > 2);
                                return words1.some(w => words2.includes(w));
                            };
                            
                            const shouldMatch = b2cMatch && (!detectedName || namesMatch(detectedName, b2cMatch.contact_name || '') || namesMatch(detectedName, b2cMatch.company_name || ''));

                            if (shouldMatch && b2cMatch) {
                                setClientType('B2C');
                                setB2CMode('search');
                                setSelectedClientB2C(b2cMatch.id);
                                setGuestInfo({
                                    name: b2cMatch.contact_name || b2cMatch.company_name || '',
                                    phone: b2cMatch.phone || b2cMatch.contact_phone || '',
                                    address: b2cMatch.address || '',
                                    city: b2cMatch.city || 'Bogotá',
                                    email: b2cMatch.email || '',
                                    nit: b2cMatch.nit || '',
                                    saveToDirectory: true
                                });
                                if (b2cMatch.latitude && b2cMatch.longitude) {
                                    setLatitude(b2cMatch.latitude);
                                    setLongitude(b2cMatch.longitude);
                                }
                            } else {
                                const items = draft.extracted_items || [];
                                const metadataItem = items.find((i: any) => i.isMetadata);
                                const extractedAddress = metadataItem?.address || draft.extracted_address || '';
                                const extractedPhone = metadataItem?.phone || draft.extracted_phone || '';
                                const extractedNit = metadataItem?.nit || draft.extracted_nit || '';
                                const draftClientTypeVal = metadataItem?.clientType || 'b2c_client';
                                setDraftClientType(draftClientTypeVal);

                                if (draftClientTypeVal === 'b2b_client') {
                                    setClientType('B2B');
                                } else {
                                    setClientType('B2C');
                                    setB2CMode('new');
                                }
                                setGuestInfo(prev => ({
                                    ...prev,
                                    name: draft.client_detected_name || '',
                                    email: draft.source_email || '',
                                    address: extractedAddress,
                                    phone: extractedPhone,
                                    nit: extractedNit,
                                    saveToDirectory: true
                                }));
                            }
                        }
                    } else {
                        // Extraer metadata si existe (para evitar errores SQL, los guardamos en el primer item)
                        const items = draft.extracted_items || [];
                        const metadataItem = items.find((i: any) => i.isMetadata);
                        const actualItems = items.filter((i: any) => !i.isMetadata);
                        
                        const extractedAddress = metadataItem?.address || draft.extracted_address || '';
                        const extractedPhone = metadataItem?.phone || draft.extracted_phone || '';
                        const extractedNit = metadataItem?.nit || draft.extracted_nit || '';
                        const draftClientTypeVal = metadataItem?.clientType || 'b2c_client';
                        setDraftClientType(draftClientTypeVal);

                        if (draftClientTypeVal === 'b2b_client') {
                            setClientType('B2B');
                        } else {
                            setClientType('B2C');
                            setB2CMode('new');
                        }
                        setGuestInfo(prev => ({
                            ...prev,
                            name: draft.client_detected_name || '',
                            email: draft.source_email || '',
                            address: extractedAddress,
                            phone: extractedPhone,
                            nit: extractedNit
                        }));
                        if (extractedAddress) {
                            handleGeocode(extractedAddress, 'Bogotá');
                        }

                        // Cargar productos al carrito
                        if (actualItems && actualItems.length > 0) {
                            setLoading(true);
                            const { data: dbProducts } = await supabase
                                .from('products')
                                .select('*')
                                .eq('is_active', true);
                            
                            if (dbProducts) {
                                const newCartItems: any[] = [];
                                actualItems.forEach((item: any) => {
                                    const matchedProd = dbProducts.find((p: any) => {
                                        if (item.matched_product_id) return p.id === item.matched_product_id;
                                        return item.originalName.toLowerCase().includes(p.name.toLowerCase()) ||
                                               p.name.toLowerCase().includes(item.originalName.toLowerCase().split(' ')[0]);
                                    });
                                    if (matchedProd) {
                                        newCartItems.push({
                                            product: matchedProd,
                                            qty: item.quantity || 1,
                                            variant_label: undefined,
                                            selected_options: undefined
                                        });
                                    }
                                });
                                setCart(newCartItems);
                            }
                        }
                    }
                }
            }

            // 4. Cargar Parámetros de Reposición / PQR (si viene clientId o pqrId o replacement)
            const paramClientId = searchParams.get('clientId') || searchParams.get('profile_id') || searchParams.get('client_id');
            const paramPqrId = searchParams.get('pqrId');
            const paramProductId = searchParams.get('productId');
            const paramProductQuery = searchParams.get('productQuery');
            const paramQty = searchParams.get('quantity');
            const paramNotes = searchParams.get('notes');
            const isReplacement = searchParams.get('replacement') === 'true' || searchParams.get('isReplacement') === 'true';

            if (paramClientId) {
                const b2bMatch = (resB2B.data || []).find(c => c.id === paramClientId);
                if (b2bMatch) {
                    setClientType('B2B');
                    setSelectedClient(b2bMatch.id);
                    if (b2bMatch.latitude && b2bMatch.longitude) {
                        setLatitude(b2bMatch.latitude);
                        setLongitude(b2bMatch.longitude);
                    }
                } else {
                    const b2cMatch = (resB2C.data || []).find(c => c.id === paramClientId);
                    if (b2cMatch) {
                        setClientType('B2C');
                        setB2CMode('search');
                        setSelectedClientB2C(b2cMatch.id);
                        setGuestInfo({
                            name: b2cMatch.contact_name || b2cMatch.company_name || '',
                            phone: b2cMatch.phone || b2cMatch.contact_phone || '',
                            address: b2cMatch.address || '',
                            city: b2cMatch.city || 'Bogotá',
                            email: b2cMatch.email || '',
                            nit: b2cMatch.nit || '',
                            saveToDirectory: true
                        });
                        if (b2cMatch.latitude && b2cMatch.longitude) {
                            setLatitude(b2cMatch.latitude);
                            setLongitude(b2cMatch.longitude);
                        }
                    }
                }
            }

            if (paramNotes) {
                setAdminNotes(prev => prev ? `${prev}\n${paramNotes}` : paramNotes);
            }

            if (isReplacement) {
                setOriginSource('phone');
            }

            // Auto-sugerir / precargar producto a reponer en el carrito
            if (prods && prods.length > 0 && (paramProductId || paramProductQuery)) {
                let matchedProd = null;
                if (paramProductId) {
                    matchedProd = prods.find(p => p.id === paramProductId);
                }
                if (!matchedProd && paramProductQuery) {
                    const cleanQ = paramProductQuery.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
                    const queryTokens = cleanQ.split(/\s+/).filter(Boolean);
                    matchedProd = prods.find(p => {
                        const n = (p.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                        return queryTokens.every(tok => n.includes(tok));
                    });
                    if (!matchedProd) {
                        matchedProd = prods.find(p => {
                            const n = (p.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
                            return queryTokens.some(tok => n.includes(tok));
                        });
                    }
                }

                if (matchedProd) {
                    const qtyNum = paramQty ? parseFloat(paramQty) || 1 : 1;
                    const baseUnit = matchedProd.unit_of_measure || 'Kg';
                    setCart(prev => {
                        if (prev.some(item => item.product.id === matchedProd.id)) return prev;
                        return [...prev, {
                            product: matchedProd,
                            qty: qtyNum,
                            originalQty: qtyNum,
                            originalUnit: baseUnit,
                            conversion_factor: 1,
                            price: isReplacement ? 0 : (contractPrices[matchedProd.id] || 0),
                            observations: isReplacement ? `Reposición por PQR #${paramPqrId ? paramPqrId.substring(0, 8) : ''}` : ''
                        }];
                    });
                }
            }
        } catch (e) {
            console.error("Excepción en loadData:", e);
        }
    };

    // --- PRODUCT SEARCH & ADD FLOW ---

    // B2C HELPERS
    const getSelectedB2CDetails = () => b2cClients.find(c => c.id === selectedClientB2C);

    const selectClientB2C = (client: any) => {
        setSelectedClientB2C(client.id);
        setGuestInfo({
            name: client.contact_name || client.company_name || '',
            phone: client.phone || client.contact_phone || '',
            address: client.address || '',
            city: client.city || 'Bogotá',
            email: client.email || '',
            nit: client.nit || '',
            saveToDirectory: true
        });

        // Escenario 228: Detección automática si el cliente Hogar es un colaborador
        const matchedCollab = collaboratorsList.find(c => {
            const docId = (c.document_id || '').toString().trim();
            const clientNit = (client.nit || '').toString().trim();
            if (docId && clientNit && docId === clientNit) return true;

            const collabPhone = (c.phone || '').toString().replace(/\D/g, '');
            const cPhone = (client.phone || client.contact_phone || '').toString().replace(/\D/g, '');
            if (collabPhone && cPhone && collabPhone.length >= 7 && cPhone.includes(collabPhone)) return true;

            const collabEmail = (c.email || '').toLowerCase().trim();
            const cEmail = (client.email || '').toLowerCase().trim();
            if (collabEmail && cEmail && collabEmail === cEmail) return true;

            return false;
        });

        if (matchedCollab) {
            setIsCollaboratorOrder(true);
            setSelectedCollaboratorInfo(matchedCollab);
            setPaymentMethod('payroll_deduction');
            showToast(`Colaborador Reconocido: ${matchedCollab.contact_name} (${matchedCollab.role || 'Personal FruFresco'}). Beneficio del 5% aplicado (Solo Nómina).`, 'success');
        } else {
            setIsCollaboratorOrder(false);
            setSelectedCollaboratorInfo(null);
        }

        if (client.latitude && client.longitude) {
            setLatitude(client.latitude);
            setLongitude(client.longitude);
            setLastGeocodedAddress(client.address || '');
            if (client.geocoding_status === 'OVERRIDE' || (client.delivery_restrictions && client.delivery_restrictions.includes('EXCEPCIÓN'))) {
                setOutOfZone(true);
                setHasCoverageOverride(true);
                setCoverageOverrideReason(client.delivery_restrictions ? client.delivery_restrictions.replace('EXCEPCIÓN AUTORIZADA: ', '') : 'Excepción Guardada en BD');
            } else {
                setOutOfZone(false);
                setHasCoverageOverride(false);
                setCoverageOverrideReason('');
            }
        }
        setClientSearchB2C('');
        setTimeout(() => {
            if (productSearchInputRef.current) {
                productSearchInputRef.current.focus();
            }
        }, 80);
    };

    const filteredClientsB2C = clientSearchB2C.length < 2 ? [] : b2cClients.filter(c => {
        const term = clientSearchB2C.toLowerCase();
        return (
            (c.company_name && c.company_name.toLowerCase().includes(term)) ||
            (c.contact_name && c.contact_name.toLowerCase().includes(term)) ||
            (c.contact_phone && c.contact_phone.includes(term))
        );
    });

    const handleProductClick = (product: any, bypassSubstitution = false, fromOriginalProduct?: any) => {
        if (scarcityLockedMap[product.id]) {
            showToast(`"${product.name}" no se puede agregar al pedido: Insumo bloqueado por escasez en el mercado.`, 'error');
            return;
        }

        // Reset modal state
        setModalQuantity(1);
        setSelectedOptions({});

        // 1. Check for product substitution exception (applies by default, reversible inside modal)
        const exc = clientExceptions.find(e => e.product_id === product.id);
        if (!bypassSubstitution && exc && exc.substitution_product_id) {
            const subProduct = products.find(p => p.id === exc.substitution_product_id);
            if (subProduct) {
                showToast(`Sustitución del cliente aplicada: "${product.name}" → "${subProduct.name}". Puedes cambiarla en el modal si lo deseas.`, 'info');
                handleProductClick(subProduct, true, product);
                return;
            }
        }
        setSubstitutedFromProduct(fromOriginalProduct || null);

        // 2. Pre-populate preferred variant options and picking note (if any)
        const initialOptions: Record<string, string> = {};
        if (exc && exc.preferred_options && typeof exc.preferred_options === 'object') {
            Object.entries(exc.preferred_options).forEach(([k, v]) => {
                initialOptions[k] = String(v);
            });
        }
        if (exc && exc.picking_note && exc.picking_note.trim()) {
            initialOptions.nota_alistamiento = exc.picking_note.trim();
        }
        // SDD v1.9.177 / v1.9.305: 'Maduro'/'Madura' es la maduración implícita por defecto; nunca se preselecciona ni se persiste como variante
        Object.keys(initialOptions).forEach(k => {
            const cleanK = (String(initialOptions[k]).includes('|') ? String(initialOptions[k]).split('|')[0] : String(initialOptions[k])).toLowerCase().trim();
            if (k.toLowerCase().includes('madura') && (cleanK === 'maduro' || cleanK === 'madura')) {
                delete initialOptions[k];
            }
        });
        setSelectedOptions(initialOptions);

        // Always open the product modal to specify quantity, unit, or options
        setSelectedProductForModal(product);
        setProductSearch('');
        setFocusedProductIndex(-1);
    };

    const addToCartDirectly = (
        product: any, 
        qty: number, 
        variantLabel?: string, 
        optionsRaw?: any,
        unit?: string,
        factor?: number,
        bypassDuplicateCheck = false,
        substitutedFrom?: { id: string; name: string; [key: string]: unknown } | null
    ) => {
        const exc = clientExceptions.find(e => e.product_id === product.id);
        let finalLabel = variantLabel || '';
        let finalNickname = exc?.nickname || product.name;
        const resolvedSubstitutedFrom = substitutedFrom !== undefined ? (substitutedFrom || undefined) : (substitutedFromProduct || undefined);

        const isProdKg = isKgUnitName(product.unit_of_measure || 'Kg');
        const nominalWeight = !isProdKg && product.weight_kg && Number(product.weight_kg) > 0 ? Number(product.weight_kg) : 1;
        const resolvedFactor = factor !== undefined && factor !== null ? factor : nominalWeight;
        const resolvedUnit = unit || product.unit_of_measure || 'Kg';
        const baseQty = isProdKg ? parseFloat((qty * resolvedFactor).toFixed(3)) : qty;

        if (!Number.isFinite(qty) || qty <= 0 || !Number.isFinite(baseQty) || baseQty <= 0) {
            showToast(`La cantidad para ${product.name} debe ser mayor a 0`, 'error');
            return;
        }

        // Poka-Yoke: Validar cantidad mínima de venta para productos por peso
        const minAllowedKg = getProductMinSaleKg(product);
        if (minAllowedKg !== null && baseQty < minAllowedKg - 0.0001) {
            showToast(`La cantidad mínima de venta para ${product.name} es de ${formatWeightKg(minAllowedKg)} kg`, 'error');
            return;
        }

        if (!bypassDuplicateCheck) {
            const cleanLabel = (finalLabel || '').trim().toLowerCase();
            const cleanUnit = (resolvedUnit || '').trim().toLowerCase();

            const existingIndex = cart.findIndex(item => {
                const itemLabel = (item.variant_label || '').trim().toLowerCase();
                const itemUnit = (item.originalUnit || item.product?.unit_of_measure || 'Kg').trim().toLowerCase();
                return item.product.id === product.id && itemLabel === cleanLabel && itemUnit === cleanUnit;
            });

            if (existingIndex >= 0) {
                const existingItem = cart[existingIndex];
                const existingQty = existingItem.originalQty !== undefined ? existingItem.originalQty : existingItem.qty;
                setDuplicateConfirm({
                    isOpen: true,
                    product,
                    qty,
                    existingQty,
                    variantLabel,
                    optionsRaw,
                    unit: resolvedUnit,
                    factor: resolvedFactor,
                    existingIndex,
                    substitutedFrom: resolvedSubstitutedFrom
                });
                return;
            }
        }

        const resolvedPrice = (orderNature === 'replacement')
            ? 0
            : ((contractPrices[product.id] !== undefined && contractPrices[product.id] !== null && contractPrices[product.id] > 0)
                ? contractPrices[product.id]
                : 0);

        const defaultObservations = orderNature === 'replacement'
            ? (parentOrderFriendlyId ? `Reposición de garantía (Ampara #${parentOrderFriendlyId})` : 'Reposición de garantía ($0 COP)')
            : isGiftOrder
                ? 'Formato Obsequio (Remisión sin precio en puerta)'
                : '';

        setCart(prev => [{ 
            product, 
            qty: baseQty, 
            price: resolvedPrice,
            originalQty: qty,
            originalUnit: resolvedUnit,
            conversion_factor: resolvedFactor,
            variant_label: finalLabel || undefined, 
            selected_options: optionsRaw || {},
            nickname: finalNickname,
            observations: defaultObservations,
            picking_note: exc?.picking_note || undefined,
            delivery_note: exc?.delivery_note || undefined,
            substituted_from: resolvedSubstitutedFrom
        }, ...prev]);
    };

    const handleMergeDuplicateItem = () => {
        if (!duplicateConfirm) return;
        const { existingIndex, qty, factor } = duplicateConfirm;
        const resolvedFactor = factor || 1;
        setCart(prev => {
            const newCart = [...prev];
            if (newCart[existingIndex]) {
                const item = { ...newCart[existingIndex] };
                item.originalQty = parseFloat(((item.originalQty || 0) + qty).toFixed(3));
                item.qty = parseFloat((item.originalQty * (item.conversion_factor || resolvedFactor)).toFixed(3));
                newCart[existingIndex] = item;
            }
            return newCart;
        });
        setDuplicateConfirm(null);
        showToast('Cantidad acumulada en la línea existente.', 'success');
    };

    const handleKeepDuplicateAsSeparate = () => {
        if (!duplicateConfirm) return;
        const { product, qty, variantLabel, optionsRaw, unit, factor, substitutedFrom } = duplicateConfirm;
        addToCartDirectly(product, qty, variantLabel, optionsRaw, unit, factor, true, substitutedFrom);
        setDuplicateConfirm(null);
        showToast('Producto agregado como una fila separada.', 'success');
    };

    const handleConsolidateAllCartDuplicates = () => {
        setCart(prev => {
            const map = new Map<string, any>();
            let mergedCount = 0;
            prev.forEach(item => {
                const cleanLabel = (item.variant_label || '').trim().toLowerCase();
                const cleanUnit = (item.originalUnit || item.product?.unit_of_measure || 'Kg').trim().toLowerCase();
                const key = `${item.product.id}_${cleanLabel}_${cleanUnit}`;

                if (map.has(key)) {
                    const existing = { ...map.get(key) };
                    const addQty = item.originalQty !== undefined ? item.originalQty : item.qty;
                    const newOrigQty = parseFloat(((existing.originalQty || 0) + addQty).toFixed(3));
                    const factor = existing.conversion_factor || item.conversion_factor || 1;
                    existing.originalQty = newOrigQty;
                    existing.qty = parseFloat((newOrigQty * factor).toFixed(3));
                    if (item.picking_note && !existing.picking_note) existing.picking_note = item.picking_note;
                    if (item.delivery_note && !existing.delivery_note) existing.delivery_note = item.delivery_note;
                    map.set(key, existing);
                    mergedCount++;
                } else {
                    map.set(key, { ...item });
                }
            });
            if (mergedCount > 0) {
                showToast(`Se consolidaron ${mergedCount} filas duplicadas en el pedido.`, 'success');
            } else {
                showToast('No se encontraron líneas duplicadas para consolidar.', 'info');
            }
            return Array.from(map.values());
        });
    };

    const handleLoadLastOrderForB2C = async () => {
        const b2c = b2cClients.find(c => c.id === selectedClientB2C);
        if (!b2c) {
            showToast('Por favor selecciona un cliente B2C existente primero.', 'error');
            return;
        }

        try {
            setLoadingLastOrderB2C(true);
            const params = new URLSearchParams();
            if (b2c.id) params.set('profile_id', b2c.id);
            if (b2c.email) params.set('email', b2c.email);
            if (b2c.contact_phone || b2c.phone) params.set('phone', b2c.contact_phone || b2c.phone);
            if (b2c.nit) params.set('identification', b2c.nit);

            const res = await fetch(`/api/orders/last-purchase?${params.toString()}`);
            const data = await res.json();

            if (!res.ok || !data.success || !data.items || data.items.length === 0) {
                showToast(data.error || 'No se encontraron compras anteriores asociadas a este cliente.', 'info');
                return;
            }

            // Convert items from API into CartItems format
            const itemsToInject: any[] = [];
            for (const item of data.items) {
                const prod = products.find(p => p.id === item.id);
                if (!prod) continue;

                const resolvedUnit = item.unit || prod.unit_of_measure || 'Kg';
                // For B2C existing clients, item.price comes directly with today's B2C model price from API
                const resolvedPrice = item.price > 0 ? item.price : (contractPrices[prod.id] || 0);

                itemsToInject.push({
                    product: prod,
                    qty: item.quantity || 1,
                    originalQty: item.quantity || 1,
                    originalUnit: resolvedUnit,
                    price: resolvedPrice,
                    conversion_factor: 1,
                    is_from_last_order: true
                });
            }

            if (itemsToInject.length === 0) {
                showToast('Los productos del último pedido no se encuentran activos actualmente en el catálogo.', 'info');
                return;
            }

            // Consolidate into existing cart
            let mergedCount = 0;
            setCart(prev => {
                const result = [...prev];
                for (const newItem of itemsToInject) {
                    const cleanLabel = (newItem.variant_label || '').trim().toLowerCase();
                    const cleanUnit = (newItem.originalUnit || newItem.product?.unit_of_measure || 'Kg').trim().toLowerCase();
                    const existingIdx = result.findIndex(item =>
                        item.product.id === newItem.product.id &&
                        (item.variant_label || '').trim().toLowerCase() === cleanLabel &&
                        (item.originalUnit || item.product?.unit_of_measure || 'Kg').trim().toLowerCase() === cleanUnit
                    );

                    if (existingIdx >= 0) {
                        const existingItem = { ...result[existingIdx] };
                        const addQty = newItem.originalQty !== undefined ? newItem.originalQty : newItem.qty;
                        const newOrigQty = parseFloat(((existingItem.originalQty || 0) + addQty).toFixed(3));
                        const factor = existingItem.conversion_factor || newItem.conversion_factor || 1;
                        existingItem.originalQty = newOrigQty;
                        existingItem.qty = parseFloat((newOrigQty * factor).toFixed(3));
                        existingItem.is_from_last_order = true;
                        result[existingIdx] = existingItem;
                        mergedCount++;
                    } else {
                        result.unshift(newItem);
                    }
                }
                return result;
            });

            if (mergedCount > 0) {
                showToast(`Se cargaron ${itemsToInject.length - mergedCount} productos nuevos y se consolidaron ${mergedCount} cantidades del último pedido (Tarifa B2C de hoy aplicada).`, 'success');
            } else {
                showToast(`Se cargaron ${itemsToInject.length} productos del último pedido (Tarifa B2C de hoy aplicada).`, 'success');
            }
        } catch (err: any) {
            console.error('Error al cargar último pedido B2C:', err);
            showToast('Error al consultar la última compra del cliente.', 'error');
        } finally {
            setLoadingLastOrderB2C(false);
        }
    };

    const handleSaveVariantsFromOrder = async (productId: string, optionsConfig: any[] | null, variants: any[] | null): Promise<boolean> => {
        try {
            const { error: prodError } = await supabase
                .from('products')
                .update({
                    options_config: optionsConfig,
                    variants: variants,
                    options: (optionsConfig || []).reduce((acc: any, opt: any) => {
                        acc[opt.name] = opt.values;
                        return acc;
                    }, {})
                })
                .eq('id', productId);

            if (prodError) throw prodError;

            // Sincronizar tabla dedicada product_variants
            if (variants && variants.length > 0) {
                await supabase
                    .from('product_variants')
                    .delete()
                    .eq('product_id', productId);

                const usedBatchSkus = new Set<string>();
                const formattedVariants = variants.map((v: any, idx: number) => {
                    let finalSku = (v.sku || `${productId}-${idx + 1}`).trim();
                    let counter = 1;
                    const baseSku = finalSku;
                    while (usedBatchSkus.has(finalSku)) {
                        counter++;
                        finalSku = `${baseSku}-${counter}`;
                    }
                    usedBatchSkus.add(finalSku);

                    return {
                        product_id: productId,
                        sku: finalSku,
                        options: v.options,
                        image_url: v.image_url,
                        price_adjustment_percent: v.price_adjustment_percent || v.price_adj_pct || 0,
                        is_active: v.is_active ?? true
                    };
                });

                const { error: variantError } = await supabase
                    .from('product_variants')
                    .insert(formattedVariants);

                if (variantError) throw variantError;
            }

            return true;
        } catch (err: any) {
            console.error('Error al guardar variantes desde pedido:', err);
            alert('Error al guardar variantes: ' + err.message);
            return false;
        }
    };

    const handleVariantImageUploadFromOrder = async (file: File): Promise<string | null> => {
        try {
            const fileExt = file.name.split('.').pop();
            const fileName = `${Math.random()}.${fileExt}`;
            const filePath = `${fileName}`;

            const { error: uploadError } = await supabase.storage
                .from('product-images')
                .upload(filePath, file, { upsert: true });

            if (uploadError) throw uploadError;

            const { data: { publicUrl } } = supabase.storage
                .from('product-images')
                .getPublicUrl(filePath);

            return publicUrl;
        } catch (err: any) {
            console.error('Error subiendo imagen de variante:', err);
            alert('Error al subir imagen de variante: ' + err.message);
            return null;
        }
    };

    const confirmModalAdd = (overrideQty?: string | number | React.MouseEvent) => {
        if (!selectedProductForModal) return;
        const sortedOptionKeys = Object.keys(selectedOptions)
            .filter(k => !k.startsWith('_') && k !== 'nota_alistamiento' && k !== 'Nota alistamiento' && k !== 'Nota de alistamiento')
            .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
        const optionValues = sortedOptionKeys.filter(k => selectedOptions[k]).map(k => selectedOptions[k]);
        const variantLabel = optionValues.length > 0 ? optionValues.map(v => String(v).includes('|') ? `${String(v).split('|')[0]} (${String(v).split('|')[1]} gr)` : v).join(', ') : undefined;
        const rawQtyVal = (typeof overrideQty === 'string' || typeof overrideQty === 'number') ? overrideQty : modalQuantity;
        const evaluatedQty = evaluateMathExpression(rawQtyVal);
        const qtyNum = evaluatedQty > 0 ? evaluatedQty : (parseFloat(String(rawQtyVal).replace(',', '.')) || 1);
        
        const baseUnitLower = (selectedProductForModal.unit_of_measure || 'Kg').toLowerCase();
        const isKgProduct = isKgUnitName(selectedProductForModal.unit_of_measure || 'Kg');
        const nominalWeight = !isKgProduct && selectedProductForModal.weight_kg && Number(selectedProductForModal.weight_kg) > 0
            ? Number(selectedProductForModal.weight_kg)
            : 1;

        let resolvedUnit = modalUnit || selectedProductForModal.unit_of_measure || 'Kg';
        let resolvedFactor = modalFactor || nominalWeight;

        Object.entries(selectedOptions).forEach(([optName, optVal]) => {
            if ((optName.toLowerCase().includes('presentaci') || optName.toLowerCase().includes('unidad')) && optVal) {
                const strVal = String(optVal);
                const clean = (strVal.includes('|') ? strVal.split('|')[0] : strVal).trim().toLowerCase();
                if (clean.includes('libra') || clean.includes('pound') || clean.includes('unidad web')) {
                    return;
                }
                if (isKgUnitName(clean)) {
                    resolvedUnit = selectedProductForModal.unit_of_measure || 'Kg';
                    resolvedFactor = 1;
                } else if (clean === baseUnitLower) {
                    resolvedUnit = selectedProductForModal.unit_of_measure || 'Kg';
                    resolvedFactor = nominalWeight;
                } else if (strVal.includes('|')) {
                    const [base, gr] = strVal.split('|');
                    resolvedUnit = `${base} de ${gr} gr`;
                    const pw = parseFloat(gr);
                    if (!isNaN(pw) && pw > 0) resolvedFactor = pw / 1000;
                } else {
                    resolvedUnit = strVal;
                    const pw = getParsedWeight(strVal);
                    if (pw !== null) resolvedFactor = pw;
                }
            }
        });

        const baseQty = isKgProduct ? parseFloat((qtyNum * resolvedFactor).toFixed(3)) : qtyNum;
        const isDiscreteUnit = !isKgUnitName(resolvedUnit);
        if (isDiscreteUnit && (!Number.isInteger(qtyNum) || qtyNum < 1)) {
            showToast('Para esta presentación la cantidad debe ser un número entero (1, 2, 3...)', 'error');
            const qtyInput = document.getElementById('modal-qty-input');
            if (qtyInput) {
                (qtyInput as HTMLElement).focus();
                (qtyInput as HTMLInputElement).select();
            }
            return;
        }

        // Poka-Yoke: Validar cantidad mínima de venta para productos por peso
        const minAllowedKg = getProductMinSaleKg(selectedProductForModal);

        if (minAllowedKg !== null && baseQty < minAllowedKg - 0.0001) {
            showToast(`La cantidad mínima de venta para este producto es de ${formatWeightKg(minAllowedKg)} kg`, 'error');
            const qtyInput = document.getElementById('modal-qty-input');
            if (qtyInput) {
                (qtyInput as HTMLElement).focus();
                (qtyInput as HTMLInputElement).select();
            }
            return;
        }

        // ── Dual-unit metadata: preserve physical count alongside billing Kg ──
        // When a conversion factor is applied (e.g. 30 Unidades × 550 gr = 16.5 Kg),
        // we embed the original physical instruction into selected_options so it
        // flows through to DB and surfaces in loading, alistamiento-print and picking.
        const dual = buildDualUnitMetadata({
            quantity: qtyNum,
            unit: resolvedUnit,
            selectedOptions,
            product: selectedProductForModal
        });

        const enrichedOptions = dual
            ? {
                ...selectedOptions,
                _original_qty: dual.originalQty,
                _conversion_factor: dual.conversionFactor,
                _original_unit: dual.originalUnit,
                _unit_weight_gr: dual.unitWeightGr,
                _physical_instruction: dual.physicalInstruction
            }
            : (resolvedFactor !== 1
                ? {
                    ...selectedOptions,
                    _original_qty: qtyNum,
                    _conversion_factor: resolvedFactor,
                    _original_unit: resolvedUnit,
                    _physical_instruction: cleanPhysicalInstruction(`${qtyNum} ${resolvedUnit}`) || `${qtyNum} ${resolvedUnit}`
                }
                : { ...selectedOptions });

        if (editingStagedItemId !== null) {
            const nextIdx = editingStagedItemIdx !== null ? editingStagedItemIdx + 1 : null;
            const duplicateIndex = stagedItems.findIndex((item, idx) =>
                item.id !== editingStagedItemId && item.suggestedProduct?.id === selectedProductForModal.id
            );

            if (duplicateIndex >= 0) {
                const rowIdx = editingStagedItemIdx !== null ? editingStagedItemIdx : stagedItems.findIndex(i => i.id === editingStagedItemId);
                setDuplicateStagedMatchConfirm({
                    isOpen: true,
                    product: selectedProductForModal,
                    stagedItemId: editingStagedItemId,
                    rowIndex: rowIdx,
                    duplicateIndex,
                    duplicateId: stagedItems[duplicateIndex]?.id,
                    pendingOptions: enrichedOptions,
                    pendingQty: baseQty,
                    pendingVariantLabel: variantLabel,
                    pendingUnit: selectedProductForModal.unit_of_measure || 'Kg',
                    pendingFactor: 1,
                    pendingSubstitutedFrom: substitutedFromProduct || undefined
                });
                setSelectedProductForModal(null);
                setSubstitutedFromProduct(null);
                setEditingCartIndex(null);
                setEditingStagedItemId(null);
                setEditingStagedItemIdx(null);
                return;
            }

            setStagedItems(prev => prev.map(item => {
                if (item.id === editingStagedItemId) {
                    return {
                        ...item,
                        suggestedProduct: selectedProductForModal,
                        substitutedFromProduct: substitutedFromProduct || undefined,
                        quantity: baseQty,
                        variant_label: variantLabel,
                        selected_options: enrichedOptions,
                        originalQty: baseQty,
                        originalUnit: selectedProductForModal.unit_of_measure || 'Kg',
                        conversion_factor: 1,
                        isManuallyEditedQty: true,
                        _conversionApplied: true,
                        status: 'MATCH',
                        isConfirmed: true
                    };
                }
                return item;
            }));

            // Close modal by resetting state
            setSelectedProductForModal(null);
            setSubstitutedFromProduct(null);
            setEditingCartIndex(null);
            setEditingStagedItemId(null);
            setEditingStagedItemIdx(null);

            // Shift focus to the next row's SKU input or to the Confirm button if it was the last row
            if (nextIdx !== null) {
                setTimeout(() => {
                    const nextInput = document.getElementById(`sku-input-${nextIdx}`);
                    if (nextInput) {
                        (nextInput as HTMLElement).focus();
                        (nextInput as HTMLInputElement).select();
                        scrollToStagedRow(nextIdx);
                    } else {
                        // Focus the confirm and inject button!
                        const confirmBtn = document.getElementById('confirm-inject-button');
                        if (confirmBtn) {
                            confirmBtn.focus();
                            confirmBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        }
                    }
                }, 80);
            }
        } else if (editingCartIndex !== null) {
            const finalLabel = variantLabel || '';

            setCart(prev => prev.map((c, i) => i === editingCartIndex ? {
                ...c,
                product: selectedProductForModal,
                substituted_from: substitutedFromProduct || undefined,
                qty: baseQty,
                originalQty: qtyNum,
                originalUnit: resolvedUnit,
                conversion_factor: resolvedFactor,
                variant_label: finalLabel || undefined,
                selected_options: enrichedOptions
            } : c));
            closeProductModal();
        } else {
            addToCartDirectly(
                selectedProductForModal, 
                qtyNum, 
                variantLabel, 
                enrichedOptions,
                resolvedUnit,
                resolvedFactor,
                false,
                substitutedFromProduct
            );
            closeProductModal();
        }
    };

    // Auto-scroll anclado: Fija siempre el SKU activo en el Renglón 2 (dejando 1 fila de contexto arriba)
    const scrollToStagedRow = (targetIdx: number) => {
        setTimeout(() => {
            const container = document.getElementById('staged-table-scroll-container');
            const row = document.getElementById(`staged-row-${targetIdx}`);
            if (!container || !row) return;

            if (targetIdx === 0) {
                container.scrollTo({ top: 0, behavior: 'smooth' });
                return;
            }

            const thead = container.querySelector('thead');
            const theadHeight = thead ? thead.clientHeight : 35;
            const prevRow = document.getElementById(`staged-row-${targetIdx - 1}`);
            const slotOffset = prevRow ? prevRow.offsetHeight : 68;
            const targetScroll = Math.max(0, row.offsetTop - theadHeight - slotOffset);

            container.scrollTo({
                top: targetScroll,
                behavior: 'smooth'
            });
        }, 15);
    };

    const openModalForStagedItem = (
        stagedId: string, 
        product: any, 
        qty: number,
        rowIdx: number,
        selectedOptionsMap?: any,
        originalQty?: number,
        originalUnit?: string,
        factor?: number
    ) => {
        setEditingStagedItemId(stagedId);
        setEditingStagedItemIdx(rowIdx);
        setSelectedProductForModal(product);

        const stagedItem = stagedItems.find(item => item.id === stagedId);
        setSubstitutedFromProduct(stagedItem?.substitutedFromProduct || null);

        const exc = clientExceptions.find(e => e.product_id === product.id);
        const mergedOptions: Record<string, string> = (selectedOptionsMap && Object.keys(selectedOptionsMap).length > 0)
            ? { ...(exc?.preferred_options && typeof exc.preferred_options === 'object' ? exc.preferred_options : {}), ...selectedOptionsMap }
            : (exc?.preferred_options && typeof exc.preferred_options === 'object' ? { ...exc.preferred_options } : {});

        if (exc && exc.picking_note && exc.picking_note.trim() && mergedOptions.nota_alistamiento === undefined) {
            mergedOptions.nota_alistamiento = exc.picking_note.trim();
        }
        const isKg = isKgUnitName(product.unit_of_measure || 'Kg');
        const nominalWeight = !isKg && product.weight_kg && Number(product.weight_kg) > 0 ? Number(product.weight_kg) : 1;

        // SDD v1.9.177 / v1.9.305: 'Maduro'/'Madura' es la maduración implícita por defecto; nunca se preselecciona ni se persiste como variante
        // SDD v1.9.431: En staging, effectiveQty ya está convertido a Kg de facturación; limpiar presentaciones ocultas o con peso para evitar doble conversión
        Object.keys(mergedOptions).forEach(k => {
            const cleanK = (String(mergedOptions[k]).includes('|') ? String(mergedOptions[k]).split('|')[0] : String(mergedOptions[k])).toLowerCase().trim();
            if (k.toLowerCase().includes('madura') && (cleanK === 'maduro' || cleanK === 'madura')) {
                delete mergedOptions[k];
            } else if (k.toLowerCase().includes('presentaci') || k.toLowerCase().includes('unidad')) {
                const lowerOptVal = String(mergedOptions[k] || '').toLowerCase();
                if (lowerOptVal.includes('libra') || lowerOptVal.includes('pound') || lowerOptVal.includes('unidad web')) {
                    if (isKg) mergedOptions[k] = 'Kg';
                    else delete mergedOptions[k];
                } else if (isKg && extractPackWeightKgFromText(String(mergedOptions[k])) !== null) {
                    mergedOptions[k] = 'Kg';
                }
            }
        });
        setSelectedOptions(mergedOptions);
        
        const effectiveQty = qty !== undefined && qty !== null ? qty : (stagedItem ? stagedItem.quantity : 1);

        setModalQuantity(effectiveQty);
        setModalUnit(product.unit_of_measure || 'Kg');
        setModalFactor(isKg ? 1 : nominalWeight);
    };

    const closeProductModal = () => {
        const currentStagedIdx = editingStagedItemIdx;
        setSelectedProductForModal(null);
        setSubstitutedFromProduct(null);
        setEditingCartIndex(null);
        setEditingStagedItemId(null);
        setEditingStagedItemIdx(null);
        setTimeout(() => {
            if (currentStagedIdx !== null) {
                const currentInput = document.getElementById(`sku-input-${currentStagedIdx}`);
                if (currentInput) {
                    (currentInput as HTMLElement).focus();
                    (currentInput as HTMLInputElement).select();
                    scrollToStagedRow(currentStagedIdx);
                }
            } else if (productSearchInputRef.current) {
                productSearchInputRef.current.focus();
            }
        }, 80);
    };

    // --- MANEJO DE DUPLICADOS EN TABLA DE AUDITORÍA (STAGING) ---
    const selectStagedProduct = (
        stagedItemId: string,
        rawProduct: any,
        rowIdx: number,
        options?: any,
        qty?: number,
        openModalAfter?: boolean,
        variantLabel?: string,
        unit?: string,
        factor?: number
    ) => {
        if (!rawProduct) return;

        // 1. Aplicar sustitución SKU por defecto si existe en las excepciones del cliente
        const rawExc = clientExceptions.find(e => e.product_id === rawProduct.id);
        const subProd = (rawExc && rawExc.substitution_product_id)
            ? products.find(p => p.id === rawExc.substitution_product_id)
            : null;
        const substitutedFrom = subProd ? rawProduct : null;
        if (subProd) {
            showToast(`Sustitución del cliente aplicada: "${rawProduct.name}" → "${subProd.name}".`, 'info');
            setSubstitutedFromProduct(openModalAfter ? rawProduct : null);
        } else {
            setSubstitutedFromProduct(null);
        }
        const product = subProd || rawProduct;

        // Check if another active row in staged items already has this product
        const duplicateIndex = stagedItems.findIndex((item) =>
            item.id !== stagedItemId && item.suggestedProduct?.id === product.id
        );

        if (duplicateIndex >= 0) {
            setDuplicateStagedMatchConfirm({
                isOpen: true,
                product,
                stagedItemId,
                rowIndex: rowIdx,
                duplicateIndex,
                duplicateId: stagedItems[duplicateIndex]?.id,
                pendingOptions: options,
                pendingQty: qty,
                pendingUnit: unit,
                pendingFactor: factor,
                pendingVariantLabel: variantLabel,
                openModalAfterKeep: openModalAfter,
                pendingSubstitutedFrom: substitutedFrom || undefined
            });
            return;
        }

        executeSelectStagedProduct(stagedItemId, product, rowIdx, options, qty, openModalAfter, variantLabel, unit, factor, substitutedFrom);
    };

    const executeSelectStagedProduct = (
        stagedItemId: string,
        product: any,
        rowIdx: number,
        options?: any,
        qty?: number,
        openModalAfter?: boolean,
        variantLabel?: string,
        unit?: string,
        factor?: number,
        substitutedFrom?: { id: string; name: string; [key: string]: unknown } | null
    ) => {
        // Pre-poblar Variación Estructurada (2) y Nota de Alistamiento (3) del cliente para el producto seleccionado
        const exc = clientExceptions.find(e => e.product_id === product.id);
        const defaultExcOptions: Record<string, string> = {};
        if (exc?.preferred_options && typeof exc.preferred_options === 'object') {
            Object.entries(exc.preferred_options).forEach(([k, v]) => {
                if (v) defaultExcOptions[k] = String(v);
            });
        }
        if (exc?.picking_note && typeof exc.picking_note === 'string' && exc.picking_note.trim()) {
            defaultExcOptions.nota_alistamiento = exc.picking_note.trim();
        }
        const resolvedOptions = options !== undefined
            ? { ...defaultExcOptions, ...options }
            : defaultExcOptions;
        const resolvedPublicValues = Object.entries(resolvedOptions)
            .filter(([k, v]) => !k.startsWith('_') && k !== 'nota_alistamiento' && k !== 'Nota alistamiento' && k !== 'Nota de alistamiento' && typeof v === 'string' && v.trim())
            .map(([_, v]) => String(v).trim());
        const resolvedVariantLabel = variantLabel !== undefined
            ? variantLabel
            : (resolvedPublicValues.length > 0 ? resolvedPublicValues.join(', ') : undefined);

        const currentStagedItem = stagedItems.find(i => i.id === stagedItemId);
        const resolvedBillingUnit = product.unit_of_measure || 'Kg';
        let computedQtyForModal = qty !== undefined ? qty : (currentStagedItem?.quantity ?? 1);

        if (currentStagedItem && qty === undefined && !currentStagedItem.isManuallyEditedQty) {
            const productChanged = currentStagedItem.suggestedProduct?.id !== product.id;
            const shouldSkipReconvert = !productChanged && Boolean(currentStagedItem._conversionApplied);
            if (!shouldSkipReconvert) {
                const rawDocUnitForItem = currentStagedItem.rawDocumentUnit !== undefined
                    ? currentStagedItem.rawDocumentUnit
                    : (currentStagedItem.originalUnitInFile || null);
                const baseRawQty = Number(
                    currentStagedItem.originalQtyInFile !== undefined && currentStagedItem.originalQtyInFile !== null
                        ? currentStagedItem.originalQtyInFile
                        : currentStagedItem.quantity
                ) || 1;
                const prodConvs = conversions.filter(c => c.product_id === product.id);
                const conv = resolveCanonicalConversion({
                    rawName: currentStagedItem.originalName || '',
                    rawDocumentUnit: rawDocUnitForItem,
                    currentUnit: currentStagedItem.originalUnit || currentStagedItem.unit,
                    observations: currentStagedItem.observations || '',
                    quantity: baseRawQty,
                    product,
                    productConversions: prodConvs,
                    alreadyNormalized: false,
                    isManuallyEditedQty: false
                });
                computedQtyForModal = conv.billingQty;
            }
        }

        setStagedItems(prev => prev.map((item) => {
            if (item.id === stagedItemId) {
                let resolvedQty = qty !== undefined ? qty : item.quantity;
                if (qty === undefined && !item.isManuallyEditedQty) {
                    const productChanged = item.suggestedProduct?.id !== product.id;
                    const shouldSkipReconvert = !productChanged && Boolean(item._conversionApplied);
                    if (!shouldSkipReconvert) {
                        const rawDocUnitForItem = item.rawDocumentUnit !== undefined
                            ? item.rawDocumentUnit
                            : (item.originalUnitInFile || null);
                        const baseRawQty = Number(
                            item.originalQtyInFile !== undefined && item.originalQtyInFile !== null
                                ? item.originalQtyInFile
                                : item.quantity
                        ) || 1;
                        const prodConvs = conversions.filter(c => c.product_id === product.id);
                        const conv = resolveCanonicalConversion({
                            rawName: item.originalName || '',
                            rawDocumentUnit: rawDocUnitForItem,
                            currentUnit: item.originalUnit || item.unit,
                            observations: item.observations || '',
                            quantity: baseRawQty,
                            product,
                            productConversions: prodConvs,
                            alreadyNormalized: false,
                            isManuallyEditedQty: false
                        });
                        resolvedQty = conv.billingQty;
                    }
                }
                return {
                    ...item,
                    suggestedProduct: product,
                    substitutedFromProduct: substitutedFrom || undefined,
                    originalUnit: resolvedBillingUnit,
                    originalQty: resolvedQty,
                    conversion_factor: 1,
                    _conversionApplied: true,
                    quantity: resolvedQty,
                    variant_label: resolvedVariantLabel,
                    selected_options: resolvedOptions,
                    searchQuery: `${product.name} (${getAccountingIdDisplay(product)})`,
                    status: 'MATCH',
                    isConfirmed: true
                };
            }
            return item;
        }));

        setActiveRowSearchQuery(null);
        setActiveDropdownRowIndex(null);

        if (openModalAfter) {
            openModalForStagedItem(
                stagedItemId,
                product,
                computedQtyForModal,
                rowIdx,
                resolvedOptions,
                computedQtyForModal,
                resolvedBillingUnit,
                1
            );
            setSubstitutedFromProduct(substitutedFrom || null);
        }
    };

    const handleMergeStagedDuplicateMatch = () => {
        if (!duplicateStagedMatchConfirm) return;
        const { stagedItemId, duplicateIndex, duplicateId, product, pendingQty } = duplicateStagedMatchConfirm;

        setStagedItems(prev => {
            const currentItem = prev.find(i => i.id === stagedItemId);
            const existingItem = duplicateId ? prev.find(i => i.id === duplicateId) : prev[duplicateIndex];
            if (!existingItem || !currentItem) return prev;

            const resolvedProduct = product || existingItem.suggestedProduct || currentItem.suggestedProduct;
            const prodConvs = resolvedProduct ? conversions.filter(c => c.product_id === resolvedProduct.id) : [];

            const currentOrigQtyInFile = parseFloat(currentItem.originalQtyInFile || currentItem.originalQty || currentItem.quantity || '0');
            const existingOrigQtyInFile = parseFloat(existingItem.originalQtyInFile || existingItem.originalQty || existingItem.quantity || '0');
            const sumOrigQtyInFile = parseFloat((existingOrigQtyInFile + currentOrigQtyInFile).toFixed(3));

            let currentQty = pendingQty !== undefined && pendingQty !== null
                ? Number(pendingQty)
                : (parseFloat(currentItem.quantity || '0') || 0);
            if ((pendingQty === undefined || pendingQty === null) && resolvedProduct && (!currentItem._conversionApplied || currentItem.suggestedProduct?.id !== resolvedProduct.id) && !currentItem.isManuallyEditedQty) {
                const rawDocUnitForCurrent = currentItem.rawDocumentUnit !== undefined
                    ? currentItem.rawDocumentUnit
                    : (currentItem.originalUnitInFile || null);
                const rawQtyForCurrent = Number(currentItem.originalQtyInFile ?? currentItem.quantity) || 0;
                currentQty = resolveCanonicalConversion({
                    rawName: currentItem.originalName || '',
                    rawDocumentUnit: rawDocUnitForCurrent,
                    currentUnit: currentItem.originalUnit || currentItem.unit,
                    observations: currentItem.observations || '',
                    quantity: rawQtyForCurrent,
                    product: resolvedProduct,
                    productConversions: prodConvs,
                    alreadyNormalized: false,
                    isManuallyEditedQty: false
                }).billingQty;
            }

            let existingQty = parseFloat(existingItem.quantity || '0') || 0;
            if (resolvedProduct && !existingItem._conversionApplied && !existingItem.isManuallyEditedQty) {
                const rawDocUnitForExisting = existingItem.rawDocumentUnit !== undefined
                    ? existingItem.rawDocumentUnit
                    : (existingItem.originalUnitInFile || null);
                const rawQtyForExisting = Number(existingItem.originalQtyInFile ?? existingItem.quantity) || 0;
                existingQty = resolveCanonicalConversion({
                    rawName: existingItem.originalName || '',
                    rawDocumentUnit: rawDocUnitForExisting,
                    currentUnit: existingItem.originalUnit || existingItem.unit,
                    observations: existingItem.observations || '',
                    quantity: rawQtyForExisting,
                    product: resolvedProduct,
                    productConversions: prodConvs,
                    alreadyNormalized: false,
                    isManuallyEditedQty: false
                }).billingQty;
            }

            const sumQty = parseFloat((existingQty + currentQty).toFixed(3));
            const canonicalUnit = resolvedProduct?.unit_of_measure || existingItem.originalUnit || 'Kg';

            const mergedObservations = [existingItem.observations, currentItem.observations]
                .filter(Boolean)
                .filter((v, i, a) => a.indexOf(v) === i)
                .join(' | ');

            const mergedOptions = {
                ...(existingItem.selected_options || {}),
                ...(currentItem.selected_options || {})
            };

            const updatedExisting = {
                ...existingItem,
                suggestedProduct: existingItem.suggestedProduct || resolvedProduct,
                originalQtyInFile: sumOrigQtyInFile > 0 ? sumOrigQtyInFile : sumQty,
                originalQty: sumQty,
                originalUnit: canonicalUnit,
                quantity: sumQty,
                conversion_factor: 1,
                _conversionApplied: true,
                isManuallyEditedQty: true,
                observations: mergedObservations,
                selected_options: mergedOptions,
                isConfirmed: true,
                status: 'MATCH'
            };

            return prev
                .map(item => item.id === existingItem.id ? updatedExisting : item)
                .filter(item => item.id !== stagedItemId && item.id !== currentItem.id);
        });

        setDuplicateStagedMatchConfirm(null);
        setActiveRowSearchQuery(null);
        setActiveDropdownRowIndex(null);
        showToast('Cantidad acumulada en la línea existente y fila duplicada descartada.', 'success');
    };

    const handleKeepBothStagedMatches = () => {
        if (!duplicateStagedMatchConfirm) return;
        const { stagedItemId, product, rowIndex, pendingOptions, pendingQty, openModalAfterKeep, pendingVariantLabel, pendingUnit, pendingFactor, pendingSubstitutedFrom } = duplicateStagedMatchConfirm;
        executeSelectStagedProduct(
            stagedItemId,
            product,
            rowIndex,
            pendingOptions,
            pendingQty,
            openModalAfterKeep,
            pendingVariantLabel,
            pendingUnit,
            pendingFactor,
            pendingSubstitutedFrom
        );
        setDuplicateStagedMatchConfirm(null);
    };

    const handleCancelStagedDuplicate = () => {
        setDuplicateStagedMatchConfirm(null);
        setActiveRowSearchQuery(null);
        setActiveDropdownRowIndex(null);
    };

    const handleConsolidateAllStagedDuplicates = () => {
        setStagedItems(prev => {
            const map = new Map<string, any>();
            let mergedCount = 0;
            prev.forEach(item => {
                if (!item.suggestedProduct) {
                    map.set(item.id, { ...item });
                    return;
                }
                const cleanLabel = (item.variant_label || '').trim().toLowerCase();
                const cleanUnit = (item.originalUnit || item.suggestedProduct?.unit_of_measure || 'Kg').trim().toLowerCase();
                const schedule = (item.deliverySchedule || '').trim().toLowerCase();
                const key = `${item.suggestedProduct.id}_${cleanLabel}_${cleanUnit}_${schedule}`;

                if (map.has(key)) {
                    const existing = { ...map.get(key) };
                    const currentOrigQtyInFile = parseFloat(item.originalQtyInFile || item.originalQty || item.quantity || '0');
                    const existingOrigQtyInFile = parseFloat(existing.originalQtyInFile || existing.originalQty || existing.quantity || '0');
                    const sumOrigQtyInFile = parseFloat((existingOrigQtyInFile + currentOrigQtyInFile).toFixed(3));

                    const currentQty = parseFloat(item.quantity || '0');
                    const existingQty = parseFloat(existing.quantity || '0');
                    const sumQty = parseFloat((existingQty + currentQty).toFixed(3));

                    const currentOrigQty = parseFloat(item.originalQty || '0');
                    const existingOrigQty = parseFloat(existing.originalQty || '0');
                    const sumOrigQty = parseFloat((existingOrigQty + currentOrigQty).toFixed(3));

                    existing.originalQtyInFile = sumOrigQtyInFile > 0 ? sumOrigQtyInFile : sumQty;
                    existing.originalQty = sumOrigQty > 0 ? sumOrigQty : sumQty;
                    existing.quantity = sumQty;

                    if (item.observations && !existing.observations?.includes(item.observations)) {
                        existing.observations = [existing.observations, item.observations].filter(Boolean).join(' | ');
                    }
                    existing.isConfirmed = true;
                    map.set(key, existing);
                    mergedCount++;
                } else {
                    map.set(key, { ...item });
                }
            });
            if (mergedCount > 0) {
                showToast(`Se consolidaron ${mergedCount} filas duplicadas en la tabla de auditoría.`, 'success');
            } else {
                showToast('No se encontraron filas duplicadas para consolidar en la tabla.', 'info');
            }
            return Array.from(map.values());
        });
    };

    const hasStagedDuplicates = useMemo(() => {
        const seen = new Set<string>();
        for (const item of stagedItems) {
            if (!item.suggestedProduct) continue;
            const cleanLabel = (item.variant_label || '').trim().toLowerCase();
            const cleanUnit = (item.originalUnit || item.suggestedProduct?.unit_of_measure || 'Kg').trim().toLowerCase();
            const schedule = (item.deliverySchedule || '').trim().toLowerCase();
            const key = `${item.suggestedProduct.id}_${cleanLabel}_${cleanUnit}_${schedule}`;
            if (seen.has(key)) return true;
            seen.add(key);
        }
        return false;
    }, [stagedItems]);

    const startEditingCartItem = (idx: number) => {
        const item = cart[idx];
        setEditingCartIndex(idx);
        setSelectedProductForModal(item.product);
        setSubstitutedFromProduct(item.substituted_from || null);
        setModalQuantity(item.originalQty || 1);
        setModalUnit(item.originalUnit || item.product.unit_of_measure || 'Kg');
        setModalFactor(item.conversion_factor || 1);
        setSelectedOptions(item.selected_options || {});
    };

    const updateQty = (index: number, newQty: any) => {
        setCart(prev => prev.map((item, i) => {
            if (i === index) {
                const qtyVal = parseFloat(newQty.toString().replace(',', '.')) || 0;
                return {
                    ...item,
                    qty: newQty,
                    originalQty: qtyVal,
                    conversion_factor: 1,
                    originalUnit: item.product.unit_of_measure || 'Kg'
                };
            }
            return item;
        }));
    };

    const removeFromCart = (index: number) => {
        const item = cart[index];
        const productName = item?.product?.name || 'este producto';
        setDeleteConfirm({
            isOpen: true,
            productName: productName,
            onConfirm: () => {
                setCart(prev => prev.filter((_, i) => i !== index));
            }
        });
    };

    // Escenario 544: Descuento único del 5% para colaboradores (solo pago por nómina)
    const getCollaboratorDiscountPct = () => {
        if (clientType !== 'B2C' || !isCollaboratorOrder) return 0;
        return 5;
    };

    const calculateGrossTotal = () => {
        if (orderNature === 'replacement') return 0;
        return cart.reduce((acc, item) => {
            const qtyNum = parseFloat(item.qty.toString().replace(',', '.') || '0');
            const unitPrice = item.price !== undefined && item.price !== null ? item.price : (item.product?.id && contractPrices[item.product.id] ? contractPrices[item.product.id] : 0);
            return acc + (unitPrice * qtyNum);
        }, 0);
    };

    const calculateCollaboratorDiscountAmount = () => {
        const pct = getCollaboratorDiscountPct();
        if (pct === 0) return 0;
        const gross = calculateGrossTotal();
        return Math.round(gross * (pct / 100));
    };

    const calculateTotal = () => {
        if (orderNature === 'replacement') return 0;
        const gross = calculateGrossTotal();
        const discount = calculateCollaboratorDiscountAmount();
        return Math.max(0, gross - discount);
    };

    const calculateTotalWeight = () => {
        return cart.reduce((acc, item) => {
            const qtyNum = parseFloat(item.qty.toString().replace(',', '.') || '0');
            return acc + computeLineWeightKg({
                quantity: qtyNum,
                billingUnit: item.product?.unit_of_measure || item.originalUnit,
                productUnitOfMeasure: item.product?.unit_of_measure,
                productWeightKg: item.product?.weight_kg
            });
        }, 0);
    };

    const calculateTotalTax = () => {
        if (orderNature === 'replacement') return 0;
        const discountFactor = 1 - (getCollaboratorDiscountPct() / 100);
        return cart.reduce((acc, item) => {
            const qtyNum = parseFloat(item.qty.toString().replace(',', '.') || '0');
            const unitPrice = item.price !== undefined && item.price !== null ? item.price : (item.product?.id && contractPrices[item.product.id] ? contractPrices[item.product.id] : 0);
            const rate = item.product.iva_rate !== null && item.product.iva_rate !== undefined ? Number(item.product.iva_rate) : 19;
            const itemTotal = unitPrice * qtyNum * discountFactor;
            return acc + (itemTotal * (rate / (100 + rate)));
        }, 0);
    };

    const calculateSubtotal = () => {
        if (orderNature === 'replacement') return 0;
        return calculateTotal() - calculateTotalTax();
    };

    const selectClient = (client: any) => {
        setSelectedClient(client.id);
        if (client.latitude && client.longitude) {
            setLatitude(client.latitude);
            setLongitude(client.longitude);
        }
        setClientSearch('');
        setTimeout(() => {
            if (productSearchInputRef.current) {
                productSearchInputRef.current.focus();
            }
        }, 80);
    };

    const handleGetLocation = () => {
        if (!navigator.geolocation) return showToast('No soportado');
        setIsGettingLocation(true);
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setLatitude(pos.coords.latitude);
                setLongitude(pos.coords.longitude);
                setIsGettingLocation(false);
            },
            () => {
                setIsGettingLocation(false);
                showToast('No se pudo obtener la ubicación');
            }
        );
    };
    // --- ORDER IMPORT LOGIC (Mesa de Trabajo) ---

    // Helper para calcular fecha de entrega destino a partir de un día de la semana (ej. 'MARTES')
    const calculateTargetDeliveryDate = (baseDateStr: string, targetDayName: string): string => {
        if (!baseDateStr) return '';
        try {
            const daysMap: Record<string, number> = {
                'domingo': 0, 'lunes': 1, 'martes': 2, 'miercoles': 3, 'miércoles': 3,
                'jueves': 4, 'viernes': 5, 'sabado': 6, 'sábado': 6
            };
            const cleanDay = (targetDayName || '').toLowerCase().trim();
            const targetDayIdx = daysMap[cleanDay];
            if (targetDayIdx === undefined) {
                return baseDateStr;
            }
            const [y, m, d] = baseDateStr.split('-').map(Number);
            const curr = new Date(y, m - 1, d, 12, 0, 0);
            const currDayIdx = curr.getDay();
            let daysToAdd = (targetDayIdx - currDayIdx + 7) % 7;
            if (daysToAdd === 0) daysToAdd = 7; // estrictamente el próximo día indicado
            curr.setDate(curr.getDate() + daysToAdd);
            const resY = curr.getFullYear();
            const resM = String(curr.getMonth() + 1).padStart(2, '0');
            const resD = String(curr.getDate()).padStart(2, '0');
            return `${resY}-${resM}-${resD}`;
        } catch {
            return baseDateStr;
        }
    };

    // Helper para extraer horario/día diferido desde el ítem o sus especificaciones
    const detectDeliveryScheduleFromItem = (item: any): string | null => {
        if (item.deliverySchedule && typeof item.deliverySchedule === 'string') {
            const upper = item.deliverySchedule.toUpperCase().trim();
            if (upper && upper !== 'NULL' && upper !== 'NORMAL' && upper !== 'PRINCIPAL') {
                return upper;
            }
        }
        const searchIn = `${item.observations || ''} ${item.presentation || ''} ${item.originalName || ''}`.toLowerCase();
        const match = searchIn.match(/para\s+(?:el\s+)?(lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)/i);
        if (match && match[1]) {
            return match[1].toUpperCase();
        }
        return null;
    };

    // Helper para detección de duplicidad y referencias cruzadas (OC / SOLPED / OP)
    const checkForDuplicateOrders = async (
        profileId: string | null,
        poNumber: string | null,
        solpedNumber: string | null,
        referencedCodes: string[] = []
    ) => {
        try {
            const rawTokens: string[] = [];
            if (poNumber) rawTokens.push(poNumber);
            if (solpedNumber) rawTokens.push(solpedNumber);
            if (Array.isArray(referencedCodes)) {
                referencedCodes.forEach(c => { if (c) rawTokens.push(c); });
            }

            const uniqueCodes = new Set<string>();
            rawTokens.forEach(t => {
                const clean = String(t).trim();
                if (clean.length >= 3) {
                    uniqueCodes.add(clean);
                    const numMatch = clean.match(/\d{4,}/g);
                    if (numMatch) {
                        numMatch.forEach(n => uniqueCodes.add(n));
                    }
                }
            });

            if (uniqueCodes.size === 0) {
                setDuplicateOrderMatch(null);
                return;
            }

            setIsCheckingDuplicates(true);

            // Perfiles de la misma matriz o NIT
            let profileIdsToSearch: string[] = [];
            if (profileId) {
                profileIdsToSearch.push(profileId);
                const targetProfile = clients.find(c => c.id === profileId);
                if (targetProfile?.parent_id) {
                    const siblings = clients.filter(c => c.parent_id === targetProfile.parent_id || c.id === targetProfile.parent_id);
                    siblings.forEach(s => profileIdsToSearch.push(s.id));
                } else if (targetProfile?.nit) {
                    const nitMatch = clients.filter(c => c.nit && c.nit.trim() === targetProfile.nit.trim());
                    nitMatch.forEach(s => profileIdsToSearch.push(s.id));
                }
                profileIdsToSearch = Array.from(new Set(profileIdsToSearch));
            }

            const sixtyDaysAgo = new Date();
            sixtyDaysAgo.setDate(sixtyDaysAgo.getDate() - 60);

            let query = supabase
                .from('orders')
                .select('id, sequence_id, created_at, total, status, delivery_date, admin_notes, document_url, profile_id, logistics_data')
                .gte('created_at', sixtyDaysAgo.toISOString())
                .neq('status', 'cancelled')
                .order('created_at', { ascending: false })
                .limit(80);

            if (profileIdsToSearch.length > 0) {
                query = query.in('profile_id', profileIdsToSearch);
            }

            const { data: recentOrders, error } = await query;
            if (error || !recentOrders || recentOrders.length === 0) {
                setDuplicateOrderMatch(null);
                return;
            }

            const codesArray = Array.from(uniqueCodes);
            let foundMatch: { order: any; matchedCode: string; matchType: 'OC' | 'SOLPED' | 'REFERENCE' } | null = null;

            for (const ord of recentOrders) {
                if ((ord as any).logistics_data?.is_off_agreement_split) continue;
                const notes = (ord.admin_notes || '').toUpperCase();
                const docUrl = (ord.document_url || '').toUpperCase();
                const ordIdStr = String(ord.sequence_id || ord.id).toUpperCase();

                for (const code of codesArray) {
                    const upperCode = code.toUpperCase();
                    if (['COLSUBSIDIO', 'BOGOTA', 'PEDIDO', 'ORDEN', 'FRUFRESCO', 'CLIENTE', 'PRINCIPAL'].includes(upperCode)) continue;

                    const matchInNotes = notes.includes(upperCode);
                    const matchInUrl = docUrl.includes(upperCode);
                    const matchInId = ordIdStr.includes(upperCode);

                    if (matchInNotes || matchInUrl || matchInId) {
                        let matchType: 'OC' | 'SOLPED' | 'REFERENCE' = 'REFERENCE';
                        if (solpedNumber && (solpedNumber.toUpperCase().includes(upperCode) || upperCode.includes(solpedNumber.toUpperCase()))) {
                            matchType = 'SOLPED';
                        } else if (poNumber && (poNumber.toUpperCase().includes(upperCode) || upperCode.includes(poNumber.toUpperCase()))) {
                            matchType = 'OC';
                        }

                        foundMatch = {
                            order: ord,
                            matchedCode: code,
                            matchType
                        };
                        break;
                    }
                }
                if (foundMatch) break;
            }

            setDuplicateOrderMatch(foundMatch);
        } catch (err) {
            console.warn('Error checking order duplicates:', err);
            setDuplicateOrderMatch(null);
        } finally {
            setIsCheckingDuplicates(false);
        }
    };

    const handleLinkDuplicateOrder = async () => {
        if (!duplicateOrderMatch) return;
        const targetOrder = duplicateOrderMatch.order;
        setIsLinkingDuplicate(true);
        try {
            let finalDocUrl = permanentDocumentUrl;
            if (!finalDocUrl && uploadedFile) {
                try {
                    const cleanFileName = `${Date.now()}_${uploadedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
                    const { error: uploadError } = await supabase
                        .storage
                        .from('order-attachments')
                        .upload(cleanFileName, uploadedFile, { upsert: true });

                    if (!uploadError) {
                        const { data: publicUrlData } = supabase
                            .storage
                            .from('order-attachments')
                            .getPublicUrl(cleanFileName);
                        if (publicUrlData?.publicUrl) {
                            finalDocUrl = publicUrlData.publicUrl;
                            setPermanentDocumentUrl(finalDocUrl);
                        }
                    }
                } catch (upErr) {
                    console.warn('Error subiendo adjunto:', upErr);
                }
            }

            const todayStr = formatBogotaDate(new Date());
            const ocText = importValidation?.poNumber ? `OC: ${importValidation.poNumber}` : '';
            const solpedText = importValidation?.solpedNumber ? `SOLPED: ${importValidation.solpedNumber}` : '';
            const refDetails = [ocText, solpedText].filter(Boolean).join(' | ');

            const existingNotes = targetOrder.admin_notes || '';
            const regularizedNote = `[Regularizado con Documento ${refDetails ? `(${refDetails})` : ''} el ${todayStr}]`;
            const updatedAdminNotes = existingNotes.includes(regularizedNote) 
                ? existingNotes 
                : `${existingNotes} | ${regularizedNote}`.trim();

            const updatePayload: any = {
                admin_notes: updatedAdminNotes
            };
            if (finalDocUrl) {
                updatePayload.document_url = finalDocUrl;
            }

            const { error: updateError } = await supabase
                .from('orders')
                .update(updatePayload)
                .eq('id', targetOrder.id);

            if (updateError) throw updateError;

            showToast(`¡Pedido #${targetOrder.sequence_id || targetOrder.id.slice(0, 8)} vinculado y actualizado correctamente con la OC!`, 'success');
            
            setIsStaging(false);
            setStagedItems([]);
            setDuplicateOrderMatch(null);
            if (uploadedFileUrl) {
                URL.revokeObjectURL(uploadedFileUrl);
                setUploadedFileUrl(null);
            }
            setUploadedFile(null);
        } catch (err: any) {
            console.error('Error al vincular orden duplicada:', err);
            showToast(`Error al vincular el pedido: ${err.message || err}`, 'error');
        } finally {
            setIsLinkingDuplicate(false);
        }
    };

    const parseOrderWithAI = async (input: File | string, customSource?: string) => {
        setParsingFile(true);
        const startTime = performance.now();
        const isTextInput = typeof input === 'string';
        try {
            if (isTextInput) {
                setUploadedFile(null);
                setUploadedFileUrl(null);
                setWhatsappInputText(input);
                setShowSideDocPreview(true);
                setShowFloatingDoc(false);
                setIsFloatingDocExpanded(false);
                setOriginSource(customSource || 'whatsapp');
            } else {
                const url = URL.createObjectURL(input);
                setUploadedFileUrl(url);
                setUploadedFile(input);
                setShowSideDocPreview(true);
                setShowFloatingDoc(false);
                setIsFloatingDocExpanded(false);
                if (customSource) setOriginSource(customSource);
            }

            const formData = new FormData();
            if (isTextInput) {
                formData.append('text', input);
            } else {
                formData.append('file', input);
            }

            // Obtener el token de sesión activo, o intentar refrescarlo automáticamente si expiró
            let token: string | null = null;
            try {
                const { data: sessionData } = await supabase.auth.getSession();
                if (sessionData?.session?.access_token) {
                    token = sessionData.session.access_token;
                } else {
                    const { data: refreshData } = await supabase.auth.refreshSession();
                    token = refreshData?.session?.access_token || null;
                }
            } catch (authErr) {
                console.warn('Error al verificar sesión con Supabase Auth:', authErr);
            }

            // Respaldo secundario: buscar token en almacenamiento local si aún no se hidrató
            if (!token && typeof window !== 'undefined') {
                try {
                    for (let i = 0; i < localStorage.length; i++) {
                        const k = localStorage.key(i);
                        if (k && (k.includes('sb-') || k.includes('supabase.auth.token'))) {
                            const parsed = JSON.parse(localStorage.getItem(k) || '{}');
                            const found = parsed?.access_token || parsed?.currentSession?.access_token || null;
                            if (found) {
                                token = found;
                                break;
                            }
                        }
                    }
                } catch {}
            }

            // Si definitivamente no hay sesión ni cookies de sesión
            if (!token && typeof document !== 'undefined' && !document.cookie.includes('auth-token')) {
                showToast('Tu sesión ha expirado. Por favor recarga la página o inicia sesión de nuevo.', 'error');
                setParsingFile(false);
                return;
            }

            const headers: Record<string, string> = {};
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }

            const response = await fetch('/api/ai/extract-order', {
                method: 'POST',
                headers,
                credentials: 'include',
                body: formData
            });

            const responseText = await response.text();
            let data: any = null;
            try {
                data = JSON.parse(responseText);
            } catch (e) {
                if (!response.ok) {
                    throw new Error(responseText || `Error de servidor (${response.status})`);
                }
                throw new Error('Respuesta no válida de la API de extracción');
            }

            if (!response.ok) {
                throw new Error(data.error || 'Error en la API de extracción');
            }
            
            // Helper para detectar unidad desde el texto y metadatos del item
            const detectUnitFromItem = (item: any, product: any, productConversions: any[]) => {
                const cleanName = (item.originalName || '').toLowerCase();
                const rawUnit = (item.unit || '').trim();
                const rawPres = (item.presentation || '').trim();
                const rawObs = (item.observations || '').trim();
                const docUnitNorm = normalizeDocUnit(rawUnit || rawPres);
                const fullSearchText = `${cleanName} ${rawUnit} ${rawPres} ${rawObs}`.toLowerCase();
                const baseUnitLower = (product.unit_of_measure || 'Kg').toLowerCase();
                const isKgProduct = baseUnitLower === 'kg' || baseUnitLower === 'kilo' || baseUnitLower === 'kilogramo';
                
                // 1. Obtener todas las unidades posibles para este producto
                const possibleUnits: { unit: string; factor: number }[] = [];
                
                if (product.web_unit && product.web_conversion_factor) {
                    possibleUnits.push({
                        unit: product.web_unit,
                        factor: parseFloat(product.web_conversion_factor) || 1
                    });
                }
                
                if (product.unit_of_measure) {
                    possibleUnits.push({
                        unit: product.unit_of_measure,
                        factor: 1
                    });
                }
                
                productConversions.forEach(c => {
                    if (!possibleUnits.some(u => u.unit.toLowerCase() === c.from_unit.toLowerCase())) {
                        possibleUnits.push({
                            unit: c.from_unit,
                            factor: parseFloat(c.conversion_factor) || 1
                        });
                    }
                });
                
                // También agregar variantes del options_config
                if (product.options_config) {
                    product.options_config.forEach((opt: any) => {
                        if (opt.name.toLowerCase().includes('presentaci')) {
                            opt.values?.forEach((val: string) => {
                                const cleanUnit = val.includes('|') ? val.split('|')[0] : val;
                                if (!possibleUnits.some(u => u.unit.toLowerCase() === cleanUnit.toLowerCase())) {
                                    let factor = 1;
                                    const defaultUnit = product.web_unit || product.unit_of_measure || 'Kg';
                                    if (cleanUnit.toLowerCase() === defaultUnit.toLowerCase()) {
                                        factor = parseFloat(product.web_conversion_factor) || 1;
                                    } else if (val.includes('|')) {
                                        const grams = parseFloat(val.split('|')[1]);
                                        if (!isNaN(grams) && grams > 0) factor = grams / 1000;
                                    } else {
                                        const parsedW = extractPackWeightKgFromText(cleanUnit);
                                        if (parsedW !== null) factor = parsedW;
                                    }
                                    possibleUnits.push({ unit: cleanUnit, factor });
                                }
                            });
                        }
                    });
                }

                // 2. Si el documento pide explícitamente en Kg y el producto factura en Kg, prioridad absoluta (factor = 1)
                if (isKgProduct && isKgUnitName(docUnitNorm)) {
                    return { unit: product.unit_of_measure || 'Kg', factor: 1 };
                }

                // 3. Coincidencia directa con la unidad normalizada del documento (ej. 'Kg', 'Unidad', 'Cubeta', 'Libra')
                if (docUnitNorm) {
                    for (const u of possibleUnits) {
                        const uNorm = normalizeDocUnit(u.unit);
                        if (uNorm.toLowerCase() === docUnitNorm.toLowerCase()) {
                            return u;
                        }
                    }
                }

                // 4. Buscar en texto completo (con límites estrictos de palabra, jamás subcadenas en "Albahaca")
                if (docUnitNorm === 'Libra' || (!isKgUnitName(docUnitNorm) && (hasExplicitLibraWord(fullSearchText) || /\b500\s*(?:grs?|gramos?|g)\b/i.test(fullSearchText)))) {
                    if (isKgProduct) {
                        return { unit: 'Libra', factor: 0.5 };
                    }
                }

                // 5. Buscar en texto completo (nombre + observaciones) qué unidad coincide con palabra completa
                for (const u of possibleUnits) {
                    const unitLower = u.unit.toLowerCase();
                    if (unitLower.length > 2 && hasWholeWord(fullSearchText, u.unit)) {
                        return u;
                    }
                }

                // 6. Si el documento trajo una unidad normalizada, respetarla y aplicar factor
                if (docUnitNorm) {
                    let factor = 1;
                    if (docUnitNorm === 'Libra' && isKgProduct) factor = 0.5;
                    if (docUnitNorm === 'g' && isKgProduct) factor = 0.001;
                    return { unit: docUnitNorm, factor };
                }

                return { unit: product.unit_of_measure || 'Kg', factor: 1 };
            };

            // Helper para sanitizar texto de OCR/PDF (homóglifos, espacios en blanco por kerning, tildes)
            const sanitizeDocText = (text: string) => {
                if (!text) return '';
                let str = text.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
                // Normalizar la Beta griega 'Β' (914) y 'β' (946) a 'B' / 'b' latina
                str = str.replace(/\u0392/g, 'B').replace(/\u03B2/g, 'b');
                let lower = str.toLowerCase().trim();
                lower = lower.replace(/\ba\s+gua\s+cates?\b/gi, 'aguacate');
                lower = lower.replace(/\barra\s+cacha\b/gi, 'arracacha');
                return lower.replace(/\s+/g, ' ');
            };



            // Resolutor Multicanal de Perfil de Cliente usando el Motor Unificado (B2B y B2C)
            let autoMatchedProfile: any = null;
            if (clientType === 'B2B' && clients && clients.length > 0) {
                autoMatchedProfile = resolveClientProfile({
                    nit: data.nitInDocument,
                    name: data.clientInDocument,
                    address: data.addressInDocument,
                    phone: data.phoneInDocument,
                    branchCode: data.branchCodeInDocument
                }, clients);

                const currentSelectedB2B = selectedClient ? clients.find(c => c.id === selectedClient) : null;
                const isKeepingChosenChildBranch = Boolean(
                    autoMatchedProfile &&
                    currentSelectedB2B &&
                    currentSelectedB2B.parent_id &&
                    currentSelectedB2B.parent_id === autoMatchedProfile.id
                );

                if (isKeepingChosenChildBranch) {
                    autoMatchedProfile = currentSelectedB2B;
                    showToast(`Sucursal conservada (${currentSelectedB2B.company_name}): el documento solo mencionaba la Casa Matriz.`, 'info');
                } else if (currentSelectedB2B) {
                    // Respetar selección manual previa del operador: nunca saltar a otro cliente
                    const sameSelected = autoMatchedProfile && autoMatchedProfile.id === currentSelectedB2B.id;
                    if (!sameSelected && autoMatchedProfile) {
                        showToast(`Cliente conservado (${currentSelectedB2B.company_name}). El documento sugiere: ${autoMatchedProfile.company_name || autoMatchedProfile.contact_name}.`, 'info');
                    }
                    autoMatchedProfile = currentSelectedB2B;
                } else if (autoMatchedProfile) {
                    const matchedHasBranches = clients.some(c => c.parent_id === autoMatchedProfile.id);
                    setSelectedClient(autoMatchedProfile.id);
                    setClientSearch(autoMatchedProfile.company_name || autoMatchedProfile.contact_name || '');
                    if (matchedHasBranches) {
                        showToast(`⚠️ Se detectó Casa Matriz (${autoMatchedProfile.company_name}). Debes seleccionar la sucursal destino antes de crear el pedido.`, 'error');
                    } else {
                        showToast(`Empresa detectada y seleccionada: ${autoMatchedProfile.company_name || autoMatchedProfile.contact_name}`, 'success');
                    }
                }
            } else if (clientType === 'B2C' && b2cClients && b2cClients.length > 0) {
                autoMatchedProfile = resolveClientProfile({
                    nit: data.nitInDocument || data.phoneInDocument,
                    name: data.clientInDocument,
                    address: data.addressInDocument,
                    phone: data.phoneInDocument
                }, b2cClients);

                const currentSelectedB2C = selectedClientB2C ? b2cClients.find(c => c.id === selectedClientB2C) : null;
                if (currentSelectedB2C) {
                    autoMatchedProfile = currentSelectedB2C;
                } else if (autoMatchedProfile) {
                    setB2CMode('search');
                    setSelectedClientB2C(autoMatchedProfile.id);
                    setClientSearchB2C(autoMatchedProfile.contact_name || autoMatchedProfile.phone || '');
                    showToast(`Cliente Hogar detectado: ${autoMatchedProfile.contact_name || autoMatchedProfile.phone}`, 'success');
                } else if (data.clientInDocument || data.phoneInDocument || data.addressInDocument) {
                    setB2CMode('new');
                    setGuestInfo(prev => ({
                        ...prev,
                        name: data.clientInDocument || prev.name,
                        phone: data.phoneInDocument || prev.phone,
                        address: data.addressInDocument || prev.address
                    }));
                    if (data.addressInDocument) {
                        setEditableAddress(data.addressInDocument);
                    }
                    showToast(`Datos de cliente Hogar extraídos para registro nuevo.`, 'info');
                }
            }

            // Auto-asignación de Fecha de Entrega detectada en el Documento (Hallazgo 1 SDD)
            if (data.deliveryDateInDocument) {
                try {
                    let parsedDelivery: string | null = null;
                    const rawDate = String(data.deliveryDateInDocument).trim();
                    if (/^\d{4}-\d{2}-\d{2}$/.test(rawDate)) {
                        parsedDelivery = rawDate;
                    } else if (/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/.test(rawDate)) {
                        const parts = rawDate.split(/[\/\-]/);
                        const d = parts[0].padStart(2, '0');
                        const m = parts[1].padStart(2, '0');
                        const y = parts[2];
                        parsedDelivery = `${y}-${m}-${d}`;
                    } else {
                        const parsedTs = Date.parse(rawDate);
                        if (!isNaN(parsedTs)) {
                            parsedDelivery = getBogotaDateString(new Date(parsedTs));
                        }
                    }

                    if (parsedDelivery) {
                        // POKA-YOKE SDD ESCENARIO 219: Prohibir fechas pasadas, domingos o festivos cerrados
                        const holidayCheck = isValidDeliveryDate(parsedDelivery, allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig);
                        const isPastDate = parsedDelivery < minDeliveryDate;

                        if (isPastDate || !holidayCheck.valid) {
                            const targetBase = isPastDate ? minDeliveryDate : parsedDelivery;
                            const nextValid = getNextValidDeliveryDate(targetBase, allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig);
                            const nextValidStr = formatDateToYYYYMMDD(nextValid);

                            setDeliveryDate(nextValidStr);
                            const reasonMsg = isPastDate
                                ? `fecha anterior a la ventana mínima de despacho (${minDeliveryDate})`
                                : (holidayCheck.reason || 'día no hábil');
                            showToast(`Fecha del documento (${parsedDelivery}) ajustada a ${nextValidStr} por ${reasonMsg}.`, 'info');
                        } else {
                            setDeliveryDate(parsedDelivery);
                            showToast(`Fecha de entrega detectada en el documento: ${parsedDelivery}`, 'success');
                        }
                    }
                } catch (dateErr) {
                    console.warn('[AI Extract] Advertencia normalizando fecha de entrega:', dateErr);
                }
            }

            // 1. Cargar Memoria Histórica de Aprendizaje del cliente + Resolver Acuerdo Inmediato
            let learnedMemory: any[] = [];
            let effectiveAllowOff = allowOffAgreementPurchases;
            let effectiveAgrIds = agreementProductIds;
            const targetClientId = autoMatchedProfile?.id || selectedClient;
            if (targetClientId) {
                try {
                    const { data: memData } = await supabase
                        .from('document_learning_memory')
                        .select('*')
                        .eq('client_id', targetClientId);
                    if (memData) learnedMemory = memData;
                } catch (e) {
                    console.log('document_learning_memory not ready yet');
                }
                try {
                    const checkDate = (deliveryDate || minDeliveryDate || getBogotaDateString()).split('T')[0];
                    const todayBogota = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
                    const agrRes = await fetch(`/api/orders/resolve-agreement-pricing?client_id=${encodeURIComponent(targetClientId)}&order_date=${encodeURIComponent(todayBogota)}&delivery_date=${encodeURIComponent(checkDate)}&client_type=B2B`);
                    if (agrRes.ok) {
                        const agrJson = await agrRes.json();
                        effectiveAllowOff = agrJson.allowOffAgreementPurchases !== undefined ? Boolean(agrJson.allowOffAgreementPurchases) : true;
                        effectiveAgrIds = new Set<string>(Array.isArray(agrJson.agreementProductIds) ? agrJson.agreementProductIds : []);
                        setAllowOffAgreementPurchases(effectiveAllowOff);
                        setAgreementProductIds(effectiveAgrIds);
                        if (agrJson.contractPrices && typeof agrJson.contractPrices === 'object') {
                            setContractPrices(agrJson.contractPrices);
                        }
                    }
                } catch (agrErr) {
                    console.warn('[AI Extract] No se pudo pre-resolver acuerdo en tiempo real:', agrErr);
                }
            }

            // Ensure data is structured correctly
            if (!data) {
                throw new Error('La respuesta de la API está vacía');
            }
            const rawItems = Array.isArray(data.items) ? data.items : [];

            // Intentamos encontrar el mejor SKU sugerido usando el Motor Unificado (Memoria + Catalog + Tokens)
            const isStrictAgreement = !effectiveAllowOff && !isGiftRemissionClient && effectiveAgrIds.size > 0;
            const isB2CHogarMode = clientType === 'B2C' && !isGiftRemissionClient;
            const basePool = isB2CHogarMode ? products.filter(p => (p as any).show_on_web !== false) : products;
            const candidateProductPool = isStrictAgreement
                ? basePool.filter(p => effectiveAgrIds.has(p.id))
                : basePool;

            const suggested = rawItems.map((item: any) => {
                if (!item) return null;
                const originalName = item.originalName || 'Producto Desconocido';
                const quantity = typeof item.quantity === 'number' ? item.quantity : parseFloat(item.quantity) || 0;

                const explicitAccId = item.accounting_id || item.accountingId || item.code || item.plu || null;
                // SPEC.md Escenario 429 & 515: Prioridad 0 para accounting_id explícito; si no viene, buscar primero en productos del acuerdo
                const fullNameToMatch = [originalName, item.observations].filter(Boolean).join(' ').trim();
                let matchResult = findBestProductMatchDetails(fullNameToMatch, candidateProductPool, learnedMemory, explicitAccId);
                if (!matchResult.product && fullNameToMatch !== originalName) {
                    matchResult = findBestProductMatchDetails(originalName, candidateProductPool, learnedMemory, explicitAccId);
                }
                if (effectiveAgrIds.size > 0 && candidateProductPool.length > effectiveAgrIds.size) {
                    const agrProducts = products.filter(p => effectiveAgrIds.has(p.id));
                    const agrMatch = findBestProductMatchDetails(fullNameToMatch, agrProducts, learnedMemory, explicitAccId);
                    if (agrMatch.product) {
                        matchResult = agrMatch;
                    }
                }
                const rawMatch = matchResult.product;
                const rawExc = rawMatch ? clientExceptions.find(e => e.product_id === rawMatch.id) : null;
                const subProduct = (rawExc && rawExc.substitution_product_id)
                    ? products.find(p => p.id === rawExc.substitution_product_id)
                    : null;
                const match = subProduct || rawMatch;
                const effectiveReason = subProduct && rawMatch
                    ? `${matchResult.matchReason || 'Match'} • Sustitución aplicada (${rawMatch.name} → ${subProduct.name})`
                    : matchResult.matchReason;

                const productConversions = conversions.filter(c => c.product_id === (match?.id || ''));
                const rawObs = (item.observations || '').trim();
                const rawDocUnit = (item.unit || item.presentation || '').trim();
                const conv = match
                    ? resolveCanonicalConversion({
                        rawName: originalName,
                        rawDocumentUnit: rawDocUnit || null,
                        observations: rawObs,
                        quantity,
                        product: match,
                        productConversions
                    })
                    : null;

                const convertedQty = conv ? conv.billingQty : quantity;
                const docUnitNorm = normalizeDocUnit(rawDocUnit);
                const originalUnitInFile = rawDocUnit || docUnitNorm || conv?.originalUnit || '';

                const schedule = detectDeliveryScheduleFromItem(item);

                return {
                    id: crypto.randomUUID(),
                    originalName: originalName,
                    quantity: convertedQty,
                    rawDocumentUnit: rawDocUnit || null,
                    originalQtyInFile: quantity,
                    originalUnitInFile: originalUnitInFile,
                    originalQty: convertedQty,
                    originalUnit: match?.unit_of_measure || 'Kg',
                    conversion_factor: 1,
                    _conversionApplied: Boolean(match),
                    suggestedProduct: match || null,
                    substitutedFromProduct: (subProduct && rawMatch) ? rawMatch : undefined,
                    confidence: matchResult.confidence,
                    confidenceScore: matchResult.confidenceScore,
                    matchSource: matchResult.matchSource,
                    matchReason: effectiveReason,
                    status: match ? 'MATCH' : 'PENDING',
                    observations: rawObs,
                    deliverySchedule: schedule,
                    selected_options: (() => {
                        const opts: any = {};
                        // 1. Cargar preferencias fijas del cliente (Variación Estructurada y Nota de Alistamiento) si existen
                        const exc = match ? clientExceptions.find(e => e.product_id === match.id) : null;
                        if (exc?.preferred_options && typeof exc.preferred_options === 'object') {
                            Object.entries(exc.preferred_options).forEach(([k, v]) => {
                                if (v) opts[k] = String(v);
                            });
                        }
                        if (exc?.picking_note && typeof exc.picking_note === 'string' && exc.picking_note.trim()) {
                            opts.nota_alistamiento = exc.picking_note.trim();
                        }

                        // 2. Mapear presentación solo si no genera doble conversión sobre quantity ya normalizada en Kg
                        if (match?.options_config) {
                            const billingIsKg = isKgUnitName(match?.unit_of_measure || 'Kg');
                            match.options_config.forEach((opt: any) => {
                                if (opt.name.toLowerCase().includes('presentaci')) {
                                    if (billingIsKg) {
                                        const kgVal = opt.values?.find((v: string) => {
                                            const clean = v.includes('|') ? v.split('|')[0] : v;
                                            return isKgUnitName(clean);
                                        });
                                        if (kgVal) opts[opt.name] = kgVal;
                                        else if (opts[opt.name] && (String(opts[opt.name]).toLowerCase().includes('libra') || extractPackWeightKgFromText(String(opts[opt.name])) !== null)) {
                                            delete opts[opt.name];
                                        }
                                    } else if (conv?.originalUnit) {
                                        const matchedVal = opt.values?.find((v: string) => {
                                            const clean = v.includes('|') ? v.split('|')[0] : v;
                                            return clean.toLowerCase() === conv.originalUnit.toLowerCase();
                                        });
                                        if (matchedVal) opts[opt.name] = matchedVal;
                                    }
                                }
                            });
                        }
                        return opts;
                    })()
                };
            }).filter(Boolean);

            // Lógica de Validación de Cliente (Auditoría)
            const selectedDetails = autoMatchedProfile || (clientType === 'B2B' ? getSelectedClientDetails() : getSelectedB2CDetails());
            const rawDetectedClient = (data.clientInDocument || '').trim();
            const isUnknownPlaceholder = !rawDetectedClient || /^(cliente\s+desconocido|desconocido|no\s+detectado|sin\s+cliente|n\/a|null|undefined)$/i.test(rawDetectedClient);
            const clientInFile = isUnknownPlaceholder ? '' : rawDetectedClient;
            
            // Verificamos si hay coincidencia entre el documento y el sistema (si el texto no trae cliente, se respeta el seleccionado por el operador)
            const selectedName = (selectedDetails?.company_name || selectedDetails?.contact_name || '').toUpperCase();
            const detectedName = clientInFile.toUpperCase();
            
            const isMatch = isUnknownPlaceholder
                ? Boolean(selectedDetails)
                : (!!autoMatchedProfile || Boolean(selectedName && detectedName && (
                    selectedName.includes(detectedName.split(' ')[0]) || 
                    detectedName.includes(selectedName.split(' ')[0])
                )));

            const elapsedSec = ((performance.now() - startTime) / 1000).toFixed(1);
            setDigestionDuration(elapsedSec);
            setDigestionModel(data._modelUsed || 'gemini-2.5-flash');

            const detectedPo = data.poNumber || null;
            const detectedSolped = data.solpedNumber || null;
            if (detectedPo) setPurchaseOrderNumber(detectedPo);
            if (detectedSolped) setSolpedNumber(detectedSolped);
            const detectedOrderType = data.orderTypeLabel || null;
            const detectedCodes = Array.isArray(data.referencedCodes) ? data.referencedCodes : [];
            const detectedDate = data.deliveryDateInDocument || null;

            // Inicializar fechas para pedidos relacionados si se detecta entrega diferida
            const secondaryItem = suggested.find((i: any) => i && i.deliverySchedule);
            const baseDate = deliveryDate || getBogotaDateString();
            if (secondaryItem) {
                setMultiOrderDate1(baseDate);
                const calcDate2 = calculateTargetDeliveryDate(baseDate, secondaryItem.deliverySchedule);
                setMultiOrderDate2(calcDate2);
            }

            if (data.deliverySlot) {
                setDeliverySlot(data.deliverySlot);
            }
            if (data.logisticsNotes) {
                setAdminNotes(prev => {
                    const tag = `[LOGÍSTICA: ${data.logisticsNotes}]`;
                    return prev && !prev.includes(data.logisticsNotes) ? `${prev} | ${tag}` : (prev || tag);
                });
            }
            if (isTextInput && input) {
                setAdminNotes(prev => {
                    const header = `[ORIGEN WHATSAPP / CHAT]\n${String(input).trim()}\n---\n`;
                    return prev && !prev.includes('[ORIGEN WHATSAPP') ? `${header}${prev}` : (prev || header);
                });
            }

            setImportValidation({
                clientInDocument: clientInFile,
                isMatch: !!isMatch,
                documentType: data.documentType || (isTextInput ? 'WhatsApp / Texto' : ((input as File).name?.endsWith('.pdf') ? 'PDF' : 'Documento')),
                poNumber: detectedPo,
                solpedNumber: detectedSolped,
                orderTypeLabel: detectedOrderType || (isTextInput ? 'WHATSAPP / CHAT' : 'DOCUMENTO'),
                referencedCodes: detectedCodes,
                deliveryDateInDocument: detectedDate
            });

            // Disparar chequeo de duplicidad y referencias cruzadas en tiempo real
            const targetProfileId = autoMatchedProfile?.id || selectedClient || null;
            checkForDuplicateOrders(targetProfileId, detectedPo, detectedSolped, detectedCodes);

            setStagedItems(suggested);
            setIsStaging(true);

            // Chequeo proactivo post-ingesta IA / carga de documento: Disparar modal ante duplicados emparejados (Escenario 414 SDD)
            const seenMap = new Map<string, number>();
            for (let i = 0; i < suggested.length; i++) {
                const it = suggested[i];
                if (!it || !it.suggestedProduct) continue;
                const cleanLabel = (it.variant_label || '').trim().toLowerCase();
                const cleanUnit = (it.originalUnit || it.suggestedProduct.unit_of_measure || 'Kg').trim().toLowerCase();
                const schedule = (it.deliverySchedule || '').trim().toLowerCase();
                const key = `${it.suggestedProduct.id}_${cleanLabel}_${cleanUnit}_${schedule}`;
                if (seenMap.has(key)) {
                    const firstIdx = seenMap.get(key)!;
                    setDuplicateStagedMatchConfirm({
                        isOpen: true,
                        product: it.suggestedProduct,
                        stagedItemId: it.id,
                        rowIndex: i,
                        duplicateIndex: firstIdx,
                        duplicateId: suggested[firstIdx]?.id,
                        pendingQty: it.quantity,
                        pendingUnit: it.originalUnit || it.suggestedProduct.unit_of_measure,
                        pendingFactor: it.conversion_factor || 1,
                        pendingVariantLabel: it.variant_label
                    });
                    break;
                }
                seenMap.set(key, i);
            }

            showToast(`${isTextInput ? 'Texto de WhatsApp' : 'Documento'} procesado en ${elapsedSec}s (${suggested.length} productos detectados)`, 'success');
        } catch (error: any) {
            const isAuthErr = error.message?.includes('Auth session missing') || 
                              error.message?.includes('Unauthorized') || 
                              error.message?.includes('401') ||
                              error.message?.includes('token') ||
                              error.message?.includes('JWT');

            if (isAuthErr) {
                console.warn('AI Parsing Session Warning:', error.message);
                showToast('Tu sesión ha expirado o no es válida. Por favor recarga la página o inicia sesión de nuevo.', 'error');
            } else {
                console.error('AI Parsing Error:', error);
                const rawMsg = error.message || '';
                const isModelIssue = rawMsg.toLowerCase().includes('vigente') ||
                                     rawMsg.toLowerCase().includes('no longer available') ||
                                     rawMsg.toLowerCase().includes('deprecated') ||
                                     rawMsg.toLowerCase().includes('is not supported');

                const isFileIssue = rawMsg.toLowerCase().includes('dañado') ||
                                    rawMsg.toLowerCase().includes('no compatible') ||
                                    rawMsg.toLowerCase().includes('páginas') ||
                                    rawMsg.toLowerCase().includes('no pages') ||
                                    rawMsg.toLowerCase().includes('vacío') ||
                                    rawMsg.toLowerCase().includes('corrupto') ||
                                    rawMsg.toLowerCase().includes('bytes');

                if (isModelIssue) {
                    showToast('El modelo de Inteligencia Artificial ya no está vigente. Debe ponerse en contacto con el servicio de soporte técnico de inmediato para actualizarlo. Por favor ingrese el pedido manualmente.', 'error');
                } else if (isFileIssue) {
                    const formatted = rawMsg.toLowerCase().includes('archivo dañado') 
                        ? rawMsg 
                        : `Archivo dañado o no compatible. ${rawMsg}`;
                    showToast(`${formatted}`, 'error');
                } else {
                    showToast(`${error.message}`, 'error');
                }
            }
        } finally {
            setParsingFile(false);
        }
    };

    const handleAddStagedRow = () => {
        const newId = `manual-staged-${Date.now()}`;
        const newRow = {
            id: newId,
            originalName: 'Nuevo Ítem Manual',
            quantity: 1,
            originalQtyInFile: 1,
            originalUnitInFile: 'Kg',
            originalQty: 1,
            originalUnit: 'Kg',
            conversion_factor: 1,
            suggestedProduct: null,
            confidence: 'MANUAL',
            confidenceScore: 100,
            matchSource: 'MANUAL',
            matchReason: 'Agregado manualmente por el usuario',
            status: 'PENDING' as const,
            observations: '',
            deliverySchedule: deliveryDate || minDeliveryDate || null,
            deliveryDate: deliveryDate || minDeliveryDate || null,
            selected_options: {},
            price: 0,
            searchQuery: ''
        };
        setStagedItems(prev => [...prev, newRow]);
        setTimeout(() => {
            const nextIdx = stagedItems.length;
            setActiveDropdownRowIndex(nextIdx);
            const input = document.getElementById(`sku-input-${nextIdx}`) as HTMLInputElement;
            input?.focus();
        }, 100);
    };

    // GAP-01: Interbloqueo de Control de Cupo de Crédito y Cartera Vencida B2B
    const checkClientCreditStatus = async (profileId: string, orderTotal: number): Promise<{ allowed: boolean; reason?: string }> => {
        try {
            const client = clients.find((c: any) => c.id === profileId);
            if (!client) return { allowed: true };

            const creditLimit = Number(client.logistics_data?.credit_limit ?? client.credit_limit) || 0;
            const paymentDays = Number(client.payment_days) || 0;
            
            // Consultar órdenes del cliente para evaluar saldo pendiente y facturas en mora
            const { data: unpaidOrders } = await supabase
                .from('orders')
                .select('id, total, payment_status, delivery_date')
                .eq('profile_id', profileId)
                .neq('payment_status', 'paid')
                .neq('status', 'cancelled');

            let pendingDebt = 0;
            let hasOverdue = false;
            let overdueCount = 0;

            if (unpaidOrders && unpaidOrders.length > 0) {
                const now = new Date();
                unpaidOrders.forEach((ord: any) => {
                    pendingDebt += Number(ord.total) || 0;
                    if (ord.delivery_date) {
                        const dueDate = new Date(ord.delivery_date);
                        dueDate.setDate(dueDate.getDate() + paymentDays);
                        if (dueDate < now) {
                            hasOverdue = true;
                            overdueCount++;
                        }
                    }
                });
            }

            const projectedDebt = pendingDebt + orderTotal;
            const exceedsLimit = creditLimit > 0 && projectedDebt > creditLimit;

            if (exceedsLimit || hasOverdue) {
                let msg = `CONTROL DE CARTERA Y CRÉDITO - ${client.company_name || client.contact_name}:\n\n`;
                if (hasOverdue) {
                    msg += `• Facturas vencidas en mora: ${overdueCount} documento(s).\n`;
                }
                if (exceedsLimit) {
                    msg += `• Cupo de crédito autorizado: $${formatNumber(creditLimit)} COP.\n`;
                    msg += `• Cartera pendiente actual: $${formatNumber(pendingDebt)} COP.\n`;
                    msg += `• Total de este pedido: $${formatNumber(orderTotal)} COP.\n`;
                    msg += `• Saldo proyectado: $${formatNumber(projectedDebt)} COP (Excede por $${formatNumber(projectedDebt - creditLimit)} COP).\n`;
                }
                msg += `\n¿Deseas autorizar la captura de este pedido como EXCEPCIÓN COMERCIAL auditada?`;

                const proceed = window.confirm(msg);
                if (!proceed) {
                    return { allowed: false, reason: 'Operación cancelada: El pedido excede el cupo de crédito o registra cartera vencida.' };
                }

                // Registrar trazabilidad inmutable en auditoría
                supabase.auth.getSession().then(({ data: { session } }) => fetch('/api/audit/log', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {})
                    },
                    body: JSON.stringify({
                        action: 'CREDIT_LIMIT_EXCEPTION_AUTHORIZED',
                        module: 'COMMERCIAL',
                        collaborator_name: 'Administrador Comercial',
                        details: {
                            client_id: profileId,
                            client_name: client.company_name || client.contact_name,
                            credit_limit: creditLimit,
                            pending_debt: pendingDebt,
                            order_total: orderTotal,
                            projected_debt: projectedDebt,
                            has_overdue: hasOverdue,
                            overdue_count: overdueCount
                        }
                    })
                })).catch(e => console.warn('Audit error in credit check:', e));
            }

            return { allowed: true };
        } catch (err) {
            console.warn('Error in credit check:', err);
            return { allowed: true };
        }
    };

    const handleDirectConfirmOrder = async () => {
        if (clientType === 'B2B' && !selectedClient) {
            showToast('Debes seleccionar o buscar la empresa cliente en el sistema antes de confirmar el pedido.', 'error');
            return;
        }

        if (clientType === 'B2C') {
            if (b2cMode === 'new') {
                if (!guestInfo.name || !guestInfo.phone) {
                    showToast('Debes ingresar al menos Nombre y Teléfono para cliente Hogar nuevo.', 'error');
                    return;
                }
            } else {
                if (!selectedClientB2C) {
                    showToast('Debes seleccionar un cliente Hogar existente en el sistema.', 'error');
                    return;
                }
            }
        }

        const clientDetails = clientType === 'B2B' 
            ? clients.find(c => c.id === selectedClient)
            : (b2cMode === 'search' ? b2cClients.find(c => c.id === selectedClientB2C) : { contact_name: guestInfo.name, company_name: guestInfo.name, phone: guestInfo.phone, address: guestInfo.address || editableAddress });

        const effectiveClientDisplayName = clientDetails?.company_name || clientDetails?.contact_name || (clientType === 'B2C' ? guestInfo.name : 'Cliente');

        if (!isAuditClientMatch && hasExplicitDetectedClient && importValidation?.clientInDocument) {
            const confirmed = window.confirm(
                `ALERTA DE AUDITORÍA:\n\nEl documento indica que el pedido es para:\n"${importValidation.clientInDocument}"\n\nPero en el sistema tienes seleccionado:\n"${effectiveClientDisplayName}"\n\n¿Deseas continuar y crear este pedido directamente para ${effectiveClientDisplayName}?`
            );
            if (!confirmed) return;
        }

        if (stagedItems.length === 0) {
            showToast('No hay productos en la mesa de trabajo para crear el pedido.', 'error');
            return;
        }

        const unassigned = stagedItems.filter(i => !i.suggestedProduct);
        if (unassigned.length > 0) {
            showToast(`Hay ${unassigned.length} producto(s) sin homologar en el catálogo. Asígnalos o elimínalos antes de crear el pedido directamente.`, 'error');
            return;
        }

        if (clientType === 'B2B' && !allowOffAgreementPurchases && !isGiftRemissionClient && orderNature !== 'replacement' && agreementProductIds.size > 0) {
            const offAgreementItems = stagedItems.filter(i => i.suggestedProduct && !agreementProductIds.has(i.suggestedProduct.id));
            if (offAgreementItems.length > 0) {
                const offNames = offAgreementItems.map(i => i.suggestedProduct?.name || i.originalName).join(', ');
                showToast(`Acuerdo Cerrado (Solo Convenio): No se permite despachar productos fuera del acuerdo comercial (${offNames}).`, 'error');
                return;
            }
        }

        const targetDeliveryDate = normalizeDateOnly(deliveryDate || minDeliveryDate);
        if (!targetDeliveryDate) {
            showToast('Debes seleccionar la fecha de entrega.', 'error');
            return;
        }
        if (targetDeliveryDate < minDeliveryDate && cutoffRulesEnabled && !isSameDayExpress) {
            showToast(`Fecha no permitida: La fecha de despacho (${targetDeliveryDate}) no puede ser anterior a la ventana mínima operativa (${minDeliveryDate}). Si requieres procesarla de emergencia, desactiva las reglas de corte en Configuración o marca entrega Express.`, 'error');
            return;
        }
        const directDateCheck = isValidDeliveryDate(targetDeliveryDate, allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig);
        if (!directDateCheck.valid) {
            showToast(`${directDateCheck.reason || 'Día no habilitado según políticas de entrega.'}`, 'error');
            return;
        }

        setIsDirectConfirming(true);
        try {
            // 1. Subida silenciosa del archivo original al bucket order-attachments
            let finalDocUrl = permanentDocumentUrl;
            if (!finalDocUrl && uploadedFile) {
                try {
                    const cleanFileName = `${Date.now()}_${uploadedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
                    const { error: uploadError } = await supabase
                        .storage
                        .from('order-attachments')
                        .upload(cleanFileName, uploadedFile, { upsert: true });

                    if (!uploadError) {
                        const { data: publicUrlData } = supabase
                            .storage
                            .from('order-attachments')
                            .getPublicUrl(cleanFileName);
                        if (publicUrlData?.publicUrl) {
                            finalDocUrl = publicUrlData.publicUrl;
                            setPermanentDocumentUrl(finalDocUrl);
                        }
                    }
                } catch (upErr) {
                    console.warn('Error subiendo adjunto a storage en creación directa:', upErr);
                }
            }

            // 1.5. Resolver ID de perfil definitivo (Crear perfil B2C si es nuevo)
            let finalProfileId = clientType === 'B2B' ? selectedClient : (b2cMode === 'search' ? selectedClientB2C : null);

            if (clientType === 'B2C' && b2cMode === 'new') {
                let newProfileId = createdB2CProfileId;
                if (!newProfileId) {
                    newProfileId = crypto.randomUUID();
                    const { error: profileError } = await supabase
                        .from('profiles')
                        .insert({
                            id: newProfileId,
                            role: draftClientType === 'b2b_client' ? 'b2b_client' : 'b2c_client',
                            contact_name: guestInfo.name,
                            contact_phone: guestInfo.phone,
                            phone: guestInfo.phone,
                            address: guestInfo.address || editableAddress || '',
                            city: guestInfo.city || 'Bogotá',
                            company_name: guestInfo.name,
                            latitude: latitude || null,
                            longitude: longitude || null,
                            delivery_restrictions: (outOfZone && hasCoverageOverride) ? `EXCEPCIÓN AUTORIZADA: ${coverageOverrideReason}` : null,
                            geocoding_status: (outOfZone && hasCoverageOverride) ? 'OVERRIDE' : 'VALID',
                            created_at: new Date().toISOString(),
                            email: guestInfo.email || null,
                            nit: guestInfo.nit || null,
                            document_type: draftClientType === 'b2b_client' ? 'invoice' : 'remission',
                            remission_with_prices: true,
                            is_active: guestInfo.saveToDirectory
                        });

                    if (profileError) {
                        console.error('Error creating B2C profile:', profileError);
                        throw new Error('No se pudo guardar el cliente nuevo.');
                    }
                    setCreatedB2CProfileId(newProfileId);
                }
                finalProfileId = newProfileId;
            }

            // 2. Persistir memoria de aprendizaje histórica
            const activeClientId = finalProfileId;
            if (activeClientId && stagedItems.length > 0) {
                const learningPromises = stagedItems
                    .filter(item => item.suggestedProduct && item.originalName)
                    .map(item => recordLearningMemory(
                        supabase,
                        activeClientId,
                        item.originalName,
                        item.suggestedProduct.id,
                        item.originalUnit || item.suggestedProduct.unit_of_measure
                    ));
                await Promise.allSettled(learningPromises);
            }

            // 3. Calcular totales financieros, IVA y cubicaje logístico (con separación Acuerdo vs Fuera de Acuerdo - Escenario 221)
            const hasActiveB2BAgreement = clientType === 'B2B' && !isGiftRemissionClient && agreementProductIds.size > 0;
            let subtotal = 0;
            let tax = 0;
            let total = 0;
            let totalWeightKg = 0;
            let offAgreementWeightKg = 0;

            const itemsDataForInsert = stagedItems.map(item => {
                const prod = item.suggestedProduct!;
                const prodId = prod.id;
                const isOffAgreementItem = hasActiveB2BAgreement && !agreementProductIds.has(prodId);
                const resolvedContractPrice = (prodId && contractPrices[prodId] !== undefined && contractPrices[prodId] !== null && Number(contractPrices[prodId]) > 0)
                    ? Number(contractPrices[prodId])
                    : (Number(item.price) || 0);
                // Escenario 466: Todo SKU fuera de acuerdo con convenio vigente nace estrictamente en $0 COP
                const unitPrice = isOffAgreementItem ? 0 : resolvedContractPrice;

                const qtyNum = parseFloat(item.quantity?.toString().replace(',', '.') || '1');
                const itemTotal = unitPrice * qtyNum;
                const ivaRate = isOffAgreementItem ? 0 : (prod.iva_rate !== null && prod.iva_rate !== undefined ? Number(prod.iva_rate) : 19);
                const itemTax = itemTotal * (ivaRate / (100 + ivaRate));
                const itemSubtotal = itemTotal - itemTax;

                const itemWeight = computeLineWeightKg({
                    quantity: qtyNum,
                    billingUnit: prod.unit_of_measure || item.originalUnit,
                    productUnitOfMeasure: prod.unit_of_measure,
                    productWeightKg: prod.weight_kg
                });
                if (isOffAgreementItem) {
                    offAgreementWeightKg += itemWeight;
                } else {
                    totalWeightKg += itemWeight;
                    subtotal += itemSubtotal;
                    tax += itemTax;
                    total += itemTotal;
                }

                const structuredSpec = getStructuredSpecKey(item);
                const publicOptionValues = item.selected_options 
                    ? Object.entries(item.selected_options)
                        .filter(([k, v]) => !k.startsWith('_') && k !== 'nota_alistamiento' && k !== 'Nota alistamiento' && k !== 'Nota de alistamiento' && typeof v === 'string' && v.trim())
                        .map(([_, v]) => (v as string).trim())
                    : [];
                const fallbackOptionLabel = publicOptionValues.length > 0 ? publicOptionValues.join(', ') : (item.observations || undefined);
                const variantLabel = structuredSpec || item.variant_label || fallbackOptionLabel;
                const prodExc = clientExceptions.find(e => e.product_id === prod.id);
                const cleanAlias = (prodExc?.nickname || '').trim();
                const cleanProdName = (prod.name || '').trim();
                const validAlias = (cleanAlias && cleanAlias.toLowerCase() !== cleanProdName.toLowerCase()) ? cleanAlias : null;

                return {
                    product_id: prod.id,
                    product_name: prod.name || item.originalName || 'Producto',
                    is_off_agreement: isOffAgreementItem,
                    quantity: qtyNum,
                    unit_price: unitPrice,
                    nickname: validAlias,
                    variant_label: variantLabel || null,
                    unit: prod.unit_of_measure || 'Kg',
                    selected_options: item.selected_options || {}
                };
            });

            // Escenario 221 / 287 Canónico: Cero Split - Siempre Pedido Único
            // Ordenamiento Canónico: productos con precio > 0 primero, productos fuera de acuerdo a $0 al final
            const sortedItemsDataForInsert = [...itemsDataForInsert].sort((a, b) => {
                const priceA = Number(a.unit_price || 0);
                const priceB = Number(b.unit_price || 0);
                return (priceB > 0 ? 1 : 0) - (priceA > 0 ? 1 : 0);
            });
            const agreementItemsData = sortedItemsDataForInsert.filter(it => !it.is_off_agreement);
            const offAgreementItemsData = sortedItemsDataForInsert.filter(it => it.is_off_agreement);
            // Escenario 440 SDD: Poka-Yoke Anti-Falso Positivo. Solo ítems con precio real en $0 COP se marcan como pendientes
            const unpricedOffAgreementItems = offAgreementItemsData.filter(it => Number(it.unit_price || 0) === 0);
            const hasOffAgreement = hasActiveB2BAgreement && unpricedOffAgreementItems.length > 0;
            const isOnlyOffAgreementOrder = hasActiveB2BAgreement && agreementItemsData.length === 0 && unpricedOffAgreementItems.length > 0;

            // 4. Armar notas de orden y entrega logística
            const poTokens: string[] = [];
            if (isGiftRemissionClient) {
                poTokens.push('[REMISIÓN DE OBSEQUIO / CORTESÍA $0 COP]');
            }
            const effectivePo = purchaseOrderNumber?.trim() || (importValidation?.poNumber ? String(importValidation.poNumber).trim() : null);
            const effectiveSolped = solpedNumber?.trim() || (importValidation?.solpedNumber ? String(importValidation.solpedNumber).trim() : null);
            if (effectivePo && !adminNotes.includes(`OC: ${effectivePo}`)) poTokens.push(`OC: ${effectivePo}`);
            if (effectiveSolped && !adminNotes.includes(`SOLPED: ${effectiveSolped}`)) poTokens.push(`SOLPED: ${effectiveSolped}`);
            if (clientType === 'B2C' && b2cMode === 'new') {
                poTokens.push(`[CLIENTE HOGAR CREADO] ID: ${finalProfileId} | Nombre: ${guestInfo.name} | Tel: ${guestInfo.phone}`);
            }
            if (adminNotes) poTokens.push(adminNotes);
            const baseAdminNotes = poTokens.join(' | ');
            const offAgreementNamesList = unpricedOffAgreementItems.map(it => it.product_name).join(', ');
            const zeroDirectItems = sortedItemsDataForInsert.filter(it => Number(it.unit_price || 0) <= 0);
            const hasZeroUnpricedDirectB2B = clientType === 'B2B' && !isGiftRemissionClient && orderNature !== 'replacement' && !hasOffAgreement && zeroDirectItems.length > 0;
            const zeroDirectNamesList = zeroDirectItems.map(it => it.product_name).join(', ');
            const finalAdminNotes = hasOffAgreement
                ? `[FUERA DE ACUERDO - DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL: ${offAgreementNamesList}]${baseAdminNotes ? ` | ${baseAdminNotes}` : ''}`
                : hasZeroUnpricedDirectB2B
                    ? `[SIN ACUERDO - DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL: ${zeroDirectNamesList}]${baseAdminNotes ? ` | ${baseAdminNotes}` : ''}`
                    : baseAdminNotes;

            let finalDeliverySlot = clientType === 'B2C' ? (deliverySlot || 'AM') : (deliverySlot || 'AM');
            let logisticsOverride = null;
            if (isManualDelivery && manualDeliveryTime) {
                const [h, m] = manualDeliveryTime.split(':').map(Number);
                const totalMinutes = h * 60 + m;
                const startTotal = totalMinutes - manualDeliveryMargin;
                const endTotal = totalMinutes + manualDeliveryMargin;
                const startH = Math.floor(startTotal / 60);
                const startM = startTotal % 60;
                const endH = Math.floor(endTotal / 60);
                const endM = endTotal % 60;
                const formatT = (hh: number, mm: number) => `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`;
                
                finalDeliverySlot = `${formatT(startH, startM)} - ${formatT(endH, endM)}`;
                logisticsOverride = {
                    is_manual: true,
                    manual_time: manualDeliveryTime,
                    manual_margin: manualDeliveryMargin,
                    manual_note: manualDeliveryNote,
                    windows: [{
                        startTime: formatT(startH, startM),
                        endTime: formatT(endH, endM)
                    }],
                    parsing_date: new Date().toISOString()
                };
            }

            // GAP-01: Interbloqueo de Crédito y Cartera (Solo para B2B con cobro)
            if (clientType === 'B2B' && finalProfileId && !isGiftRemissionClient && !isOnlyOffAgreementOrder) {
                const creditCheck = await checkClientCreditStatus(finalProfileId, Math.round(total));
                if (!creditCheck.allowed) {
                    showToast(creditCheck.reason || 'Operación cancelada por control de crédito.', 'error');
                    return;
                }
            }

            // GAP-01b: Control de Riesgo y Límite Contra Entrega para Hogar (B2C)
            if (clientType === 'B2C' && paymentMethod === 'contra_entrega' && total > maxOrderHogarCod) {
                showToast(`Límite Excedido: Los pedidos para Hogar con pago Contra Entrega no pueden superar ${formatMoney(maxOrderHogarCod)}. Por favor cambia el método a "Transferencia Anticipada" o "Wompi / Link".`, 'error');
                return;
            }

            let finalShippingAddress = 'Dirección Registrada';
            if (clientType === 'B2B') {
                finalShippingAddress = clientDetails?.address || 'Dirección Registrada';
            } else if (clientType === 'B2C') {
                if (b2cMode === 'new') {
                    finalShippingAddress = `${guestInfo.address || editableAddress || 'Bogotá'}, ${guestInfo.city || 'Bogotá'}`;
                } else {
                    finalShippingAddress = clientDetails?.address || 'Dirección Registrada';
                }
            }

            // 5. Inserción atómica en base de datos (Escenario 466: Split A/B cuando mezcla dentro y fuera de acuerdo)
            const hasMixedDirectSplit = hasActiveB2BAgreement && !isGiftRemissionClient && agreementItemsData.length > 0 && offAgreementItemsData.length > 0;
            const primaryItemsList = hasMixedDirectSplit ? agreementItemsData : sortedItemsDataForInsert;
            const invalidDirectItem = sortedItemsDataForInsert.find(
                (it: any) => !Number.isFinite(Number(it.quantity)) || Number(it.quantity) <= 0
            );
            if (invalidDirectItem) {
                showToast('Todos los productos del pedido deben tener cantidad mayor a 0.', 'error');
                return;
            }
            const primaryWeightKg = hasMixedDirectSplit ? totalWeightKg : (totalWeightKg + offAgreementWeightKg);
            const primaryDirectAdminNotes = hasMixedDirectSplit ? baseAdminNotes : finalAdminNotes;

            const { data: newOrder, error: orderErr } = await supabase
                .from('orders')
                .insert({
                    profile_id: finalProfileId,
                    purchase_order_number: effectivePo || (effectiveSolped ? `SOLPED: ${effectiveSolped}` : null),
                    type: clientType === 'B2B' ? 'b2b' : 'b2c',
                    total: isOnlyOffAgreementOrder ? 0 : Math.round(total),
                    total_weight_kg: parseFloat(primaryWeightKg.toFixed(3)),
                    subtotal: isOnlyOffAgreementOrder ? 0 : Math.round(subtotal),
                    tax: isOnlyOffAgreementOrder ? 0 : Math.round(tax),
                    status: 'pending_approval',
                    payment_status: isGiftRemissionClient ? 'Exonerado' : 'Pendiente',
                    payment_method: isGiftRemissionClient ? 'obsequio_cortesia' : (paymentMethod || (clientType === 'B2B' ? 'Crédito B2B' : 'Contra Entrega')),
                    origin: 'Admin Panel',
                    origin_source: 'document_upload',
                    delivery_date: targetDeliveryDate,
                    delivery_slot: finalDeliverySlot,
                    admin_notes: primaryDirectAdminNotes,
                    shipping_address: finalShippingAddress,
                    latitude: clientDetails?.latitude || latitude || null,
                    longitude: clientDetails?.longitude || longitude || null,
                    is_manual_delivery: isManualDelivery,
                    manual_delivery_time: manualDeliveryTime || null,
                    manual_delivery_margin: manualDeliveryMargin,
                    manual_delivery_note: manualDeliveryNote || null,
                    logistics_data: {
                        ...(logisticsOverride || {}),
                        is_gift_remission: isGiftOrder,
                        ...(((!hasMixedDirectSplit && isOnlyOffAgreementOrder) || hasZeroUnpricedDirectB2B) ? {
                            document_type_override: 'remission',
                            remission_with_prices_override: false,
                            is_off_agreement_split: true,
                            off_agreement_priced: false,
                            unpriced_reason: hasZeroUnpricedDirectB2B ? 'no_agreement' : 'off_agreement'
                        } : {}),
                        ...(isSameDayExpress ? {
                            is_same_day: true,
                            is_extemporaneous: true
                        } : {})
                    },
                    document_url: finalDocUrl || permanentDocumentUrl || null
                })
                .select()
                .single();

            if (orderErr) {
                console.error('Direct Order Insert Error:', orderErr);
                throw new Error(orderErr.message);
            }

            const itemsWithOrderId = primaryItemsList.map(({ product_name, is_off_agreement, ...it }) => ({
                ...it,
                order_id: newOrder.id
            }));

            const { error: itemsErr } = await supabase
                .from('order_items')
                .insert(itemsWithOrderId);

            if (itemsErr) {
                console.error('Direct Order Items Insert Error:', itemsErr);
                await supabase.from('orders').delete().eq('id', newOrder.id);
                throw new Error(itemsErr.message);
            }

            // 5b. Escenario 466: Si hay mezcla dentro + fuera de acuerdo, crear Pedido B (Remisión $0) vinculado a Pedido A
            let offAgreementOrderId = newOrder.id;
            let offAgreementOrderSeq = newOrder.sequence_id;
            if (hasMixedDirectSplit) {
                const { data: orderB, error: orderBErr } = await supabase
                    .from('orders')
                    .insert({
                        profile_id: finalProfileId,
                        purchase_order_number: effectivePo || (effectiveSolped ? `SOLPED: ${effectiveSolped}` : null),
                        type: clientType === 'B2B' ? 'b2b' : 'b2c',
                        total: 0,
                        total_weight_kg: parseFloat(offAgreementWeightKg.toFixed(3)),
                        subtotal: 0,
                        tax: 0,
                        status: 'pending_approval',
                        payment_status: 'Pendiente',
                        payment_method: paymentMethod || (clientType === 'B2B' ? 'Crédito B2B' : 'Contra Entrega'),
                        origin: 'Admin Panel',
                        origin_source: 'document_upload',
                        delivery_date: targetDeliveryDate,
                        delivery_slot: finalDeliverySlot,
                        admin_notes: `[FUERA DE ACUERDO - DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL: ${offAgreementNamesList}]${baseAdminNotes ? ` | ${baseAdminNotes}` : ''}`,
                        shipping_address: finalShippingAddress,
                        latitude: clientDetails?.latitude || latitude || null,
                        longitude: clientDetails?.longitude || longitude || null,
                        is_manual_delivery: isManualDelivery,
                        manual_delivery_time: manualDeliveryTime || null,
                        manual_delivery_margin: manualDeliveryMargin,
                        manual_delivery_note: manualDeliveryNote || null,
                        logistics_data: {
                            ...(logisticsOverride || {}),
                            is_gift_remission: false,
                            document_type_override: 'remission',
                            remission_with_prices_override: false,
                            off_agreement_priced: false,
                            is_off_agreement_split: true,
                            parent_order_id: newOrder.id,
                            parent_sequence_id: newOrder.sequence_id || null,
                            parent_order_sequence: newOrder.sequence_id || null,
                            ...(isSameDayExpress ? { is_same_day: true, is_extemporaneous: true } : {})
                        },
                        document_url: finalDocUrl || permanentDocumentUrl || null
                    })
                    .select()
                    .single();

                if (orderBErr) {
                    console.error('Direct Split Order B Insert Error:', orderBErr);
                    throw new Error(orderBErr.message);
                }

                const itemsBWithOrderId = offAgreementItemsData.map(({ product_name, is_off_agreement, ...it }) => ({
                    ...it,
                    unit_price: 0,
                    order_id: orderB.id
                }));
                const { error: itemsBErr } = await supabase.from('order_items').insert(itemsBWithOrderId);
                if (itemsBErr) {
                    await supabase.from('orders').delete().eq('id', orderB.id);
                    throw new Error(itemsBErr.message);
                }
                offAgreementOrderId = orderB.id;
                offAgreementOrderSeq = orderB.sequence_id;
            }

            // 5c. SDD Escenario 466: Tarea Comercial si incluye Fuera de Acuerdo
            const customerName = clientDetails?.company_name || clientDetails?.contact_name || 'Cliente';
            void triggerStagingSpaceRebalance([targetDeliveryDate]);
            if (hasOffAgreement) {
                try {
                    await supabase.from('admin_tasks').insert({
                        title: `ASIGNAR PRECIO URGENTE: Pedido #${offAgreementOrderSeq || offAgreementOrderId.slice(0, 8)} (${customerName})`,
                        description: `El pedido incluye productos fuera de acuerdo comercial con tarifa provisional $0 COP: ${offAgreementNamesList}. Asignar precio comercial antes del cierre de corte de facturación.`,
                        assigned_to: 'Área Comercial',
                        priority: 'critical',
                        due_date: targetDeliveryDate || getBogotaDateString(),
                        status: 'pending'
                    });
                } catch (taskErr) {
                    console.warn('No se pudo crear admin_task comercial:', taskErr);
                }
            }

            // 6. Encolar notificación por correo de confirmación
            const customerEmail = clientDetails?.email || '';
            if (customerEmail) {
                const formattedItems = stagedItems.map(item => {
                    const prodId = item.suggestedProduct?.id;
                    const uPrice = item.price || (prodId && contractPrices[prodId]) || 0;
                    return {
                        name: item.suggestedProduct?.name || item.originalName,
                        quantity: item.quantity,
                        unit_price: uPrice,
                        total: (item.quantity || 1) * uPrice
                    };
                });
                fetch('/api/orders/send-confirmation', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        orderId: newOrder.id,
                        orderSequenceId: newOrder.sequence_id,
                        customerName,
                        customerEmail,
                        deliveryDate: targetDeliveryDate,
                        deliverySlot: finalDeliverySlot,
                        items: formattedItems,
                        totalAmount: Math.round(total)
                    })
                }).catch(err => console.warn('[Outbound Mail] Error encolando correo:', err));
            }

            // 7. Limpiar estados de staging y redirigir
            setIsStaging(false);
            setStagedItems([]);
            if (uploadedFileUrl) {
                URL.revokeObjectURL(uploadedFileUrl);
                setUploadedFileUrl(null);
            }
            setUploadedFile(null);
            showToast(`¡Pedido #${newOrder.sequence_id || newOrder.id.slice(0, 8)} creado exitosamente con el documento!`, 'success');
            router.push('/admin/orders/loading');
        } catch (err: any) {
            console.error('Error al confirmar y crear pedido directamente:', err);
            showToast(`Error al crear el pedido: ${err.message || err}`, 'error');
        } finally {
            setIsDirectConfirming(false);
        }
    };

    const handleConfirmImport = async () => {
        const invalidImportItem = stagedItems.find(
            (i) => i.suggestedProduct && (!Number.isFinite(Number(i.quantity)) || Number(i.quantity) <= 0)
        );
        if (invalidImportItem) {
            showToast(
                `Cantidad inválida en "${invalidImportItem.suggestedProduct?.name || invalidImportItem.originalName}": debe ser mayor a 0 antes de importar.`,
                'error'
            );
            return;
        }

        // 1. Validación de Seguridad según el Canal (B2B vs B2C Hogar)
        if (clientType === 'B2B') {
            if (!selectedClient) {
                showToast('Debes seleccionar o buscar la empresa cliente en el sistema antes de confirmar la importación.', 'error');
                return;
            }
            if (!allowOffAgreementPurchases && !isGiftRemissionClient && orderNature !== 'replacement' && agreementProductIds.size > 0) {
                const offAgreementItems = stagedItems.filter(i => i.suggestedProduct && !agreementProductIds.has(i.suggestedProduct.id));
                if (offAgreementItems.length > 0) {
                    const offNames = offAgreementItems.map(i => i.suggestedProduct?.name || i.originalName).join(', ');
                    showToast(`Acuerdo Cerrado (Solo Convenio): No se permite importar productos fuera del acuerdo comercial (${offNames}).`, 'error');
                    return;
                }
            }
        } else {
            // Canal Hogar (B2C)
            if (b2cMode === 'new') {
                if (!guestInfo.name?.trim() || !guestInfo.phone?.trim()) {
                    showToast('Debes ingresar al menos Nombre y Teléfono para cliente Hogar nuevo antes de continuar.', 'error');
                    return;
                }
            } else {
                if (!selectedClientB2C) {
                    showToast('Debes buscar y seleccionar un cliente Hogar existente en el sistema antes de confirmar la importación.', 'error');
                    return;
                }
            }
        }

        // 2. Validación de Seguridad: Si el documento detectado no coincide con el cliente asignado
        const targetClientDisplayName = clientType === 'B2B'
            ? selectedClientDetails?.company_name
            : (b2cMode === 'search' 
                ? (getSelectedB2CDetails()?.contact_name || getSelectedB2CDetails()?.company_name || 'Cliente Hogar') 
                : (guestInfo.name || 'Cliente Hogar Nuevo'));

        if (!isAuditClientMatch && hasExplicitDetectedClient && importValidation?.clientInDocument && targetClientDisplayName) {
            const confirmed = window.confirm(
                `ALERTA DE AUDITORÍA:\n\nEl documento indica que el pedido es para:\n"${importValidation.clientInDocument}"\n\nPero en el sistema tienes asignado:\n"${targetClientDisplayName}"\n\n¿Deseas continuar e importar este pedido para ${targetClientDisplayName}?`
            );
            if (!confirmed) {
                return;
            }
        }

        setIsConfirmingImport(true);
        try {
            // 1. Subida silenciosa del archivo original al bucket order-attachments para persistencia permanente
            if (uploadedFile) {
                try {
                    const fileExt = uploadedFile.name.split('.').pop() || 'pdf';
                    const cleanFileName = `${Date.now()}_${uploadedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
                    const filePath = `${cleanFileName}`;

                    const { data: uploadData, error: uploadError } = await supabase
                        .storage
                        .from('order-attachments')
                        .upload(filePath, uploadedFile, { upsert: true });

                    if (uploadError) {
                        console.warn('Silent upload warning in handleConfirmImport:', uploadError);
                    } else {
                        const { data: publicUrlData } = supabase
                            .storage
                            .from('order-attachments')
                            .getPublicUrl(filePath);
                        if (publicUrlData?.publicUrl) {
                            setPermanentDocumentUrl(publicUrlData.publicUrl);
                            console.log('Documento persistido con éxito:', publicUrlData.publicUrl);
                        }
                    }
                } catch (upErr) {
                    console.warn('Error subiendo adjunto a storage:', upErr);
                }
            }

            // Inyectamos los items validados al carrito real
            const itemsToInject = stagedItems
                .filter(item => item.suggestedProduct)
                .map(item => {
                    const structuredSpec = getStructuredSpecKey(item);
                    const publicOptionValues = item.selected_options 
                        ? Object.entries(item.selected_options)
                            .filter(([k, v]) => !k.startsWith('_') && k !== 'nota_alistamiento' && k !== 'Nota alistamiento' && k !== 'Nota de alistamiento' && typeof v === 'string' && v.trim())
                            .map(([_, v]) => (v as string).trim())
                        : [];
                    const fallbackOptionLabel = publicOptionValues.length > 0 ? publicOptionValues.join(', ') : (item.observations || undefined);
                    const variantLabel = structuredSpec || item.variant_label || fallbackOptionLabel;
                    const prodId = item.suggestedProduct?.id;

                    // En Hogar (B2C) aplican precios de lista minorista oficial; en B2B aplican precios contractuales / General Institucional
                    const resolvedPrice = (prodId && contractPrices[prodId] !== undefined && contractPrices[prodId] !== null && contractPrices[prodId] > 0)
                        ? contractPrices[prodId]
                        : (item.price || 0);

                    const prodExc = prodId ? clientExceptions.find(e => e.product_id === prodId) : null;
                    const resolvedNote = item.selected_options?.nota_alistamiento ?? prodExc?.picking_note ?? undefined;
                    const finalSelectedOpts = { ...(item.selected_options || {}) };
                    if (resolvedNote && finalSelectedOpts.nota_alistamiento === undefined) {
                        finalSelectedOpts.nota_alistamiento = resolvedNote;
                    }
                    const cleanImportAlias = (prodExc?.nickname || '').trim();
                    const cleanImportProdName = (item.suggestedProduct?.name || '').trim();
                    const validImportAlias = (cleanImportAlias && cleanImportAlias.toLowerCase() !== cleanImportProdName.toLowerCase()) ? cleanImportAlias : undefined;

                    return {
                        product: item.suggestedProduct,
                        substituted_from: item.substitutedFromProduct || undefined,
                        nickname: validImportAlias,
                        qty: item.quantity,
                        variant_label: variantLabel,
                        selected_options: finalSelectedOpts,
                        picking_note: resolvedNote,
                        originalQty: item.originalQty !== undefined ? item.originalQty : item.quantity,
                        originalUnit: item.originalUnit || item.suggestedProduct.unit_of_measure || 'Kg',
                        conversion_factor: item.conversion_factor || 1,
                        price: resolvedPrice,
                        observations: item.observations || null,
                        deliverySchedule: item.deliverySchedule || null
                    };
                });

            // Guardar/Actualizar la memoria de aprendizaje del cliente en paralelo
            const activeClientId = clientType === 'B2B' ? selectedClient : (b2cMode === 'search' ? selectedClientB2C : null);
            if (activeClientId && stagedItems.length > 0) {
                const learningPromises = stagedItems
                    .filter(item => item.suggestedProduct && item.originalName)
                    .map(item => recordLearningMemory(
                        supabase,
                        activeClientId,
                        item.originalName,
                        item.suggestedProduct.id,
                        item.originalUnit || item.suggestedProduct.unit_of_measure
                    ));
                await Promise.allSettled(learningPromises);
            }

            let mergedCount = 0;
            setCart(prev => {
                const result = [...prev];
                for (const newItem of itemsToInject) {
                    const cleanLabel = (newItem.variant_label || '').trim().toLowerCase();
                    const cleanUnit = (newItem.originalUnit || newItem.product?.unit_of_measure || 'Kg').trim().toLowerCase();
                    const cleanSchedule = (newItem.deliverySchedule || '').trim().toLowerCase();
                    const existingIdx = result.findIndex(item =>
                        item.product.id === newItem.product.id &&
                        (item.variant_label || '').trim().toLowerCase() === cleanLabel &&
                        (item.originalUnit || item.product?.unit_of_measure || 'Kg').trim().toLowerCase() === cleanUnit &&
                        ((item.deliverySchedule || '').trim().toLowerCase() === cleanSchedule)
                    );

                    if (existingIdx >= 0) {
                        const existingItem = { ...result[existingIdx] };
                        const addQty = newItem.originalQty !== undefined ? newItem.originalQty : newItem.qty;
                        const newOrigQty = parseFloat(((existingItem.originalQty || 0) + addQty).toFixed(3));
                        const factor = existingItem.conversion_factor || newItem.conversion_factor || 1;
                        existingItem.originalQty = newOrigQty;
                        existingItem.qty = parseFloat((newOrigQty * factor).toFixed(3));
                        if (newItem.observations && !existingItem.observations?.includes(newItem.observations)) {
                            existingItem.observations = [existingItem.observations, newItem.observations].filter(Boolean).join(' | ');
                        }
                        result[existingIdx] = existingItem;
                        mergedCount++;
                    } else {
                        result.unshift(newItem);
                    }
                }
                return result;
            });

            setIsStaging(false);
            setStagedItems([]);
            if (uploadedFileUrl) {
                URL.revokeObjectURL(uploadedFileUrl);
                setUploadedFileUrl(null);
            }
            if (importValidation?.poNumber || importValidation?.solpedNumber) {
                const poTokens: string[] = [];
                if (importValidation.poNumber) poTokens.push(`OC: ${importValidation.poNumber}`);
                if (importValidation.solpedNumber) poTokens.push(`SOLPED: ${importValidation.solpedNumber}`);
                const poPrefix = poTokens.join(' | ');
                setAdminNotes(prev => {
                    if (!prev) return poPrefix;
                    if (prev.includes(poPrefix)) return prev;
                    return `${poPrefix} | ${prev}`;
                });
            }

            if (mergedCount > 0) {
                showToast(`Se inyectaron ${itemsToInject.length - mergedCount} productos y se consolidaron ${mergedCount} cantidades duplicadas.`, 'success');
            } else {
                showToast(`Se han inyectado ${itemsToInject.length} productos al detalle del pedido.`, 'success');
            }
        } catch (err: any) {
            console.error('Error al confirmar importación:', err);
            showToast('Hubo un error al inyectar los productos al pedido.', 'error');
        } finally {
            setIsConfirmingImport(false);
        }
    };

    // --- GESTIÓN INTELIGENTE DE PEDIDOS RELACIONADOS MULTI-ENTREGA ---
    const handleCreateMultiOrders = async () => {
        if (!selectedClient) {
            showToast('Debes seleccionar una empresa cliente antes de crear los pedidos.', 'error');
            return;
        }
        const multiSelectedB2B = clients.find(c => c.id === selectedClient);
        if (clients.some(c => c.parent_id === selectedClient)) {
            showToast(`⚠️ "${multiSelectedB2B?.company_name || 'Casa Matriz'}" es Casa Matriz. Selecciona la sucursal destino antes de crear los pedidos.`, 'error');
            return;
        }

        const group1Items = stagedItems.filter(i => !i.deliverySchedule && i.suggestedProduct);
        const group2Items = stagedItems.filter(i => i.deliverySchedule && i.suggestedProduct);

        if (group1Items.length === 0 && group2Items.length === 0) {
            showToast('No hay productos válidos con match para crear pedidos.', 'error');
            return;
        }

        if (!multiOrderDate1 || !multiOrderDate2) {
            showToast('Debes definir las fechas de entrega para ambos pedidos.', 'error');
            return;
        }

        setIsCreatingMultiOrders(true);
        try {
            // 1. Subida silenciosa del archivo al bucket si aún no está persistido
            let docUrl = permanentDocumentUrl;
            if (!docUrl && uploadedFile) {
                try {
                    const cleanFileName = `${Date.now()}_${uploadedFile.name.replace(/[^a-zA-Z0-9._-]/g, '_')}`;
                    const filePath = `${cleanFileName}`;
                    const { error: upErr } = await supabase.storage
                        .from('order-attachments')
                        .upload(filePath, uploadedFile, { upsert: true });

                    if (!upErr) {
                        const { data: publicUrlData } = supabase.storage
                            .from('order-attachments')
                            .getPublicUrl(filePath);
                        if (publicUrlData?.publicUrl) {
                            docUrl = publicUrlData.publicUrl;
                            setPermanentDocumentUrl(docUrl);
                        }
                    }
                } catch (e) {
                    console.warn('Error subiendo adjunto a storage:', e);
                }
            }

            const targetClient = getSelectedClientDetails();
            const clientName = targetClient?.company_name || targetClient?.contact_name || 'Cliente';
            const poTokens: string[] = [];
            const effectivePo = purchaseOrderNumber?.trim() || (importValidation?.poNumber ? String(importValidation.poNumber).trim() : null);
            const effectiveSolped = solpedNumber?.trim() || (importValidation?.solpedNumber ? String(importValidation.solpedNumber).trim() : null);
            if (effectivePo) poTokens.push(`OC: ${effectivePo}`);
            if (effectiveSolped) poTokens.push(`SOLPED: ${effectiveSolped}`);
            const poNum = poTokens.length > 0 ? poTokens.join(' | ') : 'OC S/N';
            const secondarySchedule = group2Items[0]?.deliverySchedule || 'Entrega Diferida';

            const buildOrderPayload = (itemsGroup: any[], targetDate: string, deliveryLabel: string) => {
                let subtotal = 0;
                let tax = 0;
                let totalWeight = 0;

                const mappedItems = itemsGroup.map(item => {
                    const prodId = item.suggestedProduct.id;
                    const unitPrice = (prodId && contractPrices[prodId] !== undefined && contractPrices[prodId] !== null && contractPrices[prodId] > 0)
                        ? contractPrices[prodId]
                        : (item.price || (prodId && contractPrices[prodId]) || 0);

                    const qty = item.quantity;
                    const itemSubtotal = unitPrice * qty;
                    const ivaRate = item.suggestedProduct.iva_rate || 0;
                    const itemTax = itemSubtotal * (ivaRate / 100);
                    const itemWeight = computeLineWeightKg({
                        quantity: qty,
                        billingUnit: item.suggestedProduct.unit_of_measure || item.originalUnit,
                        productUnitOfMeasure: item.suggestedProduct.unit_of_measure,
                        productWeightKg: item.suggestedProduct.weight_kg
                    });

                    subtotal += itemSubtotal;
                    tax += itemTax;
                    totalWeight += itemWeight;

                    const structuredSpec = getStructuredSpecKey(item);
                    const publicOptionValues = item.selected_options 
                        ? Object.entries(item.selected_options)
                            .filter(([k, v]) => !k.startsWith('_') && k !== 'nota_alistamiento' && k !== 'Nota alistamiento' && k !== 'Nota de alistamiento' && typeof v === 'string' && v.trim())
                            .map(([_, v]) => (v as string).trim())
                        : [];
                    const fallbackOptionLabel = publicOptionValues.length > 0 ? publicOptionValues.join(', ') : (item.observations || undefined);
                    const variantLabel = structuredSpec || item.variant_label || fallbackOptionLabel;

                    const prodExc = clientExceptions.find(e => e.product_id === item.suggestedProduct.id);
                    const cleanAlias = (prodExc?.nickname || '').trim();
                    const cleanProdName = (item.suggestedProduct.name || '').trim();
                    const validAlias = (cleanAlias && cleanAlias.toLowerCase() !== cleanProdName.toLowerCase()) ? cleanAlias : null;

                    return {
                        product_id: item.suggestedProduct.id,
                        quantity: qty,
                        unit_price: unitPrice,
                        nickname: validAlias,
                        variant_label: variantLabel || null,
                        unit: item.suggestedProduct.unit_of_measure || 'Kg',
                        selected_options: item.selected_options || {}
                    };
                });

                const total = subtotal + tax;
                const hasZeroMultiB2B = clientType === 'B2B' && !isGiftRemissionClient && orderNature !== 'replacement' && mappedItems.some(mi => Number(mi.unit_price || 0) <= 0);
                const multiZeroNames = itemsGroup.filter((_, idx) => Number(mappedItems[idx]?.unit_price || 0) <= 0).map(it => it.suggestedProduct?.name).filter(Boolean).join(', ');
                const baseMultiNotes = `${poNum} [${deliveryLabel}] - ${clientName}${adminNotes ? ` | ${adminNotes}` : ''}`;

                return {
                    orderData: {
                        profile_id: selectedClient,
                        total: parseFloat(total.toFixed(2)),
                        subtotal: parseFloat(subtotal.toFixed(2)),
                        tax: parseFloat(tax.toFixed(2)),
                        total_weight_kg: parseFloat(totalWeight.toFixed(3)),
                        status: 'pending_approval',
                        payment_status: 'Pendiente',
                        payment_method: paymentMethod,
                        origin: 'Admin Panel',
                        origin_source: 'file_upload',
                        delivery_date: targetDate,
                        delivery_slot: deliverySlot,
                        admin_notes: hasZeroMultiB2B
                            ? `[SIN ACUERDO - DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL: ${multiZeroNames}] | ${baseMultiNotes}`
                            : baseMultiNotes,
                        ...(hasZeroMultiB2B ? {
                            logistics_data: {
                                document_type_override: 'remission',
                                remission_with_prices_override: false,
                                is_off_agreement_split: true,
                                off_agreement_priced: false,
                                unpriced_reason: 'no_agreement'
                            }
                        } : {}),
                        shipping_address: targetClient?.address || 'Dirección Principal',
                        document_url: docUrl
                    },
                    itemsData: mappedItems
                };
            };

            const payload1 = buildOrderPayload(group1Items, multiOrderDate1, 'Entrega 1/2 - Principal');
            const payload2 = buildOrderPayload(group2Items, multiOrderDate2, `Entrega 2/2 - ${secondarySchedule}`);

            // Insertar Pedido 1
            const { data: order1, error: err1 } = await supabase
                .from('orders')
                .insert(payload1.orderData)
                .select()
                .single();

            if (err1) throw new Error(`Error creando Pedido 1: ${err1.message}`);

            const items1WithOrderId = payload1.itemsData.map(it => ({ ...it, order_id: order1.id }));
            const { error: errItems1 } = await supabase
                .from('order_items')
                .insert(items1WithOrderId);

            if (errItems1) throw new Error(`Error guardando productos de Pedido 1: ${errItems1.message}`);

            // Insertar Pedido 2
            const { data: order2, error: err2 } = await supabase
                .from('orders')
                .insert(payload2.orderData)
                .select()
                .single();

            if (err2) throw new Error(`Error creando Pedido 2: ${err2.message}`);

            const items2WithOrderId = payload2.itemsData.map(it => ({ ...it, order_id: order2.id }));
            const { error: errItems2 } = await supabase
                .from('order_items')
                .insert(items2WithOrderId);

            if (errItems2) throw new Error(`Error guardando productos de Pedido 2: ${errItems2.message}`);
            void triggerStagingSpaceRebalance([multiOrderDate1, multiOrderDate2]);

            // Memorizar aprendizaje de productos
            const learningPromises = stagedItems
                .filter(item => item.suggestedProduct && item.originalName)
                .map(item => recordLearningMemory(
                    supabase,
                    selectedClient,
                    item.originalName,
                    item.suggestedProduct.id,
                    item.originalUnit || item.suggestedProduct.unit_of_measure
                ));
            await Promise.allSettled(learningPromises);

            setMultiOrderSuccess({
                order1Id: order1.id,
                order2Id: order2.id
            });
            setShowMultiOrderModal(false);

            showToast(`¡Éxito! Creados 2 Pedidos Relacionados para ${poNum}`, 'success');

            setIsStaging(false);
            setStagedItems([]);
            if (uploadedFileUrl) {
                URL.revokeObjectURL(uploadedFileUrl);
                setUploadedFileUrl(null);
            }
        } catch (err: any) {
            console.error('Error en handleCreateMultiOrders:', err);
            showToast(err.message || 'Error creando pedidos relacionados', 'error');
        } finally {
            setIsCreatingMultiOrders(false);
        }
    };

    const updateStagedItem = (id: string, field: string, value: any, rowIdx?: number) => {
        if (field === 'product') {
            const idx = rowIdx !== undefined ? rowIdx : stagedItems.findIndex(i => i.id === id);
            selectStagedProduct(id, value, idx);
            return;
        }
        setStagedItems(prev => prev.map(item => {
            if (item.id === id) {
                return { ...item, [field]: value, isConfirmed: true };
            }
            return item;
        }));
    };

    const handleGeocode = async (directAddress?: string, directCity?: string) => {
        const addr = directAddress || guestInfo.address;
        const cty = directCity || guestInfo.city;
        if (!addr || !cty) {
            showToast("Por favor ingrese dirección y ciudad para validar coordenadas.");
            return;
        }
        setIsGettingLocation(true);
        try {
            const response = await fetch(`/api/geocode?address=${encodeURIComponent(addr)}&city=${encodeURIComponent(cty)}`);
            const text = await response.text();
            let data: any = {};
            try {
                data = JSON.parse(text);
            } catch {
                throw new Error(text || `Error de geocodificación (${response.status})`);
            }

            if (data.status === 'OK' && data.results && data.results.length > 0) {
                const location = data.results[0].geometry.location;
                const lat = location.lat;
                const lon = location.lng;
                setLatitude(lat);
                setLongitude(lon);
                setLastGeocodedAddress(addr);

                // Validar Geocerca
                if (b2cGeofence.length > 0) {
                    const inside = isInsidePolygon({ lat, lng: lon }, b2cGeofence);
                    setOutOfZone(!inside);
                } else {
                    setOutOfZone(false);
                }
            } else {
                showToast('No se encontraron coordenadas para esta dirección en ' + guestInfo.city + '. Intente verificar la nomenclatura (ej: Cra 100 Sur # 100-21).', 'error');
                setLatitude(null);
                setLongitude(null);
            }
        } catch (error) {
            console.error("Geocoding error:", error);
            showToast('Error al validar dirección con Google Maps.', 'error');
        } finally {
            setIsGettingLocation(false);
        }
    };

    const handleOpenMap = async () => {
        if (guestInfo.address && guestInfo.address !== lastGeocodedAddress) {
            setIsGettingLocation(true);
            try {
                const response = await fetch(`/api/geocode?address=${encodeURIComponent(guestInfo.address)}&city=${encodeURIComponent(guestInfo.city || 'Bogotá')}`);
                const text = await response.text();
                let data: any = {};
                try {
                    data = JSON.parse(text);
                } catch {
                    console.error("Geocoding failed to parse response:", text);
                }

                if (data.status === 'OK' && data.results && data.results.length > 0) {
                    const location = data.results[0].geometry.location;
                    const lat = location.lat;
                    const lon = location.lng;
                    setLatitude(lat);
                    setLongitude(lon);
                    setLastGeocodedAddress(guestInfo.address);
                }
            } catch (error) {
                console.error("Geocoding error in handleOpenMap:", error);
            } finally {
                setIsGettingLocation(false);
                setShowMapPicker(true);
            }
        } else {
            setShowMapPicker(true);
        }
    };




    const handleSubmit = async () => {
        // POKA-YOKE SDD ESCENARIO 219 + 587: Blindaje Integral de Fecha de Despacho
        const deliveryOnly = normalizeDateOnly(deliveryDate);
        if (!deliveryOnly) {
            return showToast('Debe seleccionar una fecha de entrega válida.', 'error');
        }
        if (deliveryOnly < minDeliveryDate && cutoffRulesEnabled && !isSameDayExpress) {
            return showToast(`Fecha no permitida: La fecha de despacho (${deliveryOnly}) no puede ser anterior a la ventana mínima operativa (${minDeliveryDate}). Si requieres procesarla de emergencia, desactiva las reglas de corte en Configuración o marca entrega Express.`, 'error');
        }
        const dateCheck = isValidDeliveryDate(deliveryOnly, allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig);
        if (!dateCheck.valid) {
            return showToast(`${dateCheck.reason || 'Día no habilitado según políticas de entrega.'}`, 'error');
        }

        if (clientType === 'B2B' && !selectedClient) return showToast('Debes seleccionar un cliente Institucional.');
        
        // B2C Validation
        if (clientType === 'B2C') {
            if (b2cMode === 'new') {
                if (!guestInfo.name || !guestInfo.phone) return showToast('Debes ingresar al menos Nombre y Teléfono para cliente nuevo.');
                if (outOfZone && !hasCoverageOverride) return showToast('No se puede crear el pedido: La dirección está fuera de la zona de cobertura y no cuenta con Excepción Administrativa.');
                if (!latitude) return showToast('Debes validar la dirección con el botón "Validar" antes de continuar.');

            } else {
                if (!selectedClientB2C) return showToast('Debes buscar y seleccionar un cliente B2C existente.');
            }

            // B2C Payment Method & COD Limit Validation
            if (paymentMethod === 'contra_entrega') {
                const orderTotal = calculateTotal();
                if (orderTotal > maxOrderHogarCod) {
                    return showToast(`Límite Excedido: Los pedidos para Hogar con pago Contra Entrega no pueden superar ${formatMoney(maxOrderHogarCod)}. Por favor cambia el método de pago a "Transferencia Anticipada" o "Wompi / Link".`, 'error');
                }
            }
        }

        if (cart.length === 0) return showToast('El pedido debe tener al menos un producto');

        const zeroQtyCartItem = cart.find(item => {
            const q = parseFloat(String(item.qty ?? '').replace(',', '.'));
            return !Number.isFinite(q) || q <= 0;
        });
        if (zeroQtyCartItem) {
            return showToast(`Cantidad inválida en "${zeroQtyCartItem.product.name}": debe ser mayor a 0.`, 'error');
        }

        // SDD Escenario 312 / 332 / 479: Permitir guardado a $0 COP en Clientes B2B (Tarifa Pendiente / Remisión Fuera de Acuerdo) y Reposiciones/Obsequios
        const hasActiveAgreementSplit = clientType === 'B2B' && agreementProductIds.size > 0;
        const zeroPriceItem = cart.find(item => {
            if (orderNature === 'replacement' || isGiftRemissionClient) return false; // SDD §7.5.8 / §21.3: Reposición u Obsequio exonerado a $0 COP
            if (clientType === 'B2B') return false; // SDD Escenario 312: Ítems institucionales sin tarifa viajan a $0 COP (Tarifa Pendiente para Facturación)
            const isZero = !item.price || parseFloat(item.price.toString()) === 0;
            if (!isZero) return false;
            return true;
        });
        if (zeroPriceItem) {
            return showToast(`No se puede guardar: El producto "${zeroPriceItem.product.name}" tiene precio $0 en pedido B2C Hogar. Ingrese un precio válido.`, 'error');
        }

        // Poka-Yoke SDD §7.5.8: Reposición debe estar ligada a un Pedido Original
        if (orderNature === 'replacement' && !parentOrderId) {
            return showToast('Atención: Todo pedido de reposición debe estar vinculado a un Pedido Original para trazabilidad de calidad.', 'error');
        }

        // Poka-Yoke SDD §7.5.9: Para pedidos de Colsubsidio es obligatorio ingresar OC o SOLPED (Excepto en Remisión de Obsequio)
        if (isColsubsidioSelected && !isGiftRemissionClient) {
            const effectivePo = purchaseOrderNumber?.trim() || (importValidation?.poNumber ? String(importValidation.poNumber).trim() : null);
            const effectiveSolped = solpedNumber?.trim() || (importValidation?.solpedNumber ? String(importValidation.solpedNumber).trim() : null);
            if (!effectivePo && !effectiveSolped) {
                return showToast('Regla Corporativa Colsubsidio: Es OBLIGATORIO ingresar al menos el número de Orden de Compra (OC) o Solicitud de Pedido (SOLPED).', 'error');
            }
        }

        // Manual Delivery Validation
        if (isManualDelivery && !manualDeliveryTime) {
            return showToast('Si activas entrega manual, debes especificar la Hora.');
        }

        // Validación Estricta de Acuerdo Cerrado (Solo Convenio)
        if (clientType === 'B2B' && !allowOffAgreementPurchases && !isGiftRemissionClient && orderNature !== 'replacement' && agreementProductIds.size > 0) {
            const offAgreementCartItems = cart.filter(item => item.product && !agreementProductIds.has(item.product.id));
            if (offAgreementCartItems.length > 0) {
                const offNames = offAgreementCartItems.map(i => i.product.name).join(', ');
                return showToast(`Acuerdo Cerrado (Solo Convenio): Elimina los productos fuera del acuerdo comercial antes de confirmar (${offNames}).`, 'error');
            }
        }

        // Validación Poka-Yoke de Días Permitidos de Entrega
        if (clientType === 'B2B' && selectedClientDetails && !deliveryRestrictionStatus.isValid && !deliveryRestrictionStatus.isExceptionAuthorized) {
            const nextHint = deliveryRestrictionStatus.nextAvailableDates?.[0]
                ? `\nPróxima fecha habilitada sugerida: ${deliveryRestrictionStatus.nextAvailableDates[0].displayFull}.\n`
                : '\n';
            const confirmException = window.confirm(
                `ALERTA LOGÍSTICA DE ENTREGA:\n\n` +
                `Esta sede (${selectedClientDetails.company_name}) solo recibe despachos los días:\n` +
                `${deliveryRestrictionStatus.allowedDaysNames}${deliveryRestrictionStatus.timeWindow}\n\n` +
                `Fecha seleccionada: ${deliveryDate.split('T')[0]} (${deliveryRestrictionStatus.targetDayName}).` +
                nextHint + `\n` +
                `¿Deseas autorizar EXCEPCIONALMENTE este despacho fuera de los días habituales?`
            );
            if (!confirmException) {
                return;
            }
        }

        // Candado obligatorio pre-subida: bloquear creación contra Casa Matriz con sucursales hijas
        if (clientType === 'B2B' && selectedClient && clients.some(c => c.parent_id === selectedClient)) {
            showToast(`⚠️ "${selectedClientDetails?.company_name || 'Casa Matriz'}" es Casa Matriz. Selecciona la sucursal destino antes de crear el pedido.`, 'error');
            return;
        }

        setLoading(true);
        try {
            // Upload document to order-attachments bucket if present
            let documentUrl = null;
            if (uploadedFile) {
                try {
                    const fileExt = uploadedFile.name.split('.').pop();
                    const fileName = `${crypto.randomUUID()}.${fileExt}`;
                    const filePath = `${fileName}`;

                    const { data: uploadData, error: uploadError } = await supabase
                        .storage
                        .from('order-attachments')
                        .upload(filePath, uploadedFile, { upsert: true });

                    if (uploadError) {
                        console.error('Error uploading order attachment:', uploadError);
                    } else {
                        const { data: publicUrlData } = supabase
                            .storage
                            .from('order-attachments')
                            .getPublicUrl(filePath);
                        documentUrl = publicUrlData?.publicUrl || null;
                    }
                } catch (uploadErr) {
                    console.error('Upload catch error:', uploadErr);
                }
            }

            let finalProfileId = clientType === 'B2B' ? selectedClient : (b2cMode === 'search' ? selectedClientB2C : null);
            
            // Consolidar OC y SOLPED en admin_notes
            const poTokens: string[] = [];
            const effectivePo = purchaseOrderNumber?.trim() || (importValidation?.poNumber ? String(importValidation.poNumber).trim() : null);
            const effectiveSolped = solpedNumber?.trim() || (importValidation?.solpedNumber ? String(importValidation.solpedNumber).trim() : null);
            if (effectivePo && !adminNotes.includes(`OC: ${effectivePo}`)) poTokens.push(`OC: ${effectivePo}`);
            if (effectiveSolped && !adminNotes.includes(`SOLPED: ${effectiveSolped}`)) poTokens.push(`SOLPED: ${effectiveSolped}`);
            
            let finalAdminNotes = poTokens.length > 0 
                ? (adminNotes ? `${poTokens.join(' | ')} | ${adminNotes}` : poTokens.join(' | '))
                : adminNotes;
            
            if (orderNature === 'replacement') {
                const parentTag = parentOrderFriendlyId ? `#PED-${parentOrderFriendlyId}` : (parentOrderId ? parentOrderId.substring(0, 8) : 'S/F');
                finalAdminNotes = `[REPOSICIÓN DE GARANTÍA $0 COP - VINCULADA AL PEDIDO ${parentTag}]\n${finalAdminNotes}`.trim();
            } else if (isGiftOrder && !finalAdminNotes.includes('REMISIÓN DE OBSEQUIO')) {
                const recNote = giftRecipientName.trim() ? `\n[DESTINATARIO / RECIBE EN PUERTA: ${giftRecipientName.trim()} | Tel: ${giftRecipientPhone.trim() || 'S/T'}]` : '';
                const msgNote = giftMessage.trim() ? `\n[MENSAJE OBSEQUIO: ${giftMessage.trim()}]` : '';
                finalAdminNotes = `[REMISIÓN DE OBSEQUIO - PRECIO INTERNO REGISTRADO / IMPRIME $0 EN PUERTA]${recNote}${msgNote}\n${finalAdminNotes}`.trim();
            }
            
            if (clientType === 'B2B' && selectedClientDetails && !deliveryRestrictionStatus.isValid) {
                finalAdminNotes = `[DESPACHO EXCEPCIONAL AUTORIZADO: Entrega en día no habitual (${deliveryRestrictionStatus.targetDayName})]\n${finalAdminNotes}`.trim();
            }

            // Append Payment Method to Admin Notes if B2C
            if (clientType === 'B2C') {
                const methodLabel = paymentMethod === 'contra_entrega' ? 'Contra Entrega' 
                                  : paymentMethod === 'transferencia' ? 'Transferencia Anticipada' 
                                  : 'Wompi / Link';
                finalAdminNotes = `[PAGO: ${methodLabel}]\n${finalAdminNotes}`;
            }

            // 1. If New B2C Client -> Create Profile
            if (clientType === 'B2C' && b2cMode === 'new') {
                let newProfileId = createdB2CProfileId;
                
                if (!newProfileId) {
                    newProfileId = crypto.randomUUID();
                    const { error: profileError } = await supabase
                        .from('profiles')
                        .insert({
                            id: newProfileId,
                            role: draftClientType === 'b2b_client' ? 'b2b_client' : 'b2c_client',
                            contact_name: guestInfo.name,
                            contact_phone: guestInfo.phone,
                            phone: guestInfo.phone,
                            address: guestInfo.address,
                            city: guestInfo.city,
                            company_name: guestInfo.name, // Helper for search
                            latitude: latitude,
                            longitude: longitude,
                            delivery_restrictions: (outOfZone && hasCoverageOverride) ? `EXCEPCIÓN AUTORIZADA: ${coverageOverrideReason}` : null,
                            geocoding_status: (outOfZone && hasCoverageOverride) ? 'OVERRIDE' : 'VALID',
                            created_at: new Date().toISOString(),
                            email: guestInfo.email || null,
                            nit: guestInfo.nit || null,
                            document_type: draftClientType === 'b2b_client' ? 'invoice' : 'remission',
                            remission_with_prices: true,
                            is_active: guestInfo.saveToDirectory
                        });

                    if (profileError) {
                        console.error('Error creating B2C profile:', profileError);
                        throw new Error('No se pudo guardar el cliente nuevo.');
                    }
                }

                finalProfileId = newProfileId;
                const overrideNote = (outOfZone && hasCoverageOverride) ? ` [EXCEPCIÓN DE COBERTURA: ${coverageOverrideReason}]` : '';
                const clientCreatedLabel = draftClientType === 'b2b_client' ? 'CLIENTE INSTITUCIONAL CREADO' : 'CLIENTE HOGAR CREADO';
                finalAdminNotes = `[${clientCreatedLabel}] ID: ${newProfileId} | Nombre: ${guestInfo.name} | CC: ${guestInfo.nit} | Tel: ${guestInfo.phone} | Email: ${guestInfo.email}${overrideNote}\n\n${adminNotes}`;
            } else if (clientType === 'B2C' && b2cMode === 'search') {
                const b2cDetails = getSelectedB2CDetails();
                finalAdminNotes = `[CLIENTE HOGAR EXISTENTE] ID: ${selectedClientB2C} | Nombre: ${b2cDetails?.contact_name}\n\n${adminNotes}`;
            }

            // Determine Shipping Address
            let shippingAddress = '';
            if (clientType === 'B2B') {
                const clientDetails = clients.find(c => c.id === selectedClient);
                shippingAddress = clientDetails?.address || 'Dirección Principal';
            } else if (clientType === 'B2C') {
                 // Whether new or existing, we have address in guestInfo (if new) or details (if search)
                 if (b2cMode === 'new') {
                     shippingAddress = `${guestInfo.address}, ${guestInfo.city}`;
                 } else {
                     const b2cDetails = getSelectedB2CDetails();
                     shippingAddress = b2cDetails?.address || 'Dirección Registrada';
                 }
            } else {
                shippingAddress = 'Por definir';
            }

            // Only send delivery_slot if B2C (or send null/default if B2B)
            const finalDeliverySlot = clientType === 'B2C' ? deliverySlot : 'AM'; 

            // Construct Logistics Data Override if Manual
            let logisticsOverride = null;
            if (isManualDelivery && manualDeliveryTime) {
                const [h, m] = manualDeliveryTime.split(':').map(Number);
                const totalMinutes = h * 60 + m;
                
                const startTotal = totalMinutes - manualDeliveryMargin;
                const endTotal = totalMinutes + manualDeliveryMargin;
                
                const startH = Math.floor(startTotal / 60);
                const startM = startTotal % 60;
                const endH = Math.floor(endTotal / 60);
                const endM = endTotal % 60;

                const formatT = (hh: number, mm: number) => `${hh.toString().padStart(2, '0')}:${mm.toString().padStart(2, '0')}`;
                
                logisticsOverride = {
                    is_manual: true,
                    manual_time: manualDeliveryTime,
                    manual_margin: manualDeliveryMargin,
                    manual_note: manualDeliveryNote,
                    windows: [{
                        startTime: formatT(startH, startM),
                        endTime: formatT(endH, endM)
                    }],
                    parsing_date: new Date().toISOString()
                };
            }

            let finalDocumentType = clientType === 'B2C' ? 'remission' : 'invoice';
            let finalRemissionWithPrices = true;

            if (clientType === 'B2B') {
                const b2bDetails = getSelectedClientDetails();
                if (b2bDetails) {
                    finalDocumentType = (b2bDetails as any).document_type || 'invoice';
                    finalRemissionWithPrices = (b2bDetails as any).remission_with_prices !== undefined ? (b2bDetails as any).remission_with_prices : true;
                }
            } else {
                finalDocumentType = 'remission';
                finalRemissionWithPrices = true;
            }

            const isExoneratedZero = orderNature === 'replacement';

            // GAP-01: Interbloqueo de Crédito y Cartera para clientes B2B (Solo ventas ordinarias con cobro)
            if (clientType === 'B2B' && finalProfileId && !isExoneratedZero) {
                const creditCheck = await checkClientCreditStatus(finalProfileId, calculateTotal());
                if (!creditCheck.allowed) {
                    showToast(creditCheck.reason || 'Operación cancelada por control de crédito.', 'error');
                    return;
                }
            }

            const baseLogisticsData = {
                ...(logisticsOverride || {}),
                is_replacement: orderNature === 'replacement',
                is_gift_remission: isGiftOrder,
                ...(isGiftOrder && giftRecipientName.trim() ? {
                    is_b2c_gift: clientType === 'B2C',
                    recipient_name: giftRecipientName.trim(),
                    recipient_phone: giftRecipientPhone.trim(),
                    gift_message: giftMessage.trim()
                } : {}),
                parent_order_id: parentOrderId || null,
                parent_order_sequence: parentOrderFriendlyId || null,
                is_colsubsidio: isColsubsidioSelected,
                purchase_order_number: effectivePo || null,
                solped_number: effectiveSolped || null,
                colsubsidio_status: isColsubsidioSelected
                    ? (effectivePo ? 'oc_formalizada' : (effectiveSolped ? 'solped_provisional' : null))
                    : (effectivePo ? 'oc_formalizada' : null)
            };

            // Escenario 221 / 287 Canónico: Cero Split - Siempre Pedido Único
            // Ordenamiento Canónico: productos con precio > 0 primero, productos fuera de acuerdo a $0 al final
            const sortedCart = [...cart].sort((a, b) => {
                const rawPriceA = (a.price !== undefined && a.price !== null) ? a.price : (a.product?.id && contractPrices[a.product.id] ? contractPrices[a.product.id] : 0);
                const rawPriceB = (b.price !== undefined && b.price !== null) ? b.price : (b.product?.id && contractPrices[b.product.id] ? contractPrices[b.product.id] : 0);
                return (Number(rawPriceB) > 0 ? 1 : 0) - (Number(rawPriceA) > 0 ? 1 : 0);
            });

            const offAgreementCartItems = (hasActiveAgreementSplit && !isExoneratedZero)
                ? sortedCart.filter(item => !agreementProductIds.has(item.product.id))
                : [];
            const agreementCartItems = (hasActiveAgreementSplit && !isExoneratedZero)
                ? sortedCart.filter(item => agreementProductIds.has(item.product.id))
                : sortedCart;
            const hasOffAgreementItems = offAgreementCartItems.length > 0;
            const isOnlyOffAgreement = hasActiveAgreementSplit && !isExoneratedZero && offAgreementCartItems.length === sortedCart.length;
            const hasMixedCartSplit = hasActiveAgreementSplit && !isExoneratedZero && agreementCartItems.length > 0 && offAgreementCartItems.length > 0;

            const computeCartGroupFinancials = (groupItems: typeof cart, forceZero: boolean) => {
                let sub = 0;
                let tx = 0;
                let wt = 0;
                const collabDiscountPct = (clientType === 'B2C' && isCollaboratorOrder) ? getCollaboratorDiscountPct() : 0;
                const discountMultiplier = 1 - (collabDiscountPct / 100);

                for (const item of groupItems) {
                    const qtyNum = parseFloat(item.qty.toString().replace(',', '.') || '0');
                    const isItemOff = hasActiveAgreementSplit && !agreementProductIds.has(item.product.id);
                    const resolvedContractPrice = (item.product?.id && contractPrices[item.product.id] !== undefined && contractPrices[item.product.id] !== null && Number(contractPrices[item.product.id]) > 0)
                        ? Number(contractPrices[item.product.id])
                        : (Number(item.price) || 0);
                    const rawPrice = (forceZero || isItemOff) ? 0 : resolvedContractPrice;
                    const uPrice = Math.round(rawPrice * discountMultiplier);
                    const lineSub = qtyNum * uPrice;
                    const lineIva = lineSub * ((item.product?.iva_rate || 0) / 100);
                    sub += lineSub;
                    tx += lineIva;
                    wt += computeLineWeightKg({
                        quantity: qtyNum,
                        billingUnit: item.product?.unit_of_measure || item.originalUnit,
                        productUnitOfMeasure: item.product?.unit_of_measure,
                        productWeightKg: item.product?.weight_kg
                    });
                }
                return { subtotal: sub, tax: tx, total: sub + tx, weight: wt };
            };

            const primaryCartItems = hasMixedCartSplit ? agreementCartItems : sortedCart;
            const primaryForceZero = isExoneratedZero || isOnlyOffAgreement;
            const primaryFin = computeCartGroupFinancials(primaryCartItems, primaryForceZero);
            const offSplitFin = hasMixedCartSplit ? computeCartGroupFinancials(offAgreementCartItems, true) : null;

            let primaryAdminNotes = finalAdminNotes;
            const hasPrimaryOpenConsumption = !isGiftRemissionClient && primaryCartItems.some(item => agreementProductIds.has(item.product.id) && contractPrices[item.product.id] === 0);
            if (hasPrimaryOpenConsumption && !primaryAdminNotes.includes('CONSUMO ABIERTO')) {
                primaryAdminNotes = `[CONSUMO ABIERTO / PENDIENTE LIQUIDACIÓN A COSTO VIGENTE]\n${primaryAdminNotes}`.trim();
            }

            const zeroNoAgreementCartItems = (!hasMixedCartSplit && !hasOffAgreementItems && clientType === 'B2B' && !isExoneratedZero && !hasPrimaryOpenConsumption)
                ? primaryCartItems.filter(item => {
                    const pVal = (item.price !== undefined && item.price !== null) ? Number(item.price) : (item.product?.id && contractPrices[item.product.id] ? Number(contractPrices[item.product.id]) : 0);
                    return pVal <= 0;
                })
                : [];
            const hasZeroNoAgreementCart = zeroNoAgreementCartItems.length > 0;

            if (!hasMixedCartSplit && hasOffAgreementItems) {
                const offNames = offAgreementCartItems.map(i => i.product?.name).join(', ');
                primaryAdminNotes = `[FUERA DE ACUERDO - DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL: ${offNames}]\n${primaryAdminNotes}`.trim();
            } else if (hasZeroNoAgreementCart) {
                const zeroNames = zeroNoAgreementCartItems.map(i => i.product?.name).filter(Boolean).join(', ');
                primaryAdminNotes = `[SIN ACUERDO - DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL: ${zeroNames}]\n${primaryAdminNotes}`.trim();
            }

            const expressActive = isSameDayExpress;

            const primaryLogisticsData = {
                ...(((!hasMixedCartSplit && hasOffAgreementItems) || hasZeroNoAgreementCart)
                    ? {
                        ...baseLogisticsData,
                        document_type_override: 'remission',
                        remission_with_prices_override: false,
                        off_agreement_priced: false,
                        is_off_agreement_split: true,
                        unpriced_reason: hasZeroNoAgreementCart ? 'no_agreement' : 'off_agreement'
                    }
                    : baseLogisticsData),
                ...(expressActive ? {
                    is_same_day: true,
                    is_extemporaneous: true
                } : {})
            };

            if (expressActive && clientType === 'B2B' && !primaryAdminNotes.includes('SAME-DAY')) {
                primaryAdminNotes = `[EXCEPCIÓN B2B SAME-DAY: Despacho Extemporáneo]
${primaryAdminNotes}`.trim();
            }

            // Escenario 228: Metadatos de Colaborador y Deducción de Nómina
            const isCollabPayroll = clientType === 'B2C' && isCollaboratorOrder && paymentMethod === 'payroll_deduction';
            const collabEmployeeName = selectedCollaboratorInfo?.contact_name || guestInfo.name || 'Colaborador FruFresco';
            const collabDocId = selectedCollaboratorInfo?.document_id || guestInfo.nit || 'S/N';
            const collabDiscountPct = (clientType === 'B2C' && isCollaboratorOrder) ? getCollaboratorDiscountPct() : 0;
            const collabDiscountMultiplier = 1 - (collabDiscountPct / 100);

            if (clientType === 'B2C' && isCollaboratorOrder) {
                const payrollTag = isCollabPayroll 
                    ? `[PEDIDO COLABORADOR - DEDUCCIÓN NÓMINA (COL N)] Empleado: ${collabEmployeeName} (Doc: ${collabDocId}) | Descuento: ${collabDiscountPct}% | Total Nómina: $${primaryFin.total.toLocaleString('es-CO')}`
                    : `[PEDIDO COLABORADOR - BENEFICIO ${collabDiscountPct}% (PAGO ${paymentMethod.toUpperCase()})] Empleado: ${collabEmployeeName} (Doc: ${collabDocId})`;
                primaryAdminNotes = `${payrollTag}\n${primaryAdminNotes}`.trim();
            }

            const enrichedLogisticsData = {
                ...primaryLogisticsData,
                ...(clientType === 'B2C' && isCollaboratorOrder ? {
                    is_employee_order: true,
                    collaborator_id: selectedCollaboratorInfo?.id || null,
                    collaborator_name: collabEmployeeName,
                    collaborator_document_id: collabDocId,
                    collaborator_discount_pct: collabDiscountPct,
                    is_payroll_deduction: isCollabPayroll,
                    fulfillment_mode: collabFulfillmentMode,
                } : {})
            };

            const baseOrderInsert: Record<string, any> = {
                profile_id: finalProfileId,
                purchase_order_number: effectivePo || (effectiveSolped ? `SOLPED: ${effectiveSolped}` : null),
                total: primaryForceZero ? 0 : primaryFin.total,
                total_weight_kg: primaryFin.weight,
                subtotal: primaryForceZero ? 0 : primaryFin.subtotal,
                tax: primaryForceZero ? 0 : primaryFin.tax,
                status: 'pending_approval',
                payment_status: isExoneratedZero ? 'Exonerado' : (isCollabPayroll ? 'payroll_authorized' : 'Pendiente'),
                payment_method: orderNature === 'replacement' ? 'reposicion_garantia' : isGiftRemissionClient ? 'obsequio_cortesia' : (isCollaboratorOrder ? 'payroll_deduction' : paymentMethod),
                origin: 'Admin Panel',
                origin_source: orderNature === 'replacement' && originSource === 'phone' ? 'customer_service' : originSource,
                delivery_date: deliveryOnly,
                delivery_slot: finalDeliverySlot,
                admin_notes: primaryAdminNotes,
                shipping_address: (isCollaboratorOrder && collabFulfillmentMode === 'warehouse_pickup') ? 'RECOGIDA EN BODEGA CENTRAL FRUFRESCO' : shippingAddress,
                latitude: latitude,
                longitude: longitude,
                is_manual_delivery: isManualDelivery,
                manual_delivery_time: manualDeliveryTime || null,
                manual_delivery_margin: manualDeliveryMargin,
                manual_delivery_note: manualDeliveryNote || null,
                logistics_data: enrichedLogisticsData,
                document_url: permanentDocumentUrl || documentUrl || null,
                fulfillment_mode: (clientType === 'B2C' && isCollaboratorOrder) ? collabFulfillmentMode : 'delivery',
                delivery_fee: 0,
            };

            let { data: order, error: orderError } = await supabase
                .from('orders')
                .insert(baseOrderInsert)
                .select()
                .single();

            if (orderError && orderError.code === '42703') {
                const { fulfillment_mode: _fm, delivery_fee: _df, ...coreOrder } = baseOrderInsert;
                const retry = await supabase.from('orders').insert(coreOrder).select().single();
                order = retry.data;
                orderError = retry.error;
            }

            if (orderError) {
                console.error('Order Insert Error Detail:', orderError);
                throw new Error(orderError.message);
            }

            const itemsData = primaryCartItems.map(item => {
                const qtyNum = parseFloat(item.qty.toString().replace(',', '.') || '0');
                const isItemOff = hasActiveAgreementSplit && !agreementProductIds.has(item.product.id);
                const resolvedContractPrice = (item.product?.id && contractPrices[item.product.id] !== undefined && contractPrices[item.product.id] !== null && Number(contractPrices[item.product.id]) > 0)
                    ? Number(contractPrices[item.product.id])
                    : (Number(item.price) || 0);
                const rawPrice = (primaryForceZero || isItemOff) ? 0 : resolvedContractPrice;
                const unitPrice = (clientType === 'B2C' && isCollaboratorOrder) ? Math.round(rawPrice * collabDiscountMultiplier) : rawPrice;
                const cleanAlias = (item.nickname || '').trim();
                const cleanProdName = (item.product?.name || '').trim();
                const validAlias = (cleanAlias && cleanAlias.toLowerCase() !== cleanProdName.toLowerCase()) ? cleanAlias : null;
                return {
                    order_id: order.id,
                    product_id: item.product.id,
                    quantity: qtyNum,
                    unit_price: unitPrice,
                    nickname: validAlias,
                    variant_label: item.variant_label || null,
                    unit: item.product.unit_of_measure || 'Kg',
                    selected_options: item.selected_options || {}
                };
            });

            const { error: itemsError } = await supabase
                .from('order_items')
                .insert(itemsData);

            if (itemsError) {
                console.error('Order Items Insert Error Detail:', itemsError);
                await supabase.from('orders').delete().eq('id', order.id);
                throw new Error(itemsError.message);
            }

            // Escenario 228: Si el colaborador paga vía Deducción de Nómina, generar los movimientos en inventory_movements vinculados a Nómina (Columna N / RRHH)
            if (isCollabPayroll) {
                try {
                    let warehouseId = null;
                    const { data: whData } = await supabase.from("warehouses").select("id").limit(1).single();
                    if (whData?.id) warehouseId = whData.id;

                    const orderTag = order.sequence_id ? `#PED-${order.sequence_id}` : `#${order.id.slice(0, 6).toUpperCase()}`;
                    const deliveryIso = `${deliveryOnly}T17:00:00.000Z`;

                    const payrollMovements = primaryCartItems.map(item => {
                        const qtyNum = parseFloat(item.qty.toString().replace(",", ".") || "0");
                        // Escenario 437 SDD: Soberanía del Acuerdo Comercial sobre tarifas de memoria al persistir
                const resolvedContractPrice = (item.product?.id && contractPrices[item.product.id] !== undefined && contractPrices[item.product.id] !== null && Number(contractPrices[item.product.id]) > 0)
                    ? Number(contractPrices[item.product.id])
                    : (Number(item.price) || 0);
                const rawPrice = primaryForceZero ? 0 : resolvedContractPrice;
                        const unitPrice = Math.round(rawPrice * collabDiscountMultiplier);
                        const lineTotal = Math.round(qtyNum * unitPrice);
                        const uom = item.originalUnit || item.product?.unit_of_measure || "Kg";

                        return {
                            product_id: item.product.id,
                            warehouse_id: warehouseId,
                            quantity: -qtyNum,
                            type: "exit",
                            reference_type: "employee_sale",
                            reference_id: order.id,
                            payroll_amount_cop: lineTotal,
                            collaborator_id: selectedCollaboratorInfo?.id || null,
                            notes: `[VENTA NÓMINA HOGAR] Pedido ${orderTag} | Columna N: ${formatNumber(qtyNum, 2)} ${uom} | Empleado: ${collabEmployeeName} (Doc: ${collabDocId}) | Valor Nómina: $${formatNumber(lineTotal)}`,
                            created_at: deliveryIso
                        };
                    });

                    let { error: payrollErr } = await supabase
                        .from("inventory_movements")
                        .insert(payrollMovements);
                    if (payrollErr && payrollErr.code === '42703') {
                        const stripped = payrollMovements.map(({ payroll_amount_cop: _a, collaborator_id: _c, ...rest }) => rest);
                        const fb = await supabase.from("inventory_movements").insert(stripped);
                        payrollErr = fb.error;
                    }

                    if (payrollErr) {
                        console.error("Error insertando movimientos de nómina de colaborador:", payrollErr);
                    }
                } catch (payrollCatchErr) {
                    console.error("Catch error registrando deducción de nómina:", payrollCatchErr);
                }
            }

            // Escenario 466: Split A/B (Pedido B Remisión $0 vinculado) + Tarea Comercial
            if (hasOffAgreementItems) {
                const offNames = offAgreementCartItems.map(i => i.product?.name).join(', ');
                let offOrderTarget = order;

                if (hasMixedCartSplit && offSplitFin) {
                    const splitAdminNotes = `[FUERA DE ACUERDO - DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL: ${offNames}]\n${finalAdminNotes}`.trim();
                    const splitLogisticsData = {
                        ...baseLogisticsData,
                        document_type_override: 'remission',
                        remission_with_prices_override: false,
                        off_agreement_priced: false,
                        is_off_agreement_split: true,
                        parent_order_id: order.id,
                        parent_sequence_id: order.sequence_id || null,
                        parent_order_sequence: order.sequence_id || null,
                        ...(expressActive ? { is_same_day: true, is_extemporaneous: true } : {})
                    };

                    const { data: orderB, error: orderBErr } = await supabase
                        .from('orders')
                        .insert({
                            profile_id: finalProfileId,
                            purchase_order_number: effectivePo || (effectiveSolped ? `SOLPED: ${effectiveSolped}` : null),
                            total: 0,
                            total_weight_kg: offSplitFin.weight,
                            subtotal: 0,
                            tax: 0,
                            status: 'pending_approval',
                            payment_status: 'Pendiente',
                            payment_method: paymentMethod,
                            origin: 'Admin Panel',
                            origin_source: originSource,
                            delivery_date: deliveryOnly,
                            delivery_slot: finalDeliverySlot,
                            admin_notes: splitAdminNotes,
                            shipping_address: shippingAddress,
                            latitude: latitude,
                            longitude: longitude,
                            is_manual_delivery: isManualDelivery,
                            manual_delivery_time: manualDeliveryTime || null,
                            manual_delivery_margin: manualDeliveryMargin,
                            manual_delivery_note: manualDeliveryNote || null,
                            logistics_data: splitLogisticsData,
                            document_url: permanentDocumentUrl || documentUrl || null
                        })
                        .select()
                        .single();

                    if (orderBErr) {
                        console.error('Split Order B Insert Error:', orderBErr);
                        throw new Error(orderBErr.message);
                    }

                    const itemsBData = offAgreementCartItems.map(item => {
                        const qtyNum = parseFloat(item.qty.toString().replace(',', '.') || '0');
                        const cleanAlias = (item.nickname || '').trim();
                        const cleanProdName = (item.product?.name || '').trim();
                        const validAlias = (cleanAlias && cleanAlias.toLowerCase() !== cleanProdName.toLowerCase()) ? cleanAlias : null;
                        return {
                            order_id: orderB.id,
                            product_id: item.product.id,
                            quantity: qtyNum,
                            unit_price: 0,
                            nickname: validAlias,
                            variant_label: item.variant_label || null,
                            unit: item.product.unit_of_measure || 'Kg',
                            selected_options: item.selected_options || {}
                        };
                    });
                    const { error: itemsBErr } = await supabase.from('order_items').insert(itemsBData);
                    if (itemsBErr) {
                        await supabase.from('orders').delete().eq('id', orderB.id);
                        throw new Error(itemsBErr.message);
                    }
                    offOrderTarget = orderB;
                }

                const remSeq = offOrderTarget?.sequence_id ? `PED-${offOrderTarget.sequence_id}` : `#${offOrderTarget.id.slice(0, 6).toUpperCase()}`;
                const b2bClientName = getSelectedClientDetails()?.company_name || 'Cliente Institucional';
                await supabase.from('admin_tasks').insert({
                    type: 'price_extension_request',
                    status: 'pending',
                    priority: 'critical',
                    title: `ASIGNAR PRECIO URGENTE: Pedido ${remSeq} (${b2bClientName})`,
                    description: `Se despacharon ${offAgreementCartItems.length} producto(s) fuera del acuerdo comercial a precio provisional $0 COP (${offNames}) para entrega el ${deliveryOnly}. Debes asignar el precio comercial para liberar la facturación.`,
                    client_id: finalProfileId,
                    client_name: b2bClientName,
                    related_entity_id: offOrderTarget.id
                });
            }

            // 1. If processing a draft, update its status
            void triggerStagingSpaceRebalance([deliveryOnly]);
            const draftId = searchParams.get('draft_id');
            if (draftId) {
                await supabase
                    .from('order_drafts')
                    .update({ status: 'approved' })
                    .eq('id', draftId);
            }

            // 2. Queue outbound email notification
            let customerEmail = '';
            let customerName = '';
            if (clientType === 'B2B') {
                const details = getSelectedClientDetails();
                customerEmail = details?.email || '';
                customerName = details?.company_name || details?.contact_name || 'Cliente';
            } else {
                if (b2cMode === 'new') {
                    customerEmail = guestInfo.email || '';
                    customerName = guestInfo.name || 'Cliente';
                } else {
                    const details = getSelectedB2CDetails();
                    customerEmail = details?.email || '';
                    customerName = details?.contact_name || details?.company_name || 'Cliente';
                }
            }

            if (customerEmail) {
                console.log(`[Outbound Mail] Enqueueing confirmation email to ${customerEmail}`);
                const formattedItems = cart.map(item => {
                    const qtyNum = parseFloat(item.qty.toString().replace(',', '.') || '0');
                    const unitPrice = item.price !== undefined && item.price !== null ? item.price : (item.product?.id && contractPrices[item.product.id] ? contractPrices[item.product.id] : 0);
                    return {
                        name: item.product.name,
                        quantity: qtyNum,
                        price: formatNumber(unitPrice),
                        total: formatNumber(unitPrice * qtyNum)
                    };
                });

                const friendlyOrderNumber = order.sequence_id ? `#${order.sequence_id}` : order.id.slice(0, 6).toUpperCase();

                await supabase.from('mail').insert({
                    to_email: customerEmail,
                    subject: `¡Confirmación de Pedido FruFresco N° ${friendlyOrderNumber}!`,
                    template: {
                        name: 'order_confirmation',
                        data: {
                            client: customerName,
                            order_number: friendlyOrderNumber,
                            total_amount: formatNumber(primaryFin.total),
                            items: formattedItems
                        }
                    },
                    status: 'pending',
                    next_retry_at: new Date(Date.now() + 2 * 60 * 1000).toISOString()
                });

                fetch('/api/mail/process', { method: 'POST' }).catch(() => {});
            }

            if (hasOffAgreementItems) {
                showToast(`Pedido creado exitosamente con ${offAgreementCartItems.length} SKU(s) fuera de acuerdo a $0 COP. Tarea comercial generada.`, 'success');
            } else {
                showToast('Pedido creado exitosamente', 'success');
            }
            setUploadedFile(null);
            if (uploadedFileUrl) {
                URL.revokeObjectURL(uploadedFileUrl);
                setUploadedFileUrl(null);
            }
            router.push(`/admin/orders/loading?date=${deliveryOnly}`);

        } catch (e: any) {
            console.error('Submit Full Error:', e);
            const msg = e.message || JSON.stringify(e);
            showToast('Error creando pedido: ' + msg, 'error');
        } finally {
            setLoading(false);
        }
    };

    // Filters & Helpers
    // Re-evaluar duplicidad si el analista cambia el cliente seleccionado mientras la Mesa de Trabajo está activa
    useEffect(() => {
        if (isStaging && selectedClient && (importValidation?.poNumber || importValidation?.solpedNumber || (importValidation?.referencedCodes && importValidation.referencedCodes.length > 0))) {
            checkForDuplicateOrders(
                selectedClient, 
                importValidation.poNumber || null, 
                importValidation.solpedNumber || null, 
                importValidation.referencedCodes || []
            );
        }
    }, [selectedClient, isStaging]);

    const filteredProducts = useMemo(() => {
        if (!productSearch || productSearch.trim().length < 2) return [];
        return getScoredProductsForQuery(productSearch);
    }, [productSearch, products, clientExceptions, clientFrequentProductMap, allowOffAgreementPurchases, agreementProductIds, isGiftRemissionClient]);

    const handleProductSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (filteredProducts.length === 0) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setFocusedProductIndex(prev => (prev < filteredProducts.length - 1 ? prev + 1 : prev));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setFocusedProductIndex(prev => (prev > 0 ? prev - 1 : 0));
        } else if (e.key === 'Enter' || e.key === 'Tab') {
            const targetIdx = (focusedProductIndex >= 0 && focusedProductIndex < filteredProducts.length) ? focusedProductIndex : 0;
            const targetProd = filteredProducts[targetIdx];
            if (targetProd) {
                e.preventDefault();
                handleProductClick(targetProd);
                setFocusedProductIndex(-1);
            }
        } else if (e.key === 'Escape') {
            setProductSearch('');
            setFocusedProductIndex(-1);
        }
    };

    // Set of profile IDs that are matrices (parents of at least one branch)
    const parentMatrixIds = useMemo(() => {
        const set = new Set<string>();
        clients.forEach(c => {
            if (c.parent_id) {
                set.add(c.parent_id);
            }
        });
        return set;
    }, [clients]);

    // Map of matrix clients by ID for quick lookup of matrix details
    const matrixClientsMap = useMemo(() => {
        const map = new Map<string, any>();
        clients.forEach(c => {
            map.set(c.id, c);
        });
        return map;
    }, [clients]);

    const normalizeClientSearchText = (val: any): string => {
        if (!val && val !== 0) return '';
        if (typeof val === 'string') {
            return val
                .toLowerCase()
                .normalize("NFD")
                .replace(/[\u0300-\u036f]/g, "")
                .trim();
        }
        if (Array.isArray(val)) {
            return val.map(item => normalizeClientSearchText(item)).filter(Boolean).join(' ');
        }
        if (typeof val === 'object') {
            try {
                return Object.values(val).map(item => normalizeClientSearchText(item)).filter(Boolean).join(' ');
            } catch (e) {
                return '';
            }
        }
        return String(val)
            .toLowerCase()
            .normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .trim();
    };

    const evaluateDeliveryRestriction = (client: any, deliveryDateStr: string) => {
        const emptyResult = {
            isValid: true,
            message: null as string | null,
            allowedDaysNames: '',
            isDayViolation: false,
            targetDayName: '',
            timeWindow: '',
            currentDateShort: '',
            isExceptionAuthorized: false,
            nextAvailableDates: [] as Array<{
                dateStr: string;
                displayShort: string;
                displayFull: string;
                dayName: string;
            }>
        };

        if (!client || !deliveryDateStr) return emptyResult;

        const dateOnly = deliveryDateStr.split('T')[0];
        const parts = dateOnly.split('-');
        if (parts.length !== 3) return emptyResult;

        const year = parseInt(parts[0], 10);
        const month = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        const targetDate = new Date(year, month, day);

        const jsDay = targetDate.getDay();
        const isoDay = jsDay === 0 ? 7 : jsDay;

        const DAY_NAMES: Record<number, string> = {
            1: 'Lunes',
            2: 'Martes',
            3: 'Miércoles',
            4: 'Jueves',
            5: 'Viernes',
            6: 'Sábado',
            7: 'Domingo'
        };

        const DAY_SHORT: Record<number, string> = {
            1: 'Lun',
            2: 'Mar',
            3: 'Mié',
            4: 'Jue',
            5: 'Vie',
            6: 'Sáb',
            7: 'Dom'
        };

        const targetDayName = DAY_NAMES[isoDay] || 'Día';
        const currentDateShort = `${String(day).padStart(2, '0')}/${String(month + 1).padStart(2, '0')}/${year}`;
        const logisticsData = client.logistics_data;
        if (!logisticsData) return { ...emptyResult, targetDayName, currentDateShort };

        let allowedIsoDays: number[] = [];
        if (Array.isArray(logisticsData.allowed_days) && logisticsData.allowed_days.length > 0) {
            allowedIsoDays = logisticsData.allowed_days.map((d: number) => Number(d));
        } else if (Array.isArray(logisticsData.days) && logisticsData.days.length > 0) {
            allowedIsoDays = logisticsData.days.map((d: number) => (Number(d) === 0 ? 7 : Number(d)));
        }

        if (allowedIsoDays.length > 0 && !allowedIsoDays.includes(isoDay)) {
            const allowedDaysNames = [...allowedIsoDays].sort((a, b) => a - b).map(d => DAY_NAMES[d] || `Día ${d}`).join(', ');
            const timeWindow = (logisticsData.start_time && logisticsData.end_time) ? ` (${logisticsData.start_time} - ${logisticsData.end_time})` : '';

            // Calcular las próximas 3 fechas calendario hábiles que cumplan tanto con los días permitidos de la sede
            // como con el calendario operativo de FruFresco (festivos / domingos).
            const nextAvailableDates: Array<{
                dateStr: string;
                displayShort: string;
                displayFull: string;
                dayName: string;
            }> = [];

            const minParts = (minDeliveryDate || dateOnly).split('-');
            const minDateObj = minParts.length === 3
                ? new Date(parseInt(minParts[0], 10), parseInt(minParts[1], 10) - 1, parseInt(minParts[2], 10))
                : targetDate;

            const baseStart = targetDate.getTime() >= minDateObj.getTime() ? targetDate : minDateObj;

            for (let offset = 1; offset <= 28 && nextAvailableDates.length < 3; offset++) {
                const cand = new Date(baseStart.getFullYear(), baseStart.getMonth(), baseStart.getDate() + offset);
                const candJsDay = cand.getDay();
                const candIsoDay = candJsDay === 0 ? 7 : candJsDay;
                if (!allowedIsoDays.includes(candIsoDay)) continue;

                const candY = cand.getFullYear();
                const candM = String(cand.getMonth() + 1).padStart(2, '0');
                const candD = String(cand.getDate()).padStart(2, '0');
                const candStr = `${candY}-${candM}-${candD}`;

                const validCheck = isValidDeliveryDate(candStr, allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig);
                if (!validCheck.valid) continue;

                nextAvailableDates.push({
                    dateStr: candStr,
                    displayShort: `${DAY_SHORT[candIsoDay]} ${candD}/${candM}/${candY}`,
                    displayFull: `${DAY_NAMES[candIsoDay]} ${candD}/${candM}/${candY}`,
                    dayName: DAY_NAMES[candIsoDay]
                });
            }

            const exceptionKey = `${client.id || ''}:${dateOnly}`;
            const isExceptionAuthorized = dayRestrictionExceptionDate === exceptionKey;

            return {
                isValid: false,
                isDayViolation: true,
                targetDayName,
                allowedDaysNames,
                timeWindow,
                currentDateShort,
                isExceptionAuthorized,
                nextAvailableDates,
                message: `Esta sede solo recibe entregas los ${allowedDaysNames}${timeWindow}. La fecha seleccionada corresponde a un ${targetDayName}.`
            };
        }

        return { ...emptyResult, targetDayName, currentDateShort };
    };

    const filteredClients = useMemo(() => {
        if (!clientSearch || clientSearch.trim().length < 2) return [];
        const cleanQuery = normalizeClientSearchText(clientSearch);
        const queryTokens = cleanQuery.split(/\s+/).filter(Boolean);

        // 1. Identificar matrices que coincidan con la búsqueda
        const matchedParentMatrixIds = new Set<string>();
        clients.forEach(c => {
            if (parentMatrixIds.has(c.id)) {
                const normName = normalizeClientSearchText(c.company_name);
                const normNit = normalizeClientSearchText(c.nit?.toString() || '');
                const matchesTokens = queryTokens.every(t => normName.includes(t) || normNit.includes(t));
                if (matchesTokens || normName.includes(cleanQuery) || normNit.includes(cleanQuery)) {
                    matchedParentMatrixIds.add(c.id);
                }
            }
        });

        // 2. Filtrar clientes entregables (excluir matrices corporativas puras)
        const deliverableClients = clients.filter(c => !parentMatrixIds.has(c.id));
        const scoredResults: { client: any; score: number }[] = [];

        deliverableClients.forEach(c => {
            const parentMatrix = c.parent_id ? matrixClientsMap.get(c.parent_id) : null;
            const isDirectBranch = Boolean(c.parent_id && matchedParentMatrixIds.has(c.parent_id));

            const normName = normalizeClientSearchText(c.company_name);
            const normParentName = normalizeClientSearchText(parentMatrix?.company_name || '');
            const normNit = normalizeClientSearchText(c.nit?.toString() || '');
            const normContact = normalizeClientSearchText(c.contact_name);
            const normAddress = normalizeClientSearchText(c.address);
            const normPhone = normalizeClientSearchText(c.contact_phone?.toString() || c.phone?.toString() || '');
            const normCity = normalizeClientSearchText(c.city || c.municipality || '');
            const normEmail = normalizeClientSearchText(c.email);
            const normRestrictions = normalizeClientSearchText(c.delivery_restrictions || '');

            const combinedSearchBag = `${normName} ${normParentName} ${normNit} ${normContact} ${normAddress} ${normPhone} ${normCity} ${normEmail} ${normRestrictions}`;

            const allTokensMatch = queryTokens.length > 0 && queryTokens.every(tok => combinedSearchBag.includes(tok));
            const exactSubstringMatch = combinedSearchBag.includes(cleanQuery);

            if (!allTokensMatch && !exactSubstringMatch && !isDirectBranch) {
                return;
            }

            let score = 0;

            if (normNit && cleanQuery === normNit) score += 10000;
            if (normPhone && cleanQuery === normPhone) score += 9000;
            if (normName === cleanQuery) score += 8000;
            if (normName.startsWith(cleanQuery)) score += 4000;
            if (isDirectBranch) score += 3000;

            const tokensInName = queryTokens.filter(t => normName.includes(t)).length;
            score += tokensInName * 500;

            if (exactSubstringMatch) score += 1000;
            if (allTokensMatch) score += 800;

            scoredResults.push({
                client: { ...c, isDirectSearchedBranch: isDirectBranch },
                score
            });
        });

        scoredResults.sort((a, b) => {
            if (b.score !== a.score) return b.score - a.score;
            return (a.client.company_name || '').localeCompare(b.client.company_name || '', 'es', { sensitivity: 'base' });
        });

        return scoredResults.map(r => r.client).slice(0, 15);
    }, [clients, clientSearch, parentMatrixIds, matrixClientsMap]);

    const selectedClientDetails = useMemo(() => {
        return clients.find(c => c.id === selectedClient);
    }, [clients, selectedClient]);

    const isColsubsidioSelected = useMemo(() => {
        if (clientType !== 'B2B' || !selectedClientDetails) return false;
        return isColsubsidioProfile(selectedClientDetails);
    }, [clientType, selectedClientDetails]);

    const deliveryRestrictionStatus = useMemo(() => {
        return evaluateDeliveryRestriction(selectedClientDetails, deliveryDate);
    }, [selectedClientDetails, deliveryDate, minDeliveryDate, allowSundaysDelivery, allowHolidaysDelivery, dayRestrictionExceptionDate]);

    const getSelectedClientDetails = () => selectedClientDetails;

    // Sucursales / Sedes hermanas pertenecientes al mismo grupo empresarial (mismo NIT o mismo parent_id)
    const siblingBranches = useMemo(() => {
        if (!selectedClientDetails) return [];
        const currentNit = selectedClientDetails.nit ? selectedClientDetails.nit.trim() : null;
        const currentParentId = selectedClientDetails.parent_id;
        const currentId = selectedClientDetails.id;

        return clients.filter(c => {
            if (c.id === currentId) return false;
            // Misma matriz (sucursales hermanas)
            if (currentParentId && c.parent_id === currentParentId) return true;
            // Esta sucursal es matriz y la otra es hija
            if (c.parent_id === currentId) return true;
            // La otra es matriz de esta sucursal
            if (currentParentId && c.id === currentParentId) return true;
            // Mismo NIT no vacío
            if (currentNit && c.nit && c.nit.trim() === currentNit) return true;
            return false;
        }).sort((a, b) => (a.company_name || '').localeCompare(b.company_name || '', 'es', { sensitivity: 'base' }));
    }, [selectedClientDetails, clients]);

    // Filtro interactivo de sedes hermanas por texto escrito por el usuario
    const filteredSiblingBranches = useMemo(() => {
        if (!branchFilterQuery.trim()) return siblingBranches;
        const q = branchFilterQuery.toLowerCase().trim();
        return siblingBranches.filter(b => {
            const name = (b.company_name || '').toLowerCase();
            const addr = (b.address || '').toLowerCase();
            const contact = (b.contact_name || '').toLowerCase();
            return name.includes(q) || addr.includes(q) || contact.includes(q);
        });
    }, [siblingBranches, branchFilterQuery]);

    const isPlaceholderClientName = (val?: string | null) => {
        const clean = (val || '').trim();
        return !clean || /^(cliente\s+desconocido|desconocido|no\s+detectado|sin\s+cliente|n\/a|null|undefined)$/i.test(clean);
    };

    const hasExplicitDetectedClient = Boolean(importValidation?.clientInDocument && !isPlaceholderClientName(importValidation.clientInDocument));

    // Detección contextual: ¿alguna sede hermana coincide con lo detectado en el documento (ej. "Cafetería", "Girardot")?
    const docSuggestedBranchId = useMemo(() => {
        if (!hasExplicitDetectedClient || !importValidation?.clientInDocument || siblingBranches.length === 0) return null;
        const docText = (importValidation.clientInDocument + ' ' + (selectedClientDetails?.address || '')).toLowerCase();
        const match = siblingBranches.find(b => {
            const bName = (b.company_name || '')
                .toLowerCase()
                .replace(/caja de compensacion familiar colsubsidio|colsubsidio|sede|sucursal|sas|s\.a\.s/gi, '')
                .trim();
            if (bName.length > 3 && docText.includes(bName)) return true;
            const bAddr = (b.address || '').toLowerCase();
            if (bAddr.length > 5 && docText.includes(bAddr)) return true;
            return false;
        });
        return match ? match.id : null;
    }, [hasExplicitDetectedClient, importValidation?.clientInDocument, selectedClientDetails, siblingBranches]);

    // Validación Dinámica de Auditoría: compara en vivo la empresa/sede seleccionada con el cliente detectado en el documento
    const isAuditClientMatch = useMemo(() => {
        if (!hasExplicitDetectedClient) {
            // Si el texto/WhatsApp no incluye razón social explícita, es válido siempre que el operador ya haya seleccionado el cliente arriba
            if (clientType === 'B2C') {
                return b2cMode === 'new' ? Boolean(guestInfo.name?.trim()) : Boolean(selectedClientB2C);
            }
            return Boolean(selectedClientDetails);
        }
        if (clientType === 'B2C') {
            if (b2cMode === 'new') return true;
            if (!selectedClientB2C) return false;
            const b2c = b2cClients.find(c => c.id === selectedClientB2C);
            const selectedName = (b2c?.contact_name || b2c?.company_name || '').toUpperCase();
            const detectedName = (importValidation?.clientInDocument || '').toUpperCase();
            if (!selectedName || !detectedName) return false;
            return selectedName.includes(detectedName.split(' ')[0]) || detectedName.includes(selectedName.split(' ')[0]);
        }
        if (!selectedClientDetails) return false;
        const selectedName = (selectedClientDetails.company_name || selectedClientDetails.contact_name || '').toUpperCase();
        const detectedName = (importValidation?.clientInDocument || '').toUpperCase();
        if (!selectedName || !detectedName) return false;

        // Regla 1: Ambas comparten Colsubsidio
        if (detectedName.includes('COLSUBSIDIO') && selectedName.includes('COLSUBSIDIO')) return true;

        // Regla 2: Coincidencia por tokens relevantes
        const stopWords = ['CAJA', 'COMPENSACION', 'FAMILIAR', 'COLSUBSIDIO', 'SAS', 'S.A.S', 'S.A.', 'LTDA', 'SEDE', 'SUCURSAL', 'RESTAURANTE', 'CLIENTE', 'DE', 'DEL', 'Y', 'LA', 'EL'];
        const detectedTokens = detectedName.split(/[\s,.-]+/).filter(w => w.length > 2 && !stopWords.includes(w));
        const selectedTokens = selectedName.split(/[\s,.-]+/).filter(w => w.length > 2 && !stopWords.includes(w));

        const hasTokenMatch = detectedTokens.some(t => selectedName.includes(t)) || selectedTokens.some(t => detectedName.includes(t));
        return hasTokenMatch || selectedName.includes(detectedName.slice(0, 6)) || detectedName.includes(selectedName.slice(0, 6));
    }, [hasExplicitDetectedClient, importValidation?.clientInDocument, selectedClientDetails, clientType, b2cMode, selectedClientB2C, b2cClients, guestInfo.name]);

    return (
        <main style={{ minHeight: '100vh', backgroundColor: THEME.colors.background, fontFamily: THEME.typography?.fontFamilyMain || 'var(--font-outfit), sans-serif' }}>
            <style>{`
                ${hideSpinnersStyle}
                @media (max-width: 1180px) {
                    .order-create-grid {
                        grid-template-columns: 1fr !important;
                    }
                }
            `}</style>
            <div style={{
                width: '100%',
                maxWidth: '1850px',
                margin: '0 auto',
                padding: '1rem 1.5rem 3rem 1.5rem',
                boxSizing: 'border-box'
            }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                        <Link href="/admin/orders/loading" style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '0.35rem',
                            textDecoration: 'none',
                            color: THEME.colors.textSecondary,
                            fontWeight: '600',
                            fontSize: '0.8rem',
                            padding: '0.35rem 0.65rem',
                            borderRadius: '6px',
                            backgroundColor: 'white',
                            border: '1px solid #E2E8F0',
                            transition: 'all 0.15s'
                        }}
                        onMouseOver={(e) => { e.currentTarget.style.color = THEME.colors.primary; e.currentTarget.style.borderColor = THEME.colors.primary; }}
                        onMouseOut={(e) => { e.currentTarget.style.color = THEME.colors.textSecondary; e.currentTarget.style.borderColor = '#E2E8F0'; }}
                        >
                            <ArrowLeft size={14} strokeWidth={2} />
                            <span>Volver a Órdenes</span>
                        </Link>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '28px', height: '28px', borderRadius: '6px', backgroundColor: THEME.colors.primaryLight, color: THEME.colors.primary }}>
                                <FileText size={15} strokeWidth={2} />
                            </div>
                            <h1 style={{ fontSize: '1.25rem', fontWeight: '800', color: THEME.colors.textMain, margin: 0, letterSpacing: '-0.02em' }}>Nuevo Pedido Manual</h1>
                        </div>
                    </div>
                    
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                        {/* INGESTION MODE (MANUAL VS DIGESTOR IA) */}
                        <div style={{ display: 'flex', gap: '3px', padding: '2px', backgroundColor: '#E2E8F0', borderRadius: '8px' }}>
                            <button
                                type="button"
                                onClick={() => {
                                    setOriginSource('phone');
                                    setIsStaging(false);
                                }}
                                style={{
                                    padding: '0.35rem 0.65rem', borderRadius: '6px', border: 'none',
                                    backgroundColor: (originSource !== 'file_upload' && originSource !== 'whatsapp') ? '#FFFFFF' : 'transparent',
                                    color: (originSource !== 'file_upload' && originSource !== 'whatsapp') ? '#0F172A' : '#64748B',
                                    fontWeight: '700', cursor: 'pointer', boxShadow: (originSource !== 'file_upload' && originSource !== 'whatsapp') ? '0 1px 2px rgba(0,0,0,0.1)' : 'none',
                                    transition: 'all 0.15s', fontSize: '0.75rem',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px'
                                }}
                            >
                                <ShoppingCart size={13} strokeWidth={2} />
                                <span>Captura Manual</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    if (aiInputTab === 'text') {
                                        setOriginSource('whatsapp');
                                    } else {
                                        setOriginSource('file_upload');
                                    }
                                }}
                                style={{
                                    padding: '0.35rem 0.65rem', borderRadius: '6px', border: 'none',
                                    backgroundColor: (originSource === 'file_upload' || originSource === 'whatsapp') ? '#2563EB' : 'transparent',
                                    color: (originSource === 'file_upload' || originSource === 'whatsapp') ? '#ffffff' : '#64748B',
                                    fontWeight: '700', cursor: 'pointer', boxShadow: (originSource === 'file_upload' || originSource === 'whatsapp') ? '0 1px 2px rgba(0,0,0,0.1)' : 'none',
                                    transition: 'all 0.15s', fontSize: '0.75rem',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px'
                                }}
                            >
                                <Sparkles size={13} strokeWidth={2} />
                                <span>Digestor IA (Documentos & WhatsApp)</span>
                            </button>
                        </div>

                        {/* CLIENT SEGMENTATION (SLIM COMPACT PILL) */}
                        <div style={{ display: 'flex', gap: '3px', padding: '2px', backgroundColor: '#E2E8F0', borderRadius: '8px', width: '220px' }}>
                            <button
                                type="button"
                                onClick={() => setClientType('B2B')}
                                style={{
                                    flex: 1, padding: '0.35rem 0.5rem', borderRadius: '6px', border: 'none',
                                    backgroundColor: clientType === 'B2B' ? THEME.colors.primary : 'transparent',
                                    color: clientType === 'B2B' ? '#ffffff' : '#64748B',
                                    fontWeight: '700', cursor: 'pointer', boxShadow: clientType === 'B2B' ? '0 1px 2px rgba(0,0,0,0.1)' : 'none',
                                    transition: 'all 0.15s', fontSize: '0.75rem',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px'
                                }}
                            >
                                <Building2 size={13} strokeWidth={2} />
                                <span>Institucional</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => setClientType('B2C')}
                                style={{
                                    flex: 1, padding: '0.35rem 0.5rem', borderRadius: '6px', border: 'none',
                                    backgroundColor: clientType === 'B2C' ? THEME.colors.primary : 'transparent',
                                    color: clientType === 'B2C' ? '#ffffff' : '#64748B',
                                    fontWeight: '700', cursor: 'pointer', boxShadow: clientType === 'B2C' ? '0 1px 2px rgba(0,0,0,0.1)' : 'none',
                                    transition: 'all 0.15s', fontSize: '0.75rem',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px'
                                }}
                            >
                                <Home size={13} strokeWidth={2} />
                                <span>Hogar</span>
                            </button>
                        </div>

                        {/* SDD §7.5.8: ORDER NATURE TOGGLE (VENTA ORDINARIA VS REPOSICIÓN POR CALIDAD $0 COP) */}
                        <div style={{
                            display: 'flex',
                            gap: '3px',
                            padding: '2px',
                            backgroundColor: orderNature === 'replacement' ? '#FEF2F2' : '#E2E8F0',
                            border: orderNature === 'replacement' ? '1.5px solid #FCA5A5' : '1px solid transparent',
                            borderRadius: '8px'
                        }}>
                            <button
                                type="button"
                                onClick={() => handleToggleOrderNature('regular')}
                                style={{
                                    padding: '0.35rem 0.65rem', borderRadius: '6px', border: 'none',
                                    backgroundColor: orderNature === 'regular' ? '#FFFFFF' : 'transparent',
                                    color: orderNature === 'regular' ? '#0F172A' : '#64748B',
                                    fontWeight: '700', cursor: 'pointer',
                                    boxShadow: orderNature === 'regular' ? '0 1px 2px rgba(0,0,0,0.1)' : 'none',
                                    transition: 'all 0.15s', fontSize: '0.75rem',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px'
                                }}
                            >
                                <Package size={13} strokeWidth={2} />
                                <span>Venta Ordinaria</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => handleToggleOrderNature('replacement')}
                                style={{
                                    padding: '0.35rem 0.65rem', borderRadius: '6px', border: 'none',
                                    backgroundColor: orderNature === 'replacement' ? '#DC2626' : 'transparent',
                                    color: orderNature === 'replacement' ? '#FFFFFF' : '#64748B',
                                    fontWeight: '800', cursor: 'pointer',
                                    boxShadow: orderNature === 'replacement' ? '0 1px 3px rgba(220,38,38,0.3)' : 'none',
                                    transition: 'all 0.15s', fontSize: '0.75rem',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px'
                                }}
                            >
                                <RotateCcw size={13} strokeWidth={2.4} />
                                <span>Reposición por Calidad ($0 COP)</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => handleToggleOrderNature('gift')}
                                style={{
                                    padding: '0.35rem 0.65rem', borderRadius: '6px', border: 'none',
                                    backgroundColor: isGiftOrder ? '#7C3AED' : 'transparent',
                                    color: isGiftOrder ? '#FFFFFF' : '#64748B',
                                    fontWeight: '800', cursor: 'pointer',
                                    boxShadow: isGiftOrder ? '0 1px 3px rgba(124,58,237,0.3)' : 'none',
                                    transition: 'all 0.15s', fontSize: '0.75rem',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '5px'
                                }}
                            >
                                <Gift size={13} strokeWidth={2.4} />
                                <span>Formato Obsequio</span>
                            </button>
                        </div>
                    </div>
                </div>

                <div className="order-create-grid" style={{ display: 'grid', gridTemplateColumns: isStaging ? '1fr' : 'minmax(0, 1fr) 380px', gap: '1.25rem', alignItems: 'start' }}>

                    {/* LEFT COLUMN: FORM & PRODUCTS */}
                    <div style={{ backgroundColor: THEME.colors.surface, padding: '1.25rem 1.5rem', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm }}>
                        
                        {/* CLIENT SELECTION SECTION */}
                        <div style={{ marginBottom: '1.25rem' }}>
                            {clientType === 'B2B' ? (
                                <div style={{ position: 'relative' }}>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.35rem' }}>
                                        Buscar Empresa Institucional
                                    </label>

                                    {selectedClient ? (
                                        <div style={{
                                            padding: '0.85rem 1.15rem', 
                                            backgroundColor: '#F0FDF4', 
                                            border: '1.5px solid #86EFAC', 
                                            borderRadius: '12px',
                                            display: 'flex', 
                                            flexDirection: 'column',
                                            gap: '0.6rem',
                                            boxShadow: '0 2px 4px rgba(0, 0, 0, 0.04)'
                                        }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', flex: 1 }}>
                                                    <span style={{ fontSize: '0.65rem', fontWeight: '800', color: '#166534', backgroundColor: '#DCFCE7', border: '1px solid #BBF7D0', padding: '2px 8px', borderRadius: '4px', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                                        SUCURSAL SELECCIONADA
                                                    </span>
                                                    <span style={{ fontWeight: '900', color: '#14532D', fontSize: '1.05rem' }}>
                                                        {selectedClientDetails?.company_name}
                                                    </span>
                                                    {activePricingModel && (
                                                        <span style={{
                                                            padding: '2px 8px',
                                                            borderRadius: '5px',
                                                            backgroundColor: '#E0F2FE',
                                                            border: '1px solid #BAE6FD',
                                                            color: '#0369A1',
                                                            fontSize: '0.75rem',
                                                            fontWeight: '700',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '4px'
                                                        }}>
                                                            <Tag size={12} strokeWidth={2} />
                                                            {activePricingModel?.is_agreement ? `Acuerdo: ${activePricingModel.name}` : `Tarifa: ${activePricingModel?.name || 'General Institucional'}`}
                                                            {isContractExpired && <span style={{ color: '#DC2626' }}>(Expirado)</span>}
                                                        </span>
                                                    )}
                                                    {activePricingModel?.is_agreement && (
                                                        <span style={{
                                                            padding: '2px 8px',
                                                            borderRadius: '5px',
                                                            backgroundColor: !allowOffAgreementPurchases ? '#FEF2F2' : '#F0FDF4',
                                                            border: `1px solid ${!allowOffAgreementPurchases ? '#FECACA' : '#BBF7D0'}`,
                                                            color: !allowOffAgreementPurchases ? '#991B1B' : '#166534',
                                                            fontSize: '0.75rem',
                                                            fontWeight: '800',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '4px'
                                                        }} title={!allowOffAgreementPurchases ? 'Compras restringidas estrictamente a productos pactados en el acuerdo vigente' : 'Compras permitidas para productos fuera de convenio con tarifa general'}>
                                                            {!allowOffAgreementPurchases ? 'Solo Convenio' : 'Permite Fuera de Convenio'}
                                                        </span>
                                                    )}
                                                    {selectedClientDetails?.parent_id && (
                                                        <span style={{ fontSize: '0.75rem', color: '#15803D', fontWeight: '600' }}>
                                                            (Matriz: {clients.find(c => c.id === selectedClientDetails?.parent_id)?.company_name || 'Corporativo'})
                                                        </span>
                                                    )}
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedClient('')}
                                                    style={{ 
                                                        background: '#DCFCE7', 
                                                        border: '1px solid #86EFAC', 
                                                        color: '#166534', 
                                                        padding: '4px 10px', 
                                                        borderRadius: '6px', 
                                                        display: 'inline-flex', 
                                                        alignItems: 'center', 
                                                        gap: '5px',
                                                        cursor: 'pointer',
                                                        fontSize: '0.75rem',
                                                        fontWeight: '700',
                                                        transition: 'all 0.15s'
                                                    }}
                                                    onMouseOver={(e) => { e.currentTarget.style.backgroundColor = '#BBF7D0'; }}
                                                    onMouseOut={(e) => { e.currentTarget.style.backgroundColor = '#DCFCE7'; }}
                                                    title="Buscar otra empresa"
                                                >
                                                    <Search size={13} />
                                                    <span>Buscar Otra Empresa</span>
                                                </button>
                                            </div>

                                            {/* ALERTA REACTIVA DE RESTRICCIÓN LOGÍSTICA DE ENTREGA + ASISTENTE DE PRÓXIMA FECHA HÁBIL */}
                                            {!deliveryRestrictionStatus.isValid && (
                                                <div style={{
                                                    padding: '0.65rem 0.9rem',
                                                    backgroundColor: deliveryRestrictionStatus.isExceptionAuthorized ? '#FFFBEB' : '#FEF2F2',
                                                    border: deliveryRestrictionStatus.isExceptionAuthorized ? '1.5px solid #FCD34D' : '1.5px solid #FCA5A5',
                                                    borderRadius: '8px',
                                                    display: 'flex',
                                                    flexDirection: 'column',
                                                    gap: '8px',
                                                    color: deliveryRestrictionStatus.isExceptionAuthorized ? '#92400E' : '#991B1B',
                                                    fontSize: '0.78rem',
                                                    fontWeight: '700'
                                                }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                        {deliveryRestrictionStatus.isExceptionAuthorized ? (
                                                            <ShieldCheck size={17} style={{ color: '#D97706', flexShrink: 0 }} />
                                                        ) : (
                                                            <AlertTriangle size={17} style={{ color: '#DC2626', flexShrink: 0 }} />
                                                        )}
                                                        <div style={{ flex: 1 }}>
                                                            <span style={{ fontWeight: '900', color: deliveryRestrictionStatus.isExceptionAuthorized ? '#92400E' : '#991B1B' }}>
                                                                {deliveryRestrictionStatus.isExceptionAuthorized
                                                                    ? 'Excepción de Día Autorizada por Operador: '
                                                                    : 'Restricción Logística de Entrega: '}
                                                            </span>
                                                            <span style={{ fontWeight: '600', color: deliveryRestrictionStatus.isExceptionAuthorized ? '#78350F' : '#7F1D1D' }}>
                                                                {deliveryRestrictionStatus.message}
                                                            </span>
                                                        </div>
                                                    </div>

                                                    {/* Botonera Consciente: Próxima Fecha Hábil vs Excepción */}
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', paddingLeft: '25px' }}>
                                                        {deliveryRestrictionStatus.nextAvailableDates.length > 0 && (
                                                            <>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        const nextOpt = deliveryRestrictionStatus.nextAvailableDates[0];
                                                                        setDeliveryDate(nextOpt.dateStr);
                                                                        setDayRestrictionExceptionDate(null);
                                                                        showToast(`Fecha ajustada al próximo día habilitado: ${nextOpt.displayFull}`, 'success');
                                                                    }}
                                                                    style={{
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: '5px',
                                                                        padding: '4px 10px',
                                                                        borderRadius: '6px',
                                                                        backgroundColor: '#0D7A57',
                                                                        color: '#FFFFFF',
                                                                        border: 'none',
                                                                        fontSize: '0.72rem',
                                                                        fontWeight: '800',
                                                                        cursor: 'pointer',
                                                                        boxShadow: '0 1px 3px rgba(13, 122, 87, 0.25)'
                                                                    }}
                                                                >
                                                                    <CheckCircle2 size={13} />
                                                                    <span>Cambiar a próxima fecha habilitada: {deliveryRestrictionStatus.nextAvailableDates[0].displayShort}</span>
                                                                </button>

                                                                {deliveryRestrictionStatus.nextAvailableDates.slice(1, 3).map((opt) => (
                                                                    <button
                                                                        key={opt.dateStr}
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setDeliveryDate(opt.dateStr);
                                                                            setDayRestrictionExceptionDate(null);
                                                                            showToast(`Fecha ajustada a: ${opt.displayFull}`, 'success');
                                                                        }}
                                                                        style={{
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                            gap: '4px',
                                                                            padding: '3.5px 8px',
                                                                            borderRadius: '6px',
                                                                            backgroundColor: '#FFFFFF',
                                                                            color: '#0D7A57',
                                                                            border: '1px solid #86EFAC',
                                                                            fontSize: '0.70rem',
                                                                            fontWeight: '800',
                                                                            cursor: 'pointer'
                                                                        }}
                                                                        title={`Programar para el ${opt.displayFull}`}
                                                                    >
                                                                        <span>o {opt.displayShort}</span>
                                                                    </button>
                                                                ))}
                                                            </>
                                                        )}

                                                        {!deliveryRestrictionStatus.isExceptionAuthorized ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    const dateOnly = deliveryDate.split('T')[0];
                                                                    setDayRestrictionExceptionDate(`${selectedClientDetails?.id || ''}:${dateOnly}`);
                                                                    showToast(`Excepción consciente autorizada para ${deliveryRestrictionStatus.targetDayName} ${deliveryRestrictionStatus.currentDateShort}`, 'info');
                                                                }}
                                                                style={{
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '4px',
                                                                    padding: '3.5px 8px',
                                                                    borderRadius: '6px',
                                                                    backgroundColor: '#FFFFFF',
                                                                    color: '#9A3412',
                                                                    border: '1px solid #FDBA74',
                                                                    fontSize: '0.70rem',
                                                                    fontWeight: '700',
                                                                    cursor: 'pointer'
                                                                }}
                                                            >
                                                                <span>Mantener {deliveryRestrictionStatus.targetDayName} {deliveryRestrictionStatus.currentDateShort.slice(0, 5)} como excepción</span>
                                                            </button>
                                                        ) : (
                                                            <span style={{
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '4px',
                                                                padding: '3px 8px',
                                                                borderRadius: '6px',
                                                                backgroundColor: '#FEF3C7',
                                                                color: '#92400E',
                                                                border: '1px solid #FCD34D',
                                                                fontSize: '0.69rem',
                                                                fontWeight: '800'
                                                            }}>
                                                                <Check size={12} /> Excepción consciente activa ({deliveryRestrictionStatus.targetDayName} {deliveryRestrictionStatus.currentDateShort.slice(0, 5)})
                                                            </span>
                                                        )}
                                                    </div>
                                                </div>
                                            )}

                                            {/* BUSCADOR INTERACTIVO DE OTRAS SEDES DE LA MISMA EMPRESA */}
                                            {siblingBranches.length > 0 && (
                                                <div style={{ position: 'relative', width: '100%' }}>
                                                    <div style={{
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: '8px',
                                                        padding: '6px 10px',
                                                        backgroundColor: '#FFFFFF',
                                                        borderRadius: '8px',
                                                        border: '1px solid #86EFAC',
                                                        boxShadow: '0 1px 2px rgba(0,0,0,0.03)'
                                                    }}>
                                                        <span style={{ fontSize: '0.75rem', fontWeight: '800', color: '#15803D', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                                            <Building2 size={14} color="#16A34A" />
                                                            Sedes de esta empresa ({siblingBranches.length}):
                                                        </span>
                                                        <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
                                                            <Search size={13} style={{ position: 'absolute', left: '8px', color: '#94A3B8', pointerEvents: 'none' }} />
                                                            <input
                                                                type="text"
                                                                placeholder={`Escribe para filtrar sede (ej. "${siblingBranches[0]?.company_name?.split('-')?.[1]?.trim() || 'Cafetería'}", "${siblingBranches[0]?.address?.split(' ')?.[0] || 'Calle'}")...`}
                                                                value={branchFilterQuery}
                                                                onChange={(e) => {
                                                                    setBranchFilterQuery(e.target.value);
                                                                    setIsBranchDropdownOpen(true);
                                                                }}
                                                                onFocus={() => setIsBranchDropdownOpen(true)}
                                                                style={{
                                                                    width: '100%',
                                                                    fontSize: '0.8rem',
                                                                    fontWeight: '600',
                                                                    padding: '4px 26px 4px 26px',
                                                                    borderRadius: '6px',
                                                                    border: '1px solid #CBD5E1',
                                                                    backgroundColor: '#F8FAFC',
                                                                    color: '#0F172A',
                                                                    outline: 'none'
                                                                }}
                                                            />
                                                            {branchFilterQuery && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setBranchFilterQuery('')}
                                                                    style={{ position: 'absolute', right: '6px', background: 'transparent', border: 'none', cursor: 'pointer', color: '#94A3B8', padding: '2px' }}
                                                                >
                                                                    <X size={12} />
                                                                </button>
                                                            )}
                                                        </div>
                                                        <button
                                                            type="button"
                                                            onClick={() => setIsBranchDropdownOpen(prev => !prev)}
                                                            style={{
                                                                backgroundColor: isBranchDropdownOpen ? '#DCFCE7' : '#F1F5F9',
                                                                border: '1px solid #CBD5E1',
                                                                borderRadius: '6px',
                                                                padding: '4px 8px',
                                                                fontSize: '0.72rem',
                                                                fontWeight: '700',
                                                                color: '#334155',
                                                                cursor: 'pointer',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                gap: '4px'
                                                            }}
                                                        >
                                                            <span>{isBranchDropdownOpen ? 'Cerrar' : `Ver ${filteredSiblingBranches.length}`}</span>
                                                            <ChevronDown size={12} style={{ transform: isBranchDropdownOpen ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }} />
                                                        </button>
                                                    </div>

                                                    {/* LISTADO FLOTANTE DE SEDES FILTRADAS */}
                                                    {isBranchDropdownOpen && (
                                                        <>
                                                            <div 
                                                                style={{ position: 'fixed', inset: 0, zIndex: 40 }} 
                                                                onClick={() => setIsBranchDropdownOpen(false)} 
                                                            />
                                                            <div style={{
                                                                position: 'absolute',
                                                                top: 'calc(100% + 4px)',
                                                                left: 0,
                                                                right: 0,
                                                                maxHeight: '260px',
                                                                overflowY: 'auto',
                                                                backgroundColor: '#FFFFFF',
                                                                border: '1px solid #86EFAC',
                                                                borderRadius: '8px',
                                                                boxShadow: '0 10px 25px -5px rgba(0,0,0,0.15)',
                                                                zIndex: 50
                                                            }}>
                                                                {filteredSiblingBranches.length === 0 ? (
                                                                    <div style={{ padding: '0.75rem 1rem', fontSize: '0.8rem', color: '#64748B', textAlign: 'center' }}>
                                                                        No se encontraron sedes con "{branchFilterQuery}"
                                                                    </div>
                                                                ) : (
                                                                    filteredSiblingBranches.map(b => {
                                                                        const isSelected = b.id === selectedClient;
                                                                        const isDocSuggested = docSuggestedBranchId === b.id;
                                                                        return (
                                                                            <div
                                                                                key={b.id}
                                                                                onClick={() => {
                                                                                    selectClient(b);
                                                                                    setIsBranchDropdownOpen(false);
                                                                                    setBranchFilterQuery('');
                                                                                    showToast(`Sede cambiada a: ${b.company_name}`, 'success');
                                                                                }}
                                                                                style={{
                                                                                    padding: '0.65rem 0.85rem',
                                                                                    cursor: 'pointer',
                                                                                    borderBottom: '1px solid #F1F5F9',
                                                                                    backgroundColor: isSelected ? '#DCFCE7' : isDocSuggested ? '#FEF3C7' : '#FFFFFF',
                                                                                    display: 'flex',
                                                                                    justifyContent: 'space-between',
                                                                                    alignItems: 'center',
                                                                                    gap: '8px',
                                                                                    transition: 'background-color 0.1s'
                                                                                }}
                                                                                onMouseEnter={(e) => {
                                                                                    if (!isSelected) e.currentTarget.style.backgroundColor = isDocSuggested ? '#FDE68A' : '#F8FAFC';
                                                                                }}
                                                                                onMouseLeave={(e) => {
                                                                                    if (!isSelected) e.currentTarget.style.backgroundColor = isDocSuggested ? '#FEF3C7' : '#FFFFFF';
                                                                                }}
                                                                            >
                                                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                                                                                    <div style={{ fontSize: '0.82rem', fontWeight: '700', color: isSelected ? '#166534' : '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                                                        <span>{b.company_name}</span>
                                                                                        {isDocSuggested && (
                                                                                            <span style={{ fontSize: '0.68rem', backgroundColor: '#F59E0B', color: '#FFFFFF', padding: '1px 6px', borderRadius: '4px', fontWeight: '800' }}>
                                                                                                Sugerida por documento
                                                                                            </span>
                                                                                        )}
                                                                                    </div>
                                                                                    {b.address && (
                                                                                        <div style={{ fontSize: '0.72rem', color: '#64748B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                                                            <MapPin size={11} color="#94A3B8" />
                                                                                            <span>{b.address} {b.city ? `(${b.city})` : ''}</span>
                                                                                        </div>
                                                                                    )}
                                                                                </div>
                                                                                <button
                                                                                    type="button"
                                                                                    style={{
                                                                                        fontSize: '0.7rem',
                                                                                        fontWeight: '700',
                                                                                        padding: '3px 8px',
                                                                                        borderRadius: '4px',
                                                                                        border: 'none',
                                                                                        backgroundColor: isSelected ? '#16A34A' : '#E2E8F0',
                                                                                        color: isSelected ? '#FFFFFF' : '#334155',
                                                                                        cursor: 'pointer',
                                                                                        whiteSpace: 'nowrap'
                                                                                    }}
                                                                                >
                                                                                    {isSelected ? 'Actual' : 'Elegir'}
                                                                                </button>
                                                                            </div>
                                                                        );
                                                                    })
                                                                )}
                                                            </div>
                                                        </>
                                                    )}
                                                </div>
                                            )}

                                            <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem', fontSize: '0.78rem', color: '#166534', flexWrap: 'wrap', borderTop: '1px solid #DCFCE7', paddingTop: '0.45rem' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                    <MapPin size={13} strokeWidth={1.5} style={{ color: '#15803D' }} />
                                                    <span style={{ fontWeight: '700' }}>{selectedClientDetails?.address || 'Sin dirección'}</span>
                                                    <span style={{ opacity: 0.85 }}>({selectedClientDetails?.city || 'Bogotá'})</span>
                                                </div>
                                                {selectedClientDetails?.contact_name && (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                        <User size={13} strokeWidth={1.5} style={{ color: '#15803D' }} />
                                                        <span>{selectedClientDetails?.contact_name}</span>
                                                        {selectedClientDetails?.contact_phone && (
                                                            <span style={{ opacity: 0.85 }}>• {selectedClientDetails?.contact_phone}</span>
                                                        )}
                                                    </div>
                                                )}
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                    <Globe size={13} strokeWidth={1.5} style={{ color: '#15803D' }} />
                                                    <span style={{ fontWeight: '600' }}>{selectedClientDetails?.latitude ? 'GPS Confirmado' : 'GPS Pendiente'}</span>
                                                </div>
                                            </div>
                                        </div>
                                    ) : (
                                        <>
                                            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                                <div style={{ position: 'absolute', left: '10px', color: '#94A3B8', display: 'flex', alignItems: 'center', pointerEvents: 'none' }}>
                                                    <Search size={15} />
                                                </div>
                                                <input
                                                    type="text"
                                                    placeholder="Buscar por Nombre, NIT, Dirección o Teléfono..."
                                                    value={clientSearch}
                                                    onChange={(e) => {
                                                        setClientSearch(e.target.value);
                                                        setFocusedClientIndex(0);
                                                    }}
                                                    onKeyDown={(e) => {
                                                        if (filteredClients.length === 0) return;
                                                        if (e.key === 'ArrowDown') {
                                                            e.preventDefault();
                                                            setFocusedClientIndex(prev => Math.min(prev + 1, filteredClients.length - 1));
                                                        } else if (e.key === 'ArrowUp') {
                                                            e.preventDefault();
                                                            setFocusedClientIndex(prev => Math.max(prev - 1, 0));
                                                        } else if (e.key === 'Enter' || e.key === 'Tab') {
                                                            const targetIndex = focusedClientIndex >= 0 ? focusedClientIndex : 0;
                                                            if (filteredClients[targetIndex]) {
                                                                e.preventDefault();
                                                                selectClient(filteredClients[targetIndex]);
                                                                setFocusedClientIndex(-1);
                                                            }
                                                        } else if (e.key === 'Escape') {
                                                            setClientSearch('');
                                                            setFocusedClientIndex(-1);
                                                        }
                                                    }}
                                                    style={{ width: '100%', padding: '0.55rem 0.85rem 0.55rem 2.2rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.88rem', height: '38px', outline: 'none' }}
                                                    onFocus={(e) => {
                                                        e.target.style.borderColor = '#0D7A57';
                                                        if (filteredClients.length > 0 && focusedClientIndex < 0) {
                                                            setFocusedClientIndex(0);
                                                        }
                                                    }}
                                                    onBlur={(e) => e.target.style.borderColor = '#CBD5E1'}
                                                />
                                            </div>
                                            {filteredClients.length > 0 && (
                                                <div style={{
                                                    position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20,
                                                    backgroundColor: 'white', border: '1px solid #E5E7EB', borderRadius: '12px',
                                                    boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.15)', marginTop: '0.5rem',
                                                    maxHeight: '280px', overflowY: 'auto'
                                                }}>
                                                    {filteredClients.map((c, idx) => {
                                                        const parentMatrix = c.parent_id ? matrixClientsMap.get(c.parent_id) : null;
                                                        const isFocused = idx === focusedClientIndex;
                                                        const isDirectBranch = Boolean(c.isDirectSearchedBranch && parentMatrix);

                                                        return (
                                                            <div
                                                                key={c.id}
                                                                id={`b2b-client-item-${idx}`}
                                                                onClick={() => selectClient(c)}
                                                                style={{
                                                                    padding: '0.85rem 1.15rem', 
                                                                    cursor: 'pointer', 
                                                                    borderBottom: '1px solid #E2E8F0',
                                                                    borderLeft: isFocused ? '6px solid #2563EB' : '6px solid transparent',
                                                                    display: 'flex', 
                                                                    justifyContent: 'space-between', 
                                                                    alignItems: 'center',
                                                                    backgroundColor: isFocused ? '#DBEAFE' : 'white',
                                                                    boxShadow: isFocused ? 'inset 0 0 0 1px #93C5FD' : 'none',
                                                                    transition: 'all 0.12s ease-in-out'
                                                                }}
                                                                onMouseEnter={() => setFocusedClientIndex(idx)}
                                                            >
                                                                <div>
                                                                    <div style={{ fontWeight: isFocused ? '900' : '700', color: isFocused ? '#1E3A8A' : '#1F2937', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                                        <span>{c.company_name}</span>
                                                                        {isDirectBranch && (
                                                                            <span style={{ 
                                                                                fontSize: '0.7rem', 
                                                                                backgroundColor: isFocused ? '#BFDBFE' : '#FFF7ED', 
                                                                                color: isFocused ? '#1E40AF' : '#C2410C', 
                                                                                padding: '1px 6px', 
                                                                                borderRadius: '4px', 
                                                                                fontWeight: '800',
                                                                                border: `1px solid ${isFocused ? '#93C5FD' : '#FFEDD5'}` 
                                                                            }}>
                                                                                Sucursal
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    <div style={{ fontSize: '0.8rem', fontWeight: isFocused ? '600' : 'normal', color: isFocused ? '#2563EB' : '#6B7280', marginTop: '2px' }}>
                                                                        {isDirectBranch && parentMatrix && <span style={{ color: isFocused ? '#1D4ED8' : '#64748B', fontWeight: '600' }}>Matriz: {parentMatrix.company_name} • </span>}
                                                                        NIT: {c.nit || (isDirectBranch && parentMatrix?.nit) || 'N/A'} • {c.address || 'Sin dirección registrada'}
                                                                    </div>
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </>
                                    )}


                                </div>

                            ) : (
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '1rem' }}>
                                    
                                    {/* HEADER & SEGMENTED SWITCHER: EXISTING VS NEW B2C */}
                                    <div style={{
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        flexWrap: 'wrap',
                                        gap: '0.75rem',
                                        marginBottom: '0.75rem',
                                        paddingBottom: '0.65rem',
                                        borderBottom: '1px solid #E2E8F0'
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <div style={{
                                                width: '32px',
                                                height: '32px',
                                                borderRadius: '8px',
                                                backgroundColor: '#ECFDF5',
                                                border: '1.5px solid #A7F3D0',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                color: '#059669',
                                                flexShrink: 0
                                            }}>
                                                <Home size={17} strokeWidth={2} />
                                            </div>
                                            <div>
                                                <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#059669', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                                    CANAL MINORISTA RESIDENCIAL (HOGAR)
                                                </span>
                                                <div style={{ fontSize: '0.92rem', fontWeight: '800', color: '#0F172A', lineHeight: '1.2' }}>
                                                    {b2cMode === 'search' ? 'Selección de Cliente Registrado' : 'Ficha de Cliente Hogar Nuevo'}
                                                </div>
                                            </div>
                                        </div>

                                        {/* Segmented Control Pill Switcher */}
                                        <div style={{
                                            display: 'inline-flex',
                                            padding: '3px',
                                            backgroundColor: '#F1F5F9',
                                            borderRadius: '9px',
                                            border: '1px solid #CBD5E1',
                                            gap: '2px'
                                        }}>
                                            <button
                                                type="button"
                                                onClick={() => setB2CMode('search')}
                                                style={{
                                                    padding: '0.35rem 0.85rem',
                                                    borderRadius: '7px',
                                                    border: 'none',
                                                    backgroundColor: b2cMode === 'search' ? '#FFFFFF' : 'transparent',
                                                    color: b2cMode === 'search' ? '#0F172A' : '#64748B',
                                                    fontWeight: b2cMode === 'search' ? '800' : '600',
                                                    fontSize: '0.78rem',
                                                    cursor: 'pointer',
                                                    boxShadow: b2cMode === 'search' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '5px',
                                                    transition: 'all 0.15s ease'
                                                }}
                                            >
                                                <Search size={13} strokeWidth={2} />
                                                <span>Buscar Existente</span>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setB2CMode('new')}
                                                style={{
                                                    padding: '0.35rem 0.85rem',
                                                    borderRadius: '7px',
                                                    border: 'none',
                                                    backgroundColor: b2cMode === 'new' ? '#FFFFFF' : 'transparent',
                                                    color: b2cMode === 'new' ? '#059669' : '#64748B',
                                                    fontWeight: b2cMode === 'new' ? '800' : '600',
                                                    fontSize: '0.78rem',
                                                    cursor: 'pointer',
                                                    boxShadow: b2cMode === 'new' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '5px',
                                                    transition: 'all 0.15s ease'
                                                }}
                                            >
                                                <UserPlus size={13} strokeWidth={2.2} />
                                                <span>Cliente Nuevo</span>
                                            </button>
                                        </div>
                                    </div>

                                    {b2cMode === 'search' ? (
                                        <div style={{ position: 'relative' }}>
                                            <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.35rem' }}>Buscar por Nombre, Teléfono o Dirección</label>
                                            
                                            {selectedClientB2C ? (
                                                <div style={{
                                                    padding: '1rem 1.2rem', 
                                                    backgroundColor: '#EFF6FF', 
                                                    border: '1px solid #93C5FD', 
                                                    borderRadius: '14px',
                                                    display: 'flex', 
                                                    flexDirection: 'column',
                                                    gap: '0.75rem',
                                                    boxShadow: '0 2px 8px rgba(30, 64, 175, 0.05)'
                                                }}>
                                                    {/* Top Row: Name, Badge and Close Button */}
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '0.5rem' }}>
                                                        <div style={{ flex: 1 }}>
                                                            <div style={{ fontWeight: '800', color: '#1E40AF', fontSize: '1.15rem', lineHeight: '1.2' }}>
                                                                {getSelectedB2CDetails()?.contact_name || getSelectedB2CDetails()?.company_name}
                                                            </div>
                                                            {activePricingModel && (
                                                                <div style={{
                                                                    marginTop: '0.35rem',
                                                                    padding: '0.2rem 0.55rem',
                                                                    borderRadius: '6px',
                                                                    backgroundColor: isB2CDefault ? '#FFF7ED' : '#E0F2FE',
                                                                    border: `1px solid ${isB2CDefault ? '#FED7AA' : '#BAE6FD'}`,
                                                                    color: isB2CDefault ? '#C2410C' : '#0369A1',
                                                                    fontSize: '0.75rem',
                                                                    fontWeight: 'bold',
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '4px'
                                                                }}>
                                                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Tag size={13} strokeWidth={2} /> {isB2CDefault ? 'Tarifa B2C (Por Defecto)' : `Modelo: ${activePricingModel.name}`}</span>
                                                                    {isContractExpired && <span style={{ color: '#DC2626' }}>(Contrato Expirado)</span>}
                                                                </div>
                                                            )}

                                                            {/* Escenario 228: Badge & Switch de Colaborador FruFresco */}
                                                            <div style={{ marginTop: '0.45rem', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                                <label style={{
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '6px',
                                                                    backgroundColor: isCollaboratorOrder ? '#ECFDF5' : '#F1F5F9',
                                                                    border: `1.5px solid ${isCollaboratorOrder ? '#10B981' : '#CBD5E1'}`,
                                                                    padding: '3px 10px',
                                                                    borderRadius: '20px',
                                                                    cursor: 'pointer',
                                                                    fontSize: '0.75rem',
                                                                    fontWeight: '800',
                                                                    color: isCollaboratorOrder ? '#065F46' : '#475569',
                                                                    transition: 'all 0.2s ease'
                                                                }}>
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={isCollaboratorOrder}
                                                                        onChange={(e) => {
                                                                            const val = e.target.checked;
                                                                            setIsCollaboratorOrder(val);
                                                                            if (val) {
                                                                                showToast('Beneficio de Colaborador activado (5% base + 5% efectivo adicional).', 'success');
                                                                            } else {
                                                                                showToast('Beneficio de Colaborador desactivado.', 'info');
                                                                            }
                                                                        }}
                                                                        style={{ accentColor: '#059669', cursor: 'pointer' }}
                                                                    />
                                                                    <span>{isCollaboratorOrder ? 'Colaborador FruFresco (Beneficio 5% Activo)' : '¿Es Colaborador FruFresco?'}</span>
                                                                </label>
                                                                {isCollaboratorOrder && selectedCollaboratorInfo && (
                                                                    <span style={{ fontSize: '0.7rem', color: '#047857', fontWeight: '700' }}>
                                                                        • {selectedCollaboratorInfo.role || 'Personal Planta'} (Doc: {selectedCollaboratorInfo.document_id})
                                                                    </span>
                                                                )}
                                                            </div>
                                                        </div>
                                                        <button
                                                            onClick={() => { setSelectedClientB2C(''); setGuestInfo({ name: '', phone: '', address: '', city: 'Bogotá', email: '', nit: '', saveToDirectory: true }); }}
                                                            style={{ 
                                                                background: '#DBEAFE', 
                                                                border: 'none', 
                                                                color: '#1D4ED8', 
                                                                width: '26px', 
                                                                height: '26px', 
                                                                borderRadius: '50%', 
                                                                display: 'flex', 
                                                                alignItems: 'center', 
                                                                justifyContent: 'center', 
                                                                cursor: 'pointer',
                                                                fontSize: '0.85rem',
                                                                fontWeight: '800',
                                                                flexShrink: 0
                                                            }}
                                                            title="Cambiar Cliente"
                                                        >
                                                            <X size={14} />
                                                        </button>
                                                    </div>

                                                    {/* Data Grid with Perfect Y-Axis Alignment */}
                                                    <div style={{ 
                                                        display: 'grid', 
                                                        gridTemplateColumns: '1fr 1fr', 
                                                        gap: '0.6rem 1rem', 
                                                        paddingTop: '0.65rem', 
                                                        borderTop: '1px solid #BFDBFE',
                                                        fontSize: '0.82rem' 
                                                    }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#1E3A8A' }}>
                                                            <div style={{ fontWeight: '700', color: '#1E40AF', display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                                                                <Phone size={13} strokeWidth={1.5} /> Tel:
                                                            </div>
                                                            <div style={{ fontWeight: '600', color: '#1E3A8A' }}>
                                                                {getSelectedB2CDetails()?.contact_phone || 'N/A'}
                                                            </div>
                                                        </div>

                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#1E3A8A' }}>
                                                            <div style={{ fontWeight: '700', color: '#1E40AF', display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                                                                <FileText size={13} strokeWidth={1.5} /> CC/NIT:
                                                            </div>
                                                            <div style={{ fontWeight: '600', color: '#1E3A8A' }}>
                                                                {getSelectedB2CDetails()?.nit || 'N/A'}
                                                            </div>
                                                        </div>

                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#1E3A8A', gridColumn: '1 / -1' }}>
                                                            <div style={{ fontWeight: '700', color: '#1E40AF', display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                                                                <Mail size={13} strokeWidth={1.5} /> Email:
                                                            </div>
                                                            <div style={{ fontWeight: '600', color: '#1E3A8A', wordBreak: 'break-all' }}>
                                                                {getSelectedB2CDetails()?.email || 'N/A'}
                                                            </div>
                                                        </div>

                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#1E3A8A', gridColumn: '1 / -1', flexWrap: 'wrap' }}>
                                                            <div style={{ fontWeight: '700', color: '#1E40AF', display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                                                                <MapPin size={13} strokeWidth={1.5} /> Dir:
                                                            </div>
                                                            <div style={{ fontWeight: '600', color: '#1E3A8A' }}>
                                                                {getSelectedB2CDetails()?.address || 'Sin dirección'}
                                                                <span style={{ fontWeight: '400', opacity: 0.8, marginLeft: '4px' }}>({getSelectedB2CDetails()?.city || 'Bogotá'})</span>
                                                            </div>
                                                        </div>

                                                        <div style={{ gridColumn: '1 / -1', marginTop: '2px' }}>
                                                            {(getSelectedB2CDetails()?.latitude && getSelectedB2CDetails()?.longitude) ? (
                                                                <div style={{ color: '#15803D', fontWeight: '700', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#DCFCE7', padding: '0.25rem 0.6rem', borderRadius: '6px', border: '1px solid #BBF7D0' }}>
                                                                    <CheckCircle2 size={13} strokeWidth={2} color="#16A34A" /> Georeferenciado ({getSelectedB2CDetails()?.latitude?.toFixed(4)}, {getSelectedB2CDetails()?.longitude?.toFixed(4)})
                                                                </div>
                                                            ) : (
                                                                <div style={{ color: '#B91C1C', fontWeight: '700', fontSize: '0.78rem', display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#FEE2E2', padding: '0.25rem 0.6rem', borderRadius: '6px', border: '1px solid #FCA5A5' }}>
                                                                    <AlertTriangle size={13} strokeWidth={2} color="#EF4444" /> Sin Georeferenciación
                                                                </div>
                                                            )}
                                                        </div>

                                                        {/* Botón Repetir Último Pedido del Cliente Hogar */}
                                                        <div style={{ gridColumn: '1 / -1', marginTop: '0.75rem', paddingTop: '0.75rem', borderTop: '1px solid #BFDBFE' }}>
                                                            <button
                                                                type="button"
                                                                onClick={handleLoadLastOrderForB2C}
                                                                disabled={loadingLastOrderB2C}
                                                                style={{
                                                                    width: '100%',
                                                                    padding: '0.65rem 1rem',
                                                                    backgroundColor: loadingLastOrderB2C ? '#F3F4F6' : '#ECFDF5',
                                                                    border: '1.5px solid #A7F3D0',
                                                                    borderRadius: '10px',
                                                                    color: loadingLastOrderB2C ? '#9CA3AF' : '#047857',
                                                                    fontWeight: '800',
                                                                    fontSize: '0.84rem',
                                                                    cursor: loadingLastOrderB2C ? 'not-allowed' : 'pointer',
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    justifyContent: 'center',
                                                                    gap: '8px',
                                                                    boxShadow: '0 2px 6px rgba(16, 185, 129, 0.12)',
                                                                    transition: 'all 0.2s ease'
                                                                }}
                                                            >
                                                                {loadingLastOrderB2C ? (
                                                                    <>
                                                                        <Loader2 size={16} className="animate-spin" /> Buscando pedido anterior...
                                                                    </>
                                                                ) : (
                                                                    <>
                                                                        <RotateCcw size={16} /> Repetir Último Pedido de este Cliente
                                                                    </>
                                                                )}
                                                            </button>
                                                        </div>
                                                    </div>
                                                </div>
                                                ) : (
                                                    <>
                                                        <div style={{ display: 'flex', gap: '8px' }}>
                                                            <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
                                                                <Search size={15} style={{ position: 'absolute', left: '12px', color: '#94A3B8', pointerEvents: 'none' }} />
                                                                <input
                                                                    type="text"
                                                                    placeholder="Buscar por Nombre, Teléfono o Dirección..."
                                                                    value={clientSearchB2C}
                                                                    onChange={(e) => {
                                                                        setClientSearchB2C(e.target.value);
                                                                        setFocusedClientIndexB2C(0);
                                                                    }}
                                                                    onFocus={(e) => {
                                                                        e.target.style.borderColor = '#0D7A57';
                                                                        e.target.style.boxShadow = '0 0 0 3px rgba(13, 122, 87, 0.1)';
                                                                        if (filteredClientsB2C.length > 0 && focusedClientIndexB2C < 0) {
                                                                            setFocusedClientIndexB2C(0);
                                                                        }
                                                                    }}
                                                                    onBlur={(e) => { e.target.style.borderColor = '#CBD5E1'; e.target.style.boxShadow = 'none'; }}
                                                                    onKeyDown={(e) => {
                                                                        if (filteredClientsB2C.length === 0) return;
                                                                        if (e.key === 'ArrowDown') {
                                                                            e.preventDefault();
                                                                            setFocusedClientIndexB2C(prev => Math.min(prev + 1, filteredClientsB2C.length - 1));
                                                                        } else if (e.key === 'ArrowUp') {
                                                                            e.preventDefault();
                                                                            setFocusedClientIndexB2C(prev => Math.max(prev - 1, 0));
                                                                        } else if (e.key === 'Enter' || e.key === 'Tab') {
                                                                            const targetIndex = focusedClientIndexB2C >= 0 ? focusedClientIndexB2C : 0;
                                                                            if (filteredClientsB2C[targetIndex]) {
                                                                                e.preventDefault();
                                                                                selectClientB2C(filteredClientsB2C[targetIndex]);
                                                                                setFocusedClientIndexB2C(-1);
                                                                            }
                                                                        } else if (e.key === 'Escape') {
                                                                            setClientSearchB2C('');
                                                                            setFocusedClientIndexB2C(-1);
                                                                        }
                                                                    }}
                                                                    style={{ width: '100%', padding: '0.58rem 0.85rem 0.58rem 2.35rem', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '0.88rem', fontWeight: '600', color: '#0F172A', outline: 'none', transition: 'all 0.15s ease', backgroundColor: '#FFFFFF', height: '40px' }}
                                                                />
                                                            </div>
                                                            <button 
                                                                onClick={loadData}
                                                                style={{ 
                                                                    padding: '0 1rem', 
                                                                    backgroundColor: '#FFFFFF', 
                                                                    border: '1.5px solid #CBD5E1', 
                                                                    borderRadius: '10px', 
                                                                    cursor: 'pointer',
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    justifyContent: 'center',
                                                                    color: THEME.colors.primary,
                                                                    height: '40px',
                                                                    boxShadow: '0 1px 2px rgba(0,0,0,0.03)'
                                                                }}
                                                                title="Actualizar Lista de Clientes"
                                                            >
                                                                <RefreshCw size={15} strokeWidth={1.8} />
                                                            </button>
                                                        </div>
                                                        {filteredClientsB2C.length > 0 && (
                                                            <div style={{
                                                                position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 20,
                                                                backgroundColor: 'white', border: '1px solid #E5E7EB', borderRadius: '12px',
                                                                boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.1)', marginTop: '0.5rem', overflow: 'hidden', maxHeight: '220px', overflowY: 'auto'
                                                            }}>
                                                                {filteredClientsB2C.map((c, idx) => (
                                                                    <div
                                                                        key={c.id}
                                                                        id={`b2c-client-item-${idx}`}
                                                                        onClick={() => {
                                                                            selectClientB2C(c);
                                                                            setFocusedClientIndexB2C(-1);
                                                                        }}
                                                                        style={{
                                                                            padding: '0.85rem 1.15rem', 
                                                                            cursor: 'pointer', 
                                                                            borderBottom: '1px solid #E2E8F0',
                                                                            borderLeft: idx === focusedClientIndexB2C ? '6px solid #2563EB' : '6px solid transparent',
                                                                            display: 'flex', 
                                                                            justifyContent: 'space-between', 
                                                                            alignItems: 'center',
                                                                            backgroundColor: idx === focusedClientIndexB2C ? '#DBEAFE' : 'white',
                                                                            boxShadow: idx === focusedClientIndexB2C ? 'inset 0 0 0 1px #93C5FD' : 'none',
                                                                            transition: 'all 0.12s ease-in-out'
                                                                        }}
                                                                        onMouseEnter={() => setFocusedClientIndexB2C(idx)}
                                                                    >
                                                                        <div>
                                                                            <div style={{ fontWeight: idx === focusedClientIndexB2C ? '900' : '700', color: idx === focusedClientIndexB2C ? '#1E3A8A' : '#1F2937' }}>
                                                                                {c.contact_name || c.company_name}
                                                                            </div>
                                                                            <div style={{ fontSize: '0.8rem', fontWeight: idx === focusedClientIndexB2C ? '600' : 'normal', color: idx === focusedClientIndexB2C ? '#2563EB' : '#6B7280' }}>
                                                                                {c.contact_phone} • {c.address}
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </>
                                                )}
                                        </div>
                                    ) : (
                                        <div style={{
                                            backgroundColor: '#FFFFFF',
                                            border: '1.5px solid #E2E8F0',
                                            borderRadius: '14px',
                                            padding: '1.25rem 1.35rem',
                                            boxShadow: '0 2px 8px rgba(0,0,0,0.03)',
                                            display: 'grid',
                                            gridTemplateColumns: 'repeat(2, 1fr)',
                                            gap: '1rem'
                                        }}>
                                            {/* Nombre del Cliente */}
                                            <div style={{ gridColumn: '1 / -1' }}>
                                                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.35rem' }}>
                                                    <User size={13} strokeWidth={2.2} color="#0D7A57" />
                                                    <span>Nombre del Cliente</span>
                                                    <span style={{ color: '#DC2626' }}>*</span>
                                                </label>
                                                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                                    <User size={15} style={{ position: 'absolute', left: '12px', color: '#94A3B8', pointerEvents: 'none' }} />
                                                    <input
                                                        type="text"
                                                        placeholder="Ej: Martha Carrasco"
                                                        value={guestInfo.name}
                                                        onChange={e => setGuestInfo({ ...guestInfo, name: e.target.value })}
                                                        style={{ width: '100%', padding: '0.58rem 0.85rem 0.58rem 2.35rem', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '0.88rem', fontWeight: '600', color: '#0F172A', outline: 'none', transition: 'all 0.15s ease', backgroundColor: '#FFFFFF', height: '40px' }}
                                                        onFocus={(e) => { e.target.style.borderColor = '#0D7A57'; e.target.style.boxShadow = '0 0 0 3px rgba(13, 122, 87, 0.1)'; }}
                                                        onBlur={(e) => { e.target.style.borderColor = '#CBD5E1'; e.target.style.boxShadow = 'none'; }}
                                                    />
                                                </div>
                                            </div>
                                            
                                            {/* Cédula / NIT */}
                                            <div>
                                                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.35rem' }}>
                                                    <FileText size={13} strokeWidth={2.2} color="#0D7A57" />
                                                    <span>Cédula / NIT</span>
                                                </label>
                                                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                                    <FileText size={15} style={{ position: 'absolute', left: '12px', color: '#94A3B8', pointerEvents: 'none' }} />
                                                    <input
                                                        type="text"
                                                        placeholder="Ej: 123456789"
                                                        value={guestInfo.nit}
                                                        onChange={e => setGuestInfo({ ...guestInfo, nit: e.target.value })}
                                                        style={{ width: '100%', padding: '0.58rem 0.85rem 0.58rem 2.35rem', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '0.88rem', fontWeight: '600', color: '#0F172A', outline: 'none', transition: 'all 0.15s ease', backgroundColor: '#FFFFFF', height: '40px' }}
                                                        onFocus={(e) => { e.target.style.borderColor = '#0D7A57'; e.target.style.boxShadow = '0 0 0 3px rgba(13, 122, 87, 0.1)'; }}
                                                        onBlur={(e) => { e.target.style.borderColor = '#CBD5E1'; e.target.style.boxShadow = 'none'; }}
                                                    />
                                                </div>
                                            </div>

                                            {/* Teléfono */}
                                            <div>
                                                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.35rem' }}>
                                                    <Phone size={13} strokeWidth={2.2} color="#0D7A57" />
                                                    <span>Teléfono / WhatsApp</span>
                                                    <span style={{ color: '#DC2626' }}>*</span>
                                                </label>
                                                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                                    <Phone size={15} style={{ position: 'absolute', left: '12px', color: '#94A3B8', pointerEvents: 'none' }} />
                                                    <input
                                                        type="text"
                                                        placeholder="Ej: 313 413 0814"
                                                        value={guestInfo.phone}
                                                        onChange={e => setGuestInfo({ ...guestInfo, phone: e.target.value })}
                                                        style={{ width: '100%', padding: '0.58rem 0.85rem 0.58rem 2.35rem', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '0.88rem', fontWeight: '600', color: '#0F172A', outline: 'none', transition: 'all 0.15s ease', backgroundColor: '#FFFFFF', height: '40px' }}
                                                        onFocus={(e) => { e.target.style.borderColor = '#0D7A57'; e.target.style.boxShadow = '0 0 0 3px rgba(13, 122, 87, 0.1)'; }}
                                                        onBlur={(e) => { e.target.style.borderColor = '#CBD5E1'; e.target.style.boxShadow = 'none'; }}
                                                    />
                                                </div>
                                            </div>

                                            {/* Correo Electrónico */}
                                            <div>
                                                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.35rem' }}>
                                                    <Mail size={13} strokeWidth={2.2} color="#0D7A57" />
                                                    <span>Correo Electrónico</span>
                                                </label>
                                                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                                    <Mail size={15} style={{ position: 'absolute', left: '12px', color: '#94A3B8', pointerEvents: 'none' }} />
                                                    <input
                                                        type="email"
                                                        placeholder="ejemplo@email.com"
                                                        value={guestInfo.email}
                                                        onChange={e => setGuestInfo({ ...guestInfo, email: e.target.value })}
                                                        style={{ width: '100%', padding: '0.58rem 0.85rem 0.58rem 2.35rem', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '0.88rem', fontWeight: '600', color: '#0F172A', outline: 'none', transition: 'all 0.15s ease', backgroundColor: '#FFFFFF', height: '40px' }}
                                                        onFocus={(e) => { e.target.style.borderColor = '#0D7A57'; e.target.style.boxShadow = '0 0 0 3px rgba(13, 122, 87, 0.1)'; }}
                                                        onBlur={(e) => { e.target.style.borderColor = '#CBD5E1'; e.target.style.boxShadow = 'none'; }}
                                                    />
                                                </div>
                                            </div>

                                            {/* Ciudad */}
                                            <div>
                                                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.35rem' }}>
                                                    <Building2 size={13} strokeWidth={2.2} color="#0D7A57" />
                                                    <span>Ciudad</span>
                                                </label>
                                                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                                    <Building2 size={15} style={{ position: 'absolute', left: '12px', color: '#94A3B8', pointerEvents: 'none' }} />
                                                    <select
                                                        value={guestInfo.city} 
                                                        onChange={e => setGuestInfo({ ...guestInfo, city: e.target.value })}
                                                        style={{ width: '100%', padding: '0.58rem 0.85rem 0.58rem 2.35rem', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '0.88rem', fontWeight: '600', color: '#0F172A', outline: 'none', transition: 'all 0.15s ease', backgroundColor: '#FFFFFF', height: '40px', cursor: 'pointer' }}
                                                        onFocus={(e) => { e.target.style.borderColor = '#0D7A57'; e.target.style.boxShadow = '0 0 0 3px rgba(13, 122, 87, 0.1)'; }}
                                                        onBlur={(e) => { e.target.style.borderColor = '#CBD5E1'; e.target.style.boxShadow = 'none'; }}
                                                    >
                                                        <option value="Bogotá">Bogotá</option>
                                                        <option value="Medellín">Medellín</option>
                                                        <option value="Cali">Cali</option>
                                                        <option value="Barranquilla">Barranquilla</option>
                                                        <option value="Chía">Chía</option>
                                                        <option value="Cajicá">Cajicá</option>
                                                        <option value="Soacha">Soacha</option>
                                                    </select>
                                                </div>
                                            </div>

                                            {/* Dirección de Entrega */}
                                            <div style={{ gridColumn: '1 / -1' }}>
                                                <label style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.35rem' }}>
                                                    <MapPin size={13} strokeWidth={2.2} color="#0D7A57" />
                                                    <span>Dirección Física de Entrega</span>
                                                    <span style={{ color: '#DC2626' }}>*</span>
                                                </label>
                                                <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                                                    <div style={{ position: 'relative', flex: 1, minWidth: '260px', display: 'flex', alignItems: 'center' }}>
                                                        <MapPin size={15} style={{ position: 'absolute', left: '12px', color: '#94A3B8', pointerEvents: 'none' }} />
                                                        <input
                                                            type="text"
                                                            placeholder="Ej: Carrera 90A #8-10 Interior 5 Apto 1020"
                                                            value={guestInfo.address}
                                                            onChange={e => setGuestInfo({ ...guestInfo, address: e.target.value })}
                                                            style={{ width: '100%', padding: '0.58rem 0.85rem 0.58rem 2.35rem', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '0.88rem', fontWeight: '600', color: '#0F172A', outline: 'none', transition: 'all 0.15s ease', backgroundColor: '#FFFFFF', height: '40px' }}
                                                            onFocus={(e) => { e.target.style.borderColor = '#0D7A57'; e.target.style.boxShadow = '0 0 0 3px rgba(13, 122, 87, 0.1)'; }}
                                                            onBlur={(e) => { e.target.style.borderColor = '#CBD5E1'; e.target.style.boxShadow = 'none'; }}
                                                        />
                                                    </div>
                                                    <button
                                                        onClick={() => handleGeocode()}
                                                        disabled={isGettingLocation}
                                                        type="button"
                                                        style={{
                                                            backgroundColor: '#0F172A',
                                                            color: '#FFFFFF',
                                                            border: 'none',
                                                            borderRadius: '10px',
                                                            padding: '0 1.15rem',
                                                            height: '40px',
                                                            cursor: isGettingLocation ? 'not-allowed' : 'pointer',
                                                            fontWeight: '800',
                                                            fontSize: '0.80rem',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: '6px',
                                                            boxShadow: '0 2px 4px rgba(15, 23, 42, 0.15)',
                                                            transition: 'all 0.15s ease'
                                                        }}
                                                        onMouseOver={(e) => { if (!isGettingLocation) e.currentTarget.style.backgroundColor = '#1E293B'; }}
                                                        onMouseOut={(e) => { if (!isGettingLocation) e.currentTarget.style.backgroundColor = '#0F172A'; }}
                                                    >
                                                        {isGettingLocation ? <Loader2 size={15} className="animate-spin" /> : <MapPin size={15} strokeWidth={2.2} />}
                                                        <span>{isGettingLocation ? 'Validando...' : 'Validar GPS'}</span>
                                                    </button>
                                                    <button
                                                        onClick={handleOpenMap}
                                                        type="button"
                                                        style={{
                                                            backgroundColor: '#F8FAFC',
                                                            color: '#0D7A57',
                                                            border: '1.5px solid #A7F3D0',
                                                            borderRadius: '10px',
                                                            padding: '0 1.15rem',
                                                            height: '40px',
                                                            cursor: 'pointer',
                                                            fontWeight: '800',
                                                            fontSize: '0.80rem',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: '6px',
                                                            boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                                                            transition: 'all 0.15s ease'
                                                        }}
                                                        onMouseOver={(e) => { e.currentTarget.style.backgroundColor = '#ECFDF5'; }}
                                                        onMouseOut={(e) => { e.currentTarget.style.backgroundColor = '#F8FAFC'; }}
                                                    >
                                                        <MapIcon size={15} strokeWidth={2} />
                                                        <span>Ver en Mapa</span>
                                                    </button>
                                                </div>

                                                {latitude && longitude && (
                                                    <div style={{ 
                                                        display: 'flex', alignItems: 'center', justifyContent: 'space-between', 
                                                        padding: '0.65rem 1rem', backgroundColor: (outOfZone && !hasCoverageOverride) ? '#FEF2F2' : (outOfZone && hasCoverageOverride) ? '#FFFBEB' : '#F0FDF4', 
                                                        border: (outOfZone && !hasCoverageOverride) ? '1.5px solid #FECACA' : (outOfZone && hasCoverageOverride) ? '1.5px solid #FDE68A' : '1.5px solid #BBF7D0', 
                                                        borderRadius: '10px', marginTop: '10px',
                                                        boxShadow: '0 1px 3px rgba(0,0,0,0.03)'
                                                    }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                            {(outOfZone && !hasCoverageOverride) ? (
                                                                <>
                                                                    <X size={17} color="#DC2626" />
                                                                    <span style={{ fontSize: '0.80rem', color: '#DC2626', fontWeight: '700' }}>
                                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#EF4444' }}><AlertTriangle size={14} strokeWidth={1.8} /> Fuera de Cobertura ({latitude.toFixed(5)}, {longitude.toFixed(5)})</span>
                                                                    </span>
                                                                </>
                                                            ) : (outOfZone && hasCoverageOverride) ? (
                                                                <>
                                                                    <CheckCircle2 size={17} color="#D97706" />
                                                                    <span style={{ fontSize: '0.80rem', color: '#D97706', fontWeight: '700' }}>
                                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#D97706' }}><Sparkles size={14} strokeWidth={1.8} /> Excepción Autorizada: {coverageOverrideReason || 'Sin motivo'} ({latitude.toFixed(5)}, {longitude.toFixed(5)})</span>
                                                                    </span>
                                                                </>
                                                            ) : (
                                                                <>
                                                                    <CheckCircle2 size={17} color="#166534" />
                                                                    <span style={{ fontSize: '0.80rem', color: '#166534', fontWeight: '700' }}>
                                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#16A34A' }}><CheckCircle2 size={14} strokeWidth={2} /> Ubicación Confirmada ({latitude.toFixed(5)}, {longitude.toFixed(5)})</span>
                                                                    </span>
                                                                </>
                                                            )}
                                                        </div>
                                                        <button
                                                            onClick={handleOpenMap}
                                                            type="button"
                                                            style={{ background: 'none', border: 'none', color: (outOfZone && !hasCoverageOverride) ? '#DC2626' : (outOfZone && hasCoverageOverride) ? '#D97706' : '#166534', fontWeight: '800', cursor: 'pointer', textDecoration: 'underline', fontSize: '0.75rem' }}
                                                        >
                                                            Ajustar Pin
                                                        </button>
                                                    </div>
                                                )}
                                            </div>

                                            {/* Footer: Guardar en Directorio */}
                                            <div style={{
                                                gridColumn: '1 / -1',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                padding: '0.65rem 1rem',
                                                backgroundColor: '#F8FAFC',
                                                borderRadius: '10px',
                                                border: '1px solid #E2E8F0',
                                                marginTop: '0.25rem',
                                                flexWrap: 'wrap',
                                                gap: '8px'
                                            }}>
                                                <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', userSelect: 'none' }}>
                                                    <input
                                                        type="checkbox"
                                                        checked={guestInfo.saveToDirectory}
                                                        onChange={e => setGuestInfo({ ...guestInfo, saveToDirectory: e.target.checked })}
                                                        style={{ width: '16px', height: '16px', accentColor: '#0D7A57', cursor: 'pointer' }}
                                                    />
                                                    <span style={{ fontSize: '0.80rem', fontWeight: '700', color: '#334155' }}>
                                                        Registrar automáticamente en el directorio de clientes Hogar al confirmar pedido
                                                    </span>
                                                </label>
                                                <span style={{ fontSize: '0.72rem', color: '#059669', fontWeight: '800', backgroundColor: '#ECFDF5', padding: '2px 8px', borderRadius: '5px', border: '1px solid #A7F3D0' }}>
                                                    Tarifa minorista Clientes Hogar activa
                                                </span>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>


                        {/* PDF UPLOAD FOR SPECIFIC B2B CLIENTS */}
                        {clientType === 'B2B' && selectedClient && getSelectedClientDetails() && (
                            ['San Bartolomé', 'Hotel Estelar'].some(keyword => getSelectedClientDetails()?.company_name?.includes(keyword))
                        ) && originSource !== 'file_upload' && (
                            <div style={{ 
                                marginBottom: '2rem', 
                                padding: '1.5rem', 
                                border: '2px dashed #8B5CF6', 
                                borderRadius: '12px', 
                                backgroundColor: '#F5F3FF',
                                display: 'flex', 
                                alignItems: 'center', 
                                gap: '1rem'
                            }}>
                                <div style={{ color: THEME.colors.textSecondary }}><FileText size={36} strokeWidth={1.5} /></div>
                                <div style={{ flex: 1 }}>
                                    <h3 style={{ fontSize: '1rem', fontWeight: '800', color: '#5B21B6', marginBottom: '0.2rem' }}>
                                        Carga Rápida de Orden de Compra (PDF)
                                    </h3>
                                    <p style={{ fontSize: '0.8rem', color: '#6D28D9' }}>
                                        Este cliente tiene un formato de orden automatizado. Sube el PDF aquí para leer los productos.
                                    </p>
                                </div>
                                <button 
                                    style={{ 
                                        padding: '0.6rem 1rem', 
                                        backgroundColor: '#7C3AED', 
                                        color: 'white', 
                                        border: 'none', 
                                        borderRadius: '8px', 
                                        fontWeight: '700', 
                                        cursor: 'pointer' 
                                    }}
                                    onClick={() => showToast('¡Funcionalidad lista para implementar con el PDF de ejemplo!')}
                                >
                                    Subir PDF
                                </button>
                            </div>
                        )}

                        {/* --- MESA DE TRABAJO (STAGING AREA) --- */}
                        {(originSource === 'file_upload' || originSource === 'whatsapp') && (
                            <div style={{ marginBottom: '2.5rem' }}>
                                {!isStaging ? (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                        {/* Selector de Canal / Pestañas de Ingesta */}
                                        <div style={{ display: 'flex', justifyContent: 'center' }}>
                                            <div style={{ display: 'inline-flex', padding: '4px', backgroundColor: '#E2E8F0', borderRadius: '12px', gap: '4px' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => { setAiInputTab('file'); setOriginSource('file_upload'); }}
                                                    style={{
                                                        padding: '0.45rem 1rem',
                                                        borderRadius: '8px',
                                                        border: 'none',
                                                        backgroundColor: aiInputTab === 'file' ? '#FFFFFF' : 'transparent',
                                                        color: aiInputTab === 'file' ? '#1E293B' : '#64748B',
                                                        fontWeight: '800',
                                                        fontSize: '0.8rem',
                                                        cursor: 'pointer',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: '6px',
                                                        boxShadow: aiInputTab === 'file' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                                        transition: 'all 0.15s'
                                                    }}
                                                >
                                                    <UploadCloud size={15} strokeWidth={2} />
                                                    <span>Subir Archivo (PDF / Excel / Foto)</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => { setAiInputTab('text'); setOriginSource('whatsapp'); }}
                                                    style={{
                                                        padding: '0.45rem 1rem',
                                                        borderRadius: '8px',
                                                        border: 'none',
                                                        backgroundColor: aiInputTab === 'text' ? '#16A34A' : 'transparent',
                                                        color: aiInputTab === 'text' ? '#FFFFFF' : '#64748B',
                                                        fontWeight: '800',
                                                        fontSize: '0.8rem',
                                                        cursor: 'pointer',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: '6px',
                                                        boxShadow: aiInputTab === 'text' ? '0 2px 4px rgba(22,163,74,0.25)' : 'none',
                                                        transition: 'all 0.15s'
                                                    }}
                                                >
                                                    <MessageSquare size={15} strokeWidth={2} />
                                                    <span>Pegar Texto / WhatsApp</span>
                                                </button>
                                            </div>
                                        </div>

                                        {/* MODO ARCHIVO: DROPZONE */}
                                        {aiInputTab === 'file' && (
                                            <div 
                                                style={{ 
                                                    padding: '3rem', 
                                                    border: parsingFile ? '3px solid #3B82F6' : '2px dashed #CBD5E1', 
                                                    borderRadius: '24px', 
                                                    backgroundColor: parsingFile ? '#EFF6FF' : '#F8FAFC',
                                                    textAlign: 'center',
                                                    cursor: 'pointer',
                                                    transition: 'all 0.3s ease',
                                                    position: 'relative',
                                                    overflow: 'hidden'
                                                }}
                                                onClick={() => (document.getElementById('fileInput') as HTMLInputElement)?.click()}
                                                onDragOver={(e) => { e.preventDefault(); e.currentTarget.style.borderColor = '#3B82F6'; e.currentTarget.style.backgroundColor = '#EFF6FF'; }}
                                                onDragLeave={(e) => { e.preventDefault(); e.currentTarget.style.borderColor = '#CBD5E1'; e.currentTarget.style.backgroundColor = '#F8FAFC'; }}
                                                onDrop={(e) => { 
                                                    e.preventDefault(); 
                                                    const file = e.dataTransfer.files[0];
                                                    if (file) parseOrderWithAI(file);
                                                }}
                                            >
                                                <input 
                                                    id="fileInput"
                                                    type="file" 
                                                    accept=".pdf,.xlsx,.xls,.csv,application/pdf,image/*"
                                                    style={{ display: 'none' }} 
                                                    onChange={(e) => {
                                                        const file = e.target.files?.[0];
                                                        if (file) {
                                                            parseOrderWithAI(file);
                                                            e.target.value = '';
                                                        }
                                                    }}
                                                />
                                                {parsingFile ? (
                                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2rem 0' }}>
                                                        <Loader2 size={56} color="#3B82F6" style={{ animation: 'spin 1s linear infinite', marginBottom: '0.75rem' }} />
                                                        <h3 style={{ fontSize: '1.3rem', fontWeight: '900', color: '#1E40AF', marginBottom: '0.5rem' }}>Procesando Documento...</h3>
                                                        <p style={{ color: '#64748B', fontSize: '0.95rem' }}>La IA está extrayendo productos y validando el cliente.</p>
                                                        <style>{`
                                                            @keyframes spin {
                                                                0% { transform: rotate(0deg); }
                                                                100% { transform: rotate(360deg); }
                                                            }
                                                        `}</style>
                                                    </div>
                                                ) : (
                                                    <>
                                                        <div style={{ color: THEME.colors.textSecondary, marginBottom: '1rem' }}><UploadCloud size={48} strokeWidth={1.5} /></div>
                                                        <h3 style={{ fontSize: '1.4rem', fontWeight: '900', color: '#1E293B', marginBottom: '0.5rem' }}>
                                                            Mesa de Trabajo Inteligente {clientType === 'B2C' ? '(Clientes Hogar)' : '(Institucional)'}
                                                        </h3>
                                                        <p style={{ color: '#64748B', fontSize: '0.95rem', maxWidth: '480px', margin: '0 auto' }}>
                                                            {clientType === 'B2C'
                                                                ? 'Arrastra una Lista de Mercado, PDF, Excel, Imagen o Foto aquí. La IA extraerá los productos y asociará el cliente automáticamente.'
                                                                : 'Arrastra una Orden de Compra (PDF), Excel o Foto aquí. El sistema la tabulará automáticamente para tu revisión.'}
                                                        </p>
                                                    </>
                                                )}
                                            </div>
                                        )}

                                        {/* MODO TEXTO: PEGAR MENSAJE WHATSAPP / CHAT */}
                                        {aiInputTab === 'text' && (
                                            <div style={{
                                                padding: '1.25rem 1.5rem',
                                                border: parsingFile ? '3px solid #16A34A' : '2px solid #BBF7D0',
                                                borderRadius: '24px',
                                                backgroundColor: parsingFile ? '#F0FDF4' : '#F8FAFC',
                                                display: 'flex',
                                                flexDirection: 'column',
                                                gap: '1rem',
                                                boxShadow: '0 4px 12px rgba(0,0,0,0.03)'
                                            }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                        <div style={{ width: '36px', height: '36px', borderRadius: '10px', backgroundColor: '#DCFCE7', color: '#16A34A', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                            <MessageSquare size={20} strokeWidth={2} />
                                                        </div>
                                                        <div>
                                                            <h3 style={{ fontSize: '0.95rem', fontWeight: '900', color: '#0F172A', margin: 0 }}>
                                                                Ingesta de Pedido desde WhatsApp / Chat
                                                            </h3>
                                                            <p style={{ fontSize: '0.8rem', color: '#64748B', margin: 0 }}>
                                                                Pega el texto del pedido. La IA identificará la sucursal, productos, cantidades (ej. 70Kg, 1 libra, 500 gr, 1 kL), notas y horarios.
                                                            </p>
                                                        </div>
                                                    </div>
                                                    <div style={{ display: 'flex', gap: '6px' }}>
                                                        <button
                                                            type="button"
                                                            onClick={async () => {
                                                                try {
                                                                    const text = await navigator.clipboard.readText();
                                                                    if (text) {
                                                                        setWhatsappInputText(text);
                                                                        showToast('Texto pegado desde el portapapeles', 'success');
                                                                    }
                                                                } catch (_) {
                                                                    showToast('No fue posible acceder al portapapeles automáticamente. Pega el texto manualmente con Ctrl+V.', 'info');
                                                                }
                                                            }}
                                                            style={{
                                                                padding: '6px 12px',
                                                                borderRadius: '8px',
                                                                border: '1px solid #CBD5E1',
                                                                backgroundColor: 'white',
                                                                color: '#334155',
                                                                fontSize: '0.78rem',
                                                                fontWeight: '700',
                                                                cursor: 'pointer',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                gap: '5px'
                                                            }}
                                                        >
                                                            <span>Pegar Portapapeles</span>
                                                        </button>
                                                        {whatsappInputText && (
                                                            <button
                                                                type="button"
                                                                onClick={() => setWhatsappInputText('')}
                                                                style={{
                                                                    padding: '6px 10px',
                                                                    borderRadius: '8px',
                                                                    border: '1px solid #E2E8F0',
                                                                    backgroundColor: 'white',
                                                                    color: '#EF4444',
                                                                    fontSize: '0.78rem',
                                                                    fontWeight: '700',
                                                                    cursor: 'pointer'
                                                                }}
                                                            >
                                                                Limpiar
                                                            </button>
                                                        )}
                                                    </div>
                                                </div>

                                                <textarea
                                                    value={whatsappInputText}
                                                    onChange={(e) => setWhatsappInputText(e.target.value)}
                                                    placeholder={'Pega el mensaje aquí...\n\nEjemplo:\nPedido Tesoro Zona G para el día 29 septiembre 2026\nImportante: a partir de 12 pm. se recibe y que llegue temprano por favor.\n\nLimón Tahití 5 kg\nPimentón rojo 2 kg\nZanahoria 1 kg\nPerejil 500 gr\nUchuvas 1 libra\nAguacates papelillo 2 unidades (listos para tajar)\nChampiñón entero blanco : bandeja 1 kL'}
                                                    rows={8}
                                                    style={{
                                                        width: '100%',
                                                        padding: '1rem',
                                                        borderRadius: '14px',
                                                        border: '1.5px solid #CBD5E1',
                                                        fontSize: '0.88rem',
                                                        lineHeight: '1.5',
                                                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace',
                                                        color: '#0F172A',
                                                        backgroundColor: 'white',
                                                        outline: 'none',
                                                        resize: 'vertical',
                                                        boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.03)'
                                                    }}
                                                />

                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                                                    <span style={{ fontSize: '0.75rem', color: '#64748B' }}>
                                                        {whatsappInputText.trim() ? `${whatsappInputText.trim().split('\n').length} líneas de texto listas para análisis` : 'Escribe o pega el mensaje recibido'}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        disabled={!whatsappInputText.trim() || parsingFile}
                                                        onClick={() => parseOrderWithAI(whatsappInputText, 'whatsapp')}
                                                        style={{
                                                            padding: '0.75rem 1.75rem',
                                                            borderRadius: '12px',
                                                            border: 'none',
                                                            backgroundColor: (!whatsappInputText.trim() || parsingFile) ? '#94A3B8' : '#16A34A',
                                                            color: 'white',
                                                            fontSize: '0.92rem',
                                                            fontWeight: '800',
                                                            cursor: (!whatsappInputText.trim() || parsingFile) ? 'not-allowed' : 'pointer',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            gap: '8px',
                                                            boxShadow: (!whatsappInputText.trim() || parsingFile) ? 'none' : '0 4px 12px rgba(22, 163, 74, 0.35)',
                                                            transition: 'all 0.2s'
                                                        }}
                                                    >
                                                        {parsingFile ? (
                                                            <>
                                                                <Loader2 size={18} style={{ animation: 'spin 1s linear infinite' }} />
                                                                <span>Interpretando Pedido...</span>
                                                            </>
                                                        ) : (
                                                            <>
                                                                <Sparkles size={18} />
                                                                <span><Zap size={14} style={{ display: 'inline', marginRight: '4px' }} /> Interpretar Pedido con IA</span>
                                                            </>
                                                        )}
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                <div style={{ 
                                    backgroundColor: 'white', 
                                    borderRadius: '24px', 
                                    border: '1px solid #E2E8F0', 
                                    boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1)' 
                                    }}>
                                    {/* Mesa de Trabajo Header: Client Validation */}
                                    <div style={{ 
                                        padding: '1.25rem 2rem', 
                                        backgroundColor: isAuditClientMatch ? '#F0FDF4' : '#FFF7ED', 
                                        borderBottom: `1px solid ${isAuditClientMatch ? '#BBF7D0' : '#FFEDD5'}`,
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        flexWrap: 'wrap',
                                        gap: '1rem'
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '15px' }}>
                                            <div style={{ color: isAuditClientMatch ? '#16A34A' : '#D97706' }}>
                                                {isAuditClientMatch ? <CheckCircle2 size={26} strokeWidth={1.7} /> : <AlertTriangle size={26} strokeWidth={1.7} />}
                                            </div>
                                            <div>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                    <div style={{ fontSize: '0.7rem', fontWeight: '900', color: isAuditClientMatch ? '#166534' : '#9A3412', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                                        Validación de Cliente (Auditoría en Vivo)
                                                    </div>

                                                    {/* CONMUTADOR DE CANAL RÁPIDO EN MESA DE TRABAJO */}
                                                    <div style={{ display: 'inline-flex', padding: '2px', backgroundColor: '#E2E8F0', borderRadius: '8px', gap: '2px', marginLeft: '4px' }}>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setClientType('B2B');
                                                                showToast('Canal de importación: Institucional (B2B)', 'info');
                                                            }}
                                                            style={{
                                                                padding: '3px 8px',
                                                                borderRadius: '6px',
                                                                border: 'none',
                                                                backgroundColor: clientType === 'B2B' ? THEME.colors.primary : 'transparent',
                                                                color: clientType === 'B2B' ? '#ffffff' : '#64748B',
                                                                fontWeight: '800',
                                                                cursor: 'pointer',
                                                                fontSize: '0.72rem',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '4px',
                                                                transition: 'all 0.15s'
                                                            }}
                                                        >
                                                            <Building2 size={12} />
                                                            <span>Institucional (B2B)</span>
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setClientType('B2C');
                                                                if (!guestInfo.name && hasExplicitDetectedClient && importValidation?.clientInDocument) {
                                                                    setGuestInfo(prev => ({ ...prev, name: importValidation.clientInDocument }));
                                                                }
                                                                showToast('Canal de importación: Hogar (B2C)', 'info');
                                                            }}
                                                            style={{
                                                                padding: '3px 8px',
                                                                borderRadius: '6px',
                                                                border: 'none',
                                                                backgroundColor: clientType === 'B2C' ? '#16A34A' : 'transparent',
                                                                color: clientType === 'B2C' ? '#ffffff' : '#64748B',
                                                                fontWeight: '800',
                                                                cursor: 'pointer',
                                                                fontSize: '0.72rem',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '4px',
                                                                transition: 'all 0.15s'
                                                            }}
                                                        >
                                                            <Home size={12} />
                                                            <span>Hogar (B2C)</span>
                                                        </button>
                                                    </div>
                                                </div>
                                                <div style={{ fontSize: '1rem', fontWeight: '800', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                    {hasExplicitDetectedClient ? (
                                                        <>
                                                            <span>Documento detectado para:</span>
                                                            <span style={{ textDecoration: 'underline', color: isAuditClientMatch ? '#15803D' : '#C2410C' }}>
                                                                {importValidation.clientInDocument}
                                                            </span>
                                                        </>
                                                    ) : selectedClientDetails ? (
                                                        <>
                                                            <span>Pedido asignado a tu cliente seleccionado:</span>
                                                            <span style={{ textDecoration: 'underline', color: '#15803D' }}>
                                                                {selectedClientDetails.company_name || selectedClientDetails.contact_name}
                                                            </span>
                                                        </>
                                                    ) : (clientType === 'B2C' && (selectedClientB2C || guestInfo.name?.trim())) ? (
                                                        <>
                                                            <span>Pedido asignado a cliente Hogar:</span>
                                                            <span style={{ textDecoration: 'underline', color: '#15803D' }}>
                                                                {b2cMode === 'search' ? (getSelectedB2CDetails()?.contact_name || getSelectedB2CDetails()?.company_name) : guestInfo.name}
                                                            </span>
                                                        </>
                                                    ) : (
                                                        <span style={{ color: '#9A3412' }}>
                                                            El texto no menciona el nombre del cliente (selecciona el cliente arriba)
                                                        </span>
                                                    )}
                                                </div>
                                                {clientType === 'B2B' ? (
                                                    !selectedClient ? (
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px', flexWrap: 'wrap' }}>
                                                            <span style={{ fontSize: '0.85rem', color: '#DC2626', fontWeight: '700' }}>
                                                                {hasExplicitDetectedClient
                                                                    ? 'No has seleccionado la empresa en el sistema.'
                                                                    : 'Como el mensaje de WhatsApp / texto solo contiene los productos, busca y selecciona la empresa en el panel superior.'}
                                                            </span>
                                                            {hasExplicitDetectedClient && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setClientSearch(importValidation.clientInDocument)}
                                                                    style={{
                                                                        fontSize: '0.75rem',
                                                                        fontWeight: '800',
                                                                        backgroundColor: '#DC2626',
                                                                        color: '#FFFFFF',
                                                                        padding: '2px 8px',
                                                                        borderRadius: '4px',
                                                                        border: 'none',
                                                                        cursor: 'pointer'
                                                                    }}
                                                                >
                                                                    Buscar "{importValidation.clientInDocument}"
                                                                </button>
                                                            )}
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setClientType('B2C');
                                                                    if (!guestInfo.name && hasExplicitDetectedClient && importValidation?.clientInDocument) {
                                                                        setGuestInfo(prev => ({ ...prev, name: importValidation.clientInDocument }));
                                                                    }
                                                                    showToast('Cambiado a Pedido Hogar (B2C)', 'info');
                                                                }}
                                                                style={{
                                                                    fontSize: '0.75rem',
                                                                    fontWeight: '800',
                                                                    backgroundColor: '#F0FDF4',
                                                                    color: '#166534',
                                                                    padding: '2px 8px',
                                                                    borderRadius: '4px',
                                                                    border: '1px solid #86EFAC',
                                                                    cursor: 'pointer'
                                                                }}
                                                            >
                                                                ¿Es Pedido Hogar? Cambiar a Hogar
                                                            </button>
                                                        </div>
                                                    ) : !isAuditClientMatch && hasExplicitDetectedClient ? (
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginTop: '4px', flexWrap: 'wrap' }}>
                                                            <span style={{ fontSize: '0.84rem', color: '#C2410C', fontWeight: '600' }}>
                                                                El documento parece ser para <b>{importValidation.clientInDocument}</b>, pero tienes seleccionada la empresa <b>{selectedClientDetails?.company_name}</b>.
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setSelectedClient('');
                                                                    setClientSearch(importValidation.clientInDocument);
                                                                    showToast(`Buscando cliente: ${importValidation.clientInDocument}`, 'info');
                                                                }}
                                                                style={{
                                                                    fontSize: '0.75rem',
                                                                    fontWeight: '800',
                                                                    backgroundColor: '#EA580C',
                                                                    color: '#FFFFFF',
                                                                    padding: '3px 10px',
                                                                    borderRadius: '6px',
                                                                    border: 'none',
                                                                    cursor: 'pointer',
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '4px',
                                                                    boxShadow: '0 1px 2px rgba(0,0,0,0.1)'
                                                                }}
                                                            >
                                                                <Search size={12} />
                                                                <span>Cambiar a "{importValidation.clientInDocument}"</span>
                                                            </button>
                                                        </div>
                                                    ) : !hasExplicitDetectedClient ? (
                                                        <div style={{ fontSize: '0.8rem', color: '#166534', fontWeight: '600', marginTop: '2px' }}>
                                                            El texto de WhatsApp no incluye razón social explícita; se cargará al cliente habitual seleccionado (<b>{selectedClientDetails?.company_name}</b>).
                                                        </div>
                                                    ) : (
                                                        <div style={{ fontSize: '0.8rem', color: '#166534', fontWeight: '600', marginTop: '2px' }}>
                                                            Empresa validada correctamente ({selectedClientDetails?.company_name}).
                                                        </div>
                                                    )
                                                ) : (
                                                    /* CANAL HOGAR (B2C) IN-SITU CONTROLS */
                                                    <div style={{ marginTop: '4px' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '4px' }}>
                                                            <div style={{ display: 'inline-flex', padding: '2px', backgroundColor: '#DBEAFE', borderRadius: '6px', gap: '2px' }}>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setB2CMode('search')}
                                                                    style={{
                                                                        padding: '2px 8px',
                                                                        borderRadius: '5px',
                                                                        border: 'none',
                                                                        backgroundColor: b2cMode === 'search' ? '#2563EB' : 'transparent',
                                                                        color: b2cMode === 'search' ? '#FFFFFF' : '#1E40AF',
                                                                        fontWeight: '700',
                                                                        fontSize: '0.72rem',
                                                                        cursor: 'pointer'
                                                                    }}
                                                                >
                                                                    Buscar Cliente Existente
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setB2CMode('new');
                                                                        if (!guestInfo.name && hasExplicitDetectedClient && importValidation?.clientInDocument) {
                                                                            setGuestInfo(prev => ({ ...prev, name: importValidation.clientInDocument }));
                                                                        }
                                                                    }}
                                                                    style={{
                                                                        padding: '2px 8px',
                                                                        borderRadius: '5px',
                                                                        border: 'none',
                                                                        backgroundColor: b2cMode === 'new' ? '#2563EB' : 'transparent',
                                                                        color: b2cMode === 'new' ? '#FFFFFF' : '#1E40AF',
                                                                        fontWeight: '700',
                                                                        fontSize: '0.72rem',
                                                                        cursor: 'pointer'
                                                                    }}
                                                                >
                                                                    Cliente Hogar Nuevo
                                                                </button>
                                                            </div>
                                                        </div>

                                                        {b2cMode === 'search' ? (
                                                            selectedClientB2C ? (
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '2px', flexWrap: 'wrap' }}>
                                                                    <span style={{ fontSize: '0.84rem', color: '#166534', fontWeight: '700' }}>
                                                                        Cliente Hogar: <b>{getSelectedB2CDetails()?.contact_name || getSelectedB2CDetails()?.company_name}</b> (Tel: {getSelectedB2CDetails()?.phone || getSelectedB2CDetails()?.contact_phone || 'Sin tel'} - {getSelectedB2CDetails()?.address || 'Sin dir'})
                                                                    </span>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => {
                                                                            setSelectedClientB2C('');
                                                                            setClientSearchB2C('');
                                                                        }}
                                                                        style={{
                                                                            fontSize: '0.72rem',
                                                                            fontWeight: '700',
                                                                            backgroundColor: '#F1F5F9',
                                                                            color: '#475569',
                                                                            padding: '2px 8px',
                                                                            borderRadius: '4px',
                                                                            border: '1px solid #CBD5E1',
                                                                            cursor: 'pointer'
                                                                        }}
                                                                    >
                                                                        Cambiar
                                                                    </button>
                                                                </div>
                                                            ) : (
                                                                <div style={{ position: 'relative', marginTop: '4px', width: '100%', maxWidth: '520px' }}>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                                        <div style={{ position: 'relative', flex: 1, display: 'flex', alignItems: 'center' }}>
                                                                            <Search size={13} style={{ position: 'absolute', left: '8px', color: '#94A3B8' }} />
                                                                            <input
                                                                                type="text"
                                                                                placeholder="Buscar cliente hogar por nombre o celular..."
                                                                                value={clientSearchB2C}
                                                                                onChange={(e) => setClientSearchB2C(e.target.value)}
                                                                                style={{
                                                                                    width: '100%',
                                                                                    padding: '4px 8px 4px 26px',
                                                                                    fontSize: '0.8rem',
                                                                                    borderRadius: '6px',
                                                                                    border: '1.5px solid #93C5FD',
                                                                                    outline: 'none',
                                                                                    backgroundColor: '#FFFFFF',
                                                                                    color: '#0F172A'
                                                                                }}
                                                                            />
                                                                        </div>
                                                                        {hasExplicitDetectedClient && importValidation?.clientInDocument && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={() => setClientSearchB2C(importValidation.clientInDocument)}
                                                                                style={{
                                                                                    fontSize: '0.72rem',
                                                                                    fontWeight: '800',
                                                                                    backgroundColor: '#DBEAFE',
                                                                                    color: '#1E40AF',
                                                                                    padding: '4px 8px',
                                                                                    borderRadius: '6px',
                                                                                    border: '1px solid #93C5FD',
                                                                                    cursor: 'pointer',
                                                                                    whiteSpace: 'nowrap'
                                                                                }}
                                                                            >
                                                                                Buscar "{importValidation.clientInDocument}"
                                                                            </button>
                                                                        )}
                                                                    </div>
                                                                    {filteredClientsB2C.length > 0 && (
                                                                        <div style={{
                                                                            position: 'absolute',
                                                                            top: 'calc(100% + 4px)',
                                                                            left: 0,
                                                                            right: 0,
                                                                            backgroundColor: '#FFFFFF',
                                                                            border: '1px solid #93C5FD',
                                                                            borderRadius: '8px',
                                                                            boxShadow: '0 8px 16px rgba(0,0,0,0.12)',
                                                                            maxHeight: '200px',
                                                                            overflowY: 'auto',
                                                                            zIndex: 60
                                                                        }}>
                                                                            {filteredClientsB2C.map((c) => (
                                                                                <div
                                                                                    key={c.id}
                                                                                    onClick={() => selectClientB2C(c)}
                                                                                    style={{
                                                                                        padding: '6px 10px',
                                                                                        cursor: 'pointer',
                                                                                        borderBottom: '1px solid #F1F5F9',
                                                                                        fontSize: '0.8rem'
                                                                                    }}
                                                                                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#EFF6FF'}
                                                                                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#FFFFFF'}
                                                                                >
                                                                                    <div style={{ fontWeight: '800', color: '#1E40AF' }}>{c.contact_name || c.company_name}</div>
                                                                                    <div style={{ fontSize: '0.72rem', color: '#64748B' }}>Tel: {c.phone || c.contact_phone || 'Sin tel'} • {c.address || 'Sin dir'}</div>
                                                                                </div>
                                                                            ))}
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            )
                                                        ) : (
                                                            /* MODO CLIENTE HOGAR NUEVO */
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px', flexWrap: 'wrap' }}>
                                                                <input
                                                                    type="text"
                                                                    placeholder="Nombre del cliente *"
                                                                    value={guestInfo.name}
                                                                    onChange={(e) => setGuestInfo(prev => ({ ...prev, name: e.target.value }))}
                                                                    style={{
                                                                        padding: '4px 8px',
                                                                        fontSize: '0.8rem',
                                                                        borderRadius: '6px',
                                                                        border: '1.5px solid #86EFAC',
                                                                        outline: 'none',
                                                                        minWidth: '180px',
                                                                        backgroundColor: '#FFFFFF'
                                                                    }}
                                                                />
                                                                <input
                                                                    type="text"
                                                                    placeholder="Celular / Teléfono *"
                                                                    value={guestInfo.phone}
                                                                    onChange={(e) => setGuestInfo(prev => ({ ...prev, phone: e.target.value }))}
                                                                    style={{
                                                                        padding: '4px 8px',
                                                                        fontSize: '0.8rem',
                                                                        borderRadius: '6px',
                                                                        border: '1.5px solid #86EFAC',
                                                                        outline: 'none',
                                                                        minWidth: '140px',
                                                                        backgroundColor: '#FFFFFF'
                                                                    }}
                                                                />
                                                                <input
                                                                    type="text"
                                                                    placeholder="Dirección de entrega"
                                                                    value={guestInfo.address || editableAddress}
                                                                    onChange={(e) => {
                                                                        setGuestInfo(prev => ({ ...prev, address: e.target.value }));
                                                                        setEditableAddress(e.target.value);
                                                                    }}
                                                                    style={{
                                                                        padding: '4px 8px',
                                                                        fontSize: '0.8rem',
                                                                        borderRadius: '6px',
                                                                        border: '1.5px solid #CBD5E1',
                                                                        outline: 'none',
                                                                        minWidth: '180px',
                                                                        backgroundColor: '#FFFFFF'
                                                                    }}
                                                                />
                                                                <span style={{ fontSize: '0.72rem', color: '#15803D', fontWeight: '700' }}>
                                                                    Se registrará como cliente Hogar al confirmar
                                                                </span>
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                                            {hasStagedDuplicates && (
                                                <button
                                                    type="button"
                                                    onClick={handleConsolidateAllStagedDuplicates}
                                                    style={{
                                                        padding: '6px 14px',
                                                        backgroundColor: '#FEF3C7',
                                                        color: '#92400E',
                                                        border: '1.5px solid #F59E0B',
                                                        borderRadius: '8px',
                                                        fontWeight: '800',
                                                        cursor: 'pointer',
                                                        fontSize: '0.8rem',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '5px',
                                                        boxShadow: '0 2px 4px rgba(245, 158, 11, 0.15)'
                                                    }}
                                                    title="Unificar filas con el mismo producto y variante"
                                                >
                                                    <AlertTriangle size={14} color="#D97706" /> Consolidar Duplicados
                                                </button>
                                            )}
                                            {selectedStagedIds.length > 0 && (
                                                <button
                                                    onClick={() => {
                                                        if (confirm(`¿Estás seguro de que deseas eliminar ${selectedStagedIds.length} productos seleccionados?`)) {
                                                            setStagedItems(prev => prev.filter(item => !selectedStagedIds.includes(item.id)));
                                                            setSelectedStagedIds([]);
                                                        }
                                                    }}
                                                    style={{
                                                        padding: '6px 14px',
                                                        backgroundColor: '#FEE2E2',
                                                        color: '#991B1B',
                                                        border: '1px solid #FCA5A5',
                                                        borderRadius: '8px',
                                                        fontWeight: '700',
                                                        cursor: 'pointer',
                                                        fontSize: '0.8rem',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        gap: '4px'
                                                    }}
                                                >
                                                    <Trash2 size={14} /> Eliminar Seleccionados ({selectedStagedIds.length})
                                                </button>
                                            )}
                                            {digestionDuration && (
                                                <span style={{ 
                                                    backgroundColor: '#ECFDF5', 
                                                    color: '#065F46', 
                                                    border: '1.5px solid #6EE7B7', 
                                                    padding: '5px 12px', 
                                                    borderRadius: '100px', 
                                                    fontSize: '0.78rem', 
                                                    fontWeight: '800',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '5px',
                                                    boxShadow: '0 1px 3px rgba(16, 185, 129, 0.1)'
                                                }}>
                                                    <Zap size={13} fill="#059669" color="#059669" />
                                                    <span>Digestión: <strong>{digestionDuration}s</strong></span>
                                                </span>
                                            )}
                                            {(uploadedFile || (whatsappInputText && whatsappInputText.trim().length > 0)) && (
                                                <button 
                                                    type="button"
                                                    disabled={parsingFile}
                                                    onClick={() => {
                                                        if (uploadedFile) {
                                                            parseOrderWithAI(uploadedFile);
                                                        } else if (whatsappInputText) {
                                                            parseOrderWithAI(whatsappInputText, 'whatsapp');
                                                        }
                                                    }}
                                                    title="Volver a ejecutar la extracción con Inteligencia Artificial"
                                                    style={{ 
                                                        padding: '6px 14px', 
                                                        backgroundColor: '#F8FAFC', 
                                                        borderRadius: '100px', 
                                                        fontSize: '0.78rem', 
                                                        fontWeight: '800', 
                                                        color: '#334155',
                                                        border: '1.5px solid #CBD5E1',
                                                        cursor: parsingFile ? 'not-allowed' : 'pointer',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '6px',
                                                        boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                                                        transition: 'all 0.2s'
                                                    }}
                                                >
                                                    <RefreshCw size={13} className={parsingFile ? 'animate-spin' : ''} />
                                                    <span>{parsingFile ? 'Re-analizando...' : 'Re-analizar con IA'}</span>
                                                </button>
                                            )}
                                            {(uploadedFileUrl || (whatsappInputText && whatsappInputText.trim().length > 0)) && (
                                                <button 
                                                    onClick={() => setShowSideDocPreview(prev => !prev)}
                                                    title="Alternar vista dividida del documento o texto original"
                                                    style={{ 
                                                        padding: '6px 14px', 
                                                        backgroundColor: showSideDocPreview ? '#DBEAFE' : '#EFF6FF', 
                                                        borderRadius: '100px', 
                                                        fontSize: '0.78rem', 
                                                        fontWeight: '800', 
                                                        color: '#1D4ED8',
                                                        border: '1.5px solid #93C5FD',
                                                        cursor: 'pointer',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '6px',
                                                        boxShadow: '0 1px 3px rgba(0,0,0,0.06)',
                                                        transition: 'all 0.2s'
                                                    }}
                                                >
                                                    {whatsappInputText && !uploadedFileUrl ? (
                                                        <>
                                                            <MessageSquare size={14} color="#16A34A" />
                                                            <span>{showSideDocPreview ? 'Ocultar Texto WhatsApp' : 'Ver Texto WhatsApp Lado a Lado'}</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <FileText size={14} /> {(() => {
                                                                const fileName = uploadedFile?.name?.toLowerCase() || '';
                                                                const isExcel = isSpreadsheetFile(uploadedFile?.name);
                                                                const isImg = fileName.endsWith('.png') || fileName.endsWith('.jpg') || fileName.endsWith('.jpeg') || fileName.endsWith('.webp');
                                                                const label = isExcel ? 'Excel' : (isImg ? 'Imagen' : (importValidation.documentType || 'PDF'));
                                                                return showSideDocPreview ? `Ocultar Visor ${label}` : `Ver ${label} Lado a Lado`;
                                                            })()}
                                                        </>
                                                    )}
                                                </button>
                                            )}
                                        </div>
                                    </div>

                                    {/* Banner Inteligente de Detección de Duplicidad / Regularización Institucional */}
                                    {duplicateOrderMatch && (
                                        <div style={{
                                            margin: '0.75rem 1.5rem',
                                            padding: '1.25rem 1.5rem',
                                            backgroundColor: '#FEF2F2',
                                            border: '2px solid #EF4444',
                                            borderRadius: '16px',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: '1.25rem',
                                            flexWrap: 'wrap',
                                            boxShadow: '0 4px 16px rgba(239, 68, 68, 0.12)'
                                        }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flex: '1 1 500px' }}>
                                                <div style={{ backgroundColor: '#FEE2E2', padding: '12px', borderRadius: '14px', color: '#B91C1C', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                    <AlertTriangle size={28} strokeWidth={2.5} />
                                                </div>
                                                <div>
                                                    <div style={{ fontWeight: '900', color: '#991B1B', fontSize: '1.05rem', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><AlertTriangle size={15} /> Posible Duplicidad o Regularización Detectada</span>
                                                        <span style={{ backgroundColor: '#FECACA', color: '#991B1B', padding: '2px 10px', borderRadius: '6px', fontSize: '0.8rem', fontWeight: '800' }}>
                                                            {duplicateOrderMatch.matchType}: {duplicateOrderMatch.matchedCode}
                                                        </span>
                                                        {isCheckingDuplicates && (
                                                            <span style={{ fontSize: '0.75rem', color: '#B91C1C', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                                <Loader2 size={12} style={{ animation: 'spin 1s linear infinite' }} /> Validando...
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div style={{ fontSize: '0.88rem', color: '#7F1D1D', marginTop: '4px', lineHeight: 1.4 }}>
                                                        El documento referencia el código <b>{duplicateOrderMatch.matchedCode}</b>, el cual ya fue registrado previamente en el <b>Pedido #{duplicateOrderMatch.order.sequence_id || duplicateOrderMatch.order.id.slice(0, 8)}</b> (${(duplicateOrderMatch.order.total || 0).toLocaleString('es-CO')}) creado el <b>{formatBogotaDate(duplicateOrderMatch.order.created_at)}</b> (Estado: <i>{duplicateOrderMatch.order.status}</i>).
                                                    </div>
                                                </div>
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                                                <a
                                                    href={`/admin/orders/${duplicateOrderMatch.order.id}`}
                                                    target="_blank"
                                                    rel="noopener noreferrer"
                                                    style={{
                                                        backgroundColor: '#FFFFFF',
                                                        color: '#991B1B',
                                                        border: '1.5px solid #F87171',
                                                        borderRadius: '10px',
                                                        padding: '8px 14px',
                                                        fontSize: '0.84rem',
                                                        fontWeight: '800',
                                                        textDecoration: 'none',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '6px',
                                                        boxShadow: '0 1px 3px rgba(0,0,0,0.05)'
                                                    }}
                                                >
                                                    <Eye size={15} /> Ver Pedido #{duplicateOrderMatch.order.sequence_id || duplicateOrderMatch.order.id.slice(0, 6)}
                                                </a>
                                                <button
                                                    type="button"
                                                    disabled={isLinkingDuplicate}
                                                    onClick={handleLinkDuplicateOrder}
                                                    style={{
                                                        backgroundColor: '#DC2626',
                                                        color: '#FFFFFF',
                                                        border: 'none',
                                                        borderRadius: '10px',
                                                        padding: '8px 16px',
                                                        fontSize: '0.84rem',
                                                        fontWeight: '900',
                                                        cursor: isLinkingDuplicate ? 'not-allowed' : 'pointer',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '6px',
                                                        boxShadow: '0 2px 6px rgba(220, 38, 38, 0.3)'
                                                    }}
                                                >
                                                    <Link2 size={15} /> {isLinkingDuplicate ? 'Vinculando...' : `Vincular a Pedido #${duplicateOrderMatch.order.sequence_id || duplicateOrderMatch.order.id.slice(0, 6)}`}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (window.confirm(`¿Confirmas que deseas ignorar la advertencia y crear un pedido nuevo e independiente para ${duplicateOrderMatch.matchedCode}?`)) {
                                                            setDuplicateOrderMatch(null);
                                                            showToast('Advertencia de duplicidad ignorada por el operador.', 'info');
                                                        }
                                                    }}
                                                    style={{
                                                        backgroundColor: 'transparent',
                                                        color: '#9CA3AF',
                                                        border: '1px solid #E5E7EB',
                                                        borderRadius: '10px',
                                                        padding: '8px 12px',
                                                        fontSize: '0.78rem',
                                                        fontWeight: '700',
                                                        cursor: 'pointer'
                                                    }}
                                                >
                                                    Ignorar y Crear Nuevo
                                                </button>
                                            </div>
                                        </div>
                                    )}

                                    {/* Banner Inteligente de Detección Multi-Entrega */}
                                    {(() => {
                                        const hasMultiSchedule = stagedItems.some(i => i.deliverySchedule);
                                        if (!hasMultiSchedule) return null;

                                        const group1 = stagedItems.filter(i => !i.deliverySchedule);
                                        const group2 = stagedItems.filter(i => i.deliverySchedule);
                                        const scheduleName = group2[0]?.deliverySchedule || 'Diferida';

                                        return (
                                            <div style={{
                                                margin: '0.75rem 1.5rem',
                                                padding: '1rem 1.5rem',
                                                backgroundColor: '#FFFBEB',
                                                border: '1.5px solid #F59E0B',
                                                borderRadius: '16px',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                gap: '1rem',
                                                flexWrap: 'wrap',
                                                boxShadow: '0 4px 12px rgba(245, 158, 11, 0.08)'
                                            }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                                                    <div style={{ backgroundColor: '#FEF3C7', padding: '10px', borderRadius: '12px', color: '#B45309', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                        <Truck size={24} strokeWidth={2} />
                                                    </div>
                                                    <div>
                                                        <div style={{ fontWeight: '900', color: '#92400E', fontSize: '1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Truck size={15} /> Orden Multi-Entrega Detectada</span>
                                                            {importValidation?.poNumber && (
                                                                <span style={{ backgroundColor: '#FDE68A', padding: '2px 8px', borderRadius: '6px', fontSize: '0.78rem', color: '#78350F' }}>
                                                                    OC: {importValidation.poNumber}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div style={{ fontSize: '0.84rem', color: '#78350F', marginTop: '3px' }}>
                                                            Se identificaron <b>{group1.length} productos</b> para <b>Entrega Principal</b> y <b>{group2.length} productos</b> para <b>Entrega diferida ({scheduleName})</b>.
                                                        </div>
                                                    </div>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const secItem = stagedItems.find(i => i.deliverySchedule);
                                                        const baseDate = deliveryDate || getBogotaDateString();
                                                        setMultiOrderDate1(baseDate);
                                                        if (secItem) {
                                                            const calcDate = calculateTargetDeliveryDate(baseDate, secItem.deliverySchedule);
                                                            setMultiOrderDate2(calcDate);
                                                        }
                                                        setShowMultiOrderModal(true);
                                                    }}
                                                    style={{
                                                        backgroundColor: '#D97706',
                                                        color: '#FFFFFF',
                                                        border: 'none',
                                                        borderRadius: '10px',
                                                        padding: '10px 20px',
                                                        fontWeight: '900',
                                                        fontSize: '0.88rem',
                                                        cursor: 'pointer',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '8px',
                                                        boxShadow: '0 4px 6px -1px rgba(217, 119, 6, 0.3)',
                                                        transition: 'all 0.2s'
                                                    }}
                                                    onMouseEnter={e => e.currentTarget.style.backgroundColor = '#B45309'}
                                                    onMouseLeave={e => e.currentTarget.style.backgroundColor = '#D97706'}
                                                >
                                                    <Sparkles size={16} />
                                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Zap size={14} /> Generar 2 Pedidos Relacionados</span>
                                                </button>
                                            </div>
                                        );
                                    })()}

                                    {/* Mesa de Trabajo Body: Split Screen (Side-by-Side) */}
                                    <div style={{ display: 'flex', gap: '0', padding: '0', alignItems: 'stretch', maxHeight: '650px', overflow: 'hidden' }}>
                                        {/* Left Side: Document Preview */}
                                        {uploadedFileUrl && showSideDocPreview && (() => {
                                            const fileName = uploadedFile?.name?.toLowerCase() || '';
                                            const isExcel = isSpreadsheetFile(uploadedFile?.name);
                                            const isImg = fileName.endsWith('.png') || fileName.endsWith('.jpg') || fileName.endsWith('.jpeg') || fileName.endsWith('.webp');

                                            return (
                                                <div style={{ 
                                                    width: '48%', 
                                                    minWidth: '420px', 
                                                    borderRight: '2px solid #E2E8F0', 
                                                    backgroundColor: '#F8FAFC', 
                                                    padding: '1rem', 
                                                    display: 'flex', 
                                                    flexDirection: 'column' 
                                                }}>
                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                                                        <span style={{ fontSize: '0.75rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                            <FileText size={14} /> {isExcel ? 'Hoja de Cálculo Original' : (isImg ? 'Imagen Original' : 'Documento Original')}
                                                        </span>
                                                        <a href={uploadedFileUrl} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
                                                            <button style={{ padding: '3px 8px', borderRadius: '6px', fontSize: '0.7rem', fontWeight: '700', backgroundColor: 'white', border: '1px solid #CBD5E1', color: '#1E293B', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                                <Maximize2 size={11} /> Abrir Pestaña
                                                            </button>
                                                        </a>
                                                    </div>
                                                    <div style={{ flex: 1, minHeight: '560px', borderRadius: '12px', overflow: 'hidden', border: '1px solid #CBD5E1', backgroundColor: '#F8FAFC', display: 'flex', flexDirection: 'column' }}>
                                                        {!isExcel && (() => {
                                                            const activeItem = activeAuditItemKey ? stagedItems.find((it: any) => it.id === activeAuditItemKey) : null;
                                                            if (!activeItem) return null;
                                                            return (
                                                                <div style={{
                                                                    padding: '8px 12px',
                                                                    backgroundColor: '#FEF3C7',
                                                                    borderBottom: '1.5px solid #F59E0B',
                                                                    borderLeft: '4px solid #D97706',
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    justifyContent: 'space-between',
                                                                    gap: '8px',
                                                                    flexWrap: 'wrap'
                                                                }}>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.74rem', color: '#78350F', fontWeight: 800 }}>
                                                                        <span style={{ backgroundColor: '#FDE68A', padding: '2px 6px', borderRadius: '4px', fontSize: '0.66rem', textTransform: 'uppercase' }}>
                                                                            Auditando ahora
                                                                        </span>
                                                                        <span>{activeItem.originalName || activeItem.suggestedProduct?.name || 'Ítem'}</span>
                                                                        {activeItem.suggestedProduct?.accounting_id && (
                                                                            <span style={{ color: '#92400E', fontWeight: 700 }}>
                                                                                #{activeItem.suggestedProduct.accounting_id}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                    <span style={{ fontSize: '0.70rem', fontWeight: 800, color: '#065F46', backgroundColor: '#D1FAE5', padding: '2px 7px', borderRadius: '5px', border: '1px solid #6EE7B7' }}>
                                                                        {reviewedAuditItemKeys.size} / {stagedItems.length} revisadas
                                                                    </span>
                                                                </div>
                                                            );
                                                        })()}
                                                        {isExcel ? (
                                                            <ExcelTableViewer
                                                                file={uploadedFile}
                                                                fileUrl={uploadedFileUrl}
                                                                auditItems={stagingAuditItems}
                                                                activeItemKey={activeAuditItemKey}
                                                                reviewedItemKeys={reviewedAuditItemKeys}
                                                                onSelectItemKey={focusRightStagedRowByKey}
                                                            />
                                                        ) : isImg ? (
                                                            <div style={{ flex: 1, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'auto', padding: '10px' }}>
                                                                <img src={uploadedFileUrl} alt="Documento Original" style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', borderRadius: '8px' }} />
                                                            </div>
                                                        ) : (
                                                            <PdfCanvasViewer file={uploadedFile} fileUrl={uploadedFileUrl} />
                                                        )}
                                                    </div>
                                                </div>
                                            );
                                        })()}

                                        {/* Left Side: WhatsApp Original Message Preview */}
                                        {!uploadedFileUrl && whatsappInputText && showSideDocPreview && (
                                            <div style={{ 
                                                width: '42%', 
                                                minWidth: '380px', 
                                                borderRight: '2px solid #E2E8F0', 
                                                backgroundColor: '#F0FDF4', 
                                                padding: '1.25rem', 
                                                display: 'flex', 
                                                flexDirection: 'column' 
                                            }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', gap: '6px', flexWrap: 'wrap' }}>
                                                    <span style={{ fontSize: '0.75rem', fontWeight: '800', color: '#166534', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        <MessageSquare size={15} color="#16A34A" /> Mensaje Original de WhatsApp / Chat
                                                    </span>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        {stagedItems.length > 0 && (
                                                            <span style={{ fontSize: '0.70rem', color: '#065F46', fontWeight: '800', backgroundColor: '#D1FAE5', padding: '3px 8px', borderRadius: '6px', border: '1px solid #6EE7B7', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                                <Check size={11} color="#059669" />
                                                                {reviewedAuditItemKeys.size} / {stagedItems.length} revisadas
                                                            </span>
                                                        )}
                                                        <span style={{ fontSize: '0.72rem', color: '#15803D', fontWeight: '700', backgroundColor: '#DCFCE7', padding: '3px 8px', borderRadius: '6px', border: '1px solid #BBF7D0' }}>
                                                            {whatsappInputText.trim().split('\n').filter(Boolean).length} líneas
                                                        </span>
                                                    </div>
                                                </div>
                                                <div
                                                    ref={whatsappPreviewScrollRef}
                                                    style={{ 
                                                        flex: 1, 
                                                        minHeight: '520px', 
                                                        maxHeight: '580px', 
                                                        overflowY: 'auto', 
                                                        borderRadius: '12px', 
                                                        border: '1.5px solid #BBF7D0', 
                                                        backgroundColor: '#FFFFFF', 
                                                        padding: '0.85rem', 
                                                        fontSize: '0.84rem', 
                                                        lineHeight: '1.55', 
                                                        color: '#0F172A', 
                                                        fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace', 
                                                        wordBreak: 'break-word',
                                                        boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.03)'
                                                    }}
                                                >
                                                    {whatsappInputText.split('\n').map((line, lineIdx) => {
                                                        const matchedKey = whatsappLineMatch.lineIndexToItemKey.get(lineIdx);
                                                        const isActiveLine = Boolean(matchedKey && activeAuditItemKey === matchedKey);
                                                        const isReviewedLine = Boolean(matchedKey && !isActiveLine && reviewedAuditItemKeys.has(matchedKey));

                                                        return (
                                                            <div
                                                                key={lineIdx}
                                                                data-wa-line={lineIdx}
                                                                onClick={() => { if (matchedKey) focusRightStagedRowByKey(matchedKey); }}
                                                                style={{
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: '6px',
                                                                    minHeight: '1.45em',
                                                                    padding: '3px 8px',
                                                                    marginBottom: '2px',
                                                                    borderRadius: '6px',
                                                                    whiteSpace: 'pre-wrap',
                                                                    cursor: matchedKey ? 'pointer' : 'default',
                                                                    backgroundColor: isActiveLine
                                                                        ? '#FEF3C7'
                                                                        : isReviewedLine
                                                                            ? '#ECFDF5'
                                                                            : 'transparent',
                                                                    border: isActiveLine
                                                                        ? '1.5px solid #F59E0B'
                                                                        : isReviewedLine
                                                                            ? '1px solid #A7F3D0'
                                                                            : '1px solid transparent',
                                                                    borderLeft: isActiveLine
                                                                        ? '4px solid #D97706'
                                                                        : isReviewedLine
                                                                            ? '4px solid #10B981'
                                                                            : '4px solid transparent',
                                                                    fontWeight: isActiveLine ? 700 : 400,
                                                                    color: isActiveLine ? '#78350F' : isReviewedLine ? '#065F46' : '#0F172A',
                                                                    transition: 'background-color 0.15s, border-color 0.15s'
                                                                }}
                                                            >
                                                                {isReviewedLine && <Check size={12} color="#059669" style={{ flexShrink: 0 }} />}
                                                                <span style={{ flex: 1 }}>{line || ' '}</span>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            </div>
                                        )}

                                        {/* Right Side: Table Mapping */}
                                        <div 
                                            id="staged-table-scroll-container" 
                                            style={{ flex: 1, minWidth: '460px', padding: '0', overflowY: 'auto', maxHeight: '650px', position: 'relative', scrollBehavior: 'smooth' }}
                                        >
                                            <table style={{ width: '100%', borderCollapse: 'collapse', position: 'relative' }}>
                                                <thead style={{ position: 'sticky', top: 0, backgroundColor: 'white', zIndex: 10, boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }}>
                                                    <tr style={{ textAlign: 'left', borderBottom: '2px solid #F1F5F9' }}>
                                                        <th style={{ padding: '1rem', textAlign: 'center', width: '35px' }}>
                                                            <input
                                                                type="checkbox"
                                                                checked={stagedItems.length > 0 && selectedStagedIds.length === stagedItems.length}
                                                                onChange={(e) => {
                                                                    if (e.target.checked) {
                                                                        setSelectedStagedIds(stagedItems.map(item => item.id));
                                                                    } else {
                                                                        setSelectedStagedIds([]);
                                                                    }
                                                                }}
                                                                style={{ transform: 'scale(1.2)', cursor: 'pointer' }}
                                                            />
                                                        </th>
                                                        <th style={{ ...THEME.typography?.tableHeader, padding: '1rem 1.25rem', textAlign: 'left', width: '30%' }}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                                <span>NOMBRE EN DOCUMENTO</span>
                                                                <button
                                                                    type="button"
                                                                    onClick={() => setSortStagedAlpha(prev => !prev)}
                                                                    title={sortStagedAlpha ? 'Restaurar orden del documento original' : 'Ordenar alfabéticamente A→Z'}
                                                                    style={{
                                                                        display: 'inline-flex', alignItems: 'center', gap: '2px',
                                                                        fontSize: '0.62rem', fontWeight: '800', letterSpacing: '0.03em',
                                                                        padding: '2px 6px', borderRadius: '4px', cursor: 'pointer',
                                                                        border: sortStagedAlpha ? '1px solid #0D7A57' : '1px solid #CBD5E1',
                                                                        backgroundColor: sortStagedAlpha ? '#ECFDF5' : '#F8FAFC',
                                                                        color: sortStagedAlpha ? '#065F46' : '#64748B',
                                                                        transition: 'all 0.15s'
                                                                    }}
                                                                >
                                                                    A→Z
                                                                </button>
                                                            </div>
                                                        </th>
                                                        <th style={{ ...THEME.typography?.tableHeader, padding: '1rem', textAlign: 'left', width: '42%' }}>TU PRODUCTO (ID)</th>
                                                        <th style={{ ...THEME.typography?.tableHeader, padding: '1rem', textAlign: 'center', width: '28%' }}>
                                                            <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px', position: 'relative' }}>
                                                                <span>CANT. / PRECIO</span>
                                                                <div 
                                                                    style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}
                                                                    onMouseEnter={() => setShowFormulaTooltip(true)}
                                                                    onMouseLeave={() => setShowFormulaTooltip(false)}
                                                                    onClick={(e) => { e.stopPropagation(); setShowFormulaTooltip(prev => !prev); }}
                                                                    title="Haz clic para ver cómo usar fórmulas matemáticas"
                                                                >
                                                                    <div style={{
                                                                        width: '16px',
                                                                        height: '16px',
                                                                        borderRadius: '50%',
                                                                        backgroundColor: '#EFF6FF',
                                                                        border: '1px solid #93C5FD',
                                                                        display: 'flex',
                                                                        alignItems: 'center',
                                                                        justifyContent: 'center',
                                                                        boxShadow: '0 1px 2px rgba(37, 99, 235, 0.1)'
                                                                    }}>
                                                                        <Info size={11} color="#2563EB" />
                                                                    </div>
                                                                    
                                                                    {showFormulaTooltip && (
                                                                        <div style={{
                                                                            position: 'absolute',
                                                                            top: '100%',
                                                                            right: '-12px',
                                                                            marginTop: '8px',
                                                                            width: '260px',
                                                                            backgroundColor: '#1E293B',
                                                                            color: '#FFFFFF',
                                                                            padding: '12px 14px',
                                                                            borderRadius: '10px',
                                                                            fontSize: '0.73rem',
                                                                            lineHeight: '1.45',
                                                                            textAlign: 'left',
                                                                            zIndex: 9999,
                                                                            boxShadow: '0 12px 28px -4px rgba(0, 0, 0, 0.4), 0 8px 10px -6px rgba(0, 0, 0, 0.2)',
                                                                            border: '1px solid #334155',
                                                                            fontWeight: 'normal',
                                                                            textTransform: 'none'
                                                                        }}>
                                                                            <div style={{ fontWeight: '800', color: '#60A5FA', marginBottom: '5px', display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.78rem' }}>
                                                                                <Calculator size={13} color="#60A5FA" />
                                                                                <span>Fórmulas rápidas tipo Excel</span>
                                                                            </div>
                                                                            <p style={{ margin: '0 0 6px 0', color: '#E2E8F0' }}>
                                                                                Puedes escribir operaciones matemáticas directas en cualquier celda de cantidad:
                                                                            </p>
                                                                            <div style={{ backgroundColor: '#0F172A', padding: '6px 8px', borderRadius: '6px', fontFamily: 'monospace', color: '#38BDF8', fontSize: '0.72rem', lineHeight: '1.5' }}>
                                                                                <div><strong style={{ color: '#FCD34D' }}>+900/24</strong> &nbsp;→ <strong>37,5</strong> <span style={{ color: '#64748B' }}>(cubetas)</span></div>
                                                                                <div><strong style={{ color: '#FCD34D' }}>15*12</strong> &nbsp;&nbsp;&nbsp;→ <strong>180</strong> <span style={{ color: '#64748B' }}>(cajas)</span></div>
                                                                                <div><strong style={{ color: '#FCD34D' }}>10+5+2,5</strong> → <strong>17,5</strong></div>
                                                                                <div><strong style={{ color: '#FCD34D' }}>500/1000</strong> → <strong>0,5</strong> <span style={{ color: '#64748B' }}>(kg)</span></div>
                                                                            </div>
                                                                            <div style={{ fontSize: '0.68rem', color: '#94A3B8', marginTop: '6px' }}>
                                                                                Presiona <strong style={{ color: '#FFFFFF' }}>Enter</strong> o <strong style={{ color: '#FFFFFF' }}>Tab</strong> para calcular y formatear automáticamente.
                                                                            </div>
                                                                        </div>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        </th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {(sortStagedAlpha
                                                        ? [...stagedItems].sort((a, b) =>
                                                            (a.originalName || a.rawText || a.productName || a.suggestedProduct?.name || '').localeCompare(
                                                                b.originalName || b.rawText || b.productName || b.suggestedProduct?.name || '', 'es', { sensitivity: 'base' }
                                                            ))
                                                        : stagedItems
                                                    ).map((item, idx) => {
                                                        const isConfidenceHigh = item.confidence === 'HIGH' || (item.confidenceScore && item.confidenceScore >= 90);
                                                        const isConfidenceMed = item.confidence === 'MEDIUM' || (item.confidenceScore && item.confidenceScore >= 70 && item.confidenceScore < 90);
                                                        const isActiveRow = activeDropdownRowIndex === idx || activeAuditItemKey === item.id;
                                                        const isReviewedRow = !isActiveRow && reviewedAuditItemKeys.has(item.id);

                                                        return (
                                                            <tr 
                                                                key={item.id} 
                                                                id={`staged-row-${idx}`}
                                                                data-staged-key={item.id}
                                                                onClick={() => setActiveAuditItemKey(item.id)}
                                                                onFocusCapture={() => setActiveAuditItemKey(item.id)}
                                                                onBlurCapture={() => markAuditItemReviewed(item.id)}
                                                                style={{ 
                                                                    borderBottom: '1px solid #F1F5F9',
                                                                    backgroundColor: isActiveRow 
                                                                        ? '#FFFBEB' 
                                                                        : (item.isConfirmed || isReviewedRow ? '#ECFDF5' : (item.suggestedProduct ? (isConfidenceHigh ? 'white' : '#FEFCE8') : '#FFF7ED')),
                                                                    transform: isActiveRow ? 'scale(1.01)' : 'scale(1)',
                                                                    transformOrigin: 'left center',
                                                                    boxShadow: isActiveRow ? '0 10px 25px -4px rgba(217, 119, 6, 0.16), 0 2px 6px rgba(0, 0, 0, 0.04)' : 'none',
                                                                    borderLeft: isActiveRow ? '4px solid #D97706' : (isReviewedRow ? '4px solid #10B981' : '4px solid transparent'),
                                                                    zIndex: isActiveRow ? 20 : 1,
                                                                    position: 'relative',
                                                                    transition: 'all 0.16s cubic-bezier(0.16, 1, 0.3, 1)'
                                                                }}
                                                            >
                                                                <td style={{ padding: '0.8rem 0.5rem', textAlign: 'center', width: '35px' }}>
                                                                    <input
                                                                        type="checkbox"
                                                                        checked={selectedStagedIds.includes(item.id)}
                                                                        onChange={(e) => {
                                                                            if (e.target.checked) {
                                                                                setSelectedStagedIds(prev => [...prev, item.id]);
                                                                                markAuditItemReviewed(item.id);
                                                                            } else {
                                                                                setSelectedStagedIds(prev => prev.filter(id => id !== item.id));
                                                                            }
                                                                        }}
                                                                        style={{ transform: 'scale(1.2)', cursor: 'pointer' }}
                                                                    />
                                                                </td>
                                                                <td style={{ padding: '0.8rem 1.25rem', width: '30%' }}>
                                                                    <div 
                                                                        onClick={() => item.suggestedProduct && openModalForStagedItem(
                                                                            item.id, 
                                                                            item.suggestedProduct, 
                                                                            item.quantity, 
                                                                            idx, 
                                                                            item.selected_options, 
                                                                            item.originalQty, 
                                                                            item.originalUnit, 
                                                                            item.conversion_factor
                                                                        )}
                                                                        style={{ 
                                                                            fontSize: isActiveRow ? '0.92rem' : '0.88rem', 
                                                                            fontWeight: isActiveRow ? '800' : '700', 
                                                                            color: isActiveRow ? '#0F172A' : '#1E293B',
                                                                            cursor: item.suggestedProduct ? 'pointer' : 'default',
                                                                            transition: 'all 0.15s ease'
                                                                        }}
                                                                        title={item.suggestedProduct ? 'Clic para personalizar variantes y reglas' : undefined}
                                                                    >
                                                                        {item.originalName}
                                                                    </div>
                                                                    <div style={{ fontSize: '0.75rem', fontWeight: '600', color: '#64748B', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                                        <span style={{ backgroundColor: '#FFFBEB', color: '#B45309', border: '1.5px solid #FBBF24', boxShadow: '0 2px 4px rgba(245, 158, 11, 0.06)', padding: '2px 7px', borderRadius: '6px', fontWeight: '900' }}>
                                                                            {formatDetectedUnit(item.originalQtyInFile || item.quantity, item.originalUnitInFile || item.originalUnit)}
                                                                        </span>
                                                                        {/* SEMÁFORO DE CONFIANZA */}
                                                                        {item.suggestedProduct ? (
                                                                            <span 
                                                                                onClick={() => openModalForStagedItem(
                                                                                    item.id, 
                                                                                    item.suggestedProduct, 
                                                                                    item.quantity, 
                                                                                    idx, 
                                                                                    item.selected_options, 
                                                                                    item.originalQty, 
                                                                                    item.originalUnit, 
                                                                                    item.conversion_factor
                                                                                )}
                                                                                style={{ 
                                                                                    backgroundColor: item.isConfirmed ? '#DCFCE7' : '#F0FDF4', 
                                                                                    color: '#15803D', 
                                                                                    border: '1px solid #86EFAC', 
                                                                                    padding: '1px 6px', 
                                                                                    borderRadius: '6px', 
                                                                                    fontSize: '0.68rem', 
                                                                                    fontWeight: '800', 
                                                                                    display: 'inline-flex', 
                                                                                    alignItems: 'center', 
                                                                                    gap: '3px',
                                                                                    cursor: 'pointer'
                                                                                }}
                                                                                title="Personalizar variantes / equivalencias"
                                                                            >
                                                                                <CheckCircle2 size={11} color="#15803D" /> {item.isConfirmed ? 'Confirmado' : `${item.confidenceScore ? `${item.confidenceScore}%` : '100%'}`}
                                                                                {clientFrequentProductIds.includes(item.suggestedProduct.id) && <span style={{ marginLeft: '2px', color: '#D97706', display: 'inline-flex', alignItems: 'center', gap: '2px' }}><Star size={11} /> Habitual</span>}
                                                                            </span>
                                                                        ) : (
                                                                            <span style={{ backgroundColor: '#FEE2E2', color: '#B91C1C', border: '1px solid #FCA5A5', padding: '1px 6px', borderRadius: '6px', fontSize: '0.68rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                                <AlertCircle size={11} color="#B91C1C" /> Sin Match
                                                                            </span>
                                                                        )}
                                                                        {item.variant_label && (
                                                                            <span style={{ backgroundColor: '#EFF6FF', color: '#1D4ED8', border: '1px solid #BFDBFE', padding: '1px 6px', borderRadius: '6px', fontSize: '0.68rem', fontWeight: '800' }}>
                                                                                {item.variant_label}
                                                                            </span>
                                                                        )}
                                                                        {item.deliverySchedule && (
                                                                            <span style={{ 
                                                                                backgroundColor: '#FEF3C7', 
                                                                                color: '#92400E', 
                                                                                border: '1.5px solid #F59E0B', 
                                                                                padding: '1px 8px', 
                                                                                borderRadius: '6px', 
                                                                                fontSize: '0.7rem', 
                                                                                fontWeight: '900',
                                                                                display: 'inline-flex',
                                                                                alignItems: 'center',
                                                                                gap: '4px'
                                                                            }}>
                                                                                Para: {item.deliverySchedule}
                                                                            </span>
                                                                        )}
                                                                        {item.observations && (
                                                                            <span 
                                                                                title={`Especificación en orden: ${item.observations}`}
                                                                                style={{ 
                                                                                    backgroundColor: '#F8FAFC', 
                                                                                    color: '#334155', 
                                                                                    border: '1px dashed #94A3B8', 
                                                                                    padding: '1px 7px', 
                                                                                    borderRadius: '6px', 
                                                                                    fontSize: '0.68rem', 
                                                                                    fontWeight: '600',
                                                                                    maxWidth: '190px',
                                                                                    overflow: 'hidden',
                                                                                    textOverflow: 'ellipsis',
                                                                                    whiteSpace: 'nowrap',
                                                                                    display: 'inline-block'
                                                                                }}
                                                                            >
                                                                                {item.observations}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </td>
                                                                <td style={{ padding: '0.45rem 0.85rem', position: 'relative', width: '42%' }}>
                                                                    <input 
                                                                        ref={el => { stagedProductInputRefs.current[idx] = el; }}
                                                                        type="text"
                                                                        placeholder="Buscar ID o producto..."
                                                                        autoComplete="off"
                                                                        autoCorrect="off"
                                                                        spellCheck={false}
                                                                        data-lpignore="true"
                                                                        value={activeDropdownRowIndex === idx && activeRowSearchQuery !== null 
                                                                            ? activeRowSearchQuery 
                                                                            : (item.searchQuery !== undefined ? item.searchQuery : (item.suggestedProduct ? `${item.suggestedProduct.name} (${getAccountingIdDisplay(item.suggestedProduct)})` : ''))}
                                                                        onFocus={(e) => {
                                                                            e.target.select();
                                                                            setActiveDropdownRowIndex(idx);
                                                                            setFocusedDropdownItemIndex(0);
                                                                            setActiveRowSearchQuery(null);
                                                                            scrollToStagedRow(idx);
                                                                        }}
                                                                        onBlur={(e) => {
                                                                            if (skipNextStagedBlurRef.current) {
                                                                                skipNextStagedBlurRef.current = false;
                                                                                setActiveRowSearchQuery(null);
                                                                                setTimeout(() => {
                                                                                    setActiveDropdownRowIndex(prev => prev === idx ? null : prev);
                                                                                }, 250);
                                                                                return;
                                                                            }
                                                                            const val = e.target.value;
                                                                            const isStrict = !allowOffAgreementPurchases && !isGiftRemissionClient && agreementProductIds.size > 0;
                                                                            const pool = isStrict ? products.filter(p => agreementProductIds.has(p.id)) : products;
                                                                            const exactProduct = pool.find(prod => `${prod.name} (${getAccountingIdDisplay(prod)})` === val || prod.name.toLowerCase() === val.toLowerCase());
                                                                            if (exactProduct && (!item.suggestedProduct || item.suggestedProduct.id !== exactProduct.id)) {
                                                                                selectStagedProduct(item.id, exactProduct, idx);
                                                                            }
                                                                            setActiveRowSearchQuery(null);
                                                                            setTimeout(() => {
                                                                                setActiveDropdownRowIndex(prev => prev === idx ? null : prev);
                                                                            }, 250);
                                                                        }}
                                                                        className="sku-search-input"
                                                                        id={`sku-input-${idx}`}
                                                                        onKeyDown={(e) => {
                                                                            const currentQuery = activeDropdownRowIndex === idx && activeRowSearchQuery !== null 
                                                                                ? activeRowSearchQuery 
                                                                                : (item.searchQuery !== undefined ? item.searchQuery : (item.suggestedProduct ? item.suggestedProduct.name : ''));
                                                                            const scoredList = getScoredProductsForQuery(currentQuery);

                                                                            if (e.key === 'Tab') {
                                                                                const val = e.currentTarget.value;
                                                                                const p = (scoredList && scoredList[focusedDropdownItemIndex]) || products.find(prod => `${prod.name} (${getAccountingIdDisplay(prod)})` === val) || item.suggestedProduct;
                                                                                if (p) {
                                                                                    e.preventDefault();
                                                                                    skipNextStagedBlurRef.current = true;
                                                                                    const hasModalOptions = Array.isArray(p.options_config) && p.options_config.length > 0;
                                                                                    selectStagedProduct(item.id, p, idx, undefined, undefined, hasModalOptions);
                                                                                    if (!hasModalOptions) {
                                                                                        setActiveRowSearchQuery(null);
                                                                                        setActiveDropdownRowIndex(null);
                                                                                        const nextIdx = idx + 1;
                                                                                        const nextInput = document.getElementById(`sku-input-${nextIdx}`) as HTMLInputElement | null;
                                                                                        if (nextInput) {
                                                                                            nextInput.focus({ preventScroll: true });
                                                                                            nextInput.select();
                                                                                            scrollToStagedRow(nextIdx);
                                                                                        } else {
                                                                                            const confirmBtn = document.getElementById('confirm-inject-button');
                                                                                            if (confirmBtn) {
                                                                                                confirmBtn.focus();
                                                                                                confirmBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                                                                            }
                                                                                        }
                                                                                    }
                                                                                }
                                                                            } else if (e.key === 'Enter') {
                                                                                e.preventDefault();
                                                                                skipNextStagedBlurRef.current = true;
                                                                                const selectedProd = (scoredList && scoredList[focusedDropdownItemIndex]) || products.find(prod => `${prod.name} (${getAccountingIdDisplay(prod)})` === e.currentTarget.value) || item.suggestedProduct;
                                                                                if (selectedProd) {
                                                                                    selectStagedProduct(item.id, selectedProd, idx);
                                                                                }
                                                                                setActiveRowSearchQuery(null);
                                                                                setActiveDropdownRowIndex(null);

                                                                                const nextIdx = idx + 1;
                                                                                const nextInput = document.getElementById(`sku-input-${nextIdx}`) as HTMLInputElement | null;
                                                                                if (nextInput) {
                                                                                    nextInput.focus({ preventScroll: true });
                                                                                    nextInput.select();
                                                                                    scrollToStagedRow(nextIdx);
                                                                                } else {
                                                                                    const confirmBtn = document.getElementById('confirm-inject-button');
                                                                                    if (confirmBtn) {
                                                                                        confirmBtn.focus();
                                                                                        confirmBtn.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                                                                    }
                                                                                }
                                                                            } else if (e.key === 'ArrowDown') {
                                                                                e.preventDefault();
                                                                                if (activeDropdownRowIndex !== idx) {
                                                                                    setActiveDropdownRowIndex(idx);
                                                                                    setFocusedDropdownItemIndex(0);
                                                                                } else if (scoredList.length > 0) {
                                                                                    setFocusedDropdownItemIndex(prev => Math.min(prev + 1, scoredList.length - 1));
                                                                                } else {
                                                                                    const nextIdx = idx + 1;
                                                                                    const nextInput = document.getElementById(`sku-input-${nextIdx}`) as HTMLInputElement | null;
                                                                                    if (nextInput) {
                                                                                        nextInput.focus({ preventScroll: true });
                                                                                        nextInput.select();
                                                                                        scrollToStagedRow(nextIdx);
                                                                                    }
                                                                                }
                                                                            } else if (e.key === 'ArrowUp') {
                                                                                e.preventDefault();
                                                                                if (activeDropdownRowIndex === idx && focusedDropdownItemIndex > 0) {
                                                                                    setFocusedDropdownItemIndex(prev => Math.max(prev - 1, 0));
                                                                                } else {
                                                                                    const prevIdx = idx - 1;
                                                                                    if (prevIdx >= 0) {
                                                                                        const prevInput = document.getElementById(`sku-input-${prevIdx}`) as HTMLInputElement | null;
                                                                                        if (prevInput) {
                                                                                            prevInput.focus({ preventScroll: true });
                                                                                            prevInput.select();
                                                                                            scrollToStagedRow(prevIdx);
                                                                                        }
                                                                                    }
                                                                                }
                                                                            } else if (e.key === 'Escape') {
                                                                                setActiveRowSearchQuery(null);
                                                                                setActiveDropdownRowIndex(null);
                                                                            }
                                                                        }}
                                                                        onChange={(e) => {
                                                                            const val = e.target.value;
                                                                            setActiveDropdownRowIndex(idx);
                                                                            setFocusedDropdownItemIndex(0);
                                                                            setActiveRowSearchQuery(val);
                                                                        }}
                                                                        style={{ 
                                                                            width: '100%', 
                                                                            padding: isActiveRow ? '8px 12px' : '7px 10px', 
                                                                            borderRadius: '9px', 
                                                                            border: isActiveRow 
                                                                                ? '2px solid #2563EB' 
                                                                                : (item.suggestedProduct ? (isConfidenceHigh ? '1.5px solid #E2E8F0' : '1.5px solid #FCD34D') : '1.5px solid #F97316'),
                                                                            fontSize: isActiveRow ? '0.92rem' : '0.86rem',
                                                                            fontWeight: '800',
                                                                            backgroundColor: item.suggestedProduct ? '#FFFFFF' : '#FFFBEB',
                                                                            outline: 'none',
                                                                            boxShadow: isActiveRow ? '0 0 0 3px rgba(37, 99, 235, 0.15)' : '0 1px 2px rgba(0,0,0,0.04)',
                                                                            transition: 'all 0.15s ease'
                                                                        }}
                                                                    />

                                                                    {/* Custom Pareto Floating Dropdown */}
                                                                    {activeDropdownRowIndex === idx && (() => {
                                                                        const currentQuery = (activeDropdownRowIndex === idx && activeRowSearchQuery !== null)
                                                                            ? activeRowSearchQuery 
                                                                            : (item.searchQuery !== undefined ? item.searchQuery : (item.suggestedProduct ? item.suggestedProduct.name : ''));
                                                                        const scoredList = getScoredProductsForQuery(currentQuery);

                                                                        if (scoredList.length === 0) return null;

                                                                        return (
                                                                            <div 
                                                                                id={`dropdown-container-${idx}`}
                                                                                style={{
                                                                                    position: 'absolute',
                                                                                    top: '100%',
                                                                                    marginTop: '4px',
                                                                                    right: 0,
                                                                                    minWidth: '500px',
                                                                                    maxWidth: '580px',
                                                                                    zIndex: 9999,
                                                                                    backgroundColor: 'white',
                                                                                    borderRadius: '14px',
                                                                                    boxShadow: '0 20px 40px -5px rgba(0, 0, 0, 0.28), 0 0 0 1px rgba(0,0,0,0.08)',
                                                                                    border: '1px solid #CBD5E1',
                                                                                    maxHeight: '300px',
                                                                                    overflowY: 'auto'
                                                                                }}
                                                                            >
                                                                                {scoredList.map((p, pIdx) => {
                                                                                    const exc = clientExceptions.find(e => e.product_id === p.id);
                                                                                    const freq = clientFrequentProductMap[p.id];
                                                                                    const isClientHabitual = Boolean(exc || freq);
                                                                                    const isFocused = pIdx === focusedDropdownItemIndex;
                                                                                    const isScarcityLocked = Boolean(scarcityLockedMap[p.id]);
                                                                                    const resolvedPrice = (contractPrices[p.id] !== undefined && contractPrices[p.id] !== null && contractPrices[p.id] > 0)
                                                                                        ? contractPrices[p.id]
                                                                                        : 0;

                                                                                    return (
                                                                                        <div
                                                                                            key={p.id}
                                                                                            id={`dropdown-item-${idx}-${pIdx}`}
                                                                                            onMouseDown={(e) => {
                                                                                                e.preventDefault();
                                                                                                if (isScarcityLocked) {
                                                                                                    showToast(`"${p.name}" no se puede agregar: Insumo bloqueado por escasez.`, 'error');
                                                                                                    return;
                                                                                                }
                                                                                                skipNextStagedBlurRef.current = true;
                                                                                                if (p.options_config?.length > 0) {
                                                                                                    selectStagedProduct(item.id, p, idx, undefined, undefined, true);
                                                                                                } else {
                                                                                                    selectStagedProduct(item.id, p, idx);

                                                                                                    const nextIdx = idx + 1;
                                                                                                    const nextInput = document.getElementById(`sku-input-${nextIdx}`) as HTMLInputElement | null;
                                                                                                    if (nextInput) {
                                                                                                        nextInput.focus({ preventScroll: true });
                                                                                                        nextInput.select();
                                                                                                        scrollToStagedRow(nextIdx);
                                                                                                    }
                                                                                                }
                                                                                            }}
                                                                                            onMouseEnter={() => setFocusedDropdownItemIndex(pIdx)}
                                                                                            style={{
                                                                                                padding: '0.85rem 1.15rem',
                                                                                                cursor: isScarcityLocked ? 'not-allowed' : 'pointer',
                                                                                                borderBottom: '1px solid #F1F5F9',
                                                                                                borderLeft: isFocused ? '5px solid #2563EB' : '5px solid transparent',
                                                                                                display: 'flex',
                                                                                                justifyContent: 'space-between',
                                                                                                alignItems: 'center',
                                                                                                backgroundColor: isScarcityLocked
                                                                                                    ? (isFocused ? '#FEE2E2' : '#FEF2F2')
                                                                                                    : (isFocused ? '#DBEAFE' : (isClientHabitual ? '#F0FDF4' : 'white')),
                                                                                                transition: 'all 0.12s ease-in-out'
                                                                                            }}
                                                                                        >
                                                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                                                                <span style={{ 
                                                                                                    fontWeight: isFocused ? '900' : '700', 
                                                                                                    color: isScarcityLocked ? '#991B1B' : (isFocused ? '#1E3A8A' : '#111827'),
                                                                                                    fontSize: '0.90rem'
                                                                                                }}>
                                                                                                    {p.name} <span style={{ fontSize: '0.82em', color: isFocused ? '#2563EB' : '#6B7280', fontWeight: '600' }}>(ID Contable: {getAccountingIdDisplay(p)})</span>
                                                                                                </span>
                                                                                                {agreementProductIds.size > 0 && (
                                                                                                    agreementProductIds.has(p.id) ? (
                                                                                                        <span style={{ 
                                                                                                            fontSize: '0.66rem', 
                                                                                                            backgroundColor: isFocused ? '#E0E7FF' : '#EEF2FF', 
                                                                                                            color: '#3730A3', 
                                                                                                            padding: '2px 7px', 
                                                                                                            borderRadius: '4px', 
                                                                                                            fontWeight: '800', 
                                                                                                            display: 'inline-flex', 
                                                                                                            alignItems: 'center', 
                                                                                                            gap: '4px',
                                                                                                            border: isFocused ? '1px solid #6366F1' : '1px solid #C7D2FE'
                                                                                                        }}>
                                                                                                            <FileText size={10} style={{ flexShrink: 0 }} /> Convenio
                                                                                                        </span>
                                                                                                    ) : (
                                                                                                        <span style={{ 
                                                                                                            fontSize: '0.66rem', 
                                                                                                            backgroundColor: '#F3F4F6', 
                                                                                                            color: '#4B5563', 
                                                                                                            padding: '2px 6px', 
                                                                                                            borderRadius: '4px', 
                                                                                                            fontWeight: '700', 
                                                                                                            display: 'inline-flex', 
                                                                                                            alignItems: 'center', 
                                                                                                            gap: '4px',
                                                                                                            border: '1px solid #E5E7EB'
                                                                                                        }}>
                                                                                                            <Package size={10} style={{ flexShrink: 0 }} /> Catálogo Libre
                                                                                                        </span>
                                                                                                    )
                                                                                                )}
                                                                                                {isClientHabitual && (
                                                                                                    <span style={{ 
                                                                                                        fontSize: '0.68rem', 
                                                                                                        backgroundColor: isFocused ? '#BBF7D0' : '#DCFCE7', 
                                                                                                        color: '#15803D', 
                                                                                                        padding: '2px 8px', 
                                                                                                        borderRadius: '999px', 
                                                                                                        fontWeight: '800', 
                                                                                                        display: 'inline-flex', 
                                                                                                        alignItems: 'center', 
                                                                                                        gap: '3px',
                                                                                                        border: isFocused ? '1.5px solid #22C55E' : '1px solid #86EFAC'
                                                                                                    }}>
                                                                                                        Habitual {exc?.nickname && exc.nickname.trim().toLowerCase() !== p.name.trim().toLowerCase() ? `(Alias: ${exc.nickname})` : ''}
                                                                                                    </span>
                                                                                                )}
                                                                                                {exc?.substitution_product_id && (() => {
                                                                                                    const subP = products.find(pr => pr.id === exc.substitution_product_id);
                                                                                                    if (!subP) return null;
                                                                                                    return (
                                                                                                        <span style={{
                                                                                                            fontSize: '0.66rem',
                                                                                                            backgroundColor: '#FFFBEB',
                                                                                                            color: '#B45309',
                                                                                                            padding: '2px 6px',
                                                                                                            borderRadius: '6px',
                                                                                                            fontWeight: '800',
                                                                                                            display: 'inline-flex',
                                                                                                            alignItems: 'center',
                                                                                                            gap: '3px',
                                                                                                            border: '1px solid #FDE68A'
                                                                                                        }}>
                                                                                                            <RefreshCw size={10} /> Sustituir por: {subP.name}
                                                                                                        </span>
                                                                                                    );
                                                                                                })()}
                                                                                                {exc?.preferred_options && typeof exc.preferred_options === 'object' && Object.keys(exc.preferred_options).length > 0 && (
                                                                                                    <span style={{ 
                                                                                                        fontSize: '0.66rem', 
                                                                                                        backgroundColor: '#EEF2FF', 
                                                                                                        color: '#4338CA', 
                                                                                                        padding: '2px 6px', 
                                                                                                        borderRadius: '6px', 
                                                                                                        fontWeight: '800', 
                                                                                                        display: 'inline-flex', 
                                                                                                        alignItems: 'center', 
                                                                                                        gap: '3px',
                                                                                                        border: '1px solid #C7D2FE'
                                                                                                    }}>
                                                                                                        <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#4F46E5', display: 'inline-block' }} /> {Object.values(exc.preferred_options).join(' • ')}
                                                                                                    </span>
                                                                                                )}
                                                                                                {exc?.picking_note && exc.picking_note.trim() && (
                                                                                                    <span style={{
                                                                                                        fontSize: '0.66rem',
                                                                                                        backgroundColor: '#ECFDF5',
                                                                                                        color: '#047857',
                                                                                                        padding: '2px 6px',
                                                                                                        borderRadius: '6px',
                                                                                                        fontWeight: '800',
                                                                                                        display: 'inline-flex',
                                                                                                        alignItems: 'center',
                                                                                                        gap: '3px',
                                                                                                        border: '1px solid #A7F3D0'
                                                                                                    }}>
                                                                                                        <FileText size={10} /> Nota: {exc.picking_note.trim()}
                                                                                                    </span>
                                                                                                )}
                                                                                                {isScarcityLocked && (
                                                                                                    <span style={{ fontSize: '0.66rem', backgroundColor: '#FEE2E2', color: '#DC2626', padding: '2px 7px', borderRadius: '4px', border: '1px solid #FCA5A5', fontWeight: '900', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                                                        <PackageX size={11} /> AGOTADO POR ESCASEZ
                                                                                                    </span>
                                                                                                )}
                                                                                            </div>
                                                                                            <span style={{ fontSize: '0.84rem', fontWeight: isFocused ? '800' : '700', color: isFocused ? '#1E40AF' : '#4B5563', flexShrink: 0, marginLeft: '12px' }}>
                                                                                                {formatMoney(resolvedPrice)}/{p.unit_of_measure}
                                                                                                {p.options_config?.length > 0 && (
                                                                                                    <span style={{ 
                                                                                                        marginLeft: '6px', 
                                                                                                        fontSize: '0.72em', 
                                                                                                        backgroundColor: isFocused ? '#FEF08A' : '#FEF3C7', 
                                                                                                        color: '#92400E', 
                                                                                                        padding: '2px 6px', 
                                                                                                        borderRadius: '6px', 
                                                                                                        border: isFocused ? '1px solid #EAB308' : '1px solid #FDE68A', 
                                                                                                        fontWeight: '800',
                                                                                                        display: 'inline-flex',
                                                                                                        alignItems: 'center',
                                                                                                        gap: '3px'
                                                                                                    }}>
                                                                                                        <Settings size={10} /> Opciones
                                                                                                    </span>
                                                                                                )}
                                                                                            </span>
                                                                                        </div>
                                                                                    );
                                                                                })}
                                                                            </div>
                                                                        );
                                                                    })()}
                                                                </td>
                                                                <td style={{ padding: '0.5rem 1rem', textAlign: 'center', width: '28%' }}>
                                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                                                        <input 
                                                                            type="text"
                                                                            id={`staged-qty-input-${idx}`}
                                                                            value={item.quantity}
                                                                            onFocus={(e) => {
                                                                                e.target.select();
                                                                                scrollToStagedRow(idx);
                                                                            }}
                                                                            onKeyDown={(e) => {
                                                                                if (e.key === 'Enter') {
                                                                                    e.preventDefault();
                                                                                    skipNextStagedQtyBlurRef.current = item.id;
                                                                                    const val = evaluateMathExpression(e.currentTarget.value);
                                                                                    setStagedItems(prev => prev.map(row => row.id === item.id ? {
                                                                                        ...row,
                                                                                        quantity: val,
                                                                                        originalQty: val,
                                                                                        originalUnit: row.suggestedProduct?.unit_of_measure || 'Kg',
                                                                                        conversion_factor: 1,
                                                                                        isManuallyEditedQty: true,
                                                                                        _conversionApplied: true,
                                                                                        isConfirmed: true
                                                                                    } : row));
                                                                                    const nextIdx = idx + 1;
                                                                                    const nextInput = document.getElementById(`sku-input-${nextIdx}`) as HTMLInputElement | null;
                                                                                    if (nextInput) {
                                                                                        nextInput.focus();
                                                                                        nextInput.select();
                                                                                        scrollToStagedRow(nextIdx);
                                                                                    } else {
                                                                                        document.getElementById('confirm-inject-button')?.focus();
                                                                                    }
                                                                                }
                                                                            }}
                                                                            onBlur={(e) => {
                                                                                if (skipNextStagedQtyBlurRef.current === item.id) {
                                                                                    skipNextStagedQtyBlurRef.current = null;
                                                                                    return;
                                                                                }
                                                                                const val = evaluateMathExpression(e.currentTarget.value);
                                                                                setStagedItems(prev => prev.map(row => row.id === item.id ? {
                                                                                    ...row,
                                                                                    quantity: val,
                                                                                    originalQty: val,
                                                                                    originalUnit: row.suggestedProduct?.unit_of_measure || 'Kg',
                                                                                    conversion_factor: 1,
                                                                                    isManuallyEditedQty: true,
                                                                                    _conversionApplied: true,
                                                                                    isConfirmed: true
                                                                                } : row));
                                                                            }}
                                                                            onChange={(e) => {
                                                                                const rawVal = e.target.value;
                                                                                const val = evaluateMathExpression(rawVal);
                                                                                setStagedItems(prev => prev.map(row => row.id === item.id ? {
                                                                                    ...row,
                                                                                    quantity: rawVal,
                                                                                    originalQty: val,
                                                                                    originalUnit: row.suggestedProduct?.unit_of_measure || 'Kg',
                                                                                    conversion_factor: 1,
                                                                                    isManuallyEditedQty: true,
                                                                                    _conversionApplied: true,
                                                                                    isConfirmed: true
                                                                                } : row));
                                                                            }}
                                                                            style={{ 
                                                                                width: '75px', 
                                                                                padding: '9px', 
                                                                                borderRadius: '8px', 
                                                                                border: '2px solid #E2E8F0', 
                                                                                textAlign: 'center',
                                                                                fontWeight: '800',
                                                                                fontSize: '1rem',
                                                                                backgroundColor: 'white'
                                                                            }}
                                                                        />

                                                                        {/* Unit & Unit Price Display (Parity with EmailDraftsModule) */}
                                                                        {(() => {
                                                                            const matchedProd = item.suggestedProduct;
                                                                            const resolvedUnitPrice = matchedProd 
                                                                                ? (contractPrices[matchedProd.id] !== undefined && contractPrices[matchedProd.id] !== null && contractPrices[matchedProd.id] > 0 
                                                                                    ? contractPrices[matchedProd.id] 
                                                                                    : (item.price || 0))
                                                                                : (item.price || 0);
                                                                            const qtyNum = parseFloat(item.quantity?.toString().replace(',', '.') || '0') || 0;
                                                                            const lineSubtotal = resolvedUnitPrice * qtyNum;

                                                                            return (
                                                                                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', minWidth: '65px', maxWidth: '110px', overflow: 'hidden' }}>
                                                                                    <span style={{ fontSize: '0.80rem', fontWeight: '800', color: '#334155', lineHeight: '1.1', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                                                        {(() => {
                                                                                            const rawUnit = (item.originalUnit || item.unit || '').trim();
                                                                                            const rawLower = rawUnit.toLowerCase();
                                                                                            const isGenericUnit = !rawUnit || rawLower === 'unidad' || rawLower === 'und' || rawLower === 'uds' || rawLower === 'unidades' || rawLower === 'u';
                                                                                            if (matchedProd) {
                                                                                                if (item.conversion_factor && item.conversion_factor !== 1) {
                                                                                                    return item.originalUnit || item.unit || matchedProd.unit_of_measure || 'Kg';
                                                                                                }
                                                                                                if (isGenericUnit || matchedProd.unit_of_measure) {
                                                                                                    return matchedProd.unit_of_measure || 'Kg';
                                                                                                }
                                                                                            }
                                                                                            return item.originalUnit || item.unit || (matchedProd ? matchedProd.unit_of_measure : 'Kg');
                                                                                        })()}
                                                                                    </span>
                                                                                    {matchedProd ? (
                                                                                        resolvedUnitPrice > 0 ? (
                                                                                            <span 
                                                                                                style={{ 
                                                                                                    fontSize: '0.68rem', 
                                                                                                    fontWeight: '800', 
                                                                                                    color: '#15803D', 
                                                                                                    backgroundColor: '#F0FDF4', 
                                                                                                    border: '1px solid #BBF7D0',
                                                                                                    padding: '1px 5px', 
                                                                                                    borderRadius: '4px', 
                                                                                                    marginTop: '2px', 
                                                                                                    whiteSpace: 'nowrap', 
                                                                                                    display: 'inline-flex', 
                                                                                                    alignItems: 'center', 
                                                                                                    gap: '2px',
                                                                                                    cursor: 'default'
                                                                                                }} 
                                                                                                title={`Precio unitario: ${formatMoney(resolvedUnitPrice)} | Subtotal: ${formatMoney(lineSubtotal)}`}
                                                                                            >
                                                                                                {formatMoney(resolvedUnitPrice)}
                                                                                            </span>
                                                                                        ) : (
                                                                                            <span 
                                                                                                style={{ 
                                                                                                    fontSize: '0.65rem', 
                                                                                                    fontWeight: '800', 
                                                                                                    color: '#DC2626', 
                                                                                                    backgroundColor: '#FEF2F2', 
                                                                                                    border: '1px solid #FECACA', 
                                                                                                    padding: '1px 4px', 
                                                                                                    borderRadius: '4px', 
                                                                                                    marginTop: '2px', 
                                                                                                    whiteSpace: 'nowrap', 
                                                                                                    cursor: 'default'
                                                                                                }} 
                                                                                                title="Este producto no tiene precio asignado en catálogo ni acuerdo contractual ($0)"
                                                                                            >
                                                                                                SIN PRECIO
                                                                                            </span>
                                                                                        )
                                                                                    ) : (
                                                                                        <span style={{ fontSize: '0.65rem', color: '#94A3B8', fontWeight: '600', marginTop: '2px' }}>
                                                                                            -
                                                                                        </span>
                                                                                    )}
                                                                                </div>
                                                                            );
                                                                        })()}
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>

                                            {/* Hallazgo 6: Botón para Agregar Ítem Manual en la Mesa de Trabajo */}
                                            <div style={{ padding: '0.85rem 1rem', display: 'flex', justifyContent: 'center', backgroundColor: '#F8FAFC', borderTop: '1.5px dashed #CBD5E1' }}>
                                                <button
                                                    id="add-staged-manual-item-button"
                                                    type="button"
                                                    onClick={handleAddStagedRow}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '8px',
                                                        padding: '9px 18px',
                                                        borderRadius: '10px',
                                                        border: '1.5px dashed #0D9488',
                                                        backgroundColor: '#F0FDFA',
                                                        color: '#0F766E',
                                                        fontSize: '0.88rem',
                                                        fontWeight: '800',
                                                        cursor: 'pointer',
                                                        transition: 'all 0.2s'
                                                    }}
                                                    onMouseEnter={e => {
                                                        e.currentTarget.style.backgroundColor = '#CCFBF1';
                                                        e.currentTarget.style.borderColor = '#0F766E';
                                                    }}
                                                    onMouseLeave={e => {
                                                        e.currentTarget.style.backgroundColor = '#F0FDFA';
                                                        e.currentTarget.style.borderColor = '#0D9488';
                                                    }}
                                                >
                                                    <Plus size={16} strokeWidth={2.5} />
                                                    <span>+ Agregar Ítem Manual a la Mesa de Trabajo</span>
                                                </button>
                                            </div>

                                            {/* Bottom Spacer: Gives the scroll container guaranteed room to anchor any row to the top */}
                                            <div style={{ height: '380px', pointerEvents: 'none' }} />
                                        </div>
                                    </div>

                                    {/* Escenario 587: Cintillo de salto de día no hábil + chip de deshacer Express HOY en Mesa IA (isStaging) */}
                                    {(() => {
                                        const todayBogotaStaging = getBogotaDateString();
                                        const effectiveStagingDate = deliveryDate || minDeliveryDate;
                                        const showJumpBanner = hasNonWorkingDayJump(effectiveStagingDate, todayBogotaStaging);
                                        const showExpressUndo =
                                            !showJumpBanner &&
                                            isSameDayExpress &&
                                            Boolean(minDeliveryDate && minDeliveryDate > todayBogotaStaging);
                                        if (!showJumpBanner && !showExpressUndo) return null;
                                        const todayOperational = isValidDeliveryDate(
                                            todayBogotaStaging,
                                            allowSundaysDelivery,
                                            allowHolidaysDelivery,
                                            storeVacationConfig
                                        ).valid;
                                        return (
                                            <div style={{
                                                padding: '0.65rem 2rem',
                                                backgroundColor: showJumpBanner ? '#FFFBEB' : '#ECFDF5',
                                                borderTop: showJumpBanner ? '1px solid #FDE68A' : '1px solid #A7F3D0',
                                                color: showJumpBanner ? '#92400E' : '#065F46',
                                                fontSize: '0.78rem',
                                                fontWeight: 700,
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                gap: '10px',
                                                flexWrap: 'wrap',
                                            }}>
                                                {showJumpBanner ? (
                                                    <>
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                            <AlertTriangle size={14} style={{ flexShrink: 0, color: '#D97706' }} />
                                                            Salto por día no hábil · Entrega programada: <strong>{formatShortDeliveryDateLabel(effectiveStagingDate)}</strong>
                                                        </span>
                                                        {todayOperational && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setIsSameDayExpress(true);
                                                                    setDayRestrictionExceptionDate(null);
                                                                    setDeliveryDate(todayBogotaStaging);
                                                                }}
                                                                style={{
                                                                    padding: '4px 10px',
                                                                    borderRadius: '8px',
                                                                    border: '1px solid #D97706',
                                                                    backgroundColor: '#FEF3C7',
                                                                    color: '#92400E',
                                                                    fontSize: '0.74rem',
                                                                    fontWeight: 800,
                                                                    cursor: 'pointer',
                                                                }}
                                                            >
                                                                Cambiar entrega a HOY
                                                            </button>
                                                        )}
                                                    </>
                                                ) : (
                                                    <>
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                            <Zap size={14} style={{ flexShrink: 0, color: '#059669' }} />
                                                            Entrega Express HOY activa ({formatShortDeliveryDateLabel(todayBogotaStaging)})
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setIsSameDayExpress(false);
                                                                setDeliveryDate(minDeliveryDate);
                                                            }}
                                                            style={{
                                                                padding: '4px 10px',
                                                                borderRadius: '8px',
                                                                border: '1px solid #059669',
                                                                backgroundColor: '#FFFFFF',
                                                                color: '#065F46',
                                                                fontSize: '0.74rem',
                                                                fontWeight: 800,
                                                                cursor: 'pointer',
                                                            }}
                                                        >
                                                            Restaurar {formatShortDeliveryDateLabel(minDeliveryDate)}
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        );
                                    })()}

                                    {/* Mesa de Trabajo Footer */}
                                    <div style={{ 
                                        padding: '1.5rem 2rem', 
                                        backgroundColor: '#F8FAFC', 
                                        borderTop: '1px solid #E2E8F0',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center'
                                    }}>
                                        <button 
                                            onClick={() => { 
                                                setIsStaging(false); 
                                                setStagedItems([]); 
                                                setUploadedFile(null);
                                                if (uploadedFileUrl) {
                                                    URL.revokeObjectURL(uploadedFileUrl);
                                                    setUploadedFileUrl(null);
                                                }
                                            }}
                                            style={{ padding: '10px 20px', borderRadius: '12px', border: '1px solid #CBD5E1', backgroundColor: 'white', color: '#64748B', fontWeight: '700', cursor: 'pointer' }}
                                        >
                                            Cancelar y Limpiar
                                        </button>
                                        <div style={{ display: 'flex', gap: '1rem', alignItems: 'center' }}>
                                            <div style={{ textAlign: 'right', marginRight: '1rem' }}>
                                                <div style={{ fontSize: '0.7rem', fontWeight: '800', color: '#94A3B8', textTransform: 'uppercase' }}>Items / Total Estimado</div>
                                                <div style={{ fontSize: '0.95rem', fontWeight: '900', color: '#1E293B', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '6px' }}>
                                                    <span>{stagedItems.length} productos</span>
                                                    {(() => {
                                                        const stagedTotalEstimated = stagedItems.reduce((acc, it) => {
                                                            const p = it.suggestedProduct;
                                                            if (!p) return acc;
                                                            const price = (contractPrices[p.id] !== undefined && contractPrices[p.id] !== null && contractPrices[p.id] > 0)
                                                                ? contractPrices[p.id]
                                                                : (it.price || 0);
                                                            const q = parseFloat(it.quantity?.toString().replace(',', '.') || '0') || 0;
                                                            return acc + (price * q);
                                                        }, 0);
                                                        return stagedTotalEstimated > 0 ? (
                                                            <span style={{ color: '#059669', fontSize: '0.92em', backgroundColor: '#ECFDF5', padding: '1px 8px', borderRadius: '6px', border: '1px solid #A7F3D0' }}>
                                                                {formatMoney(stagedTotalEstimated)}
                                                            </span>
                                                        ) : null;
                                                    })()}
                                                </div>
                                            </div>
                                            {stagedItems.some(i => i.deliverySchedule) && (
                                                <button 
                                                    type="button"
                                                    onClick={() => {
                                                        const secItem = stagedItems.find(i => i.deliverySchedule);
                                                        const baseDate = deliveryDate || getBogotaDateString();
                                                        setMultiOrderDate1(baseDate);
                                                        if (secItem) {
                                                            const calcDate = calculateTargetDeliveryDate(baseDate, secItem.deliverySchedule);
                                                            setMultiOrderDate2(calcDate);
                                                        }
                                                        setShowMultiOrderModal(true);
                                                    }}
                                                    style={{ 
                                                        padding: '12px 24px', 
                                                        borderRadius: '14px', 
                                                        border: 'none', 
                                                        backgroundColor: '#D97706', 
                                                        color: 'white', 
                                                        fontWeight: '900', 
                                                        fontSize: '0.95rem', 
                                                        cursor: 'pointer',
                                                        boxShadow: '0 8px 15px -3px rgba(217, 119, 6, 0.35)',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '8px',
                                                        transition: 'all 0.2s'
                                                    }}
                                                    onMouseEnter={e => e.currentTarget.style.transform = 'scale(1.02)'}
                                                    onMouseLeave={e => e.currentTarget.style.transform = 'scale(1)'}
                                                >
                                                    <Sparkles size={16} strokeWidth={2} />
                                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Zap size={14} /> Generar 2 Pedidos Relacionados</span>
                                                </button>
                                            )}
                                            {/* Hallazgo 2: Botón de Creación Inmediata Directa (1 Clic) */}
                                            <button
                                                id="direct-confirm-order-button"
                                                type="button"
                                                onClick={handleDirectConfirmOrder}
                                                disabled={isDirectConfirming || isConfirmingImport}
                                                style={{
                                                    padding: '12px 24px',
                                                    borderRadius: '14px',
                                                    border: 'none',
                                                    backgroundColor: isDirectConfirming ? '#0D9488' : '#0F766E',
                                                    color: 'white',
                                                    fontWeight: '900',
                                                    fontSize: '0.95rem',
                                                    cursor: (isDirectConfirming || isConfirmingImport) ? 'not-allowed' : 'pointer',
                                                    opacity: (isDirectConfirming || isConfirmingImport) ? 0.85 : 1,
                                                    boxShadow: '0 8px 15px -3px rgba(15, 118, 110, 0.35)',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '8px',
                                                    transition: 'all 0.2s'
                                                }}
                                                onMouseEnter={e => { if (!isDirectConfirming && !isConfirmingImport) e.currentTarget.style.transform = 'scale(1.02)'; }}
                                                onMouseLeave={e => { if (!isDirectConfirming && !isConfirmingImport) e.currentTarget.style.transform = 'scale(1)'; }}
                                            >
                                                {isDirectConfirming ? (
                                                    <>
                                                        <Loader2 size={16} className="animate-spin" />
                                                        <span>Creando Pedido Inmediato...</span>
                                                    </>
                                                ) : (
                                                    <>
                                                        <CheckCircle2 size={16} strokeWidth={2.5} />
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Zap size={14} /> Confirmar y Crear Pedido Inmediato{(deliveryDate || minDeliveryDate) ? ` · Entrega: ${formatShortDeliveryDateLabel(deliveryDate || minDeliveryDate)}` : ''}</span>
                                                    </>
                                                )}
                                            </button>
                                            <button 
                                                id="confirm-inject-button"
                                                onClick={handleConfirmImport}
                                                disabled={isConfirmingImport || isDirectConfirming}
                                                style={{ 
                                                    padding: '12px 28px', 
                                                    borderRadius: '14px', 
                                                    border: 'none', 
                                                    backgroundColor: isConfirmingImport ? '#047857' : '#059669', 
                                                    color: 'white', 
                                                    fontWeight: '800', 
                                                    fontSize: '1rem', 
                                                    cursor: (isConfirmingImport || isDirectConfirming) ? 'not-allowed' : 'pointer',
                                                    opacity: (isConfirmingImport || isDirectConfirming) ? 0.85 : 1,
                                                    boxShadow: '0 10px 15px -3px rgba(5, 150, 105, 0.3)',
                                                    transition: 'all 0.2s',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '8px'
                                                }}
                                                onMouseEnter={e => { if (!isConfirmingImport && !isDirectConfirming) e.currentTarget.style.transform = 'scale(1.02)'; }}
                                                onMouseLeave={e => { if (!isConfirmingImport && !isDirectConfirming) e.currentTarget.style.transform = 'scale(1)'; }}
                                            >
                                                {isConfirmingImport ? (
                                                    <>
                                                        <Loader2 size={16} className="animate-spin" />
                                                        <span>Inyectando y Procesando...</span>
                                                    </>
                                                ) : (
                                                    <>
                                                        <Sparkles size={16} strokeWidth={2} />
                                                        <span>Confirmar e Inyectar al Pedido</span>
                                                    </>
                                                )}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>
                        )}

                        {/* SDD §7.5.8: PANEL DE REPOSICIÓN POR CALIDAD ($0 COP) Y VINCULACIÓN A PEDIDO PADRE */}
                        {orderNature === 'replacement' && (
                            <div style={{
                                marginBottom: '1.25rem',
                                padding: '1.2rem',
                                backgroundColor: '#F5F3FF',
                                border: '1.8px solid #C4B5FD',
                                borderRadius: '12px',
                                boxShadow: '0 2px 8px rgba(109, 40, 217, 0.08)'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '8px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: '#EDE9FE', color: '#6D28D9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                            <RotateCcw size={18} strokeWidth={2.5} />
                                        </div>
                                        <div>
                                            <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: '800', color: '#4C1D95' }}>
                                                Reposición por Calidad • Amparo de Garantía ($0 COP)
                                            </h3>
                                            <p style={{ margin: '2px 0 0', fontSize: '0.75rem', color: '#6D28D9' }}>
                                                Este pedido se generará a $0 COP con folio independiente y respaldará legalmente al pedido original seleccionado.
                                            </p>
                                        </div>
                                    </div>
                                    {parentOrderFriendlyId && (
                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', backgroundColor: '#DDD6FE', padding: '4px 10px', borderRadius: '20px', fontSize: '0.75rem', fontWeight: '800', color: '#4C1D95' }}>
                                            <ShieldCheck size={14} />
                                            <span>Vinculado a Pedido #{parentOrderFriendlyId}</span>
                                        </div>
                                    )}
                                </div>

                                {/* SELECTOR DE PEDIDO ORIGINAL */}
                                {!activeCustomerId ? (
                                    <div style={{ padding: '0.75rem', backgroundColor: '#FFFFFF', borderRadius: '8px', border: '1px dashed #A78BFA', fontSize: '0.8rem', color: '#6D28D9', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <Info size={16} />
                                        <span>Por favor selecciona primero un Cliente (Institucional o Hogar) para listar sus pedidos anteriores y asociar la reposición.</span>
                                    </div>
                                ) : loadingPastOrders ? (
                                    <div style={{ padding: '0.75rem', backgroundColor: '#FFFFFF', borderRadius: '8px', border: '1px solid #E9D5FF', fontSize: '0.8rem', color: '#6D28D9', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <Loader2 size={16} className="animate-spin" />
                                        <span>Buscando historial de pedidos de este cliente...</span>
                                    </div>
                                ) : clientPastOrders.length === 0 ? (
                                    <div style={{ padding: '0.75rem', backgroundColor: '#FFFFFF', borderRadius: '8px', border: '1px dashed #A78BFA', fontSize: '0.8rem', color: '#6D28D9', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <AlertCircle size={16} />
                                        <span>No se registraron pedidos anteriores para este cliente. Si es una excepción directa, escribe el folio original en las notas administrativas.</span>
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                        <div>
                                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#5B21B6', textTransform: 'uppercase', marginBottom: '0.35rem' }}>
                                                Seleccionar Pedido Original a Reponer <span style={{ color: '#DC2626' }}>*</span>
                                            </label>
                                            <select
                                                value={parentOrderId || ''}
                                                onChange={(e) => {
                                                    const selId = e.target.value;
                                                    setParentOrderId(selId);
                                                    const matched = clientPastOrders.find(o => o.id === selId);
                                                    if (matched) {
                                                        setParentOrderFriendlyId(String(matched.sequence_id));
                                                    } else {
                                                        setParentOrderFriendlyId(null);
                                                    }
                                                }}
                                                style={{
                                                    width: '100%',
                                                    padding: '0.65rem 0.85rem',
                                                    borderRadius: '8px',
                                                    border: '1.5px solid #8B5CF6',
                                                    backgroundColor: '#FFFFFF',
                                                    fontSize: '0.85rem',
                                                    fontWeight: '700',
                                                    color: '#1E1B4B',
                                                    outline: 'none',
                                                    cursor: 'pointer'
                                                }}
                                            >
                                                <option value="">-- Elige el pedido original que presentó novedad ({clientPastOrders.length} encontrados) --</option>
                                                {clientPastOrders.map(p => {
                                                    const pDate = p.delivery_date || p.created_at?.split('T')[0];
                                                    const pItemsCount = p.order_items?.length || 0;
                                                    return (
                                                        <option key={p.id} value={p.id}>
                                                            Pedido #{p.sequence_id} · Entrega: {pDate} · Total: {formatMoney(p.total)} · {pItemsCount} productos · ({p.status || 'Registrado'})
                                                        </option>
                                                    );
                                                })}
                                            </select>
                                        </div>

                                        {parentOrderId && (() => {
                                            const selOrder = clientPastOrders.find(o => o.id === parentOrderId);
                                            if (!selOrder) return null;
                                            return (
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#FFFFFF', padding: '0.65rem 0.85rem', borderRadius: '8px', border: '1px solid #DDD6FE', flexWrap: 'wrap', gap: '8px' }}>
                                                    <div style={{ fontSize: '0.78rem', color: '#4C1D95' }}>
                                                        <strong>Pedido #{selOrder.sequence_id}</strong> · {selOrder.order_items?.length || 0} ítems registrados · Total original: {formatMoney(selOrder.total)}
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleImportItemsFromParentOrder(selOrder)}
                                                        style={{
                                                            backgroundColor: '#7C3AED',
                                                            color: '#FFFFFF',
                                                            border: 'none',
                                                            padding: '0.4rem 0.75rem',
                                                            borderRadius: '6px',
                                                            fontSize: '0.75rem',
                                                            fontWeight: '800',
                                                            cursor: 'pointer',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '6px',
                                                            boxShadow: '0 1px 3px rgba(124, 58, 237, 0.3)'
                                                        }}
                                                    >
                                                        <Sparkles size={13} />
                                                        <span>Importar ítems de este pedido a $0 COP</span>
                                                    </button>
                                                </div>
                                            );
                                        })()}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* PANEL DE FORMATO OBSEQUIO (INSTITUCIONAL Y HOGAR CON PRECIO INTERNO) */}
                        {isGiftOrder && orderNature !== 'replacement' && (
                            <div style={{
                                marginBottom: '1.25rem',
                                padding: '1.1rem 1.25rem',
                                backgroundColor: '#FAF5FF',
                                border: '1.8px solid #D8B4FE',
                                borderRadius: '12px',
                                boxShadow: '0 2px 8px rgba(124, 58, 237, 0.08)'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '8px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                        <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: '#F3E8FF', color: '#7C3AED', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                            <Gift size={18} strokeWidth={2.4} />
                                        </div>
                                        <div>
                                            <h3 style={{ margin: 0, fontSize: '0.92rem', fontWeight: '800', color: '#581C87' }}>
                                                Formato de Obsequio Activo • Precio Interno Registrado
                                            </h3>
                                            <p style={{ margin: '2px 0 0', fontSize: '0.74rem', color: '#6B21A8' }}>
                                                El sistema guarda internamente el valor real de los productos, pero la Remisión de Entrega impresa saldrá sin precios ($0 en puerta).
                                            </p>
                                        </div>
                                    </div>
                                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#F3E8FF', border: '1px solid #C084FC', padding: '4px 10px', borderRadius: '20px', fontSize: '0.72rem', fontWeight: '800', color: '#581C87' }}>
                                        <CheckCircle2 size={13} />
                                        <span>Remisión de Entrega $0</span>
                                    </span>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0.75rem', backgroundColor: '#FFFFFF', padding: '0.85rem', borderRadius: '8px', border: '1px solid #E9D5FF' }}>
                                    <div>
                                        <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.7rem', fontWeight: '800', color: '#581C87', textTransform: 'uppercase', marginBottom: '4px' }}>
                                            <User size={11} /> Destinatario (Quien recibe en puerta)
                                        </label>
                                        <input
                                            type="text"
                                            value={giftRecipientName}
                                            onChange={(e) => setGiftRecipientName(e.target.value)}
                                            placeholder="Opcional: Nombre de quien recibe el regalo..."
                                            style={{ width: '100%', padding: '0.45rem 0.65rem', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '0.78rem', color: '#0F172A' }}
                                        />
                                    </div>
                                    <div>
                                        <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.7rem', fontWeight: '800', color: '#581C87', textTransform: 'uppercase', marginBottom: '4px' }}>
                                            <Phone size={11} /> Teléfono del Destinatario
                                        </label>
                                        <input
                                            type="text"
                                            value={giftRecipientPhone}
                                            onChange={(e) => setGiftRecipientPhone(e.target.value)}
                                            placeholder="Opcional: Celular de contacto en entrega..."
                                            style={{ width: '100%', padding: '0.45rem 0.65rem', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '0.78rem', color: '#0F172A' }}
                                        />
                                    </div>
                                    <div>
                                        <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.7rem', fontWeight: '800', color: '#581C87', textTransform: 'uppercase', marginBottom: '4px' }}>
                                            <MessageSquare size={11} /> Nota / Dedicatoria de Obsequio
                                        </label>
                                        <input
                                            type="text"
                                            value={giftMessage}
                                            onChange={(e) => setGiftMessage(e.target.value)}
                                            placeholder="Opcional: Mensaje o referencia de obsequio..."
                                            style={{ width: '100%', padding: '0.45rem 0.65rem', borderRadius: '6px', border: '1px solid #CBD5E1', fontSize: '0.78rem', color: '#0F172A' }}
                                        />
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* 2. PRODUCT SEARCH (Visible only if NOT importing a document) */}
                        {originSource !== 'file_upload' && (
                            <div style={{ marginBottom: '1.25rem', position: 'relative' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                                    <label style={{ fontSize: '0.75rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                        Buscar y Agregar Productos
                                    </label>
                                    <span style={{ fontSize: '0.7rem', color: '#94A3B8', fontWeight: '600' }}>
                                        Navega con <kbd style={{ padding: '1px 4px', backgroundColor: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: '4px', fontSize: '0.65rem' }}>↓</kbd> <kbd style={{ padding: '1px 4px', backgroundColor: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: '4px', fontSize: '0.65rem' }}>↑</kbd> y pulsa <kbd style={{ padding: '1px 4px', backgroundColor: '#F1F5F9', border: '1px solid #CBD5E1', borderRadius: '4px', fontSize: '0.65rem' }}>Enter</kbd>
                                    </span>
                                </div>
                                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                    <Search size={16} style={{ position: 'absolute', left: '0.75rem', color: '#94A3B8', pointerEvents: 'none' }} />
                                    <input
                                        ref={productSearchInputRef}
                                        type="text"
                                        placeholder="Escribe el nombre o código del producto (ej: Tomate Chonto, Papa, Cebolla)..."
                                        value={productSearch} 
                                        onChange={e => { setProductSearch(e.target.value); setFocusedProductIndex(0); }}
                                        onKeyDown={handleProductSearchKeyDown}
                                        style={{
                                            width: '100%',
                                            height: '40px',
                                            padding: '0 2.2rem 0 2.3rem',
                                            borderRadius: '8px',
                                            border: '1px solid #CBD5E1',
                                            backgroundColor: '#F8FAFC',
                                            fontSize: '0.88rem',
                                            color: '#1E293B',
                                            outline: 'none',
                                            transition: 'all 0.15s ease'
                                        }}
                                        onFocus={(e) => {
                                            e.target.style.borderColor = '#0D7A57';
                                            e.target.style.backgroundColor = '#FFFFFF';
                                            e.target.style.boxShadow = '0 0 0 3px rgba(13, 122, 87, 0.12)';
                                            if (e.target.value.trim().length >= 2) {
                                                setFocusedProductIndex(0);
                                            }
                                        }}
                                        onBlur={(e) => {
                                            e.target.style.borderColor = '#CBD5E1';
                                            e.target.style.backgroundColor = '#F8FAFC';
                                            e.target.style.boxShadow = 'none';
                                        }}
                                    />
                                    {productSearch && (
                                        <button
                                            type="button"
                                            onClick={() => { setProductSearch(''); productSearchInputRef.current?.focus(); }}
                                            style={{
                                                position: 'absolute',
                                                right: '0.65rem',
                                                background: 'none',
                                                border: 'none',
                                                color: '#94A3B8',
                                                cursor: 'pointer',
                                                padding: '3px',
                                                display: 'flex',
                                                alignItems: 'center'
                                            }}
                                            title="Limpiar búsqueda"
                                        >
                                            <X size={15} />
                                        </button>
                                    )}
                                </div>

                            {filteredProducts.length > 0 && (
                                <div 
                                    ref={productSuggestionsListRef}
                                    style={{
                                        position: 'absolute', top: '100%', left: 0, right: 0, zIndex: 10,
                                        backgroundColor: 'white', border: '1px solid #E5E7EB', borderRadius: '12px',
                                        boxShadow: '0 10px 15px -3px rgba(0, 0, 0, 0.15)', marginTop: '0.5rem',
                                        maxHeight: '280px', overflowY: 'auto'
                                    }}
                                >
                                    {filteredProducts.map((p, idx) => {
                                        const isScarcityLocked = Boolean(scarcityLockedMap[p.id]);
                                        const exc = clientExceptions.find(e => e.product_id === p.id);
                                        const freq = clientFrequentProductMap[p.id];
                                        const isClientHabitual = Boolean(exc || freq);
                                        const isFocused = idx === focusedProductIndex;

                                        return (
                                            <div
                                                key={p.id}
                                                id={`main-product-suggestion-${idx}`}
                                                onClick={() => handleProductClick(p)}
                                                onMouseEnter={() => setFocusedProductIndex(idx)}
                                                style={{
                                                    padding: '0.9rem 1.15rem',
                                                    cursor: isScarcityLocked ? 'not-allowed' : 'pointer',
                                                    borderBottom: '1px solid #E2E8F0',
                                                    borderLeft: isFocused ? '6px solid #2563EB' : '6px solid transparent',
                                                    display: 'flex',
                                                    justifyContent: 'space-between',
                                                    alignItems: 'center',
                                                    backgroundColor: isScarcityLocked
                                                        ? (isFocused ? '#FEE2E2' : '#FEF2F2')
                                                        : (isFocused 
                                                            ? '#DBEAFE' 
                                                            : (isClientHabitual ? '#F0FDF4' : 'white')),
                                                    boxShadow: isFocused ? 'inset 0 0 0 1px #93C5FD, 0 2px 4px rgba(37, 99, 235, 0.08)' : 'none',
                                                    transition: 'all 0.12s ease-in-out',
                                                    opacity: isScarcityLocked ? 0.85 : 1
                                                }}
                                            >
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                    <span style={{ 
                                                        fontWeight: isFocused ? '900' : '700', 
                                                        color: isScarcityLocked ? '#991B1B' : (isFocused ? '#1E3A8A' : '#111827') 
                                                    }}>
                                                        {p.name} <span style={{ fontSize: '0.8em', color: isFocused ? '#2563EB' : '#6B7280', fontWeight: '600' }}>(ID Contable: {getAccountingIdDisplay(p)})</span>
                                                    </span>
                                                    {agreementProductIds.size > 0 && (
                                                        agreementProductIds.has(p.id) ? (
                                                            <span style={{ 
                                                                fontSize: '0.66rem', 
                                                                backgroundColor: isFocused ? '#E0E7FF' : '#EEF2FF', 
                                                                color: '#3730A3', 
                                                                padding: '2px 7px', 
                                                                borderRadius: '4px', 
                                                                fontWeight: '800', 
                                                                display: 'inline-flex', 
                                                                alignItems: 'center', 
                                                                gap: '4px',
                                                                border: isFocused ? '1px solid #6366F1' : '1px solid #C7D2FE'
                                                            }}>
                                                                <FileText size={10} style={{ flexShrink: 0 }} /> Convenio
                                                            </span>
                                                        ) : (
                                                            <span style={{ 
                                                                fontSize: '0.66rem', 
                                                                backgroundColor: '#F3F4F6', 
                                                                color: '#4B5563', 
                                                                padding: '2px 6px', 
                                                                borderRadius: '4px', 
                                                                fontWeight: '700', 
                                                                display: 'inline-flex', 
                                                                alignItems: 'center', 
                                                                gap: '4px',
                                                                border: '1px solid #E5E7EB'
                                                            }}>
                                                                <Package size={10} style={{ flexShrink: 0 }} /> Fuera de Convenio (Institucional)
                                                            </span>
                                                        )
                                                    )}
                                                    {isClientHabitual && (
                                                        <span style={{ 
                                                            fontSize: '0.7rem', 
                                                            backgroundColor: isFocused ? '#BBF7D0' : '#DCFCE7', 
                                                            color: '#15803D', 
                                                            padding: '2px 8px', 
                                                            borderRadius: '999px', 
                                                            fontWeight: '800', 
                                                            display: 'inline-flex', 
                                                            alignItems: 'center', 
                                                            gap: '4px',
                                                            border: isFocused ? '1.5px solid #22C55E' : '1px solid #86EFAC'
                                                        }}>
                                                            Habitual {exc?.nickname && exc.nickname.trim().toLowerCase() !== p.name.trim().toLowerCase() ? `(Alias: ${exc.nickname})` : ''}
                                                        </span>
                                                    )}
                                                    {exc?.substitution_product_id && (() => {
                                                        const subP = products.find(pr => pr.id === exc.substitution_product_id);
                                                        if (!subP) return null;
                                                        return (
                                                            <span style={{
                                                                fontSize: '0.68rem',
                                                                backgroundColor: '#FFFBEB',
                                                                color: '#B45309',
                                                                padding: '2px 7px',
                                                                borderRadius: '6px',
                                                                fontWeight: '800',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '3px',
                                                                border: '1px solid #FDE68A'
                                                            }}>
                                                                <RefreshCw size={11} /> Sustituir por: {subP.name}
                                                            </span>
                                                        );
                                                    })()}
                                                    {exc?.preferred_options && typeof exc.preferred_options === 'object' && Object.keys(exc.preferred_options).length > 0 && (
                                                        <span style={{ 
                                                            fontSize: '0.68rem', 
                                                            backgroundColor: '#EEF2FF', 
                                                            color: '#4338CA', 
                                                            padding: '2px 7px', 
                                                            borderRadius: '6px', 
                                                            fontWeight: '800', 
                                                            display: 'inline-flex', 
                                                            alignItems: 'center', 
                                                            gap: '3px',
                                                            border: '1px solid #C7D2FE'
                                                        }}>
                                                            <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#4F46E5', display: 'inline-block' }} /> {Object.values(exc.preferred_options).join(' • ')}
                                                        </span>
                                                    )}
                                                    {exc?.picking_note && exc.picking_note.trim() && (
                                                        <span style={{
                                                            fontSize: '0.68rem',
                                                            backgroundColor: '#ECFDF5',
                                                            color: '#047857',
                                                            padding: '2px 7px',
                                                            borderRadius: '6px',
                                                            fontWeight: '800',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '3px',
                                                            border: '1px solid #A7F3D0'
                                                        }}>
                                                            <FileText size={11} /> Nota: {exc.picking_note.trim()}
                                                        </span>
                                                    )}
                                                    {isScarcityLocked && (
                                                        <span style={{ fontSize: '0.68rem', backgroundColor: '#FEE2E2', color: '#DC2626', padding: '2px 8px', borderRadius: '4px', border: '1px solid #FCA5A5', fontWeight: '900', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                            <PackageX size={12} /> AGOTADO POR ESCASEZ
                                                        </span>
                                                    )}
                                                </div>
                                                {(() => {
                                                    const resolvedDisplayPrice = (contractPrices[p.id] !== undefined && contractPrices[p.id] !== null && contractPrices[p.id] > 0)
                                                        ? contractPrices[p.id]
                                                        : 0;
                                                    const isZero = !resolvedDisplayPrice || resolvedDisplayPrice <= 0;

                                                    return (
                                                        <span style={{ fontSize: '0.85rem', fontWeight: isFocused ? '800' : '600', color: isFocused ? '#1E40AF' : '#4B5563', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                            {isZero ? (
                                                                <span style={{ fontSize: '0.72rem', backgroundColor: '#FEE2E2', color: '#DC2626', padding: '2px 7px', borderRadius: '4px', border: '1px solid #FCA5A5', fontWeight: '900', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                    <AlertCircle size={11} color="#DC2626" /> SIN PRECIO ($0)
                                                                </span>
                                                            ) : (
                                                                <span>{formatMoney(resolvedDisplayPrice)}/{p.unit_of_measure}</span>
                                                            )}
                                                            {p.options_config?.length > 0 && (
                                                                <span style={{ 
                                                                    marginLeft: '6px', 
                                                                    fontSize: '0.7em', 
                                                                    backgroundColor: isFocused ? '#FEF08A' : '#FEF3C7', 
                                                                    color: '#92400E', 
                                                                    padding: '2px 6px', 
                                                                    borderRadius: '6px', 
                                                                    border: isFocused ? '1px solid #EAB308' : '1px solid #FDE68A',
                                                                    fontWeight: '800',
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '3px'
                                                                }}>
                                                                    <Settings size={11} /> Opciones
                                                                </span>
                                                            )}
                                                        </span>
                                                    );
                                                })()}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                        )}
                        {/* 3. CART LIST WITH IMPROVED STEPPER */}
                        <div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
                                <h3 style={{ fontSize: '1.2rem', fontWeight: '800', margin: 0 }}>Detalle del Pedido</h3>
                            </div>

                            {/* Duplicate Products Alert Banner */}
                            {(() => {
                                const dupCounts = new Map<string, number>();
                                cart.forEach(item => {
                                    const cleanLabel = (item.variant_label || '').trim().toLowerCase();
                                    const cleanUnit = (item.originalUnit || item.product?.unit_of_measure || 'Kg').trim().toLowerCase();
                                    const key = `${item.product.id}_${cleanLabel}_${cleanUnit}`;
                                    dupCounts.set(key, (dupCounts.get(key) || 0) + 1);
                                });
                                const hasDuplicates = Array.from(dupCounts.values()).some(cnt => cnt > 1);
                                
                                if (!hasDuplicates) return null;

                                return (
                                    <div style={{
                                        backgroundColor: '#FFFBEB',
                                        border: '1.5px solid #FCD34D',
                                        borderRadius: '12px',
                                        padding: '0.85rem 1.1rem',
                                        marginBottom: '1.25rem',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '12px',
                                        boxShadow: '0 2px 8px rgba(245, 158, 11, 0.12)'
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.85rem', color: '#92400E', fontWeight: '600' }}>
                                            <AlertTriangle size={20} color="#D97706" style={{ flexShrink: 0 }} />
                                            <div>
                                                <strong style={{ color: '#B45309', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    <ShoppingCart size={15} color="#B45309" /> Productos duplicados detectados:
                                                </strong> Hay líneas repetidas del mismo producto en este pedido.
                                            </div>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={handleConsolidateAllCartDuplicates}
                                            style={{
                                                padding: '7px 16px',
                                                backgroundColor: '#D97706',
                                                color: 'white',
                                                border: 'none',
                                                borderRadius: '8px',
                                                fontWeight: '800',
                                                fontSize: '0.8rem',
                                                cursor: 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                boxShadow: '0 2px 6px rgba(217, 119, 6, 0.25)',
                                                flexShrink: 0
                                            }}
                                        >
                                            <Zap size={13} /> Consolidar Cantidades
                                        </button>
                                    </div>
                                );
                            })()}

                            {cart.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '1.25rem 1.5rem', backgroundColor: '#F9FAFB', borderRadius: '12px', color: '#9CA3AF', border: '2px dashed #E5E7EB' }}>
                                    No hay productos agregados.
                                </div>
                            ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '2px', backgroundColor: '#E5E7EB', border: '1px solid #E5E7EB', borderRadius: '12px', overflow: 'hidden' }}>
                                    {/* Table Header */}
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 190px 140px 110px 80px', gap: '1rem', padding: '0.8rem 1rem', backgroundColor: '#F8FAFC', color: '#64748B', fontSize: '0.7rem', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                        <div>Producto</div>
                                        <div style={{ textAlign: 'center' }}>Cantidad</div>
                                        <div style={{ textAlign: 'right' }}>Precio Unit.</div>
                                        <div style={{ textAlign: 'right' }}>Subtotal</div>
                                        <div style={{ textAlign: 'center' }}>Acciones</div>
                                    </div>

                                    {cart.map((item, idx) => {
                                        const itemConversions = conversionsByProductMap.get(item.product.id) || [];
                                        const hasPredefined = itemConversions.length > 0;
                                        const unitPrice = item.price !== undefined && item.price !== null ? item.price : 0;
                                        const isZeroPrice = parseFloat(unitPrice.toString()) === 0;

                                        return (
                                            <div key={`${item.product.id}-${idx}`} style={{ backgroundColor: 'white', borderBottom: '1px solid #E5E7EB' }}>
                                                {/* Main Row */}
                                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 190px 140px 110px 80px', gap: '1rem', alignItems: 'center', padding: '0.8rem 1rem' }}>
                                                    <div style={{ flex: 1 }}>
                                                        <div style={{ fontWeight: '700', fontSize: '0.95rem', color: '#111827', display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                                                            <span>{item.product.name}</span>
                                                            {item.substituted_from && (
                                                                <span
                                                                    onClick={() => startEditingCartItem(idx)}
                                                                    style={{
                                                                        fontWeight: '700',
                                                                        color: '#B45309',
                                                                        fontSize: '0.8em',
                                                                        backgroundColor: '#FFFBEB',
                                                                        padding: '2px 6px',
                                                                        borderRadius: '4px',
                                                                        cursor: 'pointer',
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: '3px',
                                                                        border: '1px solid #FDE68A'
                                                                    }}
                                                                    title={`Sustitución SKU activa (solicitó: ${item.substituted_from.name}). Clic para abrir el modal y revertir al original si lo deseas.`}
                                                                >
                                                                    <RefreshCw size={11} strokeWidth={2} />
                                                                    Sustituye a: {item.substituted_from.name}
                                                                </span>
                                                            )}
                                                            {item.variant_label && (
                                                                <span 
                                                                    onClick={() => startEditingCartItem(idx)}
                                                                    style={{ 
                                                                        fontWeight: '700', 
                                                                        color: '#4338CA', 
                                                                        fontSize: '0.8em', 
                                                                        backgroundColor: '#EEF2FF', 
                                                                        padding: '2px 6px', 
                                                                        borderRadius: '4px', 
                                                                        cursor: 'pointer',
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: '3px',
                                                                        border: '1px solid #C7D2FE'
                                                                    }}
                                                                    title="Variación Estructurada: Clic para editar atributos o presentación en este pedido."
                                                                >
                                                                    <Settings size={11} strokeWidth={2} />
                                                                    {item.variant_label}
                                                                </span>
                                                            )}
                                                            {(() => {
                                                                const activeNote = item.selected_options?.nota_alistamiento !== undefined
                                                                    ? String(item.selected_options.nota_alistamiento).trim()
                                                                    : (item.picking_note || '').trim();
                                                                if (!activeNote) return null;
                                                                return (
                                                                    <span 
                                                                        onClick={() => startEditingCartItem(idx)}
                                                                        style={{ 
                                                                            fontWeight: '700', 
                                                                            color: '#065F46', 
                                                                            fontSize: '0.8em', 
                                                                            backgroundColor: '#ECFDF5', 
                                                                            padding: '2px 6px', 
                                                                            borderRadius: '4px', 
                                                                            border: '1px solid #A7F3D0',
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                            gap: '3px',
                                                                            cursor: 'pointer'
                                                                        }}
                                                                        title="Nota de Alistamiento: Clic para editar o quitar esta instrucción para bodega en este pedido."
                                                                    >
                                                                        <FileText size={11} strokeWidth={2} />
                                                                        Nota: {activeNote}
                                                                    </span>
                                                                );
                                                            })()}
                                                            {/* Pricing Source Badge */}
                                                            {campaignPrices[item.product.id] ? (
                                                                <span style={{ fontSize: '0.75rem', backgroundColor: '#FEE2E2', color: '#B91C1C', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '3px', border: '1px solid #FCA5A5' }}>
                                                                    <Zap size={11} strokeWidth={2} /> {campaignPrices[item.product.id].name} ({campaignPrices[item.product.id].type === 'fixed_price' ? 'Precio Fijo' : `${campaignPrices[item.product.id].value > 0 ? '+' : ''}${campaignPrices[item.product.id].value}%`})
                                                                </span>
                                                            ) : contractPrices[item.product.id] !== undefined && contractPrices[item.product.id] !== null && contractPrices[item.product.id] > 0 ? (() => {
                                                                const isAgreement = activePricingModel?.is_agreement;
                                                                const hasCustomPrice = customPriceIds.has(item.product.id);
                                                                if (isAgreement) {
                                                                    if (hasCustomPrice) {
                                                                        return (
                                                                            <span style={{ fontSize: '0.75rem', backgroundColor: '#DCFCE7', color: '#166534', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '3px', border: '1px solid #86EFAC' }}>
                                                                                <ShieldCheck size={11} strokeWidth={2} /> Dentro de acuerdo
                                                                            </span>
                                                                        );
                                                                    } else {
                                                                        return (
                                                                            <span style={{ fontSize: '0.75rem', backgroundColor: '#F1F5F9', color: '#475569', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '3px', border: '1px solid #E2E8F0' }}>
                                                                                <Building2 size={11} strokeWidth={2} /> General Institucional
                                                                            </span>
                                                                        );
                                                                    }
                                                                } else if (isContractExpired) {
                                                                    return (
                                                                        <span style={{ fontSize: '0.75rem', backgroundColor: '#FFFBEB', color: '#B45309', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', border: '1px solid #FDE68A', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                            <AlertTriangle size={11} strokeWidth={2} /> General Institucional (Acuerdo Vencido)
                                                                        </span>
                                                                    );
                                                                } else if (clientType === 'B2B' || Boolean(selectedClient)) {
                                                                    if (hasCustomPrice) {
                                                                        return (
                                                                            <span style={{ fontSize: '0.75rem', backgroundColor: '#E0F2FE', color: '#0369A1', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '3px', border: '1px solid #BAE6FD' }}>
                                                                                <FileCheck size={11} strokeWidth={2} /> Tarifa Contrato
                                                                            </span>
                                                                        );
                                                                    } else {
                                                                        return (
                                                                            <span style={{ fontSize: '0.75rem', backgroundColor: '#F1F5F9', color: '#475569', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '3px', border: '1px solid #E2E8F0' }}>
                                                                                <Building2 size={11} strokeWidth={2} /> General Institucional
                                                                            </span>
                                                                        );
                                                                    }
                                                                } else {
                                                                    return (
                                                                        <span style={{ fontSize: '0.75rem', backgroundColor: '#FFF7ED', color: '#C2410C', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '3px', border: '1px solid #FED7AA' }}>
                                                                            <Tag size={11} strokeWidth={2} /> Tarifa B2C
                                                                        </span>
                                                                    );
                                                                }
                                                            })() : (item.price && item.price > 0) ? (
                                                                <span style={{ fontSize: '0.75rem', backgroundColor: (clientType === 'B2B' || Boolean(selectedClient)) ? (isContractExpired ? '#FFFBEB' : '#F1F5F9') : '#FFF7ED', color: (clientType === 'B2B' || Boolean(selectedClient)) ? (isContractExpired ? '#B45309' : '#475569') : '#C2410C', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', border: `1px solid ${isContractExpired ? '#FDE68A' : '#E2E8F0'}`, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                    {(clientType === 'B2B' || Boolean(selectedClient)) ? (isContractExpired ? <><AlertTriangle size={11} strokeWidth={2} /> General Institucional (Acuerdo Vencido)</> : <><Building2 size={11} strokeWidth={2} /> General Institucional</>) : <><Tag size={11} strokeWidth={2} /> Tarifa B2C</>}
                                                                </span>
                                                            ) : (clientType === 'B2B' && agreementProductIds.size > 0 && allowOffAgreementPurchases && !agreementProductIds.has(item.product.id)) ? (
                                                                <span style={{ fontSize: '0.75rem', backgroundColor: '#FFFBEB', color: '#B45309', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '3px', border: '1px solid #FDE68A' }}>
                                                                    <AlertTriangle size={11} strokeWidth={2} /> Fuera de Acuerdo • Remisión $0
                                                                </span>
                                                            ) : (
                                                                <span style={{ fontSize: '0.75rem', backgroundColor: '#FEE2E2', color: '#B91C1C', padding: '2px 6px', borderRadius: '4px', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '3px', border: '1px solid #FCA5A5' }}>
                                                                    <AlertCircle size={11} strokeWidth={2} /> Sin Precio
                                                                </span>
                                                            )}
                                                        </div>
                                                        <div style={{ fontSize: '0.75rem', color: '#94A3B8', display: 'flex', alignItems: 'center', gap: '8px', marginTop: '2px' }}>
                                                            <span style={{ fontSize: '0.75rem', color: '#475569', backgroundColor: '#F1F5F9', padding: '2px 6px', borderRadius: '4px', border: '1px solid #E2E8F0', fontWeight: '700' }}>
                                                                ID Contable: {getAccountingIdDisplay(item.product)}
                                                            </span>
                                                            <span>•</span>
                                                            <button
                                                                type="button"
                                                                onClick={() => setActiveEquivalenceRow(activeEquivalenceRow === idx ? null : idx)}
                                                                style={{
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '4px',
                                                                    border: 'none',
                                                                    backgroundColor: hasPredefined ? '#E8F5E9' : '#FFF9C4',
                                                                    color: hasPredefined ? '#2E7D32' : '#F57F17',
                                                                    padding: '2px 6px',
                                                                    borderRadius: '4px',
                                                                    cursor: 'pointer',
                                                                    fontSize: '0.75rem',
                                                                    fontWeight: 'bold',
                                                                    transition: 'opacity 0.2s'
                                                                }}
                                                                onMouseEnter={e => e.currentTarget.style.opacity = '0.8'}
                                                                onMouseLeave={e => e.currentTarget.style.opacity = '1'}
                                                            >
                                                                <Scale size={12} /> Conversión {item.originalUnit && `(${item.originalQty} ${item.originalUnit})`}
                                                            </button>
                                                        </div>
                                                    </div>

                                                    {/* Cantidad Stepper */}
                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', border: '1px solid #E2E8F0', borderRadius: '8px', overflow: 'hidden', backgroundColor: '#F8FAFC', height: '36px' }}>
                                                            <button
                                                                onClick={() => {
                                                                    const nextQty = Math.max(0.5, parseFloat(item.qty.toString().replace(',', '.')) - 0.5);
                                                                    setCart(prev => prev.map((c, i) => i === idx ? { ...c, qty: nextQty, originalQty: nextQty, conversion_factor: 1, originalUnit: item.product.unit_of_measure || 'Kg' } : c));
                                                                }}
                                                                style={{ width: '32px', height: '100%', border: 'none', borderRight: '1px solid #E2E8F0', backgroundColor: 'transparent', cursor: 'pointer', fontSize: '1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748B' }}
                                                            >−</button>
                                                            <input
                                                                id={`cart-qty-input-${idx}`}
                                                                type="text"
                                                                inputMode="decimal"
                                                                value={formatQuantityDisplay(item.qty)}
                                                                onFocus={(e) => e.target.select()}
                                                                onKeyDown={(e) => {
                                                                    if (e.key === 'Enter') {
                                                                        e.preventDefault();
                                                                        const evaluated = evaluateMathExpression(item.qty);
                                                                        if (evaluated > 0) {
                                                                            setCart(prev => prev.map((c, i) => i === idx ? { ...c, qty: evaluated, originalQty: evaluated, conversion_factor: 1, originalUnit: item.product.unit_of_measure || 'Kg' } : c));
                                                                        }
                                                                        productSearchInputRef.current?.focus();
                                                                    } else if (e.key === 'ArrowDown') {
                                                                        e.preventDefault();
                                                                        const evaluated = evaluateMathExpression(item.qty);
                                                                        if (evaluated > 0) {
                                                                            setCart(prev => prev.map((c, i) => i === idx ? { ...c, qty: evaluated, originalQty: evaluated, conversion_factor: 1, originalUnit: item.product.unit_of_measure || 'Kg' } : c));
                                                                        }
                                                                        const nextEl = document.getElementById(`cart-qty-input-${idx + 1}`) as HTMLInputElement | null;
                                                                        if (nextEl) {
                                                                            nextEl.focus();
                                                                            nextEl.select();
                                                                        }
                                                                    } else if (e.key === 'ArrowUp') {
                                                                        e.preventDefault();
                                                                        const evaluated = evaluateMathExpression(item.qty);
                                                                        if (evaluated > 0) {
                                                                            setCart(prev => prev.map((c, i) => i === idx ? { ...c, qty: evaluated, originalQty: evaluated, conversion_factor: 1, originalUnit: item.product.unit_of_measure || 'Kg' } : c));
                                                                        }
                                                                        if (idx > 0) {
                                                                            const prevEl = document.getElementById(`cart-qty-input-${idx - 1}`) as HTMLInputElement | null;
                                                                            if (prevEl) {
                                                                                prevEl.focus();
                                                                                prevEl.select();
                                                                            }
                                                                        } else {
                                                                            productSearchInputRef.current?.focus();
                                                                        }
                                                                    } else if (e.key === 'Tab') {
                                                                        const evaluated = evaluateMathExpression(item.qty);
                                                                        if (evaluated > 0) {
                                                                            setCart(prev => prev.map((c, i) => i === idx ? { ...c, qty: evaluated, originalQty: evaluated, conversion_factor: 1, originalUnit: item.product.unit_of_measure || 'Kg' } : c));
                                                                        }
                                                                    } else if (e.key === '.') {
                                                                        const input = e.target as HTMLInputElement;
                                                                        if (!/[+\-*/=xX()]/.test(input.value)) {
                                                                            e.preventDefault();
                                                                            const start = input.selectionStart || 0;
                                                                            const end = input.selectionEnd || 0;
                                                                            const val = input.value.replace(/\./g, '');
                                                                            if (!val.includes(',')) {
                                                                                const newVal = val.substring(0, start) + ',' + val.substring(end);
                                                                                setCart(prev => prev.map((c, i) => i === idx ? { ...c, qty: newVal, originalQty: parseFloat(newVal.replace(',', '.')) || 0, conversion_factor: 1, originalUnit: item.product.unit_of_measure || 'Kg' } : c));
                                                                            }
                                                                        }
                                                                    }
                                                                }}
                                                                onBlur={() => {
                                                                    const evaluated = evaluateMathExpression(item.qty);
                                                                    if (evaluated > 0) {
                                                                        setCart(prev => prev.map((c, i) => i === idx ? { ...c, qty: evaluated, originalQty: evaluated, conversion_factor: 1, originalUnit: item.product.unit_of_measure || 'Kg' } : c));
                                                                    }
                                                                }}
                                                                onChange={(e) => {
                                                                    const raw = e.target.value;
                                                                    if (/[+\-*/=xX()]/.test(raw)) {
                                                                        const cleanFormula = raw.replace(/[^0-9.,+\-*/()=xX ]/g, '');
                                                                        setCart(prev => prev.map((c, i) => i === idx ? { ...c, qty: cleanFormula } : c));
                                                                        return;
                                                                    }
                                                                    let val = raw.replace(/[^0-9,.]/g, '');
                                                                    const rawVal = val.replace(/\./g, '');
                                                                    const parts = rawVal.split(',');
                                                                    let cleanVal = rawVal;
                                                                    if (parts.length > 2) {
                                                                        cleanVal = parts[0] + ',' + parts.slice(1).join('');
                                                                    }
                                                                    setCart(prev => prev.map((c, i) => i === idx ? { ...c, qty: cleanVal, originalQty: parseFloat(cleanVal.replace(',', '.')) || 0, conversion_factor: 1, originalUnit: item.product.unit_of_measure || 'Kg' } : c));
                                                                }}
                                                                style={{ width: '80px', height: '100%', border: 'none', textAlign: 'center', fontWeight: '800', fontSize: '0.95rem', outline: 'none', backgroundColor: 'white' }}
                                                            />
                                                            <button
                                                                onClick={() => {
                                                                    const nextQty = parseFloat(item.qty.toString().replace(',', '.')) + 0.5;
                                                                    setCart(prev => prev.map((c, i) => i === idx ? { ...c, qty: nextQty, originalQty: nextQty, conversion_factor: 1, originalUnit: item.product.unit_of_measure || 'Kg' } : c));
                                                                }}
                                                                style={{ width: '32px', height: '100%', border: 'none', borderLeft: '1px solid #E2E8F0', backgroundColor: 'transparent', cursor: 'pointer', fontSize: '1rem', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#10B981' }}
                                                            >+</button>
                                                        </div>
                                                        <div style={{ fontSize: '0.8rem', fontWeight: '900', color: '#64748B', letterSpacing: '0.05em', minWidth: '35px' }}>
                                                            {item.product.unit_of_measure?.toUpperCase() || 'UND'}
                                                        </div>
                                                    </div>

                                                    {/* Physical Unit Badge — shown when item was entered as discrete units (e.g. 1 Unidad 2000 gr) */}
                                                    {(() => {
                                                        const badgeText = resolvePhysicalInstruction({
                                                            quantity: Number(item.qty) || 0,
                                                            unit: item.product.unit_of_measure,
                                                            variant_label: item.variant_label,
                                                            selected_options: item.selected_options
                                                        });
                                                        if (!badgeText) return null;
                                                        return (
                                                            <div style={{ textAlign: 'center', marginTop: '-2px' }}>
                                                                <span style={{
                                                                    display: 'inline-block',
                                                                    fontSize: '0.7rem',
                                                                    fontWeight: '700',
                                                                    color: '#065F46',
                                                                    backgroundColor: '#D1FAE5',
                                                                    border: '1px solid #6EE7B7',
                                                                    borderRadius: '4px',
                                                                    padding: '1px 6px',
                                                                    letterSpacing: '0.02em'
                                                                }}>
                                                                    {badgeText}
                                                                </span>
                                                            </div>
                                                        );
                                                    })()}

                                                    {/* Unit Price (Read-only, Protected by Commercial Agreement / Catalog / $0 Replacement or Gift) */}
                                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', justifyContent: 'center', gap: '2px' }}>
                                                        <div style={{ 
                                                            fontWeight: '800', 
                                                            fontSize: '0.95rem', 
                                                            color: (orderNature === 'replacement' || isGiftRemissionClient) ? '#6D28D9' : (clientType === 'B2B' && agreementProductIds.size > 0 && allowOffAgreementPurchases && !agreementProductIds.has(item.product.id)) ? '#D97706' : isZeroPrice ? '#DC2626' : '#1E293B',
                                                            fontVariantNumeric: 'tabular-nums'
                                                        }}>
                                                            {formatMoney(orderNature === 'replacement' ? 0 : unitPrice)}
                                                        </div>
                                                        {orderNature === 'replacement' ? (
                                                            <span style={{ fontSize: '0.65rem', color: '#6D28D9', fontWeight: 'bold', backgroundColor: '#EDE9FE', border: '1px solid #C4B5FD', borderRadius: '4px', padding: '1px 5px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                <RotateCcw size={10} color="#6D28D9" /> Reposición $0
                                                            </span>
                                                        ) : isGiftOrder ? (
                                                            <span style={{ fontSize: '0.65rem', color: '#6D28D9', fontWeight: 'bold', backgroundColor: '#FAF5FF', border: '1px solid #D8B4FE', borderRadius: '4px', padding: '1px 5px', display: 'inline-flex', alignItems: 'center', gap: '3px' }} title="Registra precio interno real pero imprime $0 en la remisión de entrega">
                                                                <Gift size={10} color="#6D28D9" /> Remisión Obsequio ($0 en puerta)
                                                            </span>
                                                        ) : (clientType === 'B2B' && agreementProductIds.size > 0 && allowOffAgreementPurchases && !agreementProductIds.has(item.product.id)) ? (
                                                            <span style={{ fontSize: '0.65rem', color: '#B45309', fontWeight: 'bold', backgroundColor: '#FEF3C7', border: '1px solid #FDE68A', borderRadius: '4px', padding: '1px 5px', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                <FileText size={10} color="#B45309" /> Remisión $0
                                                            </span>
                                                        ) : isZeroPrice ? (
                                                            <span style={{ fontSize: '0.65rem', color: '#DC2626', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                <AlertCircle size={11} color="#DC2626" /> Sin Precio
                                                            </span>
                                                        ) : null}
                                                    </div>

                                                    {/* Subtotal */}
                                                    <div style={{ textAlign: 'right', fontWeight: '800', color: (orderNature === 'replacement' || isGiftRemissionClient) ? '#6D28D9' : '#111827', fontSize: '0.95rem' }}>
                                                        {formatMoney(orderNature === 'replacement' ? 0 : (unitPrice * parseFloat(item.qty.toString().replace(',', '.') || '0')))}
                                                    </div>

                                                    {/* Actions (Edit and Delete) */}
                                                    <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', alignItems: 'center' }}>
                                                        <button
                                                            onClick={() => startEditingCartItem(idx)}
                                                            style={{ width: '28px', height: '28px', borderRadius: '6px', border: 'none', backgroundColor: '#EFF6FF', color: '#1D4ED8', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s' }}
                                                            onMouseEnter={e => e.currentTarget.style.backgroundColor = '#DBEAFE'}
                                                            onMouseLeave={e => e.currentTarget.style.backgroundColor = '#EFF6FF'}
                                                            title="Editar item (variantes, unidad, etc.)"
                                                        >
                                                            <Pencil size={14} />
                                                        </button>
                                                        <button
                                                            onClick={() => removeFromCart(idx)}
                                                            style={{ width: '28px', height: '28px', borderRadius: '6px', border: 'none', backgroundColor: '#FEE2E2', color: '#B91C1C', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s' }}
                                                            onMouseEnter={e => e.currentTarget.style.backgroundColor = '#FECACA'}
                                                            onMouseLeave={e => e.currentTarget.style.backgroundColor = '#FEE2E2'}
                                                            title="Eliminar item"
                                                        >
                                                            <Trash2 size={14} />
                                                        </button>
                                                    </div>
                                                </div>

                                                {/* Equivalence Expandable Sub-panel */}
                                                {activeEquivalenceRow === idx && (
                                                    <div style={{
                                                        padding: '1rem',
                                                        backgroundColor: hasPredefined ? '#F0FDF4' : '#FFFDE7',
                                                        borderTop: `1px solid ${hasPredefined ? '#DCFCE7' : '#FEF08A'}`,
                                                        display: 'flex',
                                                        flexDirection: 'column',
                                                        gap: '0.75rem'
                                                    }}>
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                            <span style={{ fontSize: '0.85rem', fontWeight: '800', color: hasPredefined ? '#15803D' : '#A16207', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                                <Scale size={14} /> {hasPredefined ? 'Conversiones de Equivalencia Sugeridas' : 'Calculadora Libre de Equivalencias'}
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => setActiveEquivalenceRow(null)}
                                                                style={{ background: 'transparent', border: 'none', color: '#94A3B8', cursor: 'pointer', fontSize: '0.85rem', fontWeight: 'bold' }}
                                                            >
                                                                Cerrar
                                                            </button>
                                                        </div>

                                                        {/* Predefined conversion buttons */}
                                                        {hasPredefined && (
                                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                                                {itemConversions.map(c => (
                                                                    <button
                                                                        key={c.id}
                                                                        type="button"
                                                                        onClick={() => {
                                                                            const factor = parseFloat(c.conversion_factor);
                                                                            const calculatedQty = parseFloat(((item.originalQty || 1) * factor).toFixed(3));
                                                                            setCart(prev => prev.map((itm, i) => i === idx ? {
                                                                                ...itm,
                                                                                originalUnit: c.from_unit,
                                                                                conversion_factor: factor,
                                                                                qty: calculatedQty
                                                                            } : itm));
                                                                        }}
                                                                        style={{
                                                                            backgroundColor: '#E8F5E9',
                                                                            border: `1px solid ${item.originalUnit === c.from_unit ? '#2E7D32' : '#A5D6A7'}`,
                                                                            color: '#1B5E20',
                                                                            padding: '4px 10px',
                                                                            borderRadius: '6px',
                                                                            fontSize: '0.8rem',
                                                                            fontWeight: 'bold',
                                                                            cursor: 'pointer',
                                                                            boxShadow: item.originalUnit === c.from_unit ? '0 0 0 2px #2E7D32' : 'none'
                                                                        }}
                                                                    >
                                                                        {c.from_unit} ({c.conversion_factor} {c.to_unit})
                                                                    </button>
                                                                ))}
                                                            </div>
                                                        )}

                                                        {/* Calculation Inputs */}
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap', fontSize: '0.85rem', color: '#374151' }}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                                <label style={{ fontWeight: 'bold' }}>Ingresar:</label>
                                                                <input
                                                                    type="number"
                                                                    value={item.originalQty || ''}
                                                                    onChange={(e) => {
                                                                        const orig = parseFloat(e.target.value) || 0;
                                                                        const factor = item.conversion_factor || 1;
                                                                        const calculatedQty = parseFloat((orig * factor).toFixed(3));
                                                                        setCart(prev => prev.map((itm, i) => i === idx ? {
                                                                            ...itm,
                                                                            originalQty: orig,
                                                                            qty: calculatedQty
                                                                        } : itm));
                                                                    }}
                                                                    style={{ width: '70px', padding: '4px 8px', borderRadius: '4px', border: '1px solid #CBD5E1', textAlign: 'center' }}
                                                                />
                                                            </div>

                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                                <select
                                                                    value={item.originalUnit || 'Kg'}
                                                                    onChange={(e) => {
                                                                        const unit = e.target.value;
                                                                        setCart(prev => prev.map((itm, i) => i === idx ? { ...itm, originalUnit: unit } : itm));
                                                                    }}
                                                                    style={{ padding: '4px 6px', borderRadius: '4px', border: '1px solid #CBD5E1', backgroundColor: 'white' }}
                                                                >
                                                                    <option value="Bulto">Bulto</option>
                                                                    <option value="Caja">Caja</option>
                                                                    <option value="Canastilla">Canastilla</option>
                                                                    <option value="Bolsa">Bolsa</option>
                                                                    <option value="Malla">Malla</option>
                                                                    <option value="Kg">Kg</option>
                                                                    <option value="Libra">Libra</option>
                                                                    <option value="Atado">Atado</option>
                                                                    <option value="Unidad">Unidad</option>
                                                                </select>
                                                            </div>

                                                            <span>x</span>

                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                                <label style={{ fontWeight: 'bold' }}>Factor:</label>
                                                                <input
                                                                    type="number"
                                                                    step="0.001"
                                                                    value={item.conversion_factor || ''}
                                                                    onChange={(e) => {
                                                                        const factor = parseFloat(e.target.value) || 1;
                                                                        const orig = item.originalQty || 1;
                                                                        const calculatedQty = parseFloat((orig * factor).toFixed(3));
                                                                        setCart(prev => prev.map((itm, i) => i === idx ? {
                                                                            ...itm,
                                                                            conversion_factor: factor,
                                                                            qty: calculatedQty
                                                                        } : itm));
                                                                    }}
                                                                    style={{ width: '70px', padding: '4px 8px', borderRadius: '4px', border: '1px solid #CBD5E1', textAlign: 'center' }}
                                                                />
                                                            </div>

                                                            <span>=</span>

                                                            <span style={{ fontWeight: '800', color: hasPredefined ? '#1E4620' : '#713F12' }}>
                                                                {item.qty} {item.product.unit_of_measure || 'Kg'}
                                                            </span>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* RIGHT COLUMN: LOGISTICS, NOTES & FINANCIAL SUMMARY (STICKY) */}
                    {!isStaging && (
                        <div style={{ position: 'sticky', top: '1rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            {/* 1. LOGISTICS CARD */}
                            <div style={{
                                backgroundColor: THEME.colors.surface,
                                padding: '1rem 1.25rem',
                                borderRadius: THEME.radius.lg,
                                border: `1px solid ${THEME.colors.border}`,
                                boxShadow: THEME.shadow.sm
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '0.85rem' }}>
                                    <Truck size={16} color={THEME.colors.primary} />
                                    <h3 style={{ fontSize: '0.8rem', fontWeight: '800', color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em', margin: 0 }}>
                                        Configuración de Entrega
                                    </h3>
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: '800', color: '#64748B', marginBottom: '0.25rem', textTransform: 'uppercase' }}>Canal</label>
                                        <select
                                            id="origin-source-select"
                                            value={originSource} onChange={e => setOriginSource(e.target.value)}
                                            style={{ width: '100%', height: '36px', padding: '0 0.5rem', borderRadius: '6px', border: '1px solid #CBD5E1', backgroundColor: 'white', fontSize: '0.82rem', outline: 'none' }}
                                        >
                                            <option value="phone">Teléfono</option>
                                            <option value="whatsapp">WhatsApp</option>
                                            <option value="file_upload">Documento (PDF/Excel)</option>
                                        </select>
                                    </div>
                                    <div>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.25rem' }}>
                                            <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase' }}>Fecha Entrega</label>
                                            {clientType === 'B2B' && (() => {
                                                const expressCheck = isB2BSameDayExpressAvailable(allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig);
                                                if (!expressCheck.available) return null;
                                                return (
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            if (!isSameDayExpress) {
                                                                setIsSameDayExpress(true);
                                                                setDeliveryDate(expressCheck.targetDeliveryDate);
                                                                showToast('Pedido Express Same-Day activado: Despacho forzado a Remisión Oficial.', 'info');
                                                            } else {
                                                                setIsSameDayExpress(false);
                                                                setDeliveryDate(minDeliveryDate);
                                                            }
                                                        }}
                                                        style={{
                                                            border: 'none',
                                                            background: isSameDayExpress ? '#F59E0B' : '#FEF3C7',
                                                            color: isSameDayExpress ? '#FFFFFF' : '#B45309',
                                                            fontSize: '0.62rem',
                                                            fontWeight: '900',
                                                            padding: '2px 6px',
                                                            borderRadius: '4px',
                                                            cursor: 'pointer',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '3px'
                                                        }}
                                                        title="Ventana Express activa. Despacho exclusivo remisionado."
                                                    >
                                                        <Zap size={10} strokeWidth={2.5} />
                                                        {isSameDayExpress ? 'Express Activo' : 'Habilitar Hoy'}
                                                    </button>
                                                );
                                            })()}
                                        </div>
                                        {(() => {
                                            const todayBogota = getBogotaDateString();
                                            const todayOperationalForMin = isValidDeliveryDate(todayBogota, allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig).valid;
                                            const effectiveMinDate = isSameDayExpress
                                                ? (todayOperationalForMin
                                                    ? todayBogota
                                                    : (isB2BSameDayExpressAvailable(allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig).targetDeliveryDate || todayBogota))
                                                : (cutoffRulesEnabled && minDeliveryDate > todayBogota ? minDeliveryDate : todayBogota);
                                            const effectiveMaxDate = getMaxFutureDeliveryDate(maxFutureDays || 30);

                                            return (
                                                <input
                                                    type="date"
                                                    min={effectiveMinDate}
                                                    max={effectiveMaxDate}
                                                    value={deliveryDate}
                                                    onChange={e => {
                                                        const newDate = e.target.value;
                                                        if (newDate) {
                                                            if (newDate < effectiveMinDate) {
                                                                showToast(`Fecha no permitida: No se pueden registrar pedidos en fechas pasadas o antes de ${effectiveMinDate}.`, 'error');
                                                                setDeliveryDate(effectiveMinDate);
                                                                return;
                                                            }
                                                            if (newDate > effectiveMaxDate) {
                                                                showToast(`Fecha no permitida: Excede la ventana máxima de agendamiento (${effectiveMaxDate}).`, 'error');
                                                                setDeliveryDate(effectiveMaxDate);
                                                                return;
                                                            }
                                                            const allowedDaysForClient = clientType === 'B2C' ? b2cAllowedDays : null;
                                                            const check = isValidDeliveryDate(newDate, allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig, allowedDaysForClient);
                                                            if (!check.valid) {
                                                                showToast(`${check.reason || 'Día no habilitado para entregas.'}`, 'error');
                                                                const nextValid = getNextValidDeliveryDate(newDate, allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig, allowedDaysForClient);
                                                                setDeliveryDate(formatDateToYYYYMMDD(nextValid));
                                                                return;
                                                            }
                                                            setDayRestrictionExceptionDate(null);
                                                            setDeliveryDate(newDate);
                                                        }
                                                    }}
                                                    style={{
                                                width: '100%',
                                                height: '36px',
                                                padding: '0 0.5rem',
                                                borderRadius: '6px',
                                                border: !deliveryRestrictionStatus.isValid
                                                    ? (deliveryRestrictionStatus.isExceptionAuthorized ? '1.5px solid #F59E0B' : '1.5px solid #F87171')
                                                    : '1px solid #CBD5E1',
                                                backgroundColor: !deliveryRestrictionStatus.isValid
                                                    ? (deliveryRestrictionStatus.isExceptionAuthorized ? '#FFFBEB' : '#FEF2F2')
                                                    : 'white',
                                                fontSize: '0.82rem',
                                                outline: 'none'
                                            }}
                                        />
                                            );
                                        })()}
                                        {isSameDayExpress && (
                                            <div style={{ marginTop: '4px', fontSize: '0.62rem', fontWeight: '800', color: '#B45309', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                <Zap size={10} strokeWidth={2.5} /> Pedido Express Extemporáneo: Solo Remisión Oficial.
                                            </div>
                                        )}
                                        {(() => {
                                            const todayBogotaBanner = getBogotaDateString();
                                            const effectiveBannerDate = deliveryDate || minDeliveryDate;
                                            const showJumpBanner = hasNonWorkingDayJump(effectiveBannerDate, todayBogotaBanner);
                                            const showStandardUndo =
                                                !showJumpBanner &&
                                                isSameDayExpress &&
                                                Boolean(minDeliveryDate && minDeliveryDate > todayBogotaBanner);
                                            if (!showJumpBanner && !showStandardUndo) return null;
                                            const todayOperational = isValidDeliveryDate(todayBogotaBanner, allowSundaysDelivery, allowHolidaysDelivery, storeVacationConfig).valid;
                                            return (
                                                <div style={{
                                                    marginTop: '6px',
                                                    padding: '6px 9px',
                                                    borderRadius: '8px',
                                                    backgroundColor: showJumpBanner ? '#FFFBEB' : '#ECFDF5',
                                                    border: showJumpBanner ? '1px solid #FDE68A' : '1px solid #A7F3D0',
                                                    color: showJumpBanner ? '#92400E' : '#065F46',
                                                    fontSize: '0.7rem',
                                                    fontWeight: 700,
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'space-between',
                                                    gap: '8px',
                                                    flexWrap: 'wrap',
                                                }}>
                                                    {showJumpBanner ? (
                                                        <>
                                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                                                <AlertTriangle size={12} style={{ flexShrink: 0, color: '#D97706' }} />
                                                                Salto por día no hábil · Entrega: <strong>{formatShortDeliveryDateLabel(effectiveBannerDate)}</strong>
                                                            </span>
                                                            {todayOperational && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setIsSameDayExpress(true);
                                                                        setDayRestrictionExceptionDate(null);
                                                                        setDeliveryDate(todayBogotaBanner);
                                                                    }}
                                                                    style={{
                                                                        padding: '3px 8px',
                                                                        borderRadius: '6px',
                                                                        border: '1px solid #D97706',
                                                                        backgroundColor: '#FEF3C7',
                                                                        color: '#92400E',
                                                                        fontSize: '0.68rem',
                                                                        fontWeight: 800,
                                                                        cursor: 'pointer',
                                                                    }}
                                                                >
                                                                    Cambiar entrega a HOY
                                                                </button>
                                                            )}
                                                        </>
                                                    ) : (
                                                        <>
                                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                                                <Zap size={12} style={{ flexShrink: 0, color: '#059669' }} />
                                                                Express HOY activo ({formatShortDeliveryDateLabel(todayBogotaBanner)})
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setIsSameDayExpress(false);
                                                                    setDeliveryDate(minDeliveryDate);
                                                                }}
                                                                style={{
                                                                    padding: '3px 8px',
                                                                    borderRadius: '6px',
                                                                    border: '1px solid #059669',
                                                                    backgroundColor: '#FFFFFF',
                                                                    color: '#065F46',
                                                                    fontSize: '0.68rem',
                                                                    fontWeight: 800,
                                                                    cursor: 'pointer',
                                                                }}
                                                            >
                                                                Restaurar {formatShortDeliveryDateLabel(minDeliveryDate)}
                                                            </button>
                                                        </>
                                                    )}
                                                </div>
                                            );
                                        })()}
                                    </div>
                                </div>

                                {/* ASISTENTE CONSCIENTE DE PRÓXIMA FECHA HÁBIL EN PANEL DE ENTREGA */}
                                {!deliveryRestrictionStatus.isValid && (
                                    <div style={{
                                        marginTop: '0.6rem',
                                        padding: '0.55rem 0.7rem',
                                        borderRadius: '8px',
                                        backgroundColor: deliveryRestrictionStatus.isExceptionAuthorized ? '#FFFBEB' : '#FEF2F2',
                                        border: deliveryRestrictionStatus.isExceptionAuthorized ? '1px solid #FDE68A' : '1px solid #FECACA',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '6px'
                                    }}>
                                        <div style={{ fontSize: '0.68rem', fontWeight: '800', color: deliveryRestrictionStatus.isExceptionAuthorized ? '#92400E' : '#991B1B', lineHeight: 1.25 }}>
                                            {deliveryRestrictionStatus.isExceptionAuthorized
                                                ? `Excepción activa para ${deliveryRestrictionStatus.targetDayName} ${deliveryRestrictionStatus.currentDateShort.slice(0, 5)} (Recibe: ${deliveryRestrictionStatus.allowedDaysNames})`
                                                : `Día no habitual (${deliveryRestrictionStatus.targetDayName}). Sede recibe: ${deliveryRestrictionStatus.allowedDaysNames}`}
                                        </div>

                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '5px' }}>
                                            {deliveryRestrictionStatus.nextAvailableDates.map((opt, idx) => (
                                                <button
                                                    key={opt.dateStr}
                                                    type="button"
                                                    onClick={() => {
                                                        setDeliveryDate(opt.dateStr);
                                                        setDayRestrictionExceptionDate(null);
                                                        showToast(`Fecha ajustada al próximo día habilitado: ${opt.displayFull}`, 'success');
                                                    }}
                                                    style={{
                                                        flex: idx === 0 ? '1 1 100%' : '1 1 auto',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        gap: '4px',
                                                        padding: idx === 0 ? '5px 8px' : '3.5px 7px',
                                                        borderRadius: '6px',
                                                        backgroundColor: idx === 0 ? '#0D7A57' : '#FFFFFF',
                                                        color: idx === 0 ? '#FFFFFF' : '#0D7A57',
                                                        border: idx === 0 ? 'none' : '1px solid #86EFAC',
                                                        fontSize: '0.69rem',
                                                        fontWeight: '800',
                                                        cursor: 'pointer',
                                                        boxShadow: idx === 0 ? '0 1px 2px rgba(13, 122, 87, 0.2)' : 'none'
                                                    }}
                                                    title={`Cambiar fecha de entrega a ${opt.displayFull}`}
                                                >
                                                    <CheckCircle2 size={11} />
                                                    <span>{idx === 0 ? `Cambiar a ${opt.displayShort}` : opt.displayShort}</span>
                                                </button>
                                            ))}

                                            {!deliveryRestrictionStatus.isExceptionAuthorized && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const dateOnly = deliveryDate.split('T')[0];
                                                        setDayRestrictionExceptionDate(`${selectedClientDetails?.id || ''}:${dateOnly}`);
                                                        showToast(`Excepción consciente autorizada para ${deliveryRestrictionStatus.targetDayName} ${deliveryRestrictionStatus.currentDateShort}`, 'info');
                                                    }}
                                                    style={{
                                                        flex: '1 1 100%',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        gap: '4px',
                                                        padding: '3.5px 7px',
                                                        borderRadius: '6px',
                                                        backgroundColor: '#FFFFFF',
                                                        color: '#9A3412',
                                                        border: '1px solid #FDBA74',
                                                        fontSize: '0.67rem',
                                                        fontWeight: '700',
                                                        cursor: 'pointer'
                                                    }}
                                                >
                                                    <span>Mantener {deliveryRestrictionStatus.targetDayName} {deliveryRestrictionStatus.currentDateShort.slice(0, 5)} como excepción</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                )}

                                {/* FRANJA DE ENTREGA BADGE */}
                                {(selectedClient || selectedClientB2C) && (
                                    <div style={{
                                        marginTop: '0.75rem',
                                        padding: '0.6rem 0.85rem',
                                        backgroundColor: isManualDelivery ? '#F0FDF4' : '#FFF7ED',
                                        borderRadius: '8px',
                                        border: isManualDelivery ? '1px solid #BBF7D0' : '1px solid #FFEDD5'
                                    }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2px' }}>
                                            <span style={{ fontSize: '0.62rem', fontWeight: '800', color: isManualDelivery ? '#166534' : '#9A3412', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                                {isManualDelivery ? 'Override Manual Activo' : 'Franja de Entrega'}
                                            </span>
                                            {isManualDelivery && (
                                                <span style={{ fontSize: '0.58rem', backgroundColor: '#10B981', color: 'white', padding: '1px 5px', borderRadius: '4px', fontWeight: '800' }}>
                                                    PRIORITARIO
                                                </span>
                                            )}
                                        </div>
                                        <div style={{ fontSize: '0.88rem', fontWeight: '800', color: isManualDelivery ? '#14532D' : '#431407', lineHeight: '1.2' }}>
                                            {isManualDelivery ? (
                                                <span>{manualDeliveryTime || '??:??'} (±{manualDeliveryMargin} min)</span>
                                            ) : (
                                                getSelectedClientDetails()?.logistics_data?.days?.length > 0
                                                    ? formatTimeWindow(getSelectedClientDetails()?.logistics_data)
                                                    : (getSelectedClientDetails()?.delivery_restrictions || 'Sin restricciones horarias')
                                            )}
                                        </div>
                                    </div>
                                )}

                                {/* MANUAL OVERRIDE TOGGLE */}
                                <div style={{ marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid #F1F5F9' }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer' }}>
                                        <input
                                            type="checkbox"
                                            checked={isManualDelivery}
                                            onChange={e => setIsManualDelivery(e.target.checked)}
                                            style={{ width: '15px', height: '15px', cursor: 'pointer', accentColor: THEME.colors.primary }}
                                        />
                                        <span style={{ fontSize: '0.78rem', fontWeight: '700', color: '#475569' }}>Ajuste manual de franja horaria</span>
                                    </label>

                                    {isManualDelivery && (
                                        <div style={{
                                            marginTop: '0.65rem',
                                            padding: '0.75rem',
                                            backgroundColor: '#F0FDF4',
                                            borderRadius: '8px',
                                            border: '1px solid #DCFCE7',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: '0.5rem'
                                        }}>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '0.65rem', fontWeight: '800', color: '#166534', marginBottom: '0.2rem' }}>HORA</label>
                                                    <input
                                                        type="time"
                                                        value={manualDeliveryTime}
                                                        onChange={e => setManualDeliveryTime(e.target.value)}
                                                        style={{ width: '100%', height: '32px', padding: '0 0.4rem', borderRadius: '6px', border: '1px solid #BBF7D0', fontSize: '0.8rem' }}
                                                    />
                                                </div>
                                                <div>
                                                    <label style={{ display: 'block', fontSize: '0.65rem', fontWeight: '800', color: '#166534', marginBottom: '0.2rem' }}>MARGEN</label>
                                                    <select
                                                        value={manualDeliveryMargin} onChange={e => setManualDeliveryMargin(Number(e.target.value))}
                                                        style={{ width: '100%', height: '32px', padding: '0 0.4rem', borderRadius: '6px', border: '1px solid #BBF7D0', fontSize: '0.8rem', backgroundColor: 'white' }}
                                                    >
                                                        <option value={15}>±15 min</option>
                                                        <option value={30}>±30 min</option>
                                                        <option value={45}>±45 min</option>
                                                        <option value={60}>±60 min</option>
                                                    </select>
                                                </div>
                                            </div>
                                            <div>
                                                <label style={{ display: 'block', fontSize: '0.65rem', fontWeight: '800', color: '#166534', marginBottom: '0.2rem' }}>INSTRUCCIÓN</label>
                                                <input
                                                    type="text"
                                                    placeholder="Ej: Recibe don Carlos en bodega..."
                                                    value={manualDeliveryNote}
                                                    onChange={e => setManualDeliveryNote(e.target.value)}
                                                    style={{ width: '100%', height: '32px', padding: '0 0.5rem', borderRadius: '6px', border: '1px solid #BBF7D0', fontSize: '0.8rem' }}
                                                />
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* REFERENCIAS DE COMPRA DEL CLIENTE: OC / SOLPED */}
                            <div style={{
                                backgroundColor: isColsubsidioSelected && (!purchaseOrderNumber && !solpedNumber) ? '#FFFBEB' : THEME.colors.surface,
                                padding: '1rem 1.25rem',
                                borderRadius: THEME.radius.lg,
                                border: isColsubsidioSelected ? (purchaseOrderNumber || solpedNumber ? '1.5px solid #0D7A57' : '1.5px solid #F59E0B') : `1px solid ${THEME.colors.border}`,
                                boxShadow: THEME.shadow.sm,
                                display: 'flex',
                                flexDirection: 'column',
                                gap: '0.65rem'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <label style={{ fontSize: '0.72rem', fontWeight: '800', color: '#0F172A', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                        <FileText size={13} style={{ color: '#0D7A57' }} /> Referencias de Compra (OC / SOLPED)
                                    </label>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                        {isColsubsidioSelected && (
                                            <span style={{ fontSize: '0.62rem', fontWeight: '900', color: '#92400E', backgroundColor: '#FEF3C7', padding: '2px 6px', borderRadius: '4px', border: '1px solid #FCD34D', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                <Building2 size={11} strokeWidth={2.5} /> COLSUBSIDIO
                                            </span>
                                        )}
                                        {(purchaseOrderNumber || solpedNumber) && (
                                            <span style={{ fontSize: '0.62rem', fontWeight: '800', color: '#065F46', backgroundColor: '#ECFDF5', padding: '1px 6px', borderRadius: '4px', border: '1px solid #A7F3D0' }}>
                                                Indexado en Remisión
                                            </span>
                                        )}
                                    </div>
                                </div>

                                {isColsubsidioSelected && (
                                    <div style={{
                                        backgroundColor: '#FEF3C7',
                                        border: '1px solid #FCD34D',
                                        borderRadius: '6px',
                                        padding: '0.45rem 0.65rem',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        fontSize: '0.72rem',
                                        fontWeight: '800',
                                        color: '#92400E'
                                    }}>
                                        <AlertTriangle size={14} style={{ color: '#D97706', flexShrink: 0 }} />
                                        <span>REGLA CORPORATIVA COLSUBSIDIO: Obligatorio registrar al menos OC o SOLPED.</span>
                                    </div>
                                )}

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem' }}>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.65rem', fontWeight: '800', color: '#334155', marginBottom: '0.25rem', textTransform: 'uppercase' }}>
                                            # Orden de Compra (OC) {isColsubsidioSelected && <span style={{ color: '#DC2626' }}>*</span>}
                                        </label>
                                        <input
                                            type="text"
                                            value={purchaseOrderNumber}
                                            onChange={e => {
                                                const val = e.target.value;
                                                setPurchaseOrderNumber(val);
                                                setImportValidation(prev => ({ ...prev, poNumber: val || null }));
                                            }}
                                            placeholder="Ej. OC-12455"
                                            style={{
                                                width: '100%',
                                                height: '34px',
                                                padding: '0 0.55rem',
                                                borderRadius: '6px',
                                                border: purchaseOrderNumber ? '1.5px solid #0D7A57' : (isColsubsidioSelected && !solpedNumber ? '1.5px solid #F59E0B' : '1px solid #CBD5E1'),
                                                backgroundColor: purchaseOrderNumber ? '#F0FDF4' : 'white',
                                                fontSize: '0.80rem',
                                                fontWeight: purchaseOrderNumber ? '800' : '600',
                                                color: '#0F172A',
                                                outline: 'none'
                                            }}
                                        />
                                    </div>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.65rem', fontWeight: '800', color: '#64748B', marginBottom: '0.25rem', textTransform: 'uppercase' }}>
                                            # SOLPED {isColsubsidioSelected ? <span style={{ fontSize: '0.58rem', fontWeight: '700', color: '#D97706' }}>(o ingresar OC)</span> : <span style={{ fontSize: '0.58rem', fontWeight: '500', color: '#94A3B8' }}>(Opcional)</span>}
                                        </label>
                                        <input
                                            type="text"
                                            value={solpedNumber}
                                            onChange={e => {
                                                const val = e.target.value;
                                                setSolpedNumber(val);
                                                setImportValidation(prev => ({ ...prev, solpedNumber: val || null }));
                                            }}
                                            placeholder="Ej. 89012"
                                            style={{
                                                width: '100%',
                                                height: '34px',
                                                padding: '0 0.55rem',
                                                borderRadius: '6px',
                                                border: solpedNumber ? '1.5px solid #0284C7' : (isColsubsidioSelected && !purchaseOrderNumber ? '1.5px solid #F59E0B' : '1px solid #CBD5E1'),
                                                backgroundColor: solpedNumber ? '#F0F9FF' : 'white',
                                                fontSize: '0.80rem',
                                                fontWeight: solpedNumber ? '800' : '600',
                                                color: '#0F172A',
                                                outline: 'none'
                                            }}
                                        />
                                    </div>
                                </div>
                            </div>

                            {/* 2. ADMIN NOTES CARD */}
                            <div style={{
                                backgroundColor: THEME.colors.surface,
                                padding: '1rem 1.25rem',
                                borderRadius: THEME.radius.lg,
                                border: `1px solid ${THEME.colors.border}`,
                                boxShadow: THEME.shadow.sm
                            }}>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.4rem' }}>
                                    Observaciones del Pedido
                                </label>
                                <textarea
                                    value={adminNotes} onChange={e => setAdminNotes(e.target.value)}
                                    rows={2}
                                    placeholder="Instrucciones especiales para alistamiento o entrega..."
                                    style={{
                                        width: '100%',
                                        padding: '0.5rem 0.75rem',
                                        borderRadius: '6px',
                                        border: '1px solid #CBD5E1',
                                        fontSize: '0.82rem',
                                        color: '#334155',
                                        resize: 'vertical',
                                        minHeight: '52px',
                                        outline: 'none'
                                    }}
                                />
                            </div>

                            {/* 3. FINANCIAL SUMMARY & CONFIRM ORDER CARD */}
                            <div style={{
                                backgroundColor: THEME.colors.surface,
                                padding: '1.25rem',
                                borderRadius: THEME.radius.lg,
                                border: `1px solid ${cart.length > 0 ? '#A7D7C5' : THEME.colors.border}`,
                                boxShadow: THEME.shadow.md,
                                background: 'linear-gradient(180deg, #FFFFFF 0%, #F8FAFC 100%)'
                            }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem', paddingBottom: '0.75rem', borderBottom: '1px solid #F1F5F9' }}>
                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: cart.length > 0 ? '#0D7A57' : '#64748B', fontWeight: '800', fontSize: '0.82rem' }}>
                                        <ShoppingCart size={15} />
                                        <span>{cart.length} {cart.length === 1 ? 'producto' : 'productos'}</span>
                                    </div>
                                    <span style={{ fontSize: '0.75rem', color: '#64748B', fontWeight: '600' }}>Resumen de Cuenta</span>
                                </div>

                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem', marginBottom: '1rem', fontSize: '0.85rem' }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748B' }}>
                                        <span>Subtotal</span>
                                        <span style={{ fontWeight: '700', color: '#1E293B' }}>{formatMoney(calculateSubtotal())}</span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', color: '#64748B' }}>
                                        <span>IVA Estimado</span>
                                        <span style={{ fontWeight: '700', color: '#1E293B' }}>{formatMoney(calculateTotalTax())}</span>
                                    </div>
                                    <div style={{ height: '1px', backgroundColor: '#E2E8F0', margin: '0.25rem 0' }} />
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                                        <span style={{ fontSize: '0.88rem', fontWeight: '800', color: '#0F172A' }}>
                                            {orderNature === 'replacement' ? 'Total Reposición' : 'Total a Pagar'}
                                        </span>
                                        <span style={{ fontSize: '1.45rem', fontWeight: '900', color: orderNature === 'replacement' ? '#6D28D9' : '#0D7A57', letterSpacing: '-0.02em', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            {formatMoney(calculateTotal())}
                                            {orderNature === 'replacement' && (
                                                <span style={{ fontSize: '0.65rem', backgroundColor: '#EDE9FE', color: '#6D28D9', padding: '2px 6px', borderRadius: '4px', border: '1px solid #C4B5FD', fontWeight: '800' }}>
                                                    GARANTÍA $0
                                                </span>
                                            )}
                                        </span>
                                    </div>
                                    {(() => {
                                        if (clientType !== 'B2B' || agreementProductIds.size === 0 || !allowOffAgreementPurchases || orderNature === 'replacement' || isGiftRemissionClient) return null;
                                        const inAgCount = cart.filter(i => agreementProductIds.has(i.product.id)).length;
                                        const offAgCount = cart.filter(i => !agreementProductIds.has(i.product.id)).length;
                                        if (offAgCount === 0) return null;
                                        return (
                                            <div style={{
                                                marginTop: '0.45rem',
                                                padding: '0.65rem 0.75rem',
                                                backgroundColor: '#FFFBEB',
                                                border: '1px solid #FCD34D',
                                                borderRadius: '8px',
                                                fontSize: '0.73rem',
                                                color: '#92400E',
                                                lineHeight: 1.4
                                            }}>
                                                <div style={{ fontWeight: '800', display: 'flex', alignItems: 'center', gap: '5px', marginBottom: '3px', color: '#B45309' }}>
                                                    <AlertTriangle size={13} color="#D97706" />
                                                    {inAgCount > 0 ? 'Partición Automática Activa (2 Documentos)' : 'Despacho por Remisión a $0 COP'}
                                                </div>
                                                {inAgCount > 0 ? (
                                                    <div>
                                                        • <strong>1 Factura Acuerdo:</strong> {inAgCount} SKU(s) pactado(s)<br />
                                                        • <strong>1 Remisión a $0:</strong> {offAgCount} SKU(s) fuera de acuerdo (generará tarea urgente para asignar precio comercial antes del cierre de corte)
                                                    </div>
                                                ) : (
                                                    <div>
                                                        • <strong>1 Remisión a $0:</strong> {offAgCount} SKU(s) fuera de acuerdo (generará tarea urgente para asignar precio comercial antes del cierre de corte)
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })()}
                                </div>

                                {clientType === 'B2C' && (
                                    <div style={{
                                        marginBottom: '1rem',
                                        padding: '0.75rem',
                                        backgroundColor: '#F8FAFC',
                                        borderRadius: '10px',
                                        border: '1px solid #E2E8F0'
                                    }}>
                                        <label style={{
                                            display: 'block',
                                            fontSize: '0.72rem',
                                            fontWeight: '800',
                                            color: '#334155',
                                            textTransform: 'uppercase',
                                            letterSpacing: '0.04em',
                                            marginBottom: '0.35rem'
                                        }}>
                                            Método de Pago (Hogar)
                                        </label>
                                        <select
                                            value={paymentMethod}
                                            onChange={(e) => setPaymentMethod(e.target.value)}
                                            style={{
                                                width: '100%',
                                                padding: '0.45rem 0.65rem',
                                                borderRadius: '8px',
                                                border: '1px solid #CBD5E1',
                                                fontSize: '0.82rem',
                                                fontWeight: '700',
                                                color: '#1E293B',
                                                backgroundColor: '#FFFFFF',
                                                outline: 'none',
                                                cursor: 'pointer'
                                            }}
                                        >
                                            {isCollaboratorOrder ? (
                                                <option value="payroll_deduction">Deducción de Nómina (5% Descuento • Único método colaborador)</option>
                                            ) : (
                                                <>
                                                    <option value="contra_entrega">Contra Entrega / Efectivo</option>
                                                    <option value="transferencia">Transferencia Anticipada</option>
                                                    <option value="wompi">Wompi / Link Digital</option>
                                                </>
                                            )}
                                        </select>

                                        {isCollaboratorOrder && (
                                            <div style={{ marginTop: '0.45rem', display: 'flex', gap: '8px' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => setCollabFulfillmentMode('delivery')}
                                                    style={{
                                                        flex: 1, padding: '0.4rem 0.6rem', borderRadius: '7px', fontSize: '0.74rem', fontWeight: '700', cursor: 'pointer',
                                                        border: `1.5px solid ${collabFulfillmentMode === 'delivery' ? '#047857' : '#CBD5E1'}`,
                                                        backgroundColor: collabFulfillmentMode === 'delivery' ? '#ECFDF5' : '#FFFFFF', color: '#065F46'
                                                    }}
                                                >
                                                    Domicilio
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setCollabFulfillmentMode('warehouse_pickup')}
                                                    style={{
                                                        flex: 1, padding: '0.4rem 0.6rem', borderRadius: '7px', fontSize: '0.74rem', fontWeight: '700', cursor: 'pointer',
                                                        border: `1.5px solid ${collabFulfillmentMode === 'warehouse_pickup' ? '#047857' : '#CBD5E1'}`,
                                                        backgroundColor: collabFulfillmentMode === 'warehouse_pickup' ? '#ECFDF5' : '#FFFFFF', color: '#065F46'
                                                    }}
                                                >
                                                    Recoger en Bodega (QR)
                                                </button>
                                            </div>
                                        )}

                                        {/* Escenario 228: Desglose Visual de Beneficio para Colaboradores */}
                                        {isCollaboratorOrder && (
                                            <div style={{
                                                marginTop: '0.5rem',
                                                padding: '0.5rem 0.75rem',
                                                backgroundColor: '#ECFDF5',
                                                border: '1px solid #A7F3D0',
                                                borderRadius: '8px',
                                                fontSize: '0.74rem',
                                                lineHeight: 1.4,
                                                color: '#065F46'
                                            }}>
                                                <div style={{ fontWeight: '800', display: 'flex', alignItems: 'center', gap: '5px', marginBottom: '2px', color: '#047857' }}>
                                                    <CheckCircle2 size={13} color="#059669" />
                                                    Beneficio Colaborador: {getCollaboratorDiscountPct()}% de Descuento
                                                </div>
                                                <div>
                                                    • Descuento Base Empleado: <strong>5%</strong><br />
                                                    {paymentMethod === 'contra_entrega' ? (
                                                        <>• Bonificación Pago Efectivo: <strong>+5% adicional</strong> (Ahorras {formatMoney(calculateCollaboratorDiscountAmount())})</>
                                                    ) : paymentMethod === 'payroll_deduction' ? (
                                                        <>• Método Nómina: Se enviará a descuento quincenal en <strong>/admin/hr</strong> (Ahorras {formatMoney(calculateCollaboratorDiscountAmount())})</>
                                                    ) : (
                                                        <>• Ahorro aplicado: <strong>{formatMoney(calculateCollaboratorDiscountAmount())}</strong></>
                                                    )}
                                                </div>
                                            </div>
                                        )}

                                        {/* ALERTA POKA-YOKE SI EXCEDE TOPE HOGAR CONTRA ENTREGA */}
                                        {paymentMethod === 'contra_entrega' && calculateTotal() > maxOrderHogarCod && (
                                            <div style={{
                                                marginTop: '0.5rem',
                                                padding: '0.5rem 0.65rem',
                                                backgroundColor: '#FEE2E2',
                                                border: '1px solid #FCA5A5',
                                                borderRadius: '8px',
                                                color: '#991B1B',
                                                fontSize: '0.74rem',
                                                lineHeight: 1.35,
                                                display: 'flex',
                                                alignItems: 'flex-start',
                                                gap: '6px'
                                            }}>
                                                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: '1px', color: '#DC2626' }} />
                                                <span>
                                                    <strong>Tope Excedido:</strong> Pedidos Hogar contra entrega aplican hasta {formatMoney(maxOrderHogarCod)}. Por favor cambia a <strong>Transferencia</strong>, <strong>Wompi</strong>{isCollaboratorOrder ? ' o <strong>Deducción de Nómina</strong>' : ''}.
                                                </span>
                                            </div>
                                        )}
                                    </div>
                                )}

                                <button
                                    onClick={handleSubmit}
                                    disabled={loading || cart.length === 0}
                                    style={{
                                        width: '100%',
                                        height: '44px',
                                        borderRadius: '10px',
                                        backgroundColor: cart.length > 0 ? '#0D7A57' : '#94A3B8',
                                        color: '#FFFFFF',
                                        border: 'none',
                                        fontWeight: '800',
                                        fontSize: '0.92rem',
                                        cursor: (loading || cart.length === 0) ? 'not-allowed' : 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '8px',
                                        boxShadow: cart.length > 0 ? '0 4px 12px rgba(13, 122, 87, 0.3)' : 'none',
                                        transition: 'all 0.15s ease'
                                    }}
                                    onMouseOver={(e) => {
                                        if (cart.length > 0 && !loading) {
                                            e.currentTarget.style.backgroundColor = '#0A5F43';
                                            e.currentTarget.style.transform = 'translateY(-1px)';
                                        }
                                    }}
                                    onMouseOut={(e) => {
                                        if (cart.length > 0 && !loading) {
                                            e.currentTarget.style.backgroundColor = '#0D7A57';
                                            e.currentTarget.style.transform = 'translateY(0)';
                                        }
                                    }}
                                >
                                    {loading ? (
                                        <>
                                            <Loader2 size={18} className="animate-spin" />
                                            <span>Guardando y Procesando Pedido...</span>
                                        </>
                                    ) : (
                                        <>
                                            <CheckCircle2 size={17} />
                                            <span>CONFIRMAR PEDIDO{(deliveryDate || minDeliveryDate) ? ` · Entrega: ${formatShortDeliveryDateLabel(deliveryDate || minDeliveryDate)}` : ''}</span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            {/* --- VARIANT SELECTION MODAL --- */}
            {selectedProductForModal && (() => {
                const exc = clientExceptions.find(e => e.product_id === selectedProductForModal.id);
                const itemConversions = conversions.filter(c => c.product_id === selectedProductForModal.id);
                const stagedItem = stagedItems.find(item => item.id === editingStagedItemId);

                // Normalizar atributos: Excluir los exclusivos de web (ej. Tamaño) e incluir los de alistamiento
                // Normalizar atributos: Excluir exclusivamente Tamaño de la vista de pedidos B2B
                let baseConfigs: any[] = (selectedProductForModal.options_config || [])
                    .filter((opt: any) => {
                        const optName = (opt.name || '').toLowerCase();
                        if (optName.includes('tamaño') || optName.includes('tamano')) return false;
                        return true;
                    })
                    .map((opt: any) => {
                        if (opt.name && opt.name.toLowerCase().trim() === 'gramaje frutas') {
                            return { ...opt, name: 'Gramaje' };
                        }
                        return opt;
                    });

                // Inyectar atributos maestros de alistamiento (ej. Nota alistamiento) si aún no están en el producto
                const pickingMasters = masterAttributes.filter(m => m.show_in_picking && (m.name || '').toLowerCase() === 'nota alistamiento');
                pickingMasters.forEach(pm => {
                    const alreadyHas = baseConfigs.some((c: any) => (c.name || '').toLowerCase() === (pm.name || '').toLowerCase());
                    if (!alreadyHas) {
                        baseConfigs.push({
                            name: pm.name,
                            values: pm.values || pm.suggested_values || [],
                            show_in_picking: true,
                            show_on_web: false
                        });
                    }
                });

                // Normalizar y ordenar atributos: Presentación primero (0), Gramaje segundo (1), resto A-Z
                const normalizedOptionsConfig = baseConfigs
                    .slice()
                    .sort((a: any, b: any) => {
                        const nameA = (a.name || '').toLowerCase();
                        const nameB = (b.name || '').toLowerCase();
                        const isPresA = nameA.includes('presentaci') || nameA.includes('unidad');
                        const isPresB = nameB.includes('presentaci') || nameB.includes('unidad');
                        if (isPresA && !isPresB) return -1;
                        if (!isPresA && isPresB) return 1;

                        const isGramA = nameA.includes('gramaje');
                        const isGramB = nameB.includes('gramaje');
                        if (isGramA && !isGramB) return -1;
                        if (!isGramA && isGramB) return 1;

                        return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
                    })
                    .map((opt: any) => {
                    let values: string[] = opt.values || [];
                    const isPresentation = opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad');
                    const isGram = opt.name.toLowerCase().includes('gramaje');
                    const baseUnitLower = (selectedProductForModal.unit_of_measure || 'Kg').toLowerCase();
                    const isKgProduct = isKgUnitName(selectedProductForModal.unit_of_measure || 'Kg');

                    if (isPresentation) {
                        values = values.filter((v: string) => {
                            const clean = v.toLowerCase();
                            return !clean.includes('libra') && !clean.includes('pound') && !clean.includes('unidad web');
                        });
                        
                        // Si el producto se compra en KG, asegurar siempre que 'Kg' sea la primera opción
                        if (isKgProduct) {
                            const hasKg = values.some(v => {
                                const clean = (v.includes('|') ? v.split('|')[0] : v).trim().toLowerCase();
                                return isKgUnitName(clean);
                            });
                            if (!hasKg) {
                                values = ['Kg', ...values];
                            }
                        } else if (values.length === 0) {
                            values = [selectedProductForModal.unit_of_measure || 'Unidad'];
                        }
                    }

                    if (isGram) {
                        const hasStd = values.some(v => v.toLowerCase().includes('estandar') || v.toLowerCase().includes('estándar'));
                        if (!hasStd) {
                            values = ['Estándar', ...values];
                        }
                    }

                    // SDD v1.9.177 / v1.9.305: Retiro canónico de "Maduro" y "Madura" en toma de pedidos B2B
                    const isRipeness = opt.name.toLowerCase().includes('madura');
                    if (isRipeness) {
                        values = values.filter((v: string) => {
                            const clean = (v.includes('|') ? v.split('|')[0] : v).toLowerCase().trim();
                            return clean !== 'maduro' && clean !== 'madura';
                        });
                    }
                    
                    const sortedValues = values.slice().sort((valA: string, valB: string) => {
                        const cleanA = (valA.includes('|') ? valA.split('|')[0] : valA).trim().toLowerCase();
                        const cleanB = (valB.includes('|') ? valB.split('|')[0] : valB).trim().toLowerCase();
                        
                        const isKgA = isKgUnitName(cleanA) || cleanA === baseUnitLower;
                        const isKgB = isKgUnitName(cleanB) || cleanB === baseUnitLower;

                        // 'Kg' o unidad base siempre al inicio
                        if (isKgA && !isKgB) return -1;
                        if (!isKgA && isKgB) return 1;

                        // Ordenar numéricamente por gramaje extraído
                        const weightA = getParsedWeight(valA);
                        const weightB = getParsedWeight(valB);
                        if (weightA !== null && weightB !== null) {
                            if (weightA !== weightB) return weightA - weightB;
                        }
                        
                        return cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: 'base' });
                    });
                    
                    return { ...opt, values: sortedValues };
                })
                .filter((opt: any) => opt.values && opt.values.length > 0);

                // Build options list for manual orders (strictly base units: Kg, Unidad, etc.)
                const optionsList: { unit: string; factor: number; label: string }[] = [];
                const baseUnit = selectedProductForModal.unit_of_measure || 'Kg';
                const isKgProd = isKgUnitName(baseUnit);
                const nominalBaseFactor = !isKgProd && selectedProductForModal.weight_kg && Number(selectedProductForModal.weight_kg) > 0
                    ? Number(selectedProductForModal.weight_kg)
                    : 1;
                
                optionsList.push({
                    unit: baseUnit,
                    factor: nominalBaseFactor,
                    label: `${baseUnit} (Base)`
                });
                
                itemConversions.forEach(c => {
                    const fromLower = c.from_unit.toLowerCase();
                    if (fromLower.includes('libra') || fromLower.includes('pound') || fromLower.includes('unidad web')) return;
                    const isDuplicate = optionsList.some(o => o.unit.toLowerCase() === c.from_unit.toLowerCase());
                    if (!isDuplicate) {
                        optionsList.push({
                            unit: c.from_unit,
                            factor: parseFloat(c.conversion_factor) || 1,
                            label: `${c.from_unit} (${c.conversion_factor} ${c.to_unit})`
                        });
                    }
                });

                const handleSelectKeyDown = (e: React.KeyboardEvent, index: number, totalOptions: number) => {
                    if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                        e.preventDefault();
                        let foundNext = false;
                        for (let k = index + 1; k < totalOptions; k++) {
                            const nextSelect = document.getElementById(`modal-select-${k}`);
                            if (nextSelect) {
                                (nextSelect as HTMLElement).focus();
                                foundNext = true;
                                break;
                            }
                        }
                        if (!foundNext) {
                            const qtyInput = document.getElementById('modal-qty-input');
                            if (qtyInput) {
                                (qtyInput as HTMLElement).focus();
                                (qtyInput as HTMLInputElement).select();
                            }
                        }
                    } else if (e.key === 'Tab' && e.shiftKey) {
                        if (index > 0) {
                            for (let k = index - 1; k >= 0; k--) {
                                const prevSelect = document.getElementById(`modal-select-${k}`);
                                if (prevSelect) {
                                    e.preventDefault();
                                    (prevSelect as HTMLElement).focus();
                                    break;
                                }
                            }
                        }
                    }
                };

                const baseUnitLower = (selectedProductForModal.unit_of_measure || 'Kg').toLowerCase();
                const isKgProduct = isKgUnitName(selectedProductForModal.unit_of_measure || 'Kg');
                const nominalWeight = !isKgProduct && selectedProductForModal.weight_kg && Number(selectedProductForModal.weight_kg) > 0
                    ? Number(selectedProductForModal.weight_kg)
                    : 1;

                // Determine dynamic unit label and factor from presentation / selectedOptions
                let dynamicUnitLabel = modalUnit || selectedProductForModal.unit_of_measure || 'Kg';
                let dynamicUnitFactor = modalFactor || nominalWeight;

                normalizedOptionsConfig.forEach((opt: any) => {
                    if (opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad')) {
                        const optVal = selectedOptions[opt.name] || (isKgProduct ? 'Kg' : opt.values?.[0] || '');
                        if (optVal) {
                            const strVal = String(optVal);
                            const clean = (strVal.includes('|') ? strVal.split('|')[0] : strVal).trim().toLowerCase();
                            if (isKgUnitName(clean)) {
                                dynamicUnitLabel = selectedProductForModal.unit_of_measure || 'Kg';
                                dynamicUnitFactor = 1;
                            } else if (clean === baseUnitLower) {
                                dynamicUnitLabel = selectedProductForModal.unit_of_measure || 'Kg';
                                dynamicUnitFactor = nominalWeight;
                            } else if (strVal.includes('|')) {
                                const [base, gr] = strVal.split('|');
                                dynamicUnitLabel = `${base} de ${gr} gr`;
                                const pw = getParsedWeight(strVal);
                                if (pw !== null) dynamicUnitFactor = pw;
                            } else {
                                dynamicUnitLabel = strVal;
                                const pw = getParsedWeight(strVal);
                                if (pw !== null) dynamicUnitFactor = pw;
                            }
                        }
                    }
                });

                const isDiscreteUnit = !isKgUnitName(dynamicUnitLabel);
                const parsedModalQty = parseFloat(String(modalQuantity).replace(',', '.')) || 0;
                const calculatedTotalKg = parsedModalQty * dynamicUnitFactor;

                const minSaleLimitKg = getProductMinSaleKg(selectedProductForModal);
                const hasSpecialMinSale = minSaleLimitKg !== null && minSaleLimitKg > 0.1;

                return (
                    <div style={{
                        position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                        backgroundColor: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                        zIndex: 12000, backdropFilter: 'blur(3px)'
                    }} onClick={() => closeProductModal()}>

                        <div
                            style={{ backgroundColor: 'white', padding: '1.25rem 1.5rem', borderRadius: '24px', width: '95%', maxWidth: '820px', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.15)', textAlign: 'left' }}
                            onClick={e => e.stopPropagation()} // Prevent close
                        >
                            {/* Horizontal flex container for header */}
                            <div style={{ display: 'flex', gap: '2rem', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.65rem', borderBottom: '1px solid #F1F5F9', paddingBottom: '0.65rem', flexWrap: 'wrap' }}>
                                {/* Left side: Image and Title */}
                                <div style={{ display: 'flex', alignItems: 'center', gap: '1.2rem' }}>
                                    {selectedProductForModal.image_url ? (
                                        <img
                                            src={selectedProductForModal.image_url}
                                            style={{ width: '48px', height: '48px', borderRadius: '10px', objectFit: 'cover', boxShadow: '0 4px 10px rgba(0,0,0,0.08)' }}
                                        />
                                    ) : (
                                        <div style={{
                                            width: '48px', height: '48px', borderRadius: '10px',
                                            backgroundColor: '#F3F4F6',
                                            border: '1px solid #E5E7EB',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            boxShadow: '0 4px 10px rgba(0,0,0,0.04)'
                                        }}>
                                            <PackageX size={20} color="#9CA3AF" />
                                        </div>
                                    )}
                                    <div>
                                        <h3 style={{ fontSize: '1.25rem', fontWeight: '900', color: '#111827', margin: 0 }}>{selectedProductForModal.name}</h3>
                                        <p style={{ color: '#6B7280', fontSize: '0.85rem', margin: '4px 0 0 0', fontWeight: '600' }}>
                                            {selectedProductForModal.options_config && selectedProductForModal.options_config.length > 0
                                                ? 'Personaliza tu producto:'
                                                : 'Especifica la cantidad y unidad de medida:'}
                                        </p>
                                    </div>
                                </div>

                                {/* Right side: Helper box (if open from staging) */}
                                {stagedItem && (
                                    <div style={{
                                        backgroundColor: '#F8FAFC',
                                        border: '1px dashed #CBD5E1',
                                        borderRadius: '12px',
                                        padding: '0.8rem 1.2rem',
                                        textAlign: 'left',
                                        fontSize: '0.85rem',
                                        color: '#475569',
                                        minWidth: '280px',
                                        flex: '1 1 auto',
                                        maxWidth: '360px'
                                    }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px', gap: '8px' }}>
                                            <span style={{ fontWeight: '800', color: '#1E293B' }}>Texto detectado:</span>
                                            <span style={{ backgroundColor: '#FFFBEB', color: '#B45309', border: '1.5px solid #FBBF24', boxShadow: '0 2px 6px rgba(245, 158, 11, 0.1)', padding: '2px 8px', borderRadius: '6px', fontWeight: '900', fontSize: '0.75rem' }}>
                                                {formatDetectedUnit(stagedItem.originalQtyInFile || stagedItem.quantity, stagedItem.originalUnitInFile || stagedItem.originalUnit)}
                                            </span>
                                        </div>
                                        <div style={{ fontStyle: 'italic', color: '#64748B', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={stagedItem.originalName}>
                                            &quot;{stagedItem.originalName}&quot;
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* CLIENT CUSTOM REQUIREMENT / STRUCTURED PREFERENCES BANNER (TRÍADA 1, 2 Y 3) */}
                            {(() => {
                                const hasStructuredPreference = Boolean(
                                    exc?.preferred_options && 
                                    typeof exc.preferred_options === 'object' && 
                                    Object.keys(exc.preferred_options).length > 0
                                );
                                const hasClientNote = Boolean(exc?.picking_note || exc?.delivery_note);
                                const directSubProduct = exc?.substitution_product_id
                                    ? products.find(pr => pr.id === exc.substitution_product_id)
                                    : null;
                                const hasSubstitutionRule = Boolean(substitutedFromProduct || directSubProduct);
                                const activeClientObj = clientType === 'B2B' ? getSelectedClientDetails() : getSelectedB2CDetails();
                                const clientDisplayName = activeClientObj?.company_name || activeClientObj?.contact_name || 'este cliente';

                                // SOLO mostrar si el cliente tiene Sustitución (1), Variación Estructurada (2), Nota (3) o venta mínima especial
                                if (!hasSubstitutionRule && !hasStructuredPreference && !hasClientNote && !hasSpecialMinSale) return null;

                                return (
                                    <div style={{
                                        backgroundColor: '#F8FAFC',
                                        border: '1.5px solid #E2E8F0',
                                        borderRadius: '16px',
                                        padding: '0.9rem 1.3rem',
                                        margin: '0.5rem 0 1.2rem 0',
                                        display: 'flex',
                                        justifyContent: 'space-between',
                                        alignItems: 'center',
                                        gap: '1.2rem',
                                        flexWrap: 'wrap',
                                        textAlign: 'left',
                                        fontSize: '0.84rem',
                                        color: '#334155',
                                        lineHeight: '1.4',
                                        transition: 'all 0.3s ease'
                                    }}>
                                        {/* Left: Tríada 1 (Sustitución), 2 (Variación) y 3 (Nota) */}
                                        <div style={{ flex: '1 1 auto', minWidth: '240px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                            {/* 1. SUSTITUCIÓN SKU (Ámbar) */}
                                            {hasSubstitutionRule && (
                                                <div style={{ backgroundColor: '#FFFBEB', border: '1px solid #FDE68A', borderLeft: '4px solid #D97706', borderRadius: '8px', padding: '6px 10px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                        <RefreshCw size={14} color="#D97706" />
                                                        <span style={{ fontWeight: '900', fontSize: '0.73rem', color: '#B45309', textTransform: 'uppercase' }}>
                                                            1. Sustitución SKU:
                                                        </span>
                                                        {substitutedFromProduct ? (
                                                            <span style={{ fontSize: '0.8rem', color: '#92400E', fontWeight: '700' }}>
                                                                Sustituido desde <strong>{substitutedFromProduct.name}</strong> → <strong>{selectedProductForModal.name}</strong>
                                                            </span>
                                                        ) : directSubProduct ? (
                                                            <span style={{ fontSize: '0.8rem', color: '#92400E', fontWeight: '700' }}>
                                                                El cliente prefiere sustituir por <strong>{directSubProduct.name}</strong>
                                                            </span>
                                                        ) : null}
                                                    </div>
                                                    {substitutedFromProduct ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleProductClick(substitutedFromProduct, true)}
                                                            style={{ backgroundColor: '#FFFFFF', color: '#B45309', border: '1px solid #F59E0B', borderRadius: '6px', padding: '3px 9px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer' }}
                                                        >
                                                            Usar original ({substitutedFromProduct.name})
                                                        </button>
                                                    ) : directSubProduct ? (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleProductClick(directSubProduct, true, selectedProductForModal)}
                                                            style={{ backgroundColor: '#D97706', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '3px 9px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer' }}
                                                        >
                                                            Aplicar sustituto ({directSubProduct.name})
                                                        </button>
                                                    ) : null}
                                                </div>
                                            )}

                                            {/* 2. VARIACIÓN ESTRUCTURADA REQUERIDA (Índigo) */}
                                            {hasStructuredPreference && (
                                                <div style={{ backgroundColor: '#EEF2FF', border: '1px solid #C7D2FE', borderLeft: '4px solid #4F46E5', borderRadius: '8px', padding: '6px 10px' }}>
                                                    <div style={{ fontWeight: '900', marginBottom: '4px', textTransform: 'uppercase', fontSize: '0.72rem', color: '#4338CA', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        <CheckCircle2 size={14} color="#4F46E5" /> 2. VARIACIÓN ESTRUCTURADA PRESELECCIONADA (EDITABLE ABAJO):
                                                    </div>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                        {Object.entries(exc.preferred_options).map(([k, v]) => (
                                                            <span key={k} style={{
                                                                backgroundColor: '#E0E7FF',
                                                                color: '#3730A3',
                                                                border: '1px solid #A5B4FC',
                                                                padding: '2px 8px',
                                                                borderRadius: '6px',
                                                                fontWeight: '800',
                                                                fontSize: '0.78rem',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '4px'
                                                            }}>
                                                                <span>{k}:</span> <strong>{String(v)}</strong>
                                                            </span>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}

                                            {/* 3. NOTA DE ALISTAMIENTO (Esmeralda) */}
                                            {hasClientNote && (
                                                <div style={{ backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', borderLeft: '4px solid #047857', borderRadius: '8px', padding: '6px 10px' }}>
                                                    <div style={{ fontWeight: '800', marginBottom: '3px', textTransform: 'uppercase', fontSize: '0.72rem', color: '#047857', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                                        <FileText size={13} strokeWidth={2.2} color="#059669" /> 3. NOTA DE ALISTAMIENTO DEL CLIENTE (PRE-CARGADA ABAJO):
                                                    </div>
                                                    {exc?.picking_note && (
                                                        <div style={{ fontSize: '0.84rem', fontWeight: '800', color: '#065F46', backgroundColor: '#D1FAE5', border: '1px solid #6EE7B7', padding: '2px 8px', borderRadius: '6px', display: 'inline-block' }}>
                                                            Nota: &quot;{exc.picking_note}&quot;
                                                        </div>
                                                    )}
                                                </div>
                                            )}
                                        </div>

                                        {/* Right: Botón para Fijar / Desfijar la combinación actual */}
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                            {activeCustomerId && normalizedOptionsConfig && normalizedOptionsConfig.length > 0 && (
                                                hasStructuredPreference ? (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                        <button
                                                            type="button"
                                                            id="btn-update-preference"
                                                            onClick={() => handleSaveCustomerOptionPreference(selectedProductForModal.id, selectedOptions, false)}
                                                            disabled={savingPreference}
                                                            style={{
                                                                backgroundColor: '#0D7A57',
                                                                color: 'white',
                                                                border: 'none',
                                                                padding: '6px 14px',
                                                                borderRadius: '10px',
                                                                fontWeight: '800',
                                                                fontSize: '0.78rem',
                                                                cursor: savingPreference ? 'wait' : 'pointer',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '5px',
                                                                boxShadow: '0 2px 6px rgba(13, 122, 87, 0.25)',
                                                                transition: 'all 0.2s'
                                                            }}
                                                            onMouseOver={e => e.currentTarget.style.backgroundColor = '#0A5F43'}
                                                            onMouseOut={e => e.currentTarget.style.backgroundColor = '#0D7A57'}
                                                            title="Actualiza la regla fija con la combinación actualmente seleccionada"
                                                        >
                                                            <RefreshCw size={13} /> Actualizar regla fija
                                                        </button>
                                                        <button
                                                            type="button"
                                                            id="btn-clear-preference"
                                                            onClick={() => handleSaveCustomerOptionPreference(selectedProductForModal.id, {}, true)}
                                                            disabled={savingPreference}
                                                            style={{
                                                                backgroundColor: 'white',
                                                                color: '#DC2626',
                                                                border: '1px solid #FECACA',
                                                                padding: '5px 10px',
                                                                borderRadius: '10px',
                                                                fontWeight: '700',
                                                                fontSize: '0.75rem',
                                                                cursor: savingPreference ? 'wait' : 'pointer',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '4px',
                                                                transition: 'all 0.2s'
                                                            }}
                                                            onMouseOver={e => e.currentTarget.style.backgroundColor = '#FEF2F2'}
                                                            onMouseOut={e => e.currentTarget.style.backgroundColor = 'white'}
                                                            title="Eliminar regla fija para volver a la configuración estándar"
                                                        >
                                                            <X size={13} /> Desfijar
                                                        </button>
                                                    </div>
                                                ) : hasClientNote ? (
                                                    <button
                                                        type="button"
                                                        id="btn-pin-preference"
                                                        onClick={() => handleSaveCustomerOptionPreference(selectedProductForModal.id, selectedOptions, false)}
                                                        disabled={savingPreference}
                                                        style={{
                                                            backgroundColor: '#0D7A57',
                                                            color: 'white',
                                                            border: 'none',
                                                            padding: '8px 18px',
                                                            borderRadius: '12px',
                                                            fontWeight: '800',
                                                            fontSize: '0.84rem',
                                                            cursor: savingPreference ? 'wait' : 'pointer',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '6px',
                                                            boxShadow: '0 4px 14px rgba(13, 122, 87, 0.35)',
                                                            transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)'
                                                        }}
                                                        onMouseOver={e => {
                                                            e.currentTarget.style.backgroundColor = '#0A5F43';
                                                            e.currentTarget.style.transform = 'translateY(-1px)';
                                                        }}
                                                        onMouseOut={e => {
                                                            e.currentTarget.style.backgroundColor = '#0D7A57';
                                                            e.currentTarget.style.transform = 'translateY(0)';
                                                        }}
                                                    >
                                                        <Pin size={14} /> Fijar combinación para {clientDisplayName.split(' ')[0]}
                                                    </button>
                                                ) : null
                                            )}

                                            {/* Cantidad Mínima Prominente */}
                                            {hasSpecialMinSale && (
                                                <div style={{
                                                    backgroundColor: '#FFFBEB',
                                                    color: '#92400E',
                                                    border: '1.5px solid #F59E0B',
                                                    boxShadow: '0 2px 6px rgba(245, 158, 11, 0.15)',
                                                    padding: '6px 14px',
                                                    borderRadius: '10px',
                                                    fontSize: '0.82rem',
                                                    fontWeight: '800',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '6px'
                                                }}>
                                                    <Info size={16} style={{ color: '#D97706', flexShrink: 0 }} />
                                                    <span>Mínimo: <strong style={{ color: '#78350F' }}>{formatWeightKg(minSaleLimitKg)} kg</strong></span>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                );
                            })()}


                            {/* DISCRETE PRODUCT CONFIG ACTION BAR */}
                            <div style={{
                                display: 'flex',
                                justifyContent: 'center',
                                gap: '12px',
                                fontSize: '0.75rem',
                                color: '#9CA3AF',
                                marginBottom: '0.75rem',
                                fontWeight: '700'
                            }}>
                                <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => setVariantConfigProduct(selectedProductForModal)}
                                    style={{
                                        background: 'none',
                                        border: 'none',
                                        color: '#4B5563',
                                        fontWeight: '700',
                                        cursor: 'pointer',
                                        padding: 0,
                                        fontSize: 'inherit',
                                        textDecoration: 'underline',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px'
                                    }}
                                >
                                    <Settings size={12} strokeWidth={2} /> Editar Variantes
                                </button>
                                <span>|</span>
                                <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => setManageConversionsProduct(selectedProductForModal)}
                                    style={{
                                        background: 'none',
                                        border: 'none',
                                        color: '#4B5563',
                                        fontWeight: '700',
                                        cursor: 'pointer',
                                        padding: 0,
                                        fontSize: 'inherit',
                                        textDecoration: 'underline',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px'
                                    }}
                                >
                                    <RefreshCw size={12} strokeWidth={2} /> Editar Equivalencias
                                </button>
                            </div>

                            {/* RENDER OPTIONS DYNAMICALLY */}
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
                            {normalizedOptionsConfig && normalizedOptionsConfig.map((opt: any, index: number) => {
                                const isPresentation = opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad');
                                const isGram = opt.name.toLowerCase().includes('gramaje');
                                const baseUnitLower = (selectedProductForModal.unit_of_measure || 'Kg').toLowerCase();
                                const isKg = isKgUnitName(selectedProductForModal.unit_of_measure || 'Kg');

                                // Evaluar presentación actual para regla condicional de Gramaje
                                const presOpt = normalizedOptionsConfig.find((o: any) => o.name.toLowerCase().includes('presentaci') || o.name.toLowerCase().includes('unidad'));
                                const currentPresVal = presOpt ? (selectedOptions[presOpt.name] !== undefined && selectedOptions[presOpt.name] !== '' ? selectedOptions[presOpt.name] : (isKg ? 'Kg' : (presOpt.values?.[0] || ''))) : '';
                                const cleanPres = (currentPresVal.includes('|') ? currentPresVal.split('|')[0] : currentPresVal).trim().toLowerCase();
                                const isPresKg = isKgUnitName(cleanPres) || cleanPres === baseUnitLower;

                                // POKA-YOKE CONDICIONAL: Si es Gramaje y la presentación NO es Kg (es por unidad/empaque discreto), ocultar Gramaje!
                                if (isGram && !isPresKg) {
                                    return null;
                                }

                                const defaultVal = isPresentation && isKg ? 'Kg' : (isPresentation ? opt.values?.[0] || '' : (isGram ? 'Estándar' : ''));
                                const selectVal = selectedOptions[opt.name] !== undefined && selectedOptions[opt.name] !== '' ? selectedOptions[opt.name] : defaultVal;

                                return (
                                <div key={opt.name} style={{ marginBottom: '0.65rem', textAlign: 'left' }}>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                        {opt.name}
                                    </label>
                                    <select
                                        id={`modal-select-${index}`}
                                        ref={index === 0 ? firstSelectRef : undefined}
                                        value={selectVal}
                                        onChange={(e) => {
                                            const val = e.target.value;
                                            setSelectedOptions(prev => {
                                                const next = { ...prev, [opt.name]: val };
                                                // Si se cambia la Presentación a una unidad discreta (no Kg), limpiar Gramaje
                                                if (isPresentation) {
                                                    const cleanUnit = val.includes('|') ? val.split('|')[0] : val;
                                                    const defaultUnit = selectedProductForModal.unit_of_measure || 'Kg';
                                                    const isKgSel = isKgUnitName(cleanUnit) || cleanUnit.toLowerCase() === defaultUnit.toLowerCase();
                                                    if (!isKgSel) {
                                                        Object.keys(next).forEach(k => {
                                                            if (k.toLowerCase().includes('gramaje')) delete next[k];
                                                        });
                                                    }
                                                }
                                                return next;
                                            });
                                            
                                            if (opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad')) {
                                                const cleanUnit = val.includes('|') ? val.split('|')[0] : val;
                                                const defaultUnit = selectedProductForModal.unit_of_measure || 'Kg';
                                                const isKgSel = isKgUnitName(cleanUnit);
                                                const isDefaultUnit = cleanUnit.toLowerCase() === defaultUnit.toLowerCase();

                                                if (isKgSel) {
                                                    setModalUnit('Kg');
                                                    setModalFactor(1);
                                                } else if (isDefaultUnit) {
                                                    setModalUnit(defaultUnit);
                                                    setModalFactor(nominalWeight);
                                                } else {
                                                    const matchedUnit = optionsList.find(o => o.unit.toLowerCase() === cleanUnit.toLowerCase());
                                                    if (matchedUnit) {
                                                        setModalUnit(matchedUnit.unit);
                                                        setModalFactor(matchedUnit.factor);
                                                    } else {
                                                        const parsedWeight = getParsedWeight(cleanUnit);
                                                        if (parsedWeight !== null) {
                                                            setModalUnit(cleanUnit);
                                                            setModalFactor(parsedWeight);
                                                        }
                                                    }
                                                }
                                            }
                                        }}
                                        onKeyDown={(e) => handleSelectKeyDown(e, index, normalizedOptionsConfig.length)}
                                        style={{
                                            width: '100%',
                                            padding: '0.5rem 0.75rem',
                                            border: '2px solid #E2E8F0',
                                            borderRadius: '10px',
                                            fontSize: '1rem',
                                            backgroundColor: '#F9FAFB',
                                            outline: 'none',
                                            transition: 'all 0.2s ease-in-out'
                                        }}
                                        onFocus={(e) => {
                                            e.target.style.borderColor = '#3B82F6';
                                            e.target.style.backgroundColor = 'white';
                                            e.target.style.boxShadow = '0 0 0 3px rgba(59, 130, 246, 0.15)';
                                        }}
                                        onBlur={(e) => {
                                            e.target.style.borderColor = '#E2E8F0';
                                            e.target.style.backgroundColor = '#F9FAFB';
                                            e.target.style.boxShadow = 'none';
                                        }}
                                    >
                                        {!isPresentation && <option value="">Seleccionar {opt.name}...</option>}
                                        {opt.values?.map((val: string) => {
                                            const displayVal = val.includes('|') 
                                                ? `${val.split('|')[0]} (${val.split('|')[1]} gr)` 
                                                : val;
                                            return (
                                                <option key={val} value={val}>{displayVal}</option>
                                            );
                                        })}
                                    </select>
                                </div>
                            );
                            })}
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', margin: '0.75rem 0', textAlign: 'left' }}>
                                <div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', margin: 0 }}>
                                            Cantidad
                                        </label>
                                        {hasSpecialMinSale && (
                                            <span style={{
                                                backgroundColor: '#FFFBEB',
                                                color: '#B45309',
                                                border: '1px solid #FDE68A',
                                                padding: '2px 8px',
                                                borderRadius: '12px',
                                                fontSize: '0.72rem',
                                                fontWeight: '800',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '4px'
                                            }}>
                                                <Info size={12} style={{ color: '#D97706' }} />
                                                Mín. {formatWeightKg(minSaleLimitKg)} kg
                                            </span>
                                        )}
                                    </div>
                                    <input
                                        id="modal-qty-input"
                                        autoComplete="off"
                                        type="text"
                                        value={modalQuantity}
                                        onChange={(e) => {
                                            const val = e.target.value.replace(/[^0-9.,+\-*/()=xX ]/g, '');
                                            setModalQuantity(val);
                                        }}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter') {
                                                e.preventDefault();
                                                const evaluated = evaluateMathExpression(modalQuantity);
                                                const finalVal = evaluated > 0 ? String(evaluated) : '1';
                                                setModalQuantity(finalVal);
                                                confirmModalAdd(finalVal);
                                            } else if (e.key === 'Tab' && !e.shiftKey) {
                                                e.preventDefault();
                                                const evaluated = evaluateMathExpression(modalQuantity);
                                                const finalVal = evaluated > 0 ? String(evaluated) : '1';
                                                setModalQuantity(finalVal);
                                                const confirmBtn = document.getElementById('modal-confirm-btn');
                                                if (confirmBtn) confirmBtn.focus();
                                            } else if (e.key === 'Tab' && e.shiftKey) {
                                                for (let k = normalizedOptionsConfig.length - 1; k >= 0; k--) {
                                                    const prevSelect = document.getElementById(`modal-select-${k}`);
                                                    if (prevSelect) {
                                                        e.preventDefault();
                                                        (prevSelect as HTMLElement).focus();
                                                        break;
                                                    }
                                                }
                                            }
                                        }}
                                        style={{
                                            width: '100%',
                                            padding: '0.5rem 0.75rem',
                                            borderRadius: '10px',
                                            border: '2px solid #E2E8F0',
                                            fontWeight: '700',
                                            fontSize: '0.95rem',
                                            textAlign: 'center',
                                            outline: 'none',
                                            transition: 'all 0.2s ease-in-out'
                                        }}
                                        onFocus={(e) => {
                                            e.target.style.borderColor = '#3B82F6';
                                            e.target.style.boxShadow = '0 0 0 3px rgba(59, 130, 246, 0.15)';
                                            e.target.select();
                                        }}
                                        onBlur={(e) => {
                                            e.target.style.borderColor = '#E2E8F0';
                                            e.target.style.boxShadow = 'none';
                                            const evaluated = evaluateMathExpression(modalQuantity);
                                            const finalVal = evaluated > 0 ? String(evaluated) : '1';
                                            setModalQuantity(finalVal);
                                        }}
                                    />
                                </div>

                                <div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', margin: 0 }}>
                                            Unidad de Medida
                                        </label>
                                        {parsedModalQty > 0 && dynamicUnitFactor > 0 && (() => {
                                            const selectedGramajeVal = selectedOptions['Gramaje'] || selectedOptions['Gramaje frutas'] || '';
                                            let pieceWeightGr = 0;
                                            if (selectedGramajeVal && selectedGramajeVal.toLowerCase() !== 'estándar' && selectedGramajeVal.toLowerCase() !== 'estandar') {
                                                const mg = String(selectedGramajeVal).match(/(\d+)\s*(?:gr|g)?/i);
                                                if (mg) pieceWeightGr = parseInt(mg[1], 10);
                                            }

                                            const presOpt = normalizedOptionsConfig.find((o: any) => o.name.toLowerCase().includes('presentaci') || o.name.toLowerCase().includes('unidad'));
                                            const currentPresVal = presOpt ? (selectedOptions[presOpt.name] !== undefined && selectedOptions[presOpt.name] !== '' ? selectedOptions[presOpt.name] : (isKgProduct ? 'Kg' : (presOpt.values?.[0] || ''))) : '';
                                            const cleanPres = (currentPresVal.includes('|') ? currentPresVal.split('|')[0] : currentPresVal).trim().toLowerCase();
                                            const isPresKg = cleanPres === 'kg' || cleanPres === 'kilo' || cleanPres === 'kilogramo' || cleanPres === baseUnitLower;

                                            const approxUnits = pieceWeightGr > 0 ? Math.round(calculatedTotalKg / (pieceWeightGr / 1000)) : 0;

                                            return (
                                                <span style={{
                                                    backgroundColor: '#ECFDF5',
                                                    color: '#065F46',
                                                    border: '1px solid #A7F3D0',
                                                    padding: '2px 8px',
                                                    borderRadius: '12px',
                                                    fontSize: '0.75rem',
                                                    fontWeight: '800',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px',
                                                    boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
                                                }}>
                                                    <Scale size={13} style={{ color: '#059669' }} />
                                                    <span>
                                                        {pieceWeightGr > 0 && isPresKg
                                                            ? `Total: ${formatWeightKg(calculatedTotalKg)} kg (~${approxUnits} und de ${pieceWeightGr} gr)`
                                                            : `Total: ${formatWeightKg(calculatedTotalKg)} kg`}
                                                    </span>
                                                </span>
                                            );
                                        })()}
                                    </div>
                                    {optionsList.length > 1 ? (
                                        <select
                                            id="modal-unit-select"
                                            tabIndex={-1}
                                            value={modalUnit}
                                            onChange={(e) => {
                                                const selected = e.target.value;
                                                setModalUnit(selected);
                                                const matched = optionsList.find(o => o.unit === selected);
                                                if (matched) {
                                                    setModalFactor(matched.factor);
                                                }
                                                
                                                // Sincronización inversa de UNIDAD DE MEDIDA -> PRESENTACIÓN
                                                normalizedOptionsConfig.forEach((opt: any) => {
                                                    if (opt.name.toLowerCase().includes('presentaci')) {
                                                        const matchedValue = opt.values.find((val: string) => {
                                                            const cleanVal = val.includes('|') ? val.split('|')[0] : val;
                                                            return cleanVal.toLowerCase() === selected.toLowerCase();
                                                        });
                                                        if (matchedValue) {
                                                            setSelectedOptions(prev => ({ ...prev, [opt.name]: matchedValue }));
                                                        } else {
                                                            const defaultUnit = selectedProductForModal.unit_of_measure || 'Kg';
                                                            if (selected.toLowerCase() === defaultUnit.toLowerCase()) {
                                                                const matchedDefault = opt.values.find((val: string) => {
                                                                    const cleanVal = val.includes('|') ? val.split('|')[0] : val;
                                                                    return cleanVal.toLowerCase() === defaultUnit.toLowerCase();
                                                                });
                                                                if (matchedDefault) {
                                                                    setSelectedOptions(prev => ({ ...prev, [opt.name]: matchedDefault }));
                                                                }
                                                            } else {
                                                                setSelectedOptions(prev => ({ ...prev, [opt.name]: '' }));
                                                            }
                                                        }
                                                    }
                                                });
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    confirmModalAdd();
                                                }
                                            }}
                                            style={{
                                                width: '100%',
                                                padding: '0.5rem 0.75rem',
                                                borderRadius: '10px',
                                                border: '2px solid #E2E8F0',
                                                fontWeight: '700',
                                                fontSize: '0.95rem',
                                                backgroundColor: '#F9FAFB',
                                                outline: 'none',
                                                cursor: 'pointer',
                                                transition: 'all 0.2s ease-in-out'
                                            }}
                                            onFocus={(e) => {
                                                e.target.style.borderColor = '#3B82F6';
                                                e.target.style.backgroundColor = 'white';
                                                e.target.style.boxShadow = '0 0 0 3px rgba(59, 130, 246, 0.15)';
                                            }}
                                            onBlur={(e) => {
                                                e.target.style.borderColor = '#E2E8F0';
                                                e.target.style.backgroundColor = '#F9FAFB';
                                                e.target.style.boxShadow = 'none';
                                            }}
                                        >
                                            {optionsList.map(o => (
                                                <option key={o.unit} value={o.unit}>
                                                    {o.label}
                                                </option>
                                            ))}
                                        </select>
                                    ) : (
                                        <input
                                            readOnly
                                            tabIndex={-1}
                                            type="text"
                                            value={dynamicUnitLabel}
                                            style={{
                                                width: '100%',
                                                padding: '0.5rem 0.75rem',
                                                borderRadius: '10px',
                                                border: '2px solid #E2E8F0',
                                                fontWeight: '700',
                                                fontSize: '0.95rem',
                                                backgroundColor: '#F3F4F6',
                                                color: '#1E293B',
                                                textAlign: 'center',
                                                outline: 'none'
                                            }}
                                        />
                                    )}
                                </div>
                            </div>

                            {/* Campo Excepcional de Nota de Alistamiento Físico */}
                            <div style={{ textAlign: 'left', marginBottom: '1.25rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', margin: 0 }}>
                                        Nota de Alistamiento (Excepcional)
                                    </label>
                                    <span style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: '500' }}>
                                        Solo para este pedido (permanente solo en Ficha del Cliente)
                                    </span>
                                </div>
                                <input
                                    type="text"
                                    placeholder="Ej: Limpia, 400-600gr / 8u, plana..."
                                    value={selectedOptions['nota_alistamiento'] || ''}
                                    onChange={(e) => {
                                        const val = e.target.value;
                                        setSelectedOptions(prev => ({
                                            ...prev,
                                            nota_alistamiento: val
                                        }));
                                    }}
                                    style={{
                                        width: '100%',
                                        padding: '0.45rem 0.75rem',
                                        borderRadius: '10px',
                                        border: '1.5px solid #CBD5E1',
                                        fontSize: '0.88rem',
                                        backgroundColor: '#F8FAFC',
                                        outline: 'none',
                                        transition: 'all 0.2s ease-in-out'
                                    }}
                                    onFocus={(e) => {
                                        e.target.style.borderColor = '#3B82F6';
                                        e.target.style.backgroundColor = 'white';
                                        e.target.style.boxShadow = '0 0 0 3px rgba(59, 130, 246, 0.15)';
                                    }}
                                    onBlur={(e) => {
                                        e.target.style.borderColor = '#CBD5E1';
                                        e.target.style.backgroundColor = '#F8FAFC';
                                        e.target.style.boxShadow = 'none';
                                    }}
                                />
                            </div>

                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginTop: '1rem' }}>
                                <button
                                    type="button"
                                    tabIndex={-1}
                                    onClick={() => closeProductModal()}
                                    style={{ width: '120px', padding: '0.65rem', borderRadius: '8px', border: '1px solid #D1D5DB', backgroundColor: 'white', fontWeight: '600', fontSize: '0.9rem', color: '#6B7280', cursor: 'pointer', outline: 'none', transition: 'all 0.2s ease-in-out' }}
                                    onFocus={(e) => {
                                        e.target.style.borderColor = '#3B82F6';
                                        e.target.style.boxShadow = '0 0 0 3px rgba(59, 130, 246, 0.25)';
                                    }}
                                    onBlur={(e) => {
                                        e.target.style.borderColor = '#D1D5DB';
                                        e.target.style.boxShadow = 'none';
                                    }}
                                >
                                    Cancelar
                                </button>
                                <button
                                    id="modal-confirm-btn"
                                    type="button"
                                    tabIndex={0}
                                    onClick={confirmModalAdd}
                                    style={{ flex: 1, padding: '0.9rem', borderRadius: '10px', border: 'none', backgroundColor: '#059669', color: 'white', fontWeight: '700', fontSize: '1rem', cursor: 'pointer', outline: 'none', transition: 'all 0.2s ease-in-out' }}
                                    onFocus={(e) => {
                                        e.target.style.backgroundColor = '#047857';
                                        e.target.style.boxShadow = '0 0 0 3px rgba(5, 150, 105, 0.4)';
                                    }}
                                    onBlur={(e) => {
                                        e.target.style.backgroundColor = '#059669';
                                        e.target.style.boxShadow = 'none';
                                    }}
                                >
                                    Agregar
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* --- CONVERSIONS MANAGEMENT MODAL --- */}
            {manageConversionsProduct && (() => {
                const productConvs = conversions.filter(c => c.product_id === manageConversionsProduct.id);
                const DYNAMIC_UNITS = [
                    'Unidad', 'Lata', 'Bandeja', 'Atado', 'Malla', 'Caja', 'Bolsa', 
                    'Saco', 'Canastilla', 'Libras', 'Gramos', 'Kilos', 'Paquete', 'Bloque'
                ];

                const handleDelete = async (id: string) => {
                    const { error } = await supabase
                        .from('product_conversions')
                        .delete()
                        .eq('id', id);
                    if (!error) {
                        setConversions(prev => prev.filter(c => c.id !== id));
                    }
                };

                const handleAdd = async () => {
                    const qty1Input = document.getElementById('new-conv-qty-1') as HTMLInputElement;
                    const unit1Input = document.getElementById('new-conv-unit-1') as HTMLSelectElement;
                    const qty2Input = document.getElementById('new-conv-qty-2') as HTMLInputElement;

                    if (!qty1Input || !unit1Input || !qty2Input) return;

                    const qty1 = parseFloat(qty1Input.value);
                    const unit1 = unit1Input.value;
                    const qty2 = parseFloat(qty2Input.value);

                    if (!unit1) {
                        alert('Por favor, selecciona una unidad de origen.');
                        return;
                    }
                    if (isNaN(qty1) || qty1 <= 0 || isNaN(qty2) || qty2 <= 0) {
                        alert('Las cantidades deben ser válidas y mayores a cero.');
                        return;
                    }

                    const factor = qty2 / qty1;
                    const toUnit = manageConversionsProduct.unit_of_measure || 'Kg';
                    if (normalizeCanonicalUnit(unit1) === normalizeCanonicalUnit(toUnit) && Math.abs(factor - 1) > 0.0001) {
                        alert(`Error: No puedes crear una conversión entre la misma unidad (${unit1} → ${toUnit}) con factor distinto a 1.`);
                        return;
                    }

                    const { data, error } = await supabase
                        .from('product_conversions')
                        .insert([{
                            product_id: manageConversionsProduct.id,
                            from_unit: unit1,
                            to_unit: manageConversionsProduct.unit_of_measure || 'Kg',
                            conversion_factor: factor
                        }])
                        .select();

                    if (!error && data && data.length > 0) {
                        setConversions(prev => [...prev, data[0]]);
                        qty1Input.value = '1';
                        unit1Input.value = '';
                        qty2Input.value = '';
                    } else {
                        alert('Ocurrió un error al guardar la equivalencia.');
                    }
                };

                return (
                    <div style={{
                        position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                        backgroundColor: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                        zIndex: 25000, backdropFilter: 'blur(3px)'
                    }} onClick={() => setManageConversionsProduct(null)}>

                        <div
                            style={{ backgroundColor: 'white', padding: '2.5rem', borderRadius: '24px', width: '95%', maxWidth: '550px', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.15)', textAlign: 'center' }}
                            onClick={e => e.stopPropagation()} // Prevent close
                        >
                            <header style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.75rem', alignItems: 'center' }}>
                                <div style={{ textAlign: 'left' }}>
                                    <h3 style={{ margin: 0, fontSize: '1.4rem', fontWeight: '900', color: '#111827', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <Scale size={20} color="#111827" /> Equivalencias y Conversiones
                                    </h3>
                                    <span style={{ fontSize: '0.85rem', color: '#6B7280', fontWeight: '600' }}>
                                        {manageConversionsProduct.name}
                                    </span>
                                </div>
                                <button
                                    onClick={() => setManageConversionsProduct(null)}
                                    style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#9CA3AF', display: 'flex', alignItems: 'center' }}
                                >
                                    <X size={20} />
                                </button>
                            </header>

                            {/* SECCIÓN DE UNIDAD BASE */}
                            <div style={{ backgroundColor: '#F8FAFC', padding: '1rem', borderRadius: '12px', marginBottom: '0.75rem', border: '1px solid #E2E8F0', textAlign: 'left' }}>
                                <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: '800', color: '#6B7280', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                    Unidad de Inventario (Base)
                                </label>
                                <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                                    <div style={{ 
                                        padding: '0.5rem 1.25rem', 
                                        backgroundColor: '#EFF6FF', 
                                        border: '1px solid #BFDBFE', 
                                        borderRadius: '8px', 
                                        fontSize: '0.9rem', 
                                        fontWeight: '800', 
                                        color: '#1D4ED8',
                                        minWidth: '100px',
                                        textAlign: 'center'
                                    }}>
                                        {manageConversionsProduct.unit_of_measure}
                                    </div>
                                    <div style={{ flex: 1, fontSize: '0.75rem', color: '#6B7280', lineHeight: '1.4' }}>
                                        Unidad base configurada para este SKU. Todas las equivalencias ingresadas abajo se convertirán a esta unidad base para el stock.
                                    </div>
                                </div>
                            </div>

                            {/* EQUIVALENCIAS EXISTENTES */}
                            <div style={{ textAlign: 'left', marginBottom: '0.75rem' }}>
                                <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.75rem', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: '800' }}>
                                    Equivalencias de Compra
                                </h4>
                                {productConvs.length === 0 ? (
                                    <div style={{ fontSize: '0.85rem', color: '#6B7280', textAlign: 'center', padding: '1rem', border: '1px dashed #D1D5DB', borderRadius: '12px' }}>
                                        Solo se opera en {manageConversionsProduct.unit_of_measure}.
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                        {productConvs.map(c => (
                                            <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#F8FAFC', padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem' }}>
                                                    <span style={{ fontWeight: '700', color: '#1F2937' }}>1 {c.from_unit}</span>
                                                    <span style={{ color: '#9CA3AF' }}>=</span>
                                                    <span style={{ fontWeight: '700', color: '#10B981' }}>{c.conversion_factor} {manageConversionsProduct.unit_of_measure}</span>
                                                </div>
                                                <button 
                                                    onClick={() => handleDelete(c.id)} 
                                                    style={{ color: '#EF4444', background: '#FEF2F2', border: '1px solid #FECACA', padding: '4px 10px', borderRadius: '6px', fontWeight: '700', cursor: 'pointer', fontSize: '0.75rem', transition: 'all 0.15s' }}
                                                >
                                                    Eliminar
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* AGREGAR NUEVA RELACIÓN */}
                            <div style={{ borderTop: '1px dashed #E2E8F0', paddingTop: '1.25rem', textAlign: 'left' }}>
                                <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.75rem', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: '800', textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
                                    <Plus size={14} /> DEFINIR NUEVA RELACIÓN
                                </h4>
                                
                                <div style={{ 
                                    display: 'flex', 
                                    flexDirection: 'column',
                                    gap: '8px', 
                                    backgroundColor: '#F0FDF4', 
                                    padding: '1.2rem', 
                                    borderRadius: '12px',
                                    border: '1px solid #DCFCE7'
                                }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <div style={{ flex: 1 }}>
                                            <input 
                                                id="new-conv-qty-1" 
                                                type="number" 
                                                defaultValue="1" 
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' || e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                                                        e.preventDefault();
                                                        document.getElementById('new-conv-unit-1')?.focus();
                                                    }
                                                }}
                                                style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontWeight: '700', textAlign: 'center', fontSize: '0.9rem' }} 
                                            />
                                        </div>
                                        <div style={{ flex: 2 }}>
                                            <select 
                                                id="new-conv-unit-1" 
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' || e.key === 'ArrowRight') {
                                                        e.preventDefault();
                                                        const qty2 = document.getElementById('new-conv-qty-2');
                                                        if (qty2) {
                                                            qty2.focus();
                                                            (qty2 as HTMLInputElement).select();
                                                        }
                                                    } else if (e.key === 'ArrowLeft') {
                                                        e.preventDefault();
                                                        document.getElementById('new-conv-qty-1')?.focus();
                                                    }
                                                }}
                                                style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontWeight: '700', backgroundColor: 'white', fontSize: '0.9rem' }}
                                            >
                                                <option value="">Selecciona unidad</option>
                                                {DYNAMIC_UNITS.map(u => (
                                                    <option key={u} value={u}>{u}</option>
                                                ))}
                                            </select>
                                        </div>
                                    </div>

                                    <div style={{ textAlign: 'center', color: '#15803D', fontWeight: '800', fontSize: '0.75rem', textTransform: 'uppercase' }}>
                                        EQUIVALE A
                                    </div>

                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <div style={{ flex: 1 }}>
                                            <input 
                                                id="new-conv-qty-2" 
                                                type="number" 
                                                placeholder="Ej: 0.3" 
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') {
                                                        e.preventDefault();
                                                        handleAdd();
                                                    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                                                        e.preventDefault();
                                                        document.getElementById('new-conv-unit-1')?.focus();
                                                    }
                                                }}
                                                style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontWeight: '700', textAlign: 'center', fontSize: '0.9rem' }} 
                                            />
                                        </div>
                                        <div style={{ flex: 2 }}>
                                            <div style={{ width: '100%', padding: '0.5rem', backgroundColor: '#FFFFFF', border: '1px solid #D1D5DB', borderRadius: '8px', fontWeight: '800', textAlign: 'center', color: '#15803D', fontSize: '0.9rem' }}>
                                                {manageConversionsProduct.unit_of_measure}
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <button 
                                    onClick={handleAdd} 
                                    style={{ width: '100%', marginTop: '1rem', padding: '0.5rem 0.75rem', borderRadius: '10px', border: 'none', backgroundColor: '#059669', color: 'white', fontWeight: '700', fontSize: '0.95rem', cursor: 'pointer', transition: 'all 0.15s' }}
                                >
                                    Vincular Unidades
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {variantConfigProduct && (
                <VariantModal
                    product={variantConfigProduct}
                    onClose={() => setVariantConfigProduct(null)}
                    onSave={async (optionsConfig, variants) => {
                        const success = await handleSaveVariantsFromOrder(variantConfigProduct.id, optionsConfig, variants);
                        if (success) {
                            setProducts(prev => prev.map(p => 
                                p.id === variantConfigProduct.id 
                                    ? { ...p, options_config: optionsConfig, variants: variants } 
                                    : p
                            ));
                            setSelectedProductForModal(prev => {
                                if (prev && prev.id === variantConfigProduct.id) {
                                    return { ...prev, options_config: optionsConfig, variants: variants };
                                }
                                return prev;
                            });
                            showToast('Variantes del producto actualizadas', 'success');
                        }
                        return success;
                    }}
                    onUploadImage={handleVariantImageUploadFromOrder}
                    readOnly={false}
                />
            )}

            {/* MAP PICKER MODAL */}
            {showMapPicker && (
                <div style={{
                    position: 'fixed', top: 0, left: 0, width: '100vw', height: '100vh',
                    backgroundColor: 'rgba(15, 23, 42, 0.8)', zIndex: 9999, display: 'flex',
                    alignItems: 'center', justifyContent: 'center', padding: '1.25rem 1.5rem',
                    backdropFilter: 'blur(8px)'
                }}>
                    <div style={{
                        width: '100%', maxWidth: '1000px', height: '85vh', backgroundColor: 'white',
                        borderRadius: '32px', overflow: 'hidden', position: 'relative', display: 'flex', flexDirection: 'column',
                        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.5)',
                        border: '1px solid rgba(255, 255, 255, 0.2)'
                    }}>
                        <div style={{ 
                            padding: '1.5rem 2rem', 
                            borderBottom: '1px solid #E5E7EB', 
                            display: 'flex', 
                            justifyContent: 'space-between', 
                            alignItems: 'center',
                            backgroundColor: 'white'
                        }}>
                            <div>
                                <h3 style={{ 
                                    margin: 0, 
                                    fontWeight: '900', 
                                    fontSize: '1.4rem',
                                    color: '#111827',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '12px'
                                }}>
                                    <MapPin size={24} color="#10B981" /> Selecciona y Valida la Ubicación
                                </h3>
                                <p style={{ margin: '4px 0 0 0', fontSize: '0.85rem', color: '#6B7280', fontWeight: '500' }}>
                                    Mueve el mapa o haz clic para ajustar el pin en la dirección exacta de entrega.
                                </p>
                            </div>
                            <button 
                                onClick={() => setShowMapPicker(false)}
                                style={{ 
                                    padding: '0.5rem 1rem', 
                                    borderRadius: '12px', 
                                    cursor: 'pointer', 
                                    fontWeight: '800',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    fontSize: '0.85rem',
                                    background: '#F3F4F6',
                                    border: '1px solid #E5E7EB',
                                    color: '#374151'
                                }}
                            >
                                <X size={18} /> Cerrar
                            </button>
                        </div>
                        
                        <div style={{ flex: 1, position: 'relative' }}>
                            <GoogleMapComponent
                                defaultCenter={{ lat: latitude || 4.6097, lng: longitude || -74.0817 }} // Bogota o actual
                                defaultZoom={15}
                                mapId="DEMO_MAP_ID"
                                gestureHandling="greedy"
                                onClick={(e) => {
                                    const lat = e.detail?.latLng?.lat;
                                    const lng = e.detail?.latLng?.lng;
                                    if (lat && lng) {
                                        setLatitude(lat);
                                        setLongitude(lng);
                                    }
                                }}
                            >
                                {latitude && longitude && (
                                    <Marker 
                                        position={{ lat: latitude, lng: longitude }} 
                                        draggable={true}
                                        onDragEnd={(e) => {
                                            const lat = e.latLng?.lat();
                                            const lng = e.latLng?.lng();
                                            if (lat && lng) {
                                                setLatitude(lat);
                                                setLongitude(lng);
                                            }
                                        }}
                                    />
                                )}
                            </GoogleMapComponent>
                        </div>


                        <div style={{ padding: '1.5rem 2rem', backgroundColor: '#F9FAFB', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #E5E7EB' }}>
                            <div>
                                <p style={{ margin: 0, fontSize: '0.75rem', color: '#6B7280', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.05em' }}>ESTADO DE COBERTURA</p>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '4px' }}>
                                    {outOfZone ? (
                                        <>
                                            <X size={18} color="#DC2626" />
                                            <span style={{ fontSize: '0.9rem', color: '#DC2626', fontWeight: '700' }}>Fuera de Zona de Cobertura</span>
                                        </>
                                    ) : (
                                        <>
                                            <CheckCircle2 size={18} color="#166534" />
                                            <span style={{ fontSize: '0.9rem', color: '#166534', fontWeight: '700' }}>Dentro de Zona Permitida</span>
                                        </>
                                    )}
                                    <span style={{ fontSize: '0.85rem', color: '#6B7280', fontFamily: 'monospace', marginLeft: '10px' }}>
                                        ({latitude?.toFixed(5)}, {longitude?.toFixed(5)})
                                    </span>
                                </div>
                            </div>

                            {/* DECISION CENTER */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                                {!outOfZone ? (
                                    <button 
                                        onClick={async () => {
                                            if (clientType === 'B2C' && b2cMode === 'new') {
                                                if (!guestInfo.name || !guestInfo.phone) {
                                                    showToast('Por favor asegúrate de haber ingresado el Nombre y Teléfono del cliente en el formulario antes de confirmar la ubicación.');
                                                    return;
                                                }
                                                const newProfileId = crypto.randomUUID();
                                                const { error: profileError } = await supabase
                                                    .from('profiles')
                                                    .insert({
                                                        id: newProfileId,
                                                        role: draftClientType === 'b2b_client' ? 'b2b_client' : 'b2c_client',
                                                        contact_name: guestInfo.name,
                                                        contact_phone: guestInfo.phone,
                                                        phone: guestInfo.phone,
                                                        address: guestInfo.address,
                                                        city: guestInfo.city,
                                                        company_name: guestInfo.name,
                                                        latitude: latitude,
                                                        longitude: longitude,
                                                        delivery_restrictions: null,
                                                        geocoding_status: 'VALID',
                                                        created_at: new Date().toISOString(),
                                                        email: guestInfo.email || null,
                                                        nit: guestInfo.nit || null
                                                    });

                                                if (profileError) {
                                                    console.error('Error guardando cliente en BD:', profileError);
                                                    showToast('Hubo un error al guardar el cliente en la base de datos.', 'error');
                                                    return;
                                                }
                                                setCreatedB2CProfileId(newProfileId);
                                                showToast(`${draftClientType === 'b2b_client' ? 'Cliente Institucional' : 'Cliente Hogar'} Creado Exitosamente. El perfil de ${guestInfo.name} se ha guardado en la base de datos con ubicación verificada. Ya puedes agregar productos y completar su pedido cuando desees.`, 'success');
                                            }
                                            setShowMapPicker(false);
                                        }}
                                        style={{ 
                                            padding: '1rem 2.5rem', 
                                            borderRadius: '99px', 
                                            fontWeight: '900',
                                            fontSize: '1rem',
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            backgroundColor: '#10B981',
                                            color: 'white',
                                            border: 'none',
                                            cursor: 'pointer',
                                            boxShadow: '0 4px 12px rgba(16, 185, 129, 0.2)'
                                        }}
                                    >
                                        <CheckCircle2 size={20} /> Confirmar Ubicación
                                    </button>
                                ) : isOverrideMode ? (
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', background: 'white', padding: '6px', borderRadius: '99px', border: '1px solid #F59E0B', boxShadow: '0 4px 12px rgba(245, 158, 11, 0.15)' }}>
                                        <input 
                                            type="text" 
                                            placeholder="Motivo (Ej: Cliente VIP, Flete extra)..."
                                            value={coverageOverrideReason}
                                            onChange={e => setCoverageOverrideReason(e.target.value)}
                                            autoFocus
                                            style={{ border: 'none', outline: 'none', padding: '0.5rem 1rem', fontSize: '0.9rem', width: '220px', background: 'transparent', fontWeight: '600', color: '#92400E' }}
                                        />
                                        <button 
                                            onClick={async () => {
                                                if (!coverageOverrideReason.trim()) return showToast('Por favor ingresa el motivo de la excepción.');
                                                if (clientType === 'B2C' && b2cMode === 'new') {
                                                    if (!guestInfo.name || !guestInfo.phone) {
                                                        showToast('Por favor asegúrate de haber ingresado el Nombre y Teléfono del cliente en el formulario antes de autorizar la excepción.');
                                                        return;
                                                    }
                                                    const newProfileId = crypto.randomUUID();
                                                    const { error: profileError } = await supabase
                                                        .from('profiles')
                                                        .insert({
                                                            id: newProfileId,
                                                            role: draftClientType === 'b2b_client' ? 'b2b_client' : 'b2c_client',
                                                            contact_name: guestInfo.name,
                                                            contact_phone: guestInfo.phone,
                                                            phone: guestInfo.phone,
                                                            address: guestInfo.address,
                                                            city: guestInfo.city,
                                                            company_name: guestInfo.name,
                                                            latitude: latitude,
                                                            longitude: longitude,
                                                            delivery_restrictions: `EXCEPCIÓN AUTORIZADA: ${coverageOverrideReason}`,
                                                            geocoding_status: 'OVERRIDE',
                                                            created_at: new Date().toISOString(),
                                                            email: guestInfo.email || null,
                                                            nit: guestInfo.nit || null,
                                                            is_active: guestInfo.saveToDirectory
                                                        });

                                                    if (profileError) {
                                                        console.error('Error guardando cliente en BD:', profileError);
                                                        showToast('Hubo un error al guardar el cliente en la base de datos.', 'error');
                                                        return;
                                                    }
                                                    setCreatedB2CProfileId(newProfileId);
                                                }
                                                setHasCoverageOverride(true);
                                                setShowMapPicker(false);
                                                showToast(`Excepción Autorizada y ${draftClientType === 'b2b_client' ? 'Cliente Institucional' : 'Cliente'} Guardado. El perfil de ${guestInfo.name} se ha guardado exitosamente con Excepción Permanente. Ya puedes agregar productos y completar su pedido cuando desees.`, 'success');
                                            }}
                                            style={{ padding: '0.6rem 1.5rem', borderRadius: '99px', border: 'none', background: '#F59E0B', color: 'white', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem' }}
                                        >
                                            <CheckCircle2 size={16} /> Confirmar Excepción
                                        </button>
                                        <button 
                                            onClick={() => setIsOverrideMode(false)}
                                            style={{ padding: '0.6rem 1rem', borderRadius: '99px', border: 'none', background: '#F3F4F6', color: '#4B5563', fontWeight: '700', cursor: 'pointer', fontSize: '0.9rem' }}
                                        >
                                            Cancelar
                                        </button>
                                    </div>
                                ) : (
                                    <>
                                        <button 
                                            onClick={() => {
                                                setLatitude(null);
                                                setLongitude(null);
                                                setOutOfZone(false);
                                                setHasCoverageOverride(false);
                                                setCoverageOverrideReason('');
                                                setShowMapPicker(false);
                                                showToast('Dirección Rechazada por Fuera de Cobertura. Se ha limpiado la ubicación del pedido.', 'error');
                                            }}
                                            style={{ 
                                                padding: '0.8rem 1.5rem', 
                                                borderRadius: '99px', 
                                                fontWeight: '800',
                                                fontSize: '0.9rem',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '8px',
                                                backgroundColor: '#F3F4F6',
                                                color: '#DC2626',
                                                border: '1px solid #FECACA',
                                                cursor: 'pointer'
                                            }}
                                        >
                                            <X size={18} /> Rechazar Dirección
                                        </button>
                                        <button 
                                            onClick={() => setIsOverrideMode(true)}
                                            style={{ 
                                                padding: '0.8rem 1.8rem', 
                                                borderRadius: '99px', 
                                                fontWeight: '900',
                                                fontSize: '0.9rem',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '8px',
                                                backgroundColor: '#F59E0B',
                                                color: 'white',
                                                border: 'none',
                                                cursor: 'pointer',
                                                boxShadow: '0 4px 12px rgba(245, 158, 11, 0.2)'
                                            }}
                                        >
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><AlertTriangle size={12} strokeWidth={1.5} /> Autorizar Excepción</span>
                                        </button>
                                    </>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}
            {deleteConfirm && deleteConfirm.isOpen && (
                <div style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: 'rgba(0, 0, 0, 0.4)',
                    backdropFilter: 'blur(4px)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 11000
                }}>
                    <div style={{
                        backgroundColor: 'white',
                        borderRadius: '20px',
                        padding: '1.25rem 1.5rem',
                        width: '90%',
                        maxWidth: '400px',
                        boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
                        textAlign: 'center'
                    }}>
                        <div style={{
                            width: '56px',
                            height: '56px',
                            borderRadius: '50%',
                            backgroundColor: '#FEF2F2',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            margin: '0 auto 1.5rem',
                            color: '#EF4444'
                        }}>
                            <AlertTriangle size={28} />
                        </div>
                        <h3 style={{
                            fontSize: '1.25rem',
                            fontWeight: 800,
                            color: '#111827',
                            margin: '0 0 0.5rem 0'
                        }}>
                            ¿Eliminar producto?
                        </h3>
                        <p style={{
                            fontSize: '0.9rem',
                            color: '#6B7280',
                            margin: '0 0 1.5rem 0',
                            lineHeight: '1.5'
                        }}>
                            ¿Estás seguro de que deseas eliminar <strong>{deleteConfirm.productName}</strong> del pedido?
                        </p>
                        <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
                            <button
                                type="button"
                                onClick={() => setDeleteConfirm(null)}
                                style={{
                                    flex: 1,
                                    padding: '0.75rem 1.5rem',
                                    backgroundColor: '#F3F4F6',
                                    border: 'none',
                                    borderRadius: '12px',
                                    fontWeight: 700,
                                    color: '#4B5563',
                                    cursor: 'pointer'
                                }}
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    deleteConfirm.onConfirm();
                                    setDeleteConfirm(null);
                                }}
                                style={{
                                    flex: 1,
                                    padding: '0.75rem 1.5rem',
                                    backgroundColor: '#EF4444',
                                    border: 'none',
                                    borderRadius: '12px',
                                    fontWeight: 700,
                                    color: 'white',
                                    cursor: 'pointer'
                                }}
                            >
                                Eliminar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {duplicateConfirm && duplicateConfirm.isOpen && (() => {
                const existingItem = cart[duplicateConfirm.existingIndex];
                const currentQty = existingItem ? (existingItem.originalQty !== undefined ? existingItem.originalQty : existingItem.qty) : (duplicateConfirm.existingQty || 0);
                const addedNum = duplicateConfirm.qty || 0;
                const newTotal = parseFloat((currentQty + addedNum).toFixed(3));
                const unitStr = duplicateConfirm.unit || duplicateConfirm.product?.unit_of_measure || 'Kg';

                return (
                    <div style={{
                        position: 'fixed',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        backgroundColor: 'rgba(0, 0, 0, 0.45)',
                        backdropFilter: 'blur(5px)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 11000
                    }}>
                        <div style={{
                            backgroundColor: 'white',
                            borderRadius: '24px',
                            padding: '1.25rem 1.5rem',
                            width: '90%',
                            maxWidth: '460px',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                            textAlign: 'center'
                        }}>
                            {/* Product Image / Icon */}
                            {duplicateConfirm.product.image_url ? (
                                <div style={{
                                    width: '48px', height: '48px', borderRadius: '10px',
                                    overflow: 'hidden',
                                    margin: '0 auto 1rem',
                                    boxShadow: '0 8px 16px rgba(0,0,0,0.1)',
                                    border: '2px solid #F3F4F6'
                                }}>
                                    <img 
                                        src={duplicateConfirm.product.image_url} 
                                        alt={duplicateConfirm.product.name} 
                                        style={{ width: '100%', height: '100%', objectFit: 'cover' }}
                                    />
                                </div>
                            ) : (
                                <div style={{
                                    width: '56px',
                                    height: '56px',
                                    borderRadius: '50%',
                                    backgroundColor: '#FEF3C7',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    margin: '0 auto 1rem',
                                    color: '#D97706'
                                }}>
                                    <AlertTriangle size={28} />
                                </div>
                            )}

                            <h3 style={{
                                fontSize: '1.35rem',
                                fontWeight: 900,
                                color: '#111827',
                                margin: '0 0 0.25rem 0'
                            }}>
                                {duplicateConfirm.product.name}
                            </h3>
                            {duplicateConfirm.product.accounting_id && (
                                <div style={{ fontSize: '0.78rem', color: '#6B7280', marginBottom: '1.25rem', fontWeight: 600 }}>
                                    ID Contable: {duplicateConfirm.product.accounting_id}
                                </div>
                            )}

                            {/* Banner Alerta Insumo ya incluido */}
                            <div style={{
                                backgroundColor: '#FFFBEB',
                                border: '1.5px solid #FCD34D',
                                borderRadius: '14px',
                                padding: '0.9rem 1.1rem',
                                marginBottom: '0.75rem',
                                textAlign: 'left',
                                fontSize: '0.84rem',
                                color: '#92400E',
                                display: 'flex',
                                alignItems: 'flex-start',
                                gap: '12px',
                                boxShadow: '0 2px 8px rgba(245, 158, 11, 0.12)'
                            }}>
                                <AlertTriangle size={20} color="#D97706" style={{ flexShrink: 0, marginTop: '2px' }} />
                                <div>
                                    <div style={{ fontWeight: '900', fontSize: '0.88rem', color: '#B45309', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <ShoppingCart size={15} color="#B45309" /> Insumo ya incluido en tu pedido
                                    </div>
                                    <div style={{ marginTop: '4px', color: '#78350F', lineHeight: '1.4' }}>
                                        Ya tienes <strong style={{ color: '#B45309' }}>{currentQty} {unitStr}</strong> de {duplicateConfirm.product.name} en tu pedido.
                                    </div>
                                    <div style={{ marginTop: '8px', fontSize: '0.8rem', fontWeight: '800', color: '#065F46', backgroundColor: '#D1FAE5', border: '1px solid #A7F3D0', padding: '4px 10px', borderRadius: '8px', display: 'inline-block' }}>
                                        Al adicionar <strong>{addedNum} {unitStr}</strong> el nuevo total será <strong>{newTotal} {unitStr}</strong>
                                    </div>
                                </div>
                            </div>

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                <button
                                    type="button"
                                    onClick={handleMergeDuplicateItem}
                                    style={{
                                        width: '100%',
                                        padding: '0.85rem 1.5rem',
                                        backgroundColor: '#0D7A57',
                                        border: 'none',
                                        borderRadius: '12px',
                                        fontWeight: 800,
                                        color: 'white',
                                        cursor: 'pointer',
                                        fontSize: '0.9rem',
                                        boxShadow: '0 4px 12px rgba(13, 122, 87, 0.25)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '8px'
                                    }}
                                >
                                    Sumar cantidad a la línea existente (Nuevo total: {newTotal} {unitStr})
                                </button>
                                <button
                                    type="button"
                                    onClick={handleKeepDuplicateAsSeparate}
                                    style={{
                                        width: '100%',
                                        padding: '0.75rem 1.5rem',
                                        backgroundColor: '#2563EB',
                                        border: 'none',
                                        borderRadius: '12px',
                                        fontWeight: 700,
                                        color: 'white',
                                        cursor: 'pointer',
                                        fontSize: '0.85rem',
                                        boxShadow: '0 4px 12px rgba(37, 99, 235, 0.2)'
                                    }}
                                >
                                    Agregar como una fila separada
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setDuplicateConfirm(null)}
                                    style={{
                                        width: '100%',
                                        padding: '0.75rem 1.5rem',
                                        backgroundColor: '#F3F4F6',
                                        border: 'none',
                                        borderRadius: '12px',
                                        fontWeight: 700,
                                        color: '#4B5563',
                                        cursor: 'pointer',
                                        fontSize: '0.85rem'
                                    }}
                                >
                                    Cancelar
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {duplicateStagedMatchConfirm && duplicateStagedMatchConfirm.isOpen && (
                <div style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: 'rgba(17, 24, 39, 0.6)',
                    backdropFilter: 'blur(4px)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 16000,
                    padding: '20px'
                }}>
                    <div style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: '16px',
                        width: '90%',
                        maxWidth: '480px',
                        boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
                        padding: '24px',
                        textAlign: 'center'
                    }}>
                        <div style={{
                            width: '56px',
                            height: '56px',
                            borderRadius: '50%',
                            backgroundColor: '#FEF3C7',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            margin: '0 auto 16px',
                            color: '#D97706'
                        }}>
                            <AlertTriangle size={28} />
                        </div>
                        <h3 style={{
                            fontSize: '1.25rem',
                            fontWeight: 800,
                            color: '#111827',
                            margin: '0 0 8px 0'
                        }}>
                            Producto Duplicado Detectado
                        </h3>
                        <p style={{
                            fontSize: '0.9rem',
                            color: '#4B5563',
                            margin: '0 0 24px 0',
                            lineHeight: '1.6'
                        }}>
                            El producto <strong>{duplicateStagedMatchConfirm.product.name}</strong> 
                            {(() => {
                                const acctId = getAccountingIdDisplay(duplicateStagedMatchConfirm.product);
                                return acctId && acctId !== duplicateStagedMatchConfirm.product.id ? ` (ID Contable: ${acctId})` : '';
                            })()} 
                            ya está asignado a otra línea activa de este pedido. ¿Cómo deseas proceder?
                        </p>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                            <button
                                type="button"
                                onClick={handleMergeStagedDuplicateMatch}
                                style={{
                                    width: '100%',
                                    padding: '10px 16px',
                                    backgroundColor: '#10B981',
                                    border: 'none',
                                    borderRadius: '10px',
                                    fontWeight: 700,
                                    color: '#FFFFFF',
                                    cursor: 'pointer',
                                    boxShadow: '0 4px 12px rgba(16, 185, 129, 0.2)'
                                }}
                            >
                                Sumar y unificar cantidades
                            </button>
                            <button
                                type="button"
                                onClick={handleKeepBothStagedMatches}
                                style={{
                                    width: '100%',
                                    padding: '10px 16px',
                                    backgroundColor: '#2563EB',
                                    border: 'none',
                                    borderRadius: '10px',
                                    fontWeight: 700,
                                    color: '#FFFFFF',
                                    cursor: 'pointer',
                                    boxShadow: '0 4px 12px rgba(37, 99, 235, 0.2)'
                                }}
                            >
                                Mantener filas separadas
                            </button>
                            <button
                                type="button"
                                onClick={handleCancelStagedDuplicate}
                                style={{
                                    width: '100%',
                                    padding: '10px 16px',
                                    backgroundColor: '#F3F4F6',
                                    border: 'none',
                                    borderRadius: '10px',
                                    fontWeight: 700,
                                    color: '#4B5563',
                                    cursor: 'pointer'
                                }}
                            >
                                Cancelar
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {toast && (
                <div style={{
                    position: 'fixed',
                    top: '20px',
                    right: '20px',
                    backgroundColor: toast.type === 'success' ? 'rgba(6, 78, 59, 0.95)' : toast.type === 'error' ? 'rgba(153, 27, 27, 0.95)' : 'rgba(30, 41, 59, 0.95)',
                    backdropFilter: 'blur(8px)',
                    color: 'white',
                    padding: '1rem 1.5rem',
                    borderRadius: '16px',
                    boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
                    zIndex: 99999,
                    display: 'flex',
                    alignItems: 'center',
                    gap: '12px',
                    maxWidth: '400px',
                    animation: 'slideIn 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards',
                    border: `1px solid ${toast.type === 'success' ? '#059669' : toast.type === 'error' ? '#EF4444' : '#475569'}`
                }}>
                    <style>{`
                        @keyframes slideIn {
                            from { transform: translateY(-20px) scale(0.95); opacity: 0; }
                            to { transform: translateY(0) scale(1); opacity: 1; }
                        }
                    `}</style>
                    <div style={{ flexShrink: 0 }}>
                        {toast.type === 'success' && <Check size={20} />}
                        {toast.type === 'error' && <AlertTriangle size={20} />}
                        {toast.type === 'info' && <Info size={20} />}
                    </div>
                    <div style={{ fontSize: '0.95rem', fontWeight: 700, lineHeight: 1.4 }}>
                        {toast.message}
                    </div>
                    <button 
                        onClick={() => setToast(null)}
                        style={{
                            background: 'none',
                            border: 'none',
                            color: 'rgba(255, 255, 255, 0.6)',
                            cursor: 'pointer',
                            marginLeft: 'auto',
                            padding: '4px',
                            display: 'flex',
                            alignItems: 'center'
                        }}
                    >
                        <X size={16} />
                    </button>
                </div>
            )}

            {/* Barra de resumen sticky inferior cuando la ventana flotante está activa */}
            {showFloatingDoc && (
                <div style={{
                    position: 'fixed',
                    bottom: 0,
                    left: 0,
                    width: isFloatingDocExpanded ? 'calc(100% - 998px)' : 'calc(100% - 598px)',
                    backgroundColor: 'white',
                    borderTop: '1px solid #E2E8F0',
                    boxShadow: '0 -10px 15px -3px rgba(0, 0, 0, 0.05), 0 -4px 6px -2px rgba(0, 0, 0, 0.05)',
                    padding: '1rem 2rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    zIndex: 999,
                    transition: 'width 0.3s cubic-bezier(0.4, 0, 0.2, 1), left 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                    boxSizing: 'border-box'
                }}>
                    {/* Resumen del pedido */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '2rem' }}>
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Total Items</span>
                            <span style={{ fontSize: '1.25rem', fontWeight: 900, color: '#1E293B' }}>{cart.length}</span>
                        </div>
                        <div style={{ height: '24px', width: '1px', backgroundColor: '#CBD5E1' }} />
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Subtotal (Neto)</span>
                            <span style={{ fontSize: '0.95rem', fontWeight: 700, color: '#475569' }}>{formatMoney(calculateSubtotal())}</span>
                        </div>
                        <div style={{ height: '24px', width: '1px', backgroundColor: '#CBD5E1' }} />
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.05em' }}>IVA Estimado</span>
                            <span style={{ fontSize: '0.95rem', fontWeight: 700, color: '#475569' }}>{formatMoney(calculateTotalTax())}</span>
                        </div>
                        <div style={{ height: '24px', width: '1px', backgroundColor: '#CBD5E1' }} />
                        <div style={{ display: 'flex', flexDirection: 'column' }}>
                            <span style={{ fontSize: '0.75rem', fontWeight: 700, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                {orderNature === 'replacement' ? 'Total Reposición' : 'Total a Pagar'}
                            </span>
                            <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
                                <span style={{ fontSize: '1.5rem', fontWeight: 950, color: orderNature === 'replacement' ? '#6D28D9' : '#059669' }}>
                                    {formatMoney(calculateTotal())}
                                </span>
                                {isCollaboratorOrder && (
                                    <span style={{ fontSize: '0.68rem', backgroundColor: '#ECFDF5', color: '#047857', border: '1px solid #A7F3D0', padding: '2px 6px', borderRadius: '6px', fontWeight: '800' }}>
                                        -{getCollaboratorDiscountPct()}% DCTO
                                    </span>
                                )}
                            </div>
                        </div>
                    </div>

                    {/* Acciones */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '1rem' }}>
                        <span style={{ fontSize: '0.75rem', color: '#94A3B8', maxWidth: '240px', textAlign: 'right', lineHeight: '1.3' }}>
                            {orderNature === 'replacement' 
                                ? 'Se generará remisión oficial de garantía ($0 COP) ligada al pedido original.' 
                                : 'El pedido se creará en estado "Recibido" para aprobación.'}
                        </span>
                        <button
                            onClick={handleSubmit}
                            disabled={loading || cart.length === 0}
                            style={{
                                padding: '0.75rem 2rem',
                                borderRadius: '12px',
                                backgroundColor: orderNature === 'replacement' ? '#6D28D9' : '#1E293B',
                                color: 'white',
                                border: 'none',
                                fontWeight: '800',
                                fontSize: '1rem',
                                cursor: 'pointer',
                                transition: 'all 0.2s',
                                opacity: (loading || cart.length === 0) ? 0.5 : 1,
                                boxShadow: orderNature === 'replacement' ? '0 4px 12px rgba(109, 40, 217, 0.3)' : '0 4px 6px -1px rgba(0, 0, 0, 0.1)'
                            }}
                            onMouseEnter={e => {
                                if (!loading && cart.length > 0) e.currentTarget.style.backgroundColor = orderNature === 'replacement' ? '#5B21B6' : '#0F172A';
                            }}
                            onMouseLeave={e => {
                                if (!loading && cart.length > 0) e.currentTarget.style.backgroundColor = orderNature === 'replacement' ? '#6D28D9' : '#1E293B';
                            }}
                        >
                            {loading ? 'Creando...' : `${orderNature === 'replacement' ? 'Confirmar Reposición ($0 COP)' : 'Confirmar Pedido'}${(deliveryDate || minDeliveryDate) ? ` · Entrega: ${formatShortDeliveryDateLabel(deliveryDate || minDeliveryDate)}` : ''}`}
                        </button>
                    </div>
                </div>
            )}

            {/* Ventana flotante premium con el documento original */}
            {showFloatingDoc && uploadedFileUrl && (
                <div style={{
                    position: 'fixed',
                    right: '24px',
                    top: '5vh',
                    width: isFloatingDocExpanded ? '950px' : '550px',
                    height: '90vh',
                    backgroundColor: 'white',
                    borderRadius: THEME.radius.xl,
                    boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25), 0 0 0 1px rgba(0, 0, 0, 0.05)',
                    zIndex: 10000,
                    display: 'flex',
                    flexDirection: 'column',
                    overflow: 'hidden',
                    transition: 'width 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                    animation: 'fadeInUp 0.3s cubic-bezier(0.16, 1, 0.3, 1)'
                }} onClick={e => e.stopPropagation()}>
                    <style>{`
                        @keyframes fadeInUp {
                            from { opacity: 0; transform: translateY(8px) scale(0.99); }
                            to { opacity: 1; transform: translateY(0) scale(1); }
                        }
                    `}</style>
                    {/* Header de la ventana flotante */}
                    <div style={{
                        padding: '12px 16px',
                        backgroundColor: '#F8FAFC',
                        borderBottom: '1px solid #E2E8F0',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between'
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <FileText size={16} color="#2563EB" />
                            <span style={{ fontWeight: 800, fontSize: '0.85rem', color: '#1E293B' }}>
                                Documento Original ({importValidation.documentType || 'DOCUMENTO'})
                            </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <button
                                type="button"
                                onClick={() => setIsFloatingDocExpanded(prev => !prev)}
                                style={{
                                    border: 'none',
                                    background: 'none',
                                    cursor: 'pointer',
                                    padding: '6px',
                                    color: '#64748B',
                                    borderRadius: '8px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    transition: 'background-color 0.2s, color 0.2s',
                                }}
                                onMouseEnter={e => {
                                    e.currentTarget.style.backgroundColor = '#EFF6FF';
                                    e.currentTarget.style.color = '#2563EB';
                                }}
                                onMouseLeave={e => {
                                    e.currentTarget.style.backgroundColor = 'transparent';
                                    e.currentTarget.style.color = '#64748B';
                                }}
                                title={isFloatingDocExpanded ? "Contraer visor" : "Expandir visor"}
                            >
                                {isFloatingDocExpanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                            </button>
                            
                            <button
                                type="button"
                                onClick={() => setShowFloatingDoc(false)}
                                style={{
                                    border: 'none',
                                    background: 'none',
                                    cursor: 'pointer',
                                    padding: '6px',
                                    color: '#64748B',
                                    borderRadius: '8px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    transition: 'background-color 0.2s, color 0.2s'
                                }}
                                onMouseEnter={e => {
                                    e.currentTarget.style.backgroundColor = '#FEF2F2';
                                    e.currentTarget.style.color = '#EF4444';
                                }}
                                onMouseLeave={e => {
                                    e.currentTarget.style.backgroundColor = 'transparent';
                                    e.currentTarget.style.color = '#64748B';
                                }}
                            >
                                <X size={16} />
                            </button>
                        </div>
                    </div>

                    {/* Visor del Documento */}
                    <div style={{ flex: 1, position: 'relative', overflow: 'hidden', backgroundColor: '#F1F5F9' }}>
                        <iframe 
                            src={uploadedFileUrl} 
                            style={{ width: '100%', height: '100%', border: 'none' }}
                            title="Visor de Documento Original"
                        />
                    </div>
                </div>
            )}

            {/* Modal de Confirmación de Pedidos Relacionados Multi-Entrega */}
            {showMultiOrderModal && (() => {
                const group1 = stagedItems.filter(i => !i.deliverySchedule && i.suggestedProduct);
                const group2 = stagedItems.filter(i => i.deliverySchedule && i.suggestedProduct);
                const secondaryScheduleName = group2[0]?.deliverySchedule || 'Segunda Entrega';

                const clientDetails = getSelectedClientDetails();
                const clientName = clientDetails?.company_name || clientDetails?.contact_name || 'Cliente Institucional';

                const calcTotalGroup = (items: any[]) => {
                    return items.reduce((acc, it) => {
                        const price = (it.suggestedProduct?.id && contractPrices[it.suggestedProduct.id]) 
                            ? contractPrices[it.suggestedProduct.id] 
                            : (it.price || 0);
                        return acc + (price * it.quantity);
                    }, 0);
                };

                return (
                    <div style={{
                        position: 'fixed',
                        inset: 0,
                        backgroundColor: 'rgba(15, 23, 42, 0.75)',
                        backdropFilter: 'blur(6px)',
                        zIndex: 99999,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1.5rem'
                    }}>
                        <div style={{
                            backgroundColor: '#FFFFFF',
                            borderRadius: '24px',
                            maxWidth: '960px',
                            width: '100%',
                            maxHeight: '90vh',
                            display: 'flex',
                            flexDirection: 'column',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                            overflow: 'hidden'
                        }}>
                            {/* Modal Header */}
                            <div style={{
                                padding: '1.5rem 2rem',
                                borderBottom: '1px solid #E2E8F0',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                backgroundColor: '#F8FAFC'
                            }}>
                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <span style={{ backgroundColor: '#FEF3C7', color: '#92400E', padding: '3px 10px', borderRadius: '8px', fontSize: '0.75rem', fontWeight: '900', textTransform: 'uppercase' }}>
                                            Multi-Entrega Inteligente
                                        </span>
                                        {importValidation?.poNumber && (
                                            <span style={{ backgroundColor: '#E0F2FE', color: '#0369A1', padding: '3px 10px', borderRadius: '8px', fontSize: '0.75rem', fontWeight: '900' }}>
                                                OC: {importValidation.poNumber}
                                            </span>
                                        )}
                                    </div>
                                    <h2 style={{ fontSize: '1.4rem', fontWeight: '900', color: '#0F172A', marginTop: '4px' }}>
                                        Crear 2 Pedidos Relacionados para {clientName}
                                    </h2>
                                    <p style={{ fontSize: '0.88rem', color: '#64748B', marginTop: '2px' }}>
                                        El documento solicita entregas en días diferentes. FruFresco creará dos pedidos independientes para garantizar el alistamiento y despacho correcto sin confusiones en bodega.
                                    </p>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setShowMultiOrderModal(false)}
                                    style={{
                                        border: 'none',
                                        background: '#F1F5F9',
                                        color: '#64748B',
                                        borderRadius: '12px',
                                        width: '36px',
                                        height: '36px',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center'
                                    }}
                                >
                                    <X size={20} />
                                </button>
                            </div>

                            {/* Modal Body: Two Columns */}
                            <div style={{ padding: '1.5rem 2rem', overflowY: 'auto', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem' }}>
                                {/* Order 1 Box */}
                                <div style={{
                                    border: '2px solid #E2E8F0',
                                    borderRadius: '18px',
                                    padding: '1.25rem',
                                    backgroundColor: '#FAFAFA',
                                    display: 'flex',
                                    flexDirection: 'column'
                                }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: '#10B981' }} />
                                            <h3 style={{ fontSize: '1.05rem', fontWeight: '800', color: '#1E293B' }}>
                                                Pedido 1: Entrega Principal
                                            </h3>
                                        </div>
                                        <span style={{ fontSize: '0.8rem', fontWeight: '700', color: '#059669', backgroundColor: '#ECFDF5', padding: '2px 8px', borderRadius: '6px' }}>
                                            {group1.length} productos
                                        </span>
                                    </div>

                                    <div style={{ marginBottom: '1rem' }}>
                                        <label style={{ fontSize: '0.75rem', fontWeight: '800', color: '#475569', display: 'block', marginBottom: '4px' }}>
                                            FECHA DE ENTREGA PEDIDO 1
                                        </label>
                                        <input
                                            type="date"
                                            value={multiOrderDate1}
                                            onChange={e => setMultiOrderDate1(e.target.value)}
                                            style={{
                                                width: '100%',
                                                padding: '8px 12px',
                                                borderRadius: '10px',
                                                border: '1.5px solid #CBD5E1',
                                                fontSize: '0.9rem',
                                                fontWeight: '700',
                                                color: '#1E293B',
                                                backgroundColor: '#FFFFFF'
                                            }}
                                        />
                                    </div>

                                    <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase', marginBottom: '6px' }}>
                                        Productos a Alistar:
                                    </div>
                                    <div style={{ flex: 1, maxHeight: '240px', overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: '10px', backgroundColor: '#FFFFFF', padding: '8px' }}>
                                        {group1.map((it, idx) => (
                                            <div key={it.id || idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 4px', borderBottom: idx < group1.length - 1 ? '1px solid #F1F5F9' : 'none' }}>
                                                <div style={{ maxWidth: '70%' }}>
                                                    <div style={{ fontSize: '0.82rem', fontWeight: '700', color: '#1E293B' }}>{it.suggestedProduct?.name || it.originalName}</div>
                                                    {it.observations && (
                                                        <div style={{ fontSize: '0.7rem', color: '#64748B', fontStyle: 'italic' }}>{it.observations}</div>
                                                    )}
                                                </div>
                                                <div style={{ fontSize: '0.82rem', fontWeight: '800', color: '#0F172A', whiteSpace: 'nowrap' }}>
                                                    {it.quantity} {it.originalUnit || it.suggestedProduct?.unit_of_measure}
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    <div style={{ marginTop: '1rem', paddingTop: '0.75rem', borderTop: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: '600' }}>Subtotal estimado:</span>
                                        <span style={{ fontSize: '1.05rem', fontWeight: '900', color: '#1E293B' }}>{formatMoney(calcTotalGroup(group1))}</span>
                                    </div>
                                    <div style={{ fontSize: '0.72rem', color: '#94A3B8', marginTop: '4px' }}>
                                        Nota: OC: {importValidation?.poNumber || 'S/N'} [Entrega 1/2 - Principal]
                                    </div>
                                </div>

                                {/* Order 2 Box */}
                                <div style={{
                                    border: '2px solid #FDE68A',
                                    borderRadius: '18px',
                                    padding: '1.25rem',
                                    backgroundColor: '#FFFDF5',
                                    display: 'flex',
                                    flexDirection: 'column'
                                }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: '#F59E0B' }} />
                                            <h3 style={{ fontSize: '1.05rem', fontWeight: '800', color: '#92400E' }}>
                                                Pedido 2: Entrega ({secondaryScheduleName})
                                            </h3>
                                        </div>
                                        <span style={{ fontSize: '0.8rem', fontWeight: '700', color: '#B45309', backgroundColor: '#FEF3C7', padding: '2px 8px', borderRadius: '6px' }}>
                                            {group2.length} productos
                                        </span>
                                    </div>

                                    <div style={{ marginBottom: '1rem' }}>
                                        <label style={{ fontSize: '0.75rem', fontWeight: '800', color: '#92400E', display: 'block', marginBottom: '4px' }}>
                                            FECHA DE ENTREGA PEDIDO 2 (CALCULADA)
                                        </label>
                                        <input
                                            type="date"
                                            value={multiOrderDate2}
                                            onChange={e => setMultiOrderDate2(e.target.value)}
                                            style={{
                                                width: '100%',
                                                padding: '8px 12px',
                                                borderRadius: '10px',
                                                border: '1.5px solid #FCD34D',
                                                fontSize: '0.9rem',
                                                fontWeight: '700',
                                                color: '#78350F',
                                                backgroundColor: '#FFFFFF'
                                            }}
                                        />
                                    </div>

                                    <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#92400E', textTransform: 'uppercase', marginBottom: '6px' }}>
                                        Productos a Alistar:
                                    </div>
                                    <div style={{ flex: 1, maxHeight: '240px', overflowY: 'auto', border: '1px solid #FDE68A', borderRadius: '10px', backgroundColor: '#FFFFFF', padding: '8px' }}>
                                        {group2.map((it, idx) => (
                                            <div key={it.id || idx} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 4px', borderBottom: idx < group2.length - 1 ? '1px solid #FEF3C7' : 'none' }}>
                                                <div style={{ maxWidth: '70%' }}>
                                                    <div style={{ fontSize: '0.82rem', fontWeight: '700', color: '#1E293B' }}>{it.suggestedProduct?.name || it.originalName}</div>
                                                    {it.observations && (
                                                        <div style={{ fontSize: '0.7rem', color: '#B45309', fontWeight: '600' }}>{it.observations}</div>
                                                    )}
                                                </div>
                                                <div style={{ fontSize: '0.82rem', fontWeight: '800', color: '#92400E', whiteSpace: 'nowrap' }}>
                                                    {it.quantity} {it.originalUnit || it.suggestedProduct?.unit_of_measure}
                                                </div>
                                            </div>
                                        ))}
                                    </div>

                                    <div style={{ marginTop: '1rem', paddingTop: '0.75rem', borderTop: '1px solid #FDE68A', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <span style={{ fontSize: '0.8rem', color: '#92400E', fontWeight: '600' }}>Subtotal estimado:</span>
                                        <span style={{ fontSize: '1.05rem', fontWeight: '900', color: '#92400E' }}>{formatMoney(calcTotalGroup(group2))}</span>
                                    </div>
                                    <div style={{ fontSize: '0.72rem', color: '#B45309', marginTop: '4px' }}>
                                        Nota: OC: {importValidation?.poNumber || 'S/N'} [Entrega 2/2 - {secondaryScheduleName}]
                                    </div>
                                </div>
                            </div>

                            {/* Modal Footer */}
                            <div style={{
                                padding: '1.25rem 2rem',
                                borderTop: '1px solid #E2E8F0',
                                backgroundColor: '#F8FAFC',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center'
                            }}>
                                <button
                                    type="button"
                                    onClick={() => setShowMultiOrderModal(false)}
                                    disabled={isCreatingMultiOrders}
                                    style={{
                                        padding: '10px 20px',
                                        borderRadius: '12px',
                                        border: '1px solid #CBD5E1',
                                        backgroundColor: 'white',
                                        color: '#64748B',
                                        fontWeight: '700',
                                        cursor: 'pointer'
                                    }}
                                >
                                    Volver y Revisar
                                </button>
                                <button
                                    type="button"
                                    onClick={handleCreateMultiOrders}
                                    disabled={isCreatingMultiOrders}
                                    style={{
                                        padding: '12px 28px',
                                        borderRadius: '14px',
                                        border: 'none',
                                        backgroundColor: isCreatingMultiOrders ? '#B45309' : '#D97706',
                                        color: 'white',
                                        fontWeight: '900',
                                        fontSize: '1rem',
                                        cursor: isCreatingMultiOrders ? 'not-allowed' : 'pointer',
                                        boxShadow: '0 10px 20px -3px rgba(217, 119, 6, 0.4)',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '8px'
                                    }}
                                >
                                    {isCreatingMultiOrders ? (
                                        <>
                                            <Loader2 size={18} className="animate-spin" />
                                            <span>Generando Pedidos Relacionados...</span>
                                        </>
                                    ) : (
                                        <>
                                            <CheckCircle2 size={18} />
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Zap size={14} /> Confirmar y Crear los 2 Pedidos</span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* Modal de Éxito Multi-Entrega */}
            {multiOrderSuccess && (
                <div style={{
                    position: 'fixed',
                    inset: 0,
                    backgroundColor: 'rgba(15, 23, 42, 0.8)',
                    backdropFilter: 'blur(8px)',
                    zIndex: 100000,
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '1.5rem'
                }}>
                    <div style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: '24px',
                        maxWidth: '600px',
                        width: '100%',
                        padding: '2.5rem',
                        textAlign: 'center',
                        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.3)'
                    }}>
                        <div style={{
                            width: '64px',
                            height: '64px',
                            borderRadius: '50%',
                            backgroundColor: '#DCFCE7',
                            color: '#16A34A',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            margin: '0 auto 1.25rem'
                        }}>
                            <CheckCircle2 size={36} strokeWidth={2.5} />
                        </div>
                        <h2 style={{ fontSize: '1.25rem', fontWeight: '900', color: '#0F172A', marginBottom: '0.5rem' }}>
                            ¡2 Pedidos Creados Exitosamente!
                        </h2>
                        <p style={{ fontSize: '0.92rem', color: '#64748B', marginBottom: '0.75rem' }}>
                            La Orden de Compra fue separada correctamente. Ambos pedidos quedaron registrados en el sistema, vinculados al documento original y programados para sus respectivas fechas de despacho.
                        </p>

                        <div style={{ backgroundColor: '#F8FAFC', borderRadius: '16px', padding: '1.25rem', marginBottom: '0.75rem', textAlign: 'left', border: '1px solid #E2E8F0' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.75rem', paddingBottom: '0.75rem', borderBottom: '1px solid #E2E8F0' }}>
                                <div>
                                    <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#059669', textTransform: 'uppercase' }}>Pedido 1 (Principal)</div>
                                    <div style={{ fontSize: '1rem', fontWeight: '900', color: '#1E293B' }}>ID: #{multiOrderSuccess.order1Id.slice(0, 8)}</div>
                                    <div style={{ fontSize: '0.8rem', color: '#64748B' }}>Fecha de Despacho: <b>{multiOrderDate1}</b></div>
                                </div>
                                <Link href={`/admin/orders/loading?date=${multiOrderDate1}`}>
                                    <button style={{ padding: '6px 14px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: 'white', color: '#1E293B', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer' }}>
                                        Ver Alistamiento
                                    </button>
                                </Link>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <div>
                                    <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#D97706', textTransform: 'uppercase' }}>Pedido 2 (Diferido)</div>
                                    <div style={{ fontSize: '1rem', fontWeight: '900', color: '#1E293B' }}>ID: #{multiOrderSuccess.order2Id.slice(0, 8)}</div>
                                    <div style={{ fontSize: '0.8rem', color: '#64748B' }}>Fecha de Despacho: <b>{multiOrderDate2}</b></div>
                                </div>
                                <Link href={`/admin/orders/loading?date=${multiOrderDate2}`}>
                                    <button style={{ padding: '6px 14px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: 'white', color: '#1E293B', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer' }}>
                                        Ver Alistamiento
                                    </button>
                                </Link>
                            </div>
                        </div>

                        <div style={{ display: 'flex', gap: '1rem', justifyContent: 'center' }}>
                            <Link href="/admin/orders">
                                <button style={{ padding: '12px 24px', borderRadius: '12px', border: 'none', backgroundColor: '#0F172A', color: 'white', fontWeight: '800', fontSize: '0.9rem', cursor: 'pointer' }}>
                                    Ver Listado de Pedidos
                                </button>
                            </Link>
                            <button
                                type="button"
                                onClick={() => setMultiOrderSuccess(null)}
                                style={{ padding: '12px 24px', borderRadius: '12px', border: '1px solid #CBD5E1', backgroundColor: 'white', color: '#64748B', fontWeight: '700', fontSize: '0.9rem', cursor: 'pointer' }}
                            >
                                Cerrar y Continuar
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </main>
    );
}

export default function CreateOrderPage() {
    return (
        <Suspense fallback={
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', backgroundColor: '#F3F4F6' }}>
                <div style={{ color: '#3B82F6', fontWeight: '600' }}>Cargando formulario...</div>
            </div>
        }>
            <CreateOrderContent />
        </Suspense>
    );
}
