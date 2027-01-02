'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { supabase, fetchAllRows } from '@/lib/supabase';
import { isOrderUnpricedOffAgreement } from '@/lib/commercial/billingOrderUtils';
import type { PreCutPriceAuditState } from '@/lib/commercial/preCutPriceAudit';
import { buildUnifiedMasterClientLinks } from '@/lib/commercial/specialAgreementLinks';
import { THEME, formatMoney, formatNumber } from '@/lib/adminTheme';
import { AntigravityDotsSpinner } from '@/components/ui/AntigravityDotsSpinner';
import { addBogotaDays, diffBogotaDays, formatBogotaDate, getBogotaDateString, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import {
    DollarSign,
    TrendingUp,
    TrendingDown,
    Package,
    Users,
    AlertTriangle,
    Search,
    RefreshCw,
    Calendar,
    ArrowUpRight,
    ArrowDownRight,
    Minus,
    CheckCircle2,
    ShieldAlert,
    Filter,
    BarChart2,
    PieChart as PieChartIcon,
    Layers,
    Award,
    AlertCircle,
    Building2,
    Home,
    Clock,
    Zap,
    ExternalLink,
    FileText,
    MapPin,
    ChevronRight,
    PhoneCall,
    Compass,
    ShieldCheck,
    Truck,
    Globe,
    LayoutGrid,
    Navigation,
    Sparkles,
    Sprout,
    X
} from 'lucide-react';
import Link from 'next/link';
import { Map as GoogleMap, Marker, InfoWindow, useMap } from '@vis.gl/react-google-maps';
import { evaluateCostFreshness } from '@/lib/commercial/costFreshnessPolicy';
import {
    formatCompactCopMoney,
    normalizeItemWeightKg,
    getBogotaBiDateRanges,
    computeCostedMarginSummary,
    runWithConcurrency,
} from '@/lib/commercial/commercialBiUtils';
import { isCreditNoteReturn } from '@/lib/commercial/pqrAdjustmentEngine';
import WeeklyMarketBulletinModal from './WeeklyMarketBulletinModal';
import { buildSpecialAttentionByProfileMap, SpecialClientAttentionState } from '@/lib/specialClientAttention';
import SpecialClientBadge from './SpecialClientBadge';

interface ChannelPerformanceItem {
    id: 'special_chains' | 'b2b_standard' | 'b2c_home';
    name: string;
    description: string;
    tag: string;
    color: string;
    bgColor: string;
    borderColor: string;
    ordersCount: number;
    totalSales: number;
    costedSales: number;
    totalCost: number;
    grossProfit: number;
    salesSharePct: number;
    profitSharePct: number;
    marginPct: number;
    costCoveragePct: number;
}


type TimeRange = 'today' | '7d' | '15d' | '30d' | '90d' | 'all';

// Known coordinates for localities in Bogotá and municipalities in Cundinamarca
const ZONE_COORDINATES: Record<string, { lat: number; lng: number }> = {
    'usaquén': { lat: 4.7016, lng: -74.0305 },
    'usaquen': { lat: 4.7016, lng: -74.0305 },
    'suba': { lat: 4.7483, lng: -74.0886 },
    'chapinero': { lat: 4.6542, lng: -74.0608 },
    'barrios unidos': { lat: 4.6680, lng: -74.0750 },
    'teusaquillo': { lat: 4.6404, lng: -74.0850 },
    'engativá': { lat: 4.7000, lng: -74.1150 },
    'engativa': { lat: 4.7000, lng: -74.1150 },
    'fontibón': { lat: 4.6750, lng: -74.1450 },
    'fontibon': { lat: 4.6750, lng: -74.1450 },
    'puente aranda': { lat: 4.6289, lng: -74.1135 },
    'kennedy': { lat: 4.6291, lng: -74.1535 },
    'bosa': { lat: 4.6050, lng: -74.1850 },
    'ciudad bolívar': { lat: 4.5450, lng: -74.1550 },
    'ciudad bolivar': { lat: 4.5450, lng: -74.1550 },
    'usme': { lat: 4.5300, lng: -74.1200 },
    'san cristóbal': { lat: 4.5650, lng: -74.0850 },
    'san cristobal': { lat: 4.5650, lng: -74.0850 },
    'santa fe': { lat: 4.6000, lng: -74.0720 },
    'la candelaria': { lat: 4.5960, lng: -74.0730 },
    'santa fe / la candelaria': { lat: 4.5980, lng: -74.0725 },
    'los mártires': { lat: 4.6080, lng: -74.0890 },
    'los martires': { lat: 4.6080, lng: -74.0890 },
    'antonio nariño': { lat: 4.5880, lng: -74.0980 },
    'antonio narino': { lat: 4.5880, lng: -74.0980 },
    'antonio nariño / san cristóbal': { lat: 4.5750, lng: -74.0900 },
    'tunjuelito': { lat: 4.5750, lng: -74.1350 },
    'rafael uribe uribe': { lat: 4.5700, lng: -74.1100 },
    'tunjuelito / rafael uribe': { lat: 4.5720, lng: -74.1220 },
    'chía': { lat: 4.8620, lng: -74.0550 },
    'chia': { lat: 4.8620, lng: -74.0550 },
    'cota': { lat: 4.8100, lng: -74.1000 },
    'chía / cota': { lat: 4.8360, lng: -74.0770 },
    'funza': { lat: 4.7170, lng: -74.2120 },
    'mosquera': { lat: 4.7060, lng: -74.2300 },
    'funza / mosquera': { lat: 4.7110, lng: -74.2210 },
    'soacha': { lat: 4.5800, lng: -74.2200 },
    'bogotá d.c. (otras zonas)': { lat: 4.6500, lng: -74.0800 }
};

const CORABASTOS_HUB = { lat: 4.6280, lng: -74.1534, name: 'Bodega Central FruFresco (Corabastos)' };

const NEIGHBORHOOD_TO_LOCALITY: Record<string, string> = {
    // Usaquén
    'cedritos': 'Usaquén', 'santa bárbara': 'Usaquén', 'santa barbara': 'Usaquén', 'unillanos': 'Usaquén',
    'san patricio': 'Usaquén', 'country': 'Usaquén', 'santa ana': 'Usaquén', 'pepe sierra': 'Usaquén',
    'toberín': 'Usaquén', 'toberin': 'Usaquén', 'la carolina': 'Usaquén', 'unicentro': 'Usaquén',

    // Chapinero
    'chicó': 'Chapinero', 'chico': 'Chapinero', 'rosales': 'Chapinero', 'zona g': 'Chapinero',
    'lourdes': 'Chapinero', 'antiguo country': 'Chapinero', 'el retiro': 'Chapinero', 'nogal': 'Chapinero',
    'porciúncula': 'Chapinero', 'quinta camacho': 'Chapinero',

    // Suba
    'pontevedra': 'Suba', 'floresta': 'Suba', 'niza': 'Suba', 'colina': 'Suba', 'alhambra': 'Suba',
    'paso ancho': 'Suba', 'san josé de bavaria': 'Suba', 'prado veraniego': 'Suba', 'mazurén': 'Suba',
    'gratamira': 'Suba',

    // Teusaquillo
    'salitre': 'Teusaquillo', 'galerías': 'Teusaquillo', 'galerias': 'Teusaquillo', 'palermo': 'Teusaquillo',
    'la soledad': 'Teusaquillo', 'santa sofía': 'Teusaquillo',

    // Kennedy
    'castilla': 'Kennedy', 'tintal': 'Kennedy', 'américas': 'Kennedy', 'americas': 'Kennedy', 'corabastos': 'Kennedy',
    'plaza de las américas': 'Kennedy', 'banderas': 'Kennedy', 'timiza': 'Kennedy',

    // Engativá
    'álamos': 'Engativá', 'alamos': 'Engativá', 'normandía': 'Engativá', 'normandia': 'Engativá',
    'villas de granada': 'Engativá', 'minuto de dios': 'Engativá', 'quirigua': 'Engativá',

    // Fontibón
    'modelia': 'Fontibón', 'hayuelos': 'Fontibón', 'zona franca': 'Fontibón', 'capellanía': 'Fontibón',

    // Puente Aranda
    'centenario': 'Puente Aranda', 'industrial': 'Puente Aranda', 'ciudad montes': 'Puente Aranda',

    // Barrios Unidos
    'polo': 'Barrios Unidos', 'alcázares': 'Barrios Unidos', 'alcazares': 'Barrios Unidos', 'rio negro': 'Barrios Unidos'
};

const getLocalityFromCoords = (lat: number | null | undefined, lng: number | null | undefined, profile?: any): string => {
    if (lat && lng && !isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
        // Sabana Norte / Cundinamarca
        if (lat > 4.83) return 'Chía / Cota';
        if (lng < -74.19 && lat > 4.68) return 'Funza / Mosquera';
        if (lng < -74.18 && lat < 4.62) return 'Soacha';

        // Bogotá Norte
        if (lat >= 4.695) {
            return lng > -74.055 ? 'Usaquén' : 'Suba';
        }
        // Bogotá Nororiente / Chapinero
        if (lat >= 4.635 && lat < 4.695 && lng > -74.065) {
            return 'Chapinero';
        }
        // Bogotá Noroccidente / Centro-Occidente
        if (lat >= 4.65 && lat < 4.695) {
            if (lng > -74.09) return 'Barrios Unidos';
            if (lng > -74.13) return 'Engativá';
            return 'Fontibón';
        }
        // Bogotá Centro
        if (lat >= 4.615 && lat < 4.65) {
            if (lng > -74.09) return 'Teusaquillo';
            if (lng > -74.13) return 'Puente Aranda';
            return 'Fontibón';
        }
        if (lat >= 4.585 && lat < 4.615) {
            if (lng > -74.08) return 'Santa Fe / La Candelaria';
            if (lng > -74.11) return 'Los Mártires';
            if (lng > -74.14) return 'Puente Aranda';
            return 'Kennedy';
        }
        // Bogotá Sur
        if (lat >= 4.55 && lat < 4.585) {
            if (lng > -74.10) return 'Antonio Nariño / San Cristóbal';
            if (lng > -74.15) return 'Tunjuelito / Rafael Uribe';
            return 'Bosa';
        }
        if (lat < 4.55) {
            if (lng > -74.12) return 'Usme';
            return 'Ciudad Bolívar';
        }
    }

    // Fallback: Si no hay coordenadas GPS válidas, clasificar por barrio o texto
    if (profile) {
        const addr = (profile.address || '').toLowerCase();
        for (const [neigh, loc] of Object.entries(NEIGHBORHOOD_TO_LOCALITY)) {
            if (addr.includes(neigh)) return loc;
        }
        const localities = [
            'usaquén', 'chapinero', 'santa fe', 'san cristóbal', 'usme', 'tunjuelito',
            'bosa', 'kennedy', 'fontibón', 'engativá', 'suba', 'barrios unidos',
            'teusaquillo', 'los mártires', 'antonio nariño', 'puente aranda',
            'la candelaria', 'rafael uribe', 'ciudad bolívar', 'chía', 'cota',
            'mosquera', 'funza', 'soacha'
        ];
        for (const loc of localities) {
            if (addr.includes(loc)) {
                return loc.charAt(0).toUpperCase() + loc.slice(1);
            }
        }
        if (profile.municipality && profile.municipality.toLowerCase() !== 'bogotá') {
            return profile.municipality;
        }
        if (profile.city && profile.city.toLowerCase() !== 'bogotá') {
            return profile.city;
        }
    }

    return 'Bogotá D.C. (Otras Zonas)';
};

const getZoneCoord = (zoneName: string): { lat: number; lng: number } | null => {
    if (!zoneName) return null;
    const clean = zoneName.toLowerCase().trim();
    for (const [key, coord] of Object.entries(ZONE_COORDINATES)) {
        if (clean === key || clean.includes(key) || key.includes(clean)) return coord;
    }
    return { lat: 4.6500, lng: -74.0800 };
};

function MapFocusController({ target }: { target: { lat: number; lng: number } | null }) {
    const map = useMap();
    useEffect(() => {
        if (!map || !target) return;
        map.panTo(target);
        map.setZoom(12.5);
    }, [map, target]);
    return null;
}

// Compact money formatter using Colombian es-CO conventions without English "B" suffix
const formatCompactMoney = formatCompactCopMoney;

// Formatter for logistics volume in Tons (e.g., "0,53 Ton", "25,77 Ton", "62,61 Ton")
const formatVolumeTon = (kg: number): string => {
    if (!kg || isNaN(kg) || kg <= 0) return '0 Ton';
    const tons = kg / 1000;
    if (tons >= 100) {
        return `${tons.toLocaleString('es-CO', { maximumFractionDigits: 1 })} Ton`;
    }
    if (tons >= 1) {
        return `${tons.toLocaleString('es-CO', { minimumFractionDigits: 1, maximumFractionDigits: 2 })} Ton`;
    }
    return `${tons.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Ton`;
};

// Category name formatter (translates codes like "VE", "TU", "FR" to proper Spanish names)
const formatCategoryName = (cat?: string | null): string => {
    if (!cat) return 'General';
    const key = cat.trim().toUpperCase();
    const map: Record<string, string> = {
        'VE': 'Verdura',
        'TU': 'Tubérculo',
        'FR': 'Fruta',
        'HO': 'Hortaliza',
        'LA': 'Lácteo',
        'DE': 'Despensa',
        'CO': 'Congelado',
        'PR': 'Procesado',
        'AB': 'Abarrotes',
        'HI': 'Hierba',
        'NO': 'General'
    };
    return map[key] || cat;
};

// Compact growth percentage formatter to prevent visual overflows
const formatGrowthPct = (pct: number): string => {
    if (pct === null || pct === undefined || isNaN(pct)) return '0%';
    const abs = Math.abs(pct);
    if (abs >= 10000) return '>999%';
    if (abs >= 1000) return `${(abs / 1000).toFixed(1)}K%`;
    return `${Math.abs(Math.round(pct * 10) / 10)}%`;
};

// Executive formatter for Hero Sales KPI ($9.871 Millones, $45.5 Millones, etc.)
const formatHeroSales = (num: number): { val: string; unit: string } => {
    if (!num || isNaN(num)) return { val: '$0', unit: '' };
    const abs = Math.abs(num);
    const sign = num < 0 ? '-' : '';
    if (abs >= 1e12) {
        return { val: `${sign}$${(abs / 1e9).toLocaleString('es-CO', { maximumFractionDigits: 0 })}`, unit: 'Millones' };
    }
    if (abs >= 1e9) {
        return { val: `${sign}$${(abs / 1e6).toLocaleString('es-CO', { maximumFractionDigits: 0 })}`, unit: 'Millones' };
    }
    if (abs >= 1e6) {
        const val = abs / 1e6;
        return { val: `${sign}$${val.toLocaleString('es-CO', { maximumFractionDigits: val >= 100 ? 0 : 1 })}`, unit: 'Millones' };
    }
    if (abs >= 1e3) {
        return { val: `${sign}$${Math.round(abs / 1e3).toLocaleString('es-CO')}`, unit: 'Mil' };
    }
    return { val: `${sign}$${abs.toLocaleString('es-CO')}`, unit: 'COP' };
};

// Executive formatter for Hero Logistics Volume (163.814 Ton, 12.5 Ton, 450 Kg)
const formatHeroVolume = (numKg: number): { val: string; unit: string } => {
    if (!numKg || isNaN(numKg)) return { val: '0', unit: 'Kg' };
    const abs = Math.abs(numKg);
    if (abs >= 1000) {
        const tons = abs / 1000;
        return {
            val: tons.toLocaleString('es-CO', { maximumFractionDigits: tons >= 100 ? 0 : 1 }),
            unit: 'Ton'
        };
    }
    return {
        val: abs.toLocaleString('es-CO', { maximumFractionDigits: 1 }),
        unit: 'Kg'
    };
};

// Dynamic font-size scaler to guarantee single-line fit on KPI cards
const getAdaptiveFontSize = (text: string, baseSize = '1.75rem'): string => {
    if (!text) return baseSize;
    if (text.length > 17) return '1.25rem';
    if (text.length > 14) return '1.4rem';
    if (text.length > 11) return '1.55rem';
    return baseSize;
};

interface ClientConsumptionItem {
    id: string;
    name: string;
    nit?: string;
    role: string;
    type: 'Institucional' | 'Hogar';
    currentVolume: number;
    currentAmount: number;
    prevAmount: number;
    prevVolume: number;
    growthPct: number;
    orderCount: number;
    avgTicket: number;
    specialAttention?: SpecialClientAttentionState;
}

interface ProductRotItem {
    id: string;
    name: string;
    sku: string;
    accountingId?: string | number | null;
    category: string;
    unit: string;
    quantity: number;
    revenue: number;
    cost: number;
    marginPct: number;
    sharePct: number;
    profit?: number;
}

interface CostTrendItem {
    id: string;
    name: string;
    sku: string;
    accountingId?: string | number | null;
    purchaseCost: number;
    matrixCost: number;
    variancePct: number;
    trend: 'up' | 'down' | 'equal';
}

interface CommercialAlertItem {
    id: string;
    type: 'quote_expiring' | 'quote_expired' | 'agreement_expiring' | 'lead_pending' | 'churn_risk' | 'cost_expired' | 'cost_expiring' | 'unpriced_dispatch' | 'pre_cut_price_discrepancy';
    severity: 'critical' | 'warning' | 'info';
    title: string;
    subtitle: string;
    dateInfo: string;
    linkUrl: string;
    linkText: string;
    amount?: number;
    orderId?: string;
}

interface GeoZoneItem {
    zone: string;
    clientCount: number;
    orderCount: number;
    salesAmount: number;
    volumeKg: number;
    percentage: number;
    orderSharePct: number;
    clientSharePct: number;
    salesSharePct: number;
}

export interface ClientMapPin {
    id: string;
    name: string;
    type: 'Institucional' | 'Hogar';
    address: string;
    zone: string;
    amount: number;
    volumeKg: number;
    orderCount: number;
    lat: number;
    lng: number;
}

interface FunnelMetrics {
    leadsCount: number;
    leadsNewCount: number;
    leadsContactedCount: number;
    leadsConvertedCount: number;
    leadsRejectedCount: number;
    leadQuotesCount: number;
    quotesPresentedCount: number;
    quotesNegotiatingCount: number;
    quotesApprovedCount: number;
    quotesLostCount: number;
    quotesAmount: number;
    quotesOpenNegotiatingCount: number;
    periodAgreementsCount: number;
    activeAgreementsCount: number;
    expiredAgreementsCount: number;
    specialModelsCount: number;
    activeBuyersCount: number;
    b2bBuyersCount: number;
    b2cBuyersCount: number;
    recurringBuyersCount: number;
    totalActivePortfolioCount: number;
    recurringPortfolioCount: number;
    oneTimePortfolioCount: number;
    dormantPortfolioCount: number;
    buyersAmount: number;
    leadToQuotePct: number | null;
    quoteToAgreementPct: number | null;
    activePortfolioPenetrationPct: number;
}

interface ExpiredProductBase {
    id: string;
    name: string;
    category: string;
    unit: string;
    daysOld: number;
}

interface CostFreshnessBase {
    expiredCount: number;
    slaExpiredCount: number;
    dueSoonCount: number;
    freshCount: number;
    noRefCount: number;
    totalCount: number;
    expiredProductsBase: ExpiredProductBase[];
}

interface LastBulletinDispatchInfo {
    dispatched_at: string;
    week_label: string;
    author_name: string;
    clients_count: number;
    emails_enqueued?: number;
}

interface StaticBiDataset {
    todayBogota: string;
    profileMap: Map<string, any>;
    activeRegisteredClientIds: Set<string>;
    productMap: Map<string, any>;
    activeProducts: any[];
    matrixCostMap: Map<string, number>;
    matrixRecordMap: Map<string, any>;
    latestPurchaseMap: Map<string, number>;
    latestPurchaseRecordMap: Map<string, any>;
    scarcityLockedMap: Record<string, any>;
    leadsRaw: any[];
    quotesRaw: any[];
    lastBulletinDispatch: LastBulletinDispatchInfo | null;
    validUnpriced: any[];
    preCutPendingOrders: any[];
    specialClientSet: Set<string>;
    specialModelsCount: number;
    costIncreases: CostTrendItem[];
    costDecreases: CostTrendItem[];
    costFreshnessBase: CostFreshnessBase;
}

interface CostAlertStatsSnapshot {
    expiredCount: number;
    dueSoonCount: number;
    freshCount: number;
    noRefCount: number;
    totalCount: number;
    slaExpiredCount: number;
    criticalExpiredNames: string[];
}

interface KpisSnapshot {
    totalSales: number;
    b2bSales: number;
    b2cSales: number;
    billedSales: number;
    unbilledSales: number;
    unbilledDeliveredSales: number;
    billedOrdersCount: number;
    unbilledOrdersCount: number;
    approvedCreditNotesAmount: number;
    approvedCreditNotesCount: number;
    prevTotalSales: number;
    salesGrowthPct: number;
    weightedMargin: number | null;
    costCoveragePct: number;
    totalVolumeKg: number;
    nonWeightUnits: number;
    prevTotalVolumeKg: number;
    volumeGrowthPct: number;
    activeClientsCount: number;
    portfolioBuyersCount: number;
    externalBuyersCount: number;
    totalClientsCount: number;
    totalOrdersCount: number;
    activePortfolioPenetrationPct: number;
}

interface RangeBiSnapshot {
    kpis: KpisSnapshot;
    clientsData: ClientConsumptionItem[];
    topProducts: ProductRotItem[];
    lowMarginProducts: ProductRotItem[];
    channelMixData: ChannelPerformanceItem[];
    funnelData: FunnelMetrics;
    alertsList: CommercialAlertItem[];
    geoZones: GeoZoneItem[];
    clientPins: ClientMapPin[];
    costAlertStats: CostAlertStatsSnapshot;
}

export interface CommercialUnifiedDashboardProps {
    onNavigateToCostMatrix?: () => void;
    onNavigateToTab?: (tab: string, subtab?: string) => void;
}

export default function CommercialUnifiedDashboard({ 
    onNavigateToCostMatrix, 
    onNavigateToTab 
}: CommercialUnifiedDashboardProps = {}) {
    const [timeRange, setTimeRange] = useState<TimeRange>('30d');
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [searchClient, setSearchClient] = useState('');
    const [clientSort, setClientSort] = useState<'amount' | 'volume' | 'growth' | 'risk'>('amount');
    const [useCompactUnits, setUseCompactUnits] = useState(true);

    // Scarcity state
    const [scarcityLockedMap, setScarcityLockedMap] = useState<Record<string, any>>({});

    // Unpriced ($0) Orders Modal State
    const [unpricedOrders, setUnpricedOrders] = useState<any[]>([]);
    const [isUnpricedModalOpen, setIsUnpricedModalOpen] = useState(false);
    const [reviewModalTab, setReviewModalTab] = useState<'unpriced' | 'precut'>('unpriced');
    const [unpricedPriceDrafts, setUnpricedPriceDrafts] = useState<Record<string, string>>({});
    const [savingUnpricedOrderId, setSavingUnpricedOrderId] = useState<string | null>(null);
    const [unpricedFeedback, setUnpricedFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

    // Pre-Cut Price Audit Modal State (Escenario 521 F10)
    const [preCutPendingOrders, setPreCutPendingOrders] = useState<any[]>([]);
    const [selectedPreCutOrder, setSelectedPreCutOrder] = useState<any | null>(null);
    const [preCutJustification, setPreCutJustification] = useState('');
    const [resolvingPreCutAction, setResolvingPreCutAction] = useState<'align_to_agreement' | 'ratify_special_price' | null>(null);
    const [preCutModalFeedback, setPreCutModalFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

    // KPI Summary
    const [kpis, setKpis] = useState({
        totalSales: 0,
        b2bSales: 0,
        b2cSales: 0,
        billedSales: 0,
        unbilledSales: 0,
        unbilledDeliveredSales: 0,
        billedOrdersCount: 0,
        unbilledOrdersCount: 0,
        approvedCreditNotesAmount: 0,
        approvedCreditNotesCount: 0,
        prevTotalSales: 0,
        salesGrowthPct: 0,
        weightedMargin: null as number | null,
        costCoveragePct: 0,
        totalVolumeKg: 0,
        nonWeightUnits: 0,
        prevTotalVolumeKg: 0,
        volumeGrowthPct: 0,
        activeClientsCount: 0,
        portfolioBuyersCount: 0,
        externalBuyersCount: 0,
        totalClientsCount: 0,
        totalOrdersCount: 0,
        activePortfolioPenetrationPct: 0
    });

    const [clientsData, setClientsData] = useState<ClientConsumptionItem[]>([]);
    const [topProducts, setTopProducts] = useState<ProductRotItem[]>([]);
    const [lowMarginProducts, setLowMarginProducts] = useState<ProductRotItem[]>([]);
    const [costIncreases, setCostIncreases] = useState<CostTrendItem[]>([]);
    const [costDecreases, setCostDecreases] = useState<CostTrendItem[]>([]);

    // Mix de Canales (Venta vs Utilidad - SDD v1.9.290)
    const [channelMixData, setChannelMixData] = useState<ChannelPerformanceItem[]>([]);

    // Tablero Andon Comercial (2 Bloques: Adquisición vs. Salud de Cartera Activa)
    const [funnelData, setFunnelData] = useState<FunnelMetrics>({
        leadsCount: 0,
        leadsNewCount: 0,
        leadsContactedCount: 0,
        leadsConvertedCount: 0,
        leadsRejectedCount: 0,
        leadQuotesCount: 0,
        quotesPresentedCount: 0,
        quotesNegotiatingCount: 0,
        quotesApprovedCount: 0,
        quotesLostCount: 0,
        quotesAmount: 0,
        quotesOpenNegotiatingCount: 0,
        periodAgreementsCount: 0,
        activeAgreementsCount: 0,
        expiredAgreementsCount: 0,
        specialModelsCount: 0,
        activeBuyersCount: 0,
        b2bBuyersCount: 0,
        b2cBuyersCount: 0,
        recurringBuyersCount: 0,
        totalActivePortfolioCount: 0,
        recurringPortfolioCount: 0,
        oneTimePortfolioCount: 0,
        dormantPortfolioCount: 0,
        buyersAmount: 0,
        leadToQuotePct: null,
        quoteToAgreementPct: null,
        activePortfolioPenetrationPct: 0
    });

    // Commercial Alerts state
    const [alertsList, setAlertsList] = useState<CommercialAlertItem[]>([]);
    const [alertFilter, setAlertFilter] = useState<'all' | 'critical' | 'costs' | 'quotes' | 'leads'>('all');

    // Cost Freshness & Urgent Recotization Alerts state
    const [costAlertStats, setCostAlertStats] = useState({
        expiredCount: 0,
        dueSoonCount: 0,
        freshCount: 0,
        noRefCount: 0,
        totalCount: 0,
        slaExpiredCount: 0,
        criticalExpiredNames: [] as string[]
    });

    // Geographic Zones & Client Pins state
    const [geoZones, setGeoZones] = useState<GeoZoneItem[]>([]);
    const [clientPins, setClientPins] = useState<ClientMapPin[]>([]);
    const [geoViewMode, setGeoViewMode] = useState<'map' | 'grid'>('map');
    const [selectedZone, setSelectedZone] = useState<GeoZoneItem | null>(null);
    const [selectedPin, setSelectedPin] = useState<ClientMapPin | null>(null);
    const [focusTarget, setFocusTarget] = useState<{ lat: number; lng: number } | null>(null);

    // Tactical Sentinels Hover State (Floating Popovers)
    const [hoveredSentinel, setHoveredSentinel] = useState<'bulletin' | 'unpriced' | 'precut' | null>(null);
    const [hoveredBarTooltip, setHoveredBarTooltip] = useState<{
        bar: 'sales' | 'profit';
        activeChannelId: ChannelPerformanceItem['id'] | null;
    } | null>(null);
    const [hoveredChannelId, setHoveredChannelId] = useState<ChannelPerformanceItem['id'] | null>(null);

    // Static + Range BI Cache & Concurrency Guards (Escenario 719)
    const staticDataRef = useRef<StaticBiDataset | null>(null);
    const rangeCacheRef = useRef<Map<string, RangeBiSnapshot>>(new Map());
    const requestSeqRef = useRef(0);
    const preCutRefreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const fetchLatestRef = useRef<(forceRefresh?: boolean) => Promise<void>>(async () => {});

    useEffect(() => {
        return () => {
            if (preCutRefreshTimerRef.current) {
                clearTimeout(preCutRefreshTimerRef.current);
                preCutRefreshTimerRef.current = null;
            }
        };
    }, []);

    useEffect(() => {
        if (loading) {
            setHoveredBarTooltip(null);
            setHoveredChannelId(null);
        }
    }, [loading]);

    // Weekly Market Bulletin HITL state
    const [isBulletinModalOpen, setIsBulletinModalOpen] = useState(false);
    const [lastBulletinDispatch, setLastBulletinDispatch] = useState<{
        dispatched_at: string;
        week_label: string;
        author_name: string;
        clients_count: number;
        emails_enqueued?: number;
    } | null>(null);

    // Calculate Bogota-sovereign calendar dates based on timeRange
    const getDateRanges = useCallback((range: TimeRange) => {
        const ranges = getBogotaBiDateRanges(range);
        const startIso = getBogotaDayRangeUtcIso(ranges.startDate).startUtcIso;
        return {
            ...ranges,
            startIso,
        };
    }, []);

    const fetchAllData = useCallback(async (forceRefresh = false) => {
        const reqId = ++requestSeqRef.current;
        const todayBogota = getBogotaDateString();
        const cacheKey = `${todayBogota}:${timeRange}`;

        if (forceRefresh || (staticDataRef.current && staticDataRef.current.todayBogota !== todayBogota)) {
            staticDataRef.current = null;
            rangeCacheRef.current.clear();
        }

        const cachedStatic = staticDataRef.current;
        const cachedSnapshot = rangeCacheRef.current.get(cacheKey);
        if (!forceRefresh && cachedStatic && cachedSnapshot) {
            setKpis(cachedSnapshot.kpis);
            setClientsData(cachedSnapshot.clientsData);
            setTopProducts(cachedSnapshot.topProducts);
            setLowMarginProducts(cachedSnapshot.lowMarginProducts);
            setChannelMixData(cachedSnapshot.channelMixData);
            setFunnelData(cachedSnapshot.funnelData);
            setAlertsList(cachedSnapshot.alertsList);
            setGeoZones(cachedSnapshot.geoZones);
            setClientPins(cachedSnapshot.clientPins);
            setCostAlertStats(cachedSnapshot.costAlertStats);
            setLoading(false);
            setRefreshing(false);
            return;
        }

        setLoading(true);
        try {
            const { startDate, endDate, prevStartDate, prevEndDate, isAll, startIso } = getDateRanges(timeRange);

            let staticDataset = staticDataRef.current;
            if (!staticDataset) {
                // 1. Fetch Profiles (con georreferenciación GPS real y estado activo, paginado >1000)
                const profilesRes = await fetchAllRows<any>((from, to) =>
                    supabase
                        .from('profiles')
                        .select('id, created_at, parent_id, is_active, logistics_data, role, company_name, contact_name, nit, phone, city, address, municipality, department, latitude, longitude')
                        .order('id', { ascending: true })
                        .range(from, to)
                );
                if (profilesRes.error) throw profilesRes.error;
                if (reqId !== requestSeqRef.current) return;

                const profileMap = new Map<string, any>();
                (profilesRes.data || []).forEach(p => profileMap.set(p.id, p));

                const CLIENT_ROLES = new Set(['b2b_client', 'b2c_client', 'client']);
                const activeRegisteredClientIds = new Set<string>();
                profileMap.forEach((p, id) => {
                    const r = String(p.role || '');
                    if (CLIENT_ROLES.has(r) && p.is_active !== false) {
                        activeRegisteredClientIds.add(id);
                    }
                });

                // 2. Fetch Static Catalog, Matrix Costs, Purchases, Leads, Quotes, Bulletin Audit & Special Agreements (12 queries)
                const [productsRes, matrixRes, appSettingsRes, purchasesRes, leadsRes, quotesRes, bulletinAuditRes, unpricedOrdersRes, agreementSettingsRes, samRes, samClientsRes, preCutPendingRes] = await Promise.all([
                    fetchAllRows<any>((from, to) =>
                        supabase
                            .from('products')
                            .select('id, name, sku, accounting_id, category, unit_of_measure, weight_kg, is_active')
                            .order('id', { ascending: true })
                            .range(from, to)
                    ),
                    fetchAllRows<any>((from, to) =>
                        supabase
                            .from('commercial_cost_matrix')
                            .select('product_id, manual_cost, updated_at, is_active')
                            .eq('is_active', true)
                            .order('product_id', { ascending: true })
                            .range(from, to)
                    ),
                    supabase
                        .from('app_settings')
                        .select('key, value')
                        .eq('key', 'scarcity_locked_skus')
                        .maybeSingle(),
                    fetchAllRows<{ product_id: string; unit_price: number; created_at: string; payment_method: string; raw_data_source: string }>(
                        (from, to) => supabase.from('purchases').select('product_id, unit_price, created_at, payment_method, raw_data_source').order('created_at', { ascending: false }).range(from, to)
                    ),
                    fetchAllRows<any>((from, to) =>
                        supabase
                            .from('leads')
                            .select('id, status, created_at')
                            .order('id', { ascending: true })
                            .range(from, to)
                    ),
                    fetchAllRows<any>((from, to) =>
                        supabase
                            .from('quotes')
                            .select('id, quote_number, client_id, lead_id, client_name, total_amount, subtotal_amount, status, valid_until, start_date, created_at')
                            .order('created_at', { ascending: false })
                            .order('id', { ascending: true })
                            .range(from, to)
                    ),
                    supabase
                        .from('app_settings')
                        .select('key, value')
                        .eq('key', 'last_weekly_bulletin_dispatch')
                        .maybeSingle(),
                    supabase
                        .from('orders')
                        .select('id, sequence_id, created_at, delivery_date, subtotal, tax, total, admin_notes, logistics_data, order_items(id, product_id, quantity, unit_price, unit, selected_options, products(id, name, accounting_id, unit_of_measure, iva_rate)), profiles (company_name, contact_name)')
                        .or('admin_notes.ilike.%DESPACHADO SIN PRECIO%,admin_notes.ilike.%SE DESPACHÓ SIN PRECIO%')
                        .neq('status', 'cancelled')
                        .order('created_at', { ascending: false })
                        .limit(50),
                    supabase
                        .from('app_settings')
                        .select('key, value')
                        .like('key', 'agreement_clients:%'),
                    supabase
                        .from('special_agreement_models')
                        .select('id, master_quote_id'),
                    supabase
                        .from('special_agreement_model_clients')
                        .select('model_id, client_id'),
                    supabase
                        .from('orders')
                        .select('id, sequence_id, created_at, delivery_date, total, logistics_data, profiles (company_name, contact_name)')
                        .filter('logistics_data->pre_cut_price_audit->>status', 'eq', 'pending_commercial')
                        .neq('status', 'cancelled')
                        .order('created_at', { ascending: false })
                        .limit(50)
                ]);

                if (productsRes.error) throw productsRes.error;
                if (matrixRes.error) throw matrixRes.error;
                if (appSettingsRes.error) throw appSettingsRes.error;
                if (purchasesRes.error) throw purchasesRes.error;
                if (leadsRes.error) throw leadsRes.error;
                if (quotesRes.error) throw quotesRes.error;
                if (bulletinAuditRes.error) throw bulletinAuditRes.error;
                if (unpricedOrdersRes.error) throw unpricedOrdersRes.error;
                if (agreementSettingsRes.error) throw agreementSettingsRes.error;
                if (samRes.error) throw samRes.error;
                if (samClientsRes.error) throw samClientsRes.error;
                if (preCutPendingRes.error) throw preCutPendingRes.error;
                if (reqId !== requestSeqRef.current) return;

                let parsedBulletin: LastBulletinDispatchInfo | null = null;
                if (bulletinAuditRes?.data?.value) {
                    try {
                        parsedBulletin = typeof bulletinAuditRes.data.value === 'string'
                            ? JSON.parse(bulletinAuditRes.data.value)
                            : bulletinAuditRes.data.value;
                    } catch (e) {
                        // Ignore parsing error
                    }
                }

                const leadsRaw = leadsRes.data || [];
                const quotesRaw = quotesRes.data || [];

                const productMap = new Map<string, any>();
                (productsRes.data || []).forEach(p => productMap.set(p.id, p));
                const activeProducts = (productsRes.data || []).filter((p: any) => p.is_active === true);

                const matrixCostMap = new Map<string, number>();
                const matrixRecordMap = new Map<string, any>();
                (matrixRes.data || []).forEach(m => {
                    matrixCostMap.set(m.product_id, Number(m.manual_cost || 0));
                    matrixRecordMap.set(m.product_id, m);
                });

                const latestPurchaseMap = new Map<string, number>();
                const latestPurchaseRecordMap = new Map<string, any>();
                (purchasesRes.data || []).forEach(pc => {
                    if (!latestPurchaseMap.has(pc.product_id)) {
                        latestPurchaseMap.set(pc.product_id, Number(pc.unit_price || 0));
                        latestPurchaseRecordMap.set(pc.product_id, pc);
                    }
                });

                let currentScarcityMap: Record<string, any> = {};
                if (appSettingsRes.data?.value) {
                    try {
                        currentScarcityMap = typeof appSettingsRes.data.value === 'string'
                            ? JSON.parse(appSettingsRes.data.value)
                            : appSettingsRes.data.value;
                    } catch (e) {
                        console.error('Error parsing scarcity_locked_skus:', e);
                    }
                }

                const specialClientSet = new Set<string>();
                const { linksByQuoteId } = buildUnifiedMasterClientLinks({
                    models: samRes?.data || [],
                    modelClients: samClientsRes?.data || [],
                    appSettingsRows: agreementSettingsRes?.data || []
                });
                Object.values(linksByQuoteId).forEach((clientIds) => {
                    clientIds.forEach((id) => specialClientSet.add(id));
                });

                const upsList: CostTrendItem[] = [];
                const downsList: CostTrendItem[] = [];
                matrixCostMap.forEach((matCost, pId) => {
                    const lastPurch = latestPurchaseMap.get(pId);
                    const prod = productMap.get(pId);
                    if (matCost > 0 && lastPurch && lastPurch > 0 && prod && prod.is_active === true) {
                        const variancePct = Math.round(((lastPurch - matCost) / matCost) * 1000) / 10;
                        if (variancePct > 1) {
                            upsList.push({
                                id: pId,
                                name: prod.name,
                                sku: prod.sku,
                                purchaseCost: lastPurch,
                                matrixCost: matCost,
                                variancePct,
                                trend: 'up'
                            });
                        } else if (variancePct < -1) {
                            downsList.push({
                                id: pId,
                                name: prod.name,
                                sku: prod.sku,
                                purchaseCost: lastPurch,
                                matrixCost: matCost,
                                variancePct,
                                trend: 'down'
                            });
                        }
                    }
                });
                upsList.sort((a, b) => b.variancePct - a.variancePct);
                downsList.sort((a, b) => a.variancePct - b.variancePct);

                let expiredCount = 0;
                let dueSoonCount = 0;
                let freshCount = 0;
                let noRefCount = 0;
                const expiredProductsBase: ExpiredProductBase[] = [];

                activeProducts.forEach(prod => {
                    const mat = matrixRecordMap.get(prod.id);
                    const pur = latestPurchaseRecordMap.get(prod.id);
                    let latestDate: string | Date | null = null;
                    let currentCost = 0;
                    let source: 'COMPRAS' | 'MANUAL' | 'SIN_SEÑAL' = 'SIN_SEÑAL';

                    const mDate = mat?.updated_at ? new Date(mat.updated_at) : null;
                    const pDate = pur?.created_at ? new Date(pur.created_at) : null;

                    if (mDate && pDate) {
                        if (mDate >= pDate) {
                            latestDate = mat.updated_at;
                            currentCost = Number(mat.manual_cost || 0);
                            source = 'MANUAL';
                        } else {
                            latestDate = pur.created_at;
                            currentCost = Number(pur.unit_price || 0);
                            source = 'COMPRAS';
                        }
                    } else if (mDate) {
                        latestDate = mat.updated_at;
                        currentCost = Number(mat.manual_cost || 0);
                        source = 'MANUAL';
                    } else if (pDate) {
                        latestDate = pur.created_at;
                        currentCost = Number(pur.unit_price || 0);
                        source = 'COMPRAS';
                    } else if (mat?.manual_cost) {
                        currentCost = Number(mat.manual_cost || 0);
                    }

                    const lifecycle = evaluateCostFreshness(latestDate, prod.category, currentCost, source);

                    if (lifecycle.status === 'VIGENTE') {
                        freshCount++;
                    } else if (lifecycle.status === 'POR_VENCER') {
                        dueSoonCount++;
                    } else if (lifecycle.status === 'VENCIDO') {
                        expiredCount++;
                        expiredProductsBase.push({
                            id: prod.id,
                            name: prod.name,
                            category: formatCategoryName(prod.category),
                            unit: prod.unit_of_measure || 'Kg',
                            daysOld: lifecycle.daysOld,
                        });
                    } else {
                        noRefCount++;
                    }
                });

                const validUnpriced = (unpricedOrdersRes?.data || [])
                    .filter((uo: any) => isOrderUnpricedOffAgreement(uo));
                const preCutOrders = (preCutPendingRes?.data || []) as any[];

                staticDataset = {
                    todayBogota,
                    profileMap,
                    activeRegisteredClientIds,
                    productMap,
                    activeProducts,
                    matrixCostMap,
                    matrixRecordMap,
                    latestPurchaseMap,
                    latestPurchaseRecordMap,
                    scarcityLockedMap: currentScarcityMap,
                    leadsRaw,
                    quotesRaw,
                    lastBulletinDispatch: parsedBulletin,
                    validUnpriced,
                    preCutPendingOrders: preCutOrders,
                    specialClientSet,
                    specialModelsCount: (samRes?.data || []).length,
                    costIncreases: upsList.slice(0, 6),
                    costDecreases: downsList.slice(0, 6),
                    costFreshnessBase: {
                        expiredCount: expiredCount + noRefCount,
                        slaExpiredCount: expiredCount,
                        dueSoonCount,
                        freshCount,
                        noRefCount,
                        totalCount: activeProducts.length,
                        expiredProductsBase,
                    }
                };
                staticDataRef.current = staticDataset;
            }

            if (reqId !== requestSeqRef.current) return;
            setLastBulletinDispatch(staticDataset.lastBulletinDispatch);
            setScarcityLockedMap(staticDataset.scarcityLockedMap);
            setUnpricedOrders(staticDataset.validUnpriced);
            setPreCutPendingOrders(staticDataset.preCutPendingOrders);
            setCostIncreases(staticDataset.costIncreases);
            setCostDecreases(staticDataset.costDecreases);

            const {
                profileMap,
                activeRegisteredClientIds,
                productMap,
                matrixCostMap,
                latestPurchaseMap,
                leadsRaw,
                quotesRaw,
                validUnpriced,
                preCutPendingOrders: preCutOrders,
                specialClientSet,
                specialModelsCount,
                costFreshnessBase,
            } = staticDataset;

            // 3. Fetch Orders in current period and previous period (paginado >1000 por delivery_date en America/Bogota)
            const [currentOrdersRes, prevOrdersRes] = await Promise.all([
                fetchAllRows<any>((from, to) => {
                    let q = supabase
                        .from('orders')
                        .select('id, profile_id, total, status, delivery_date, created_at, latitude, longitude, billing_cut_id, invoice_id')
                        .neq('status', 'cancelled');
                    if (!isAll) {
                        q = q.gte('delivery_date', startDate).lte('delivery_date', endDate);
                    }
                    return q.order('id', { ascending: true }).range(from, to);
                }),
                isAll
                    ? Promise.resolve({ data: [] as any[], error: null })
                    : fetchAllRows<any>((from, to) =>
                        supabase
                            .from('orders')
                            .select('id, profile_id, total, status, delivery_date, created_at, latitude, longitude, billing_cut_id, invoice_id')
                            .neq('status', 'cancelled')
                            .gte('delivery_date', prevStartDate)
                            .lte('delivery_date', prevEndDate)
                            .order('id', { ascending: true })
                            .range(from, to)
                    )
            ]);
            if (currentOrdersRes.error) throw currentOrdersRes.error;
            if (prevOrdersRes.error) throw prevOrdersRes.error;
            if (reqId !== requestSeqRef.current) return;

            const currentOrders = currentOrdersRes.data || [];
            const prevOrders = prevOrdersRes.data || [];

            // 4. Unified Atomic Query Pool (<= 6 concurrent HTTP requests, blocks of 25 with fetchAllRows)
            const currentOrderIds = currentOrders.map(o => o.id);
            const prevOrderIds = prevOrders.map(o => o.id);

            type AtomicTask = { kind: 'currentItems' | 'currentReturns' | 'prevItems'; slice: string[] };
            const atomicTasks: AtomicTask[] = [];
            for (let i = 0; i < currentOrderIds.length; i += 25) {
                const slice = currentOrderIds.slice(i, i + 25);
                atomicTasks.push({ kind: 'currentItems', slice });
                atomicTasks.push({ kind: 'currentReturns', slice });
            }
            for (let i = 0; i < prevOrderIds.length; i += 25) {
                atomicTasks.push({ kind: 'prevItems', slice: prevOrderIds.slice(i, i + 25) });
            }

            const poolResults = await runWithConcurrency(atomicTasks, 6, async (task) => {
                if (task.kind === 'currentReturns') {
                    const res = await fetchAllRows<any>((from, to) =>
                        supabase
                            .from('billing_returns')
                            .select('id, order_id, calculated_amount, status, source, reason, credit_note_number')
                            .in('order_id', task.slice)
                            .eq('status', 'approved')
                            .order('id', { ascending: true })
                            .range(from, to)
                    );
                    if (res.error) throw res.error;
                    return { kind: task.kind, rows: res.data || [] };
                }
                const res = await fetchAllRows<any>((from, to) =>
                    supabase
                        .from('order_items')
                        .select('id, order_id, product_id, quantity, unit_price, unit')
                        .in('order_id', task.slice)
                        .order('id', { ascending: true })
                        .range(from, to)
                );
                if (res.error) throw res.error;
                return { kind: task.kind, rows: res.data || [] };
            });

            if (reqId !== requestSeqRef.current) return;

            const currentItems: any[] = [];
            const prevItems: any[] = [];
            let approvedCreditNotesAmount = 0;
            let approvedCreditNotesCount = 0;

            for (const part of poolResults) {
                if (part.kind === 'currentItems') {
                    currentItems.push(...part.rows);
                } else if (part.kind === 'prevItems') {
                    prevItems.push(...part.rows);
                } else {
                    for (const ret of part.rows) {
                        if (ret.status === 'approved' && isCreditNoteReturn(ret)) {
                            const amt = Number(ret.calculated_amount);
                            approvedCreditNotesAmount += Number.isFinite(amt) ? Math.max(0, amt) : 0;
                            approvedCreditNotesCount += 1;
                        }
                    }
                }
            }

            const getItemWeight = (it: any) => {
                const prod = productMap.get(it.product_id);
                const effectiveUnit = String(it.unit || '').trim() || prod?.unit_of_measure || '';
                return normalizeItemWeightKg(it.quantity, effectiveUnit, prod?.weight_kg);
            };

            // Map order items by order_id
            const currentItemsByOrder = new Map<string, any[]>();
            currentItems.forEach(it => {
                if (!currentItemsByOrder.has(it.order_id)) currentItemsByOrder.set(it.order_id, []);
                currentItemsByOrder.get(it.order_id)!.push(it);
            });

            const prevItemsByOrder = new Map<string, any[]>();
            prevItems.forEach(it => {
                if (!prevItemsByOrder.has(it.order_id)) prevItemsByOrder.set(it.order_id, []);
                prevItemsByOrder.get(it.order_id)!.push(it);
            });

            // --- CALCULATE SALES & KPIS ---
            let totalSales = 0;
            let b2bSales = 0;
            let b2cSales = 0;
            let billedSales = 0;
            let unbilledSales = 0;
            let unbilledDeliveredSales = 0;
            let billedOrdersCount = 0;
            let unbilledOrdersCount = 0;
            const activeClientSet = new Set<string>();

            // Special Agreements clients padrón (desde staticDataset)
            // Canal aggregation map (Mix de Venta vs Utilidad)
                const channelAgg = {
                special_chains: {
                    id: 'special_chains' as const,
                    name: 'Cadenas / Acuerdos Especiales',
                    description: 'Nutresa (El Corral, Beer Station, Leños), Colsubsidio y convenios macro',
                    tag: 'Macro Cuentas B2B',
                    color: '#059669',
                    bgColor: '#ECFDF5',
                    borderColor: '#A7F3D0',
                    ordersCount: 0,
                    totalSales: 0,
                    costedSales: 0,
                    uncostedSales: 0,
                    totalCost: 0,
                    grossProfit: 0,
                    salesSharePct: 0,
                    profitSharePct: 0,
                    marginPct: 0,
                    costCoveragePct: 0
                },
                b2b_standard: {
                    id: 'b2b_standard' as const,
                    name: 'B2B Institucional Estándar',
                    description: 'Restaurantes, hoteles, casinos y pymes independientes',
                    tag: 'HORECA & Pymes',
                    color: '#2563EB',
                    bgColor: '#EFF6FF',
                    borderColor: '#BFDBFE',
                    ordersCount: 0,
                    totalSales: 0,
                    costedSales: 0,
                    uncostedSales: 0,
                    totalCost: 0,
                    grossProfit: 0,
                    salesSharePct: 0,
                    profitSharePct: 0,
                    marginPct: 0,
                    costCoveragePct: 0
                },
                b2c_home: {
                    id: 'b2c_home' as const,
                    name: 'Hogar / B2C Directo',
                    description: 'Venta directa a personas naturales y consumo domiciliario',
                    tag: 'Consumo Detal',
                    color: '#D97706',
                    bgColor: '#FFFBEB',
                    borderColor: '#FDE68A',
                    ordersCount: 0,
                    totalSales: 0,
                    costedSales: 0,
                    uncostedSales: 0,
                    totalCost: 0,
                    grossProfit: 0,
                    salesSharePct: 0,
                    profitSharePct: 0,
                    marginPct: 0,
                    costCoveragePct: 0
                }
            };

            // Client aggregation map
            const clientAggMap = new Map<string, {
                volume: number;
                amount: number;
                orderCount: number;
            }>();

            currentOrders.forEach(o => {
                const prof = profileMap.get(o.profile_id);
                const isB2B = prof?.role === 'b2b_client' || (prof?.company_name && prof?.role !== 'b2c_client');
                const amt = Number(o.total || 0);

                totalSales += amt;
                if (isB2B) b2bSales += amt;
                else b2cSales += amt;

                // Clasificación canónica de canal (Mix Venta vs Utilidad)
                const isSpecial = specialClientSet.has(o.profile_id) || 
                                  (prof?.parent_id && specialClientSet.has(prof.parent_id)) ||
                                  /corral|nutresa|ircc|colsubsidio|leños|beer station/i.test(prof?.company_name || '');
                let chKey: 'special_chains' | 'b2b_standard' | 'b2c_home' = 'b2c_home';
                if (isSpecial) {
                    chKey = 'special_chains';
                } else if (isB2B) {
                    chKey = 'b2b_standard';
                }

                channelAgg[chKey].ordersCount += 1;
                channelAgg[chKey].totalSales += amt;

                const oItems = currentItemsByOrder.get(o.id) || [];
                const chMargin = computeCostedMarginSummary(oItems, matrixCostMap, latestPurchaseMap);
                channelAgg[chKey].costedSales += chMargin.costedSales;
                channelAgg[chKey].uncostedSales += chMargin.uncostedSales;
                channelAgg[chKey].totalCost += chMargin.totalCost;
                channelAgg[chKey].grossProfit += chMargin.grossProfit;

                const isBilled = Boolean((o as any).billing_cut_id || (o as any).invoice_id);
                if (isBilled) {
                    billedSales += amt;
                    billedOrdersCount++;
                } else {
                    unbilledSales += amt;
                    unbilledOrdersCount++;
                    if (o.status === 'delivered' || o.status === 'completed') {
                        unbilledDeliveredSales += amt;
                    }
                }

                if (o.profile_id) {
                    activeClientSet.add(o.profile_id);
                    if (!clientAggMap.has(o.profile_id)) {
                        clientAggMap.set(o.profile_id, { volume: 0, amount: 0, orderCount: 0 });
                    }
                    const cRecord = clientAggMap.get(o.profile_id)!;
                    cRecord.amount += amt;
                    cRecord.orderCount += 1;

                    oItems.forEach(it => {
                        cRecord.volume += getItemWeight(it).kg;
                    });
                }
            });

            // Previous period sales & volume
            let prevTotalSales = 0;
            const prevClientAggMap = new Map<string, { volume: number; amount: number }>();
            prevOrders.forEach(o => {
                const amt = Number(o.total || 0);
                prevTotalSales += amt;

                if (o.profile_id) {
                    if (!prevClientAggMap.has(o.profile_id)) {
                        prevClientAggMap.set(o.profile_id, { volume: 0, amount: 0 });
                    }
                    const pRecord = prevClientAggMap.get(o.profile_id)!;
                    pRecord.amount += amt;

                    const oItems = prevItemsByOrder.get(o.id) || [];
                    oItems.forEach(it => {
                        pRecord.volume += getItemWeight(it).kg;
                    });
                }
            });

            // Sales growth %
            const salesGrowthPct = prevTotalSales > 0 
                ? Math.round(((totalSales - prevTotalSales) / prevTotalSales) * 1000) / 10 
                : 0;

            // Total volume normalized in Kg + non-weight units
            let totalVolumeKg = 0;
            let nonWeightUnits = 0;
            currentItems.forEach(it => {
                const w = getItemWeight(it);
                totalVolumeKg += w.kg;
                nonWeightUnits += w.nonWeightUnits;
            });

            let prevTotalVolumeKg = 0;
            prevItems.forEach(it => {
                prevTotalVolumeKg += getItemWeight(it).kg;
            });

            const volumeGrowthPct = prevTotalVolumeKg > 0
                ? Math.round(((totalVolumeKg - prevTotalVolumeKg) / prevTotalVolumeKg) * 1000) / 10
                : 0;

            // --- WEIGHTED GROSS MARGIN ON ACTUAL ITEMS (COSTO VIGENTE) ---
            const marginSummary = computeCostedMarginSummary(
                currentItems,
                matrixCostMap,
                latestPurchaseMap
            );
            const weightedMargin = marginSummary.marginPct;
            const costCoveragePct = marginSummary.costCoveragePct;

            // Finalizar cálculo de participación de canales (Mix Venta vs Utilidad)
            const totalChannelSales = Object.values(channelAgg).reduce((sum, c) => sum + c.totalSales, 0);
            const totalChannelProfit = Object.values(channelAgg).reduce((sum, c) => sum + c.grossProfit, 0);

            const computedChannels: ChannelPerformanceItem[] = Object.values(channelAgg).map(c => {
                const salesSharePct = totalChannelSales > 0 ? (c.totalSales / totalChannelSales) * 100 : 0;
                const profitSharePct = totalChannelProfit > 0 ? (c.grossProfit / totalChannelProfit) * 100 : 0;
                const marginPct = c.costedSales > 0 ? (c.grossProfit / c.costedSales) * 100 : 0;
                const chGrossItemSales = c.costedSales + c.uncostedSales;
                const chCostCoveragePct = chGrossItemSales > 0 ? (c.costedSales / chGrossItemSales) * 100 : 0;
                return {
                    ...c,
                    salesSharePct: Math.round(salesSharePct * 10) / 10,
                    profitSharePct: Math.round(profitSharePct * 10) / 10,
                    marginPct: Math.round(marginPct * 10) / 10,
                    costCoveragePct: Math.round(chCostCoveragePct * 10) / 10
                };
            });
            setChannelMixData(computedChannels);

            // --- SALES FUNNEL REAL DEL CRM (4 NIVELES SIN MOCKS) ---
            const startMs = new Date(startIso).getTime();

            const periodLeads = timeRange === 'all'
                ? leadsRaw
                : leadsRaw.filter((l: any) => l.created_at && new Date(l.created_at).getTime() >= startMs);
            let leadsNewCount = 0;
            let leadsContactedCount = 0;
            let leadsConvertedCount = 0;
            let leadsRejectedCount = 0;
            periodLeads.forEach((l: any) => {
                const st = String(l.status || 'new').toLowerCase();
                if (st === 'contacted') leadsContactedCount++;
                else if (st === 'converted') leadsConvertedCount++;
                else if (st === 'rejected') leadsRejectedCount++;
                else leadsNewCount++;
            });

            const PRESENTED_STATUSES = new Set(['sent', 'agreement', 'rejected', 'expired']);
            const periodQuotesPresented = (timeRange === 'all'
                ? quotesRaw
                : quotesRaw.filter((q: any) => q.created_at && new Date(q.created_at).getTime() >= startMs)
            ).filter((q: any) => PRESENTED_STATUSES.has(String(q.status || '')));

            const quotesNegotiatingCount = periodQuotesPresented.filter((q: any) => q.status === 'sent').length;
            const quotesApprovedCount = periodQuotesPresented.filter((q: any) => q.status === 'agreement').length;
            const quotesLostCount = periodQuotesPresented.filter((q: any) => q.status === 'rejected' || q.status === 'expired').length;
            const quotesAmount = periodQuotesPresented.reduce((sum: number, q: any) => sum + Number(q.total_amount || q.subtotal_amount || 0), 0);
            const leadQuotesCount = periodQuotesPresented.filter((q: any) => Boolean(q.lead_id)).length;
            const quotesOpenNegotiatingCount = quotesRaw.filter(
                (q: any) => q.status === 'sent' && (!q.valid_until || String(q.valid_until).slice(0, 10) >= todayBogota)
            ).length;

            const periodAgreementsCount = quotesApprovedCount;
            const activeAgreementsCount = quotesRaw.filter(
                (q: any) => q.status === 'agreement' && (!q.valid_until || String(q.valid_until).slice(0, 10) >= todayBogota)
            ).length;
            const expiredAgreementsCount = quotesRaw.filter(
                (q: any) => q.status === 'agreement' && Boolean(q.valid_until) && String(q.valid_until).slice(0, 10) < todayBogota
            ).length;

            const nonCancelledOrderCountByClient = new Map<string, number>();
            currentOrders.forEach((o: any) => {
                if (o.status === 'cancelled' || !o.profile_id) return;
                nonCancelledOrderCountByClient.set(o.profile_id, (nonCancelledOrderCountByClient.get(o.profile_id) || 0) + 1);
            });
            let b2bBuyersCount = 0;
            let b2cBuyersCount = 0;
            let recurringBuyersCount = 0;
            let activeBuyersInActivePortfolio = 0;
            let recurringPortfolioCount = 0;
            let oneTimePortfolioCount = 0;
            nonCancelledOrderCountByClient.forEach((cnt, pid) => {
                const prof = profileMap.get(pid);
                if (prof?.role === 'b2b_client') b2bBuyersCount++;
                else if (prof?.role === 'b2c_client' || prof?.role === 'client') b2cBuyersCount++;
                if (cnt >= 2) recurringBuyersCount++;
                if (activeRegisteredClientIds.has(pid)) {
                    activeBuyersInActivePortfolio++;
                    if (cnt >= 2) recurringPortfolioCount++;
                    else if (cnt === 1) oneTimePortfolioCount++;
                }
            });

            const totalActivePortfolioCount = activeRegisteredClientIds.size;
            const dormantPortfolioCount = Math.max(0, totalActivePortfolioCount - recurringPortfolioCount - oneTimePortfolioCount);
            const activeBuyersCount = nonCancelledOrderCountByClient.size;
            const leadToQuotePct = periodLeads.length > 0 ? Math.round((leadQuotesCount / periodLeads.length) * 100) : null;
            const quoteToAgreementPct = periodQuotesPresented.length > 0 ? Math.round((periodAgreementsCount / periodQuotesPresented.length) * 100) : null;
            const activePortfolioPenetrationPct = totalActivePortfolioCount > 0
                ? Math.round((activeBuyersInActivePortfolio / totalActivePortfolioCount) * 100)
                : 0;

            const kpisPayload: KpisSnapshot = {
                totalSales,
                b2bSales,
                b2cSales,
                billedSales,
                unbilledSales,
                unbilledDeliveredSales,
                billedOrdersCount,
                unbilledOrdersCount,
                approvedCreditNotesAmount: Math.round(approvedCreditNotesAmount),
                approvedCreditNotesCount,
                prevTotalSales,
                salesGrowthPct,
                weightedMargin,
                costCoveragePct,
                totalVolumeKg: Math.round(totalVolumeKg),
                nonWeightUnits: Math.round(nonWeightUnits),
                prevTotalVolumeKg: Math.round(prevTotalVolumeKg),
                volumeGrowthPct,
                activeClientsCount: activeBuyersCount,
                portfolioBuyersCount: activeBuyersInActivePortfolio,
                externalBuyersCount: Math.max(0, activeBuyersCount - activeBuyersInActivePortfolio),
                totalClientsCount: activeRegisteredClientIds.size,
                totalOrdersCount: currentOrders.length,
                activePortfolioPenetrationPct
            };
            setKpis(kpisPayload);

            // --- BUILD CLIENT CONSUMPTION LIST ---
            const activeProfileIds = Array.from(clientAggMap.keys());
            const sixtyDaysAgo = addBogotaDays(getBogotaDateString(), -60);
            let recentPqrsData: any[] = [];
            if (activeProfileIds.length > 0) {
                const pqrsRes = await supabase
                    .from('customer_service_pqrs')
                    .select('id, client_id, order_id, subject, created_at, status, primary_photo_url')
                    .in('client_id', activeProfileIds)
                    .gte('created_at', sixtyDaysAgo);
                if (pqrsRes.error) throw pqrsRes.error;
                if (reqId !== requestSeqRef.current) return;
                recentPqrsData = pqrsRes.data || [];
            }

            const allEvaluatedOrders = [...currentOrders, ...prevOrders];
            const profilesLookupObj = Object.fromEntries(profileMap.entries());
            const specialAttentionMap = buildSpecialAttentionByProfileMap(
                activeProfileIds,
                allEvaluatedOrders as any[],
                (recentPqrsData || []) as any[],
                profilesLookupObj
            );

            const clientList: ClientConsumptionItem[] = [];
            clientAggMap.forEach((val, cId) => {
                const prof = profileMap.get(cId);
                const prev = prevClientAggMap.get(cId) || { volume: 0, amount: 0 };
                const isB2B = prof?.role === 'b2b_client' || (prof?.company_name && prof?.role !== 'b2c_client');

                let growthPct = 0;
                if (prev.amount > 0) {
                    growthPct = Math.round(((val.amount - prev.amount) / prev.amount) * 1000) / 10;
                } else if (val.amount > 0) {
                    growthPct = 100;
                }

                clientList.push({
                    id: cId,
                    name: prof?.company_name || prof?.contact_name || 'Cliente sin nombre',
                    nit: prof?.nit,
                    role: prof?.role || 'b2b_client',
                    type: isB2B ? 'Institucional' : 'Hogar',
                    currentVolume: Math.round(val.volume * 10) / 10,
                    currentAmount: val.amount,
                    prevAmount: prev.amount,
                    prevVolume: Math.round(prev.volume * 10) / 10,
                    growthPct,
                    orderCount: val.orderCount,
                    avgTicket: val.orderCount > 0 ? Math.round(val.amount / val.orderCount) : val.amount,
                    specialAttention: specialAttentionMap[cId]
                });
            });

            setClientsData(clientList);

            // --- AGGREGATE PRODUCT ROTATION (TOP VS SLOW) ---
            const productAgg = new Map<string, { quantity: number; revenue: number; cost: number }>();
            currentItems.forEach(it => {
                const pId = it.product_id;
                if (!pId) return;

                if (!productAgg.has(pId)) {
                    productAgg.set(pId, { quantity: 0, revenue: 0, cost: 0 });
                }
                const record = productAgg.get(pId)!;
                const qty = Number(it.quantity || 0);
                const price = Number(it.unit_price || 0);
                const cost = matrixCostMap.get(pId) || latestPurchaseMap.get(pId) || 0;

                record.quantity += qty;
                record.revenue += qty * price;
                record.cost += qty * cost;
            });

            const rankedProducts: ProductRotItem[] = [];
            productAgg.forEach((val, pId) => {
                const prod = productMap.get(pId);
                const marginPct = val.revenue > 0 
                    ? Math.round(((val.revenue - val.cost) / val.revenue) * 1000) / 10
                    : 0;

                rankedProducts.push({
                    id: pId,
                    name: prod?.name || 'Producto sin nombre',
                    sku: prod?.sku || 'N/A',
                    accountingId: prod?.accounting_id ?? prod?.sku ?? 'N/A',
                    category: formatCategoryName(prod?.category),
                    unit: prod?.unit_of_measure || 'Kg',
                    quantity: Math.round(val.quantity * 10) / 10,
                    revenue: Math.round(val.revenue),
                    cost: Math.round(val.cost),
                    marginPct,
                    sharePct: 0,
                    profit: Math.round(val.revenue - val.cost)
                });
            });

            // Sort by quantity descending
            rankedProducts.sort((a, b) => b.quantity - a.quantity);
            const topQty = rankedProducts[0]?.quantity || 1;
            rankedProducts.forEach(p => {
                p.sharePct = Math.round((p.quantity / topQty) * 100);
            });

            const topProductsPayload = rankedProducts.slice(0, 20);
            setTopProducts(topProductsPayload);

            // Top 20 Low Margin / Profit Products (Productos de Menor Utilidad / Margen Crítico)
            const lowMarginList = [...rankedProducts]
                .filter(p => p.quantity > 0)
                .sort((a, b) => {
                    if (a.marginPct !== b.marginPct) {
                        return a.marginPct - b.marginPct;
                    }
                    return (a.profit ?? 0) - (b.profit ?? 0);
                });
            const lowMarginPayload = lowMarginList.slice(0, 20);
            setLowMarginProducts(lowMarginPayload);

            const funnelPayload: FunnelMetrics = {
                leadsCount: periodLeads.length,
                leadsNewCount,
                leadsContactedCount,
                leadsConvertedCount,
                leadsRejectedCount,
                leadQuotesCount,
                quotesPresentedCount: periodQuotesPresented.length,
                quotesNegotiatingCount,
                quotesApprovedCount,
                quotesLostCount,
                quotesAmount,
                quotesOpenNegotiatingCount,
                periodAgreementsCount,
                activeAgreementsCount,
                expiredAgreementsCount,
                specialModelsCount,
                activeBuyersCount,
                b2bBuyersCount,
                b2cBuyersCount,
                recurringBuyersCount,
                totalActivePortfolioCount,
                recurringPortfolioCount,
                oneTimePortfolioCount,
                dormantPortfolioCount,
                buyersAmount: totalSales,
                leadToQuotePct,
                quoteToAgreementPct,
                activePortfolioPenetrationPct
            };
            setFunnelData(funnelPayload);

            // --- COST MATRIX FRESHNESS RANKING POR RANGO (cruce de expiredProductsBase con productAgg del periodo) ---
            const {
                expiredCount: totalRequiringRecotization,
                slaExpiredCount: expiredCount,
                dueSoonCount,
                freshCount,
                noRefCount,
                totalCount,
                expiredProductsBase,
            } = costFreshnessBase;

            const criticalExpiredItems = expiredProductsBase.map(it => ({
                ...it,
                quantity: productAgg.get(it.id)?.quantity || 0,
            }));

            // Ordenar los vencidos: primero los que tienen mayor volumen vendido en el periodo
            criticalExpiredItems.sort((a, b) => b.quantity - a.quantity);
            const criticalNames = criticalExpiredItems.map(it => it.name);

            const costAlertStatsPayload: CostAlertStatsSnapshot = {
                expiredCount: totalRequiringRecotization,
                slaExpiredCount: expiredCount,
                dueSoonCount,
                freshCount,
                noRefCount,
                totalCount,
                criticalExpiredNames: criticalNames
            };
            setCostAlertStats(costAlertStatsPayload);

            // --- COMMERCIAL ALERTS & EXPIRATIONS (CENTRO DE ALERTAS ACTIVAS) ---
            const generatedAlerts: CommercialAlertItem[] = [];

            // 1. Alertas de costos vencidos con alta prioridad
            if (totalRequiringRecotization > 0) {
                const highVolumeExpired = criticalExpiredItems.filter(i => i.quantity > 0);
                generatedAlerts.push({
                    id: 'alert-cost-matrix-expired-urgent',
                    type: 'cost_expired',
                    severity: 'critical',
                    title: `Catálogo Total (SLA Categoría): ${totalRequiringRecotization} Productos Sin Vigencia`,
                    subtitle: highVolumeExpired.length > 0
                        ? `Alerta de margen: ${highVolumeExpired.slice(0, 3).map(x => `${x.name} (${x.quantity} ${x.unit})`).join(', ')} tienen costo desactualizado.`
                        : `Productos del catálogo activo con costo vencido (>SLA categoría o sin referencia base).`,
                    dateInfo: `${expiredCount} por SLA categoría + ${noRefCount} sin referencia (ver críticos en venta arriba)`,
                    linkUrl: '/admin/commercial?tab=operations&subtab=cost-matrix',
                    linkText: 'Recotizar en Matriz'
                });
            }

            quotesRaw.forEach(q => {
                if (!q.valid_until) return;
                const diffDays = diffBogotaDays(todayBogota, String(q.valid_until).slice(0, 10));

                if (q.status === 'sent' || q.status === 'draft') {
                    if (diffDays < 0) {
                        generatedAlerts.push({
                            id: `quote-exp-${q.id}`,
                            type: 'quote_expired',
                            severity: 'critical',
                            title: `Cotización #${q.quote_number} Vencida`,
                            subtitle: q.client_name || 'Cliente sin nombre',
                            dateInfo: `Venció hace ${Math.abs(diffDays)}d (${q.valid_until})`,
                            linkUrl: `/admin/commercial/quotes/${q.id}`,
                            linkText: 'Ver Cotización',
                            amount: Number(q.total_amount || 0)
                        });
                    } else if (diffDays <= 3) {
                        generatedAlerts.push({
                            id: `quote-expiring-${q.id}`,
                            type: 'quote_expiring',
                            severity: 'warning',
                            title: `Cotización #${q.quote_number} por Vencer`,
                            subtitle: q.client_name || 'Cliente sin nombre',
                            dateInfo: diffDays === 0 ? 'Vence hoy' : `Vence en ${diffDays} día(s)`,
                            linkUrl: `/admin/commercial/quotes/${q.id}`,
                            linkText: 'Ver Cotización',
                            amount: Number(q.total_amount || 0)
                        });
                    }
                } else if (q.status === 'agreement') {
                    if (diffDays <= 0) {
                        generatedAlerts.push({
                            id: `agree-exp-${q.id}`,
                            type: 'agreement_expiring',
                            severity: 'critical',
                            title: `Acuerdo #${q.quote_number} Vencido`,
                            subtitle: q.client_name || 'Cliente sin nombre',
                            dateInfo: `Expiró el ${q.valid_until}`,
                            linkUrl: `/admin/commercial/quotes/${q.id}`,
                            linkText: 'Re-negociar',
                            amount: Number(q.total_amount || 0)
                        });
                    } else if (diffDays <= 5) {
                        generatedAlerts.push({
                            id: `agree-expiring-${q.id}`,
                            type: 'agreement_expiring',
                            severity: diffDays <= 2 ? 'critical' : 'warning',
                            title: `Acuerdo #${q.quote_number} por Vencer (${diffDays === 1 ? '1 día' : `${diffDays} días`})`,
                            subtitle: q.client_name || 'Cliente sin nombre',
                            dateInfo: `Vence en ${diffDays === 1 ? '1 día' : `${diffDays} días`} (${q.valid_until})`,
                            linkUrl: `/admin/commercial/quotes/${q.id}`,
                            linkText: 'Re-negociar',
                            amount: Number(q.total_amount || 0)
                        });
                    }
                }
            });

            clientList.forEach(c => {
                if (c.growthPct <= -25 && c.prevAmount > 100000) {
                    generatedAlerts.push({
                        id: `churn-${c.id}`,
                        type: 'churn_risk',
                        severity: c.growthPct <= -50 ? 'critical' : 'warning',
                        title: `Riesgo de Fuga (${c.growthPct}%)`,
                        subtitle: c.name,
                        dateInfo: `Caída de ${formatMoney(c.prevAmount)} a ${formatMoney(c.currentAmount)}`,
                        linkUrl: `/admin/commercial?tab=clients`,
                        linkText: 'Ver Historial',
                        amount: c.currentAmount
                    });
                }
            });

            // Alertas Críticas de Pedidos / Remisiones Despachados Sin Precio ($0 COP) - Escenario 121 / 221 / 464 SDD
            validUnpriced.forEach((uo: any) => {
                const prof = Array.isArray(uo.profiles) ? uo.profiles[0] : uo.profiles;
                const clientName = prof?.company_name || prof?.contact_name || 'Cliente';
                const matchItems = uo.admin_notes?.match(/PENDIENTE FIJAR TARIFA COMERCIAL: ([^\]]+)\]/);
                const itemsList = matchItems ? matchItems[1] : 'Ítems fuera de acuerdo a $0';
                const isOffAgreement = (uo.admin_notes || '').includes('FUERA DE ACUERDO');

                generatedAlerts.push({
                    id: `unpriced-order-${uo.id}`,
                    type: 'unpriced_dispatch',
                    severity: 'critical',
                    title: `ASIGNAR PRECIO: ${isOffAgreement ? 'Remisión Fuera de Acuerdo' : 'Pedido'} #${uo.sequence_id || uo.id.slice(0, 8)}`,
                    subtitle: `${clientName} (${itemsList})`,
                    dateInfo: uo.delivery_date ? `Entrega: ${uo.delivery_date} • Pendiente fijar tarifa antes de cierre de corte` : 'Despachado a alistamiento sin precio ($0)',
                    linkUrl: `/admin/commercial/billing?search=${uo.sequence_id || uo.id.slice(0, 8)}&assign_price=1&order_id=${uo.id}${uo.delivery_date ? `&date=${uo.delivery_date}` : ''}`,
                    linkText: 'Asignar Precio'
                });
            });

            // Alertas Críticas F10: Discrepancias Pre-Corte enviadas por Facturación
            preCutOrders.forEach((po: any) => {
                const prof = Array.isArray(po.profiles) ? po.profiles[0] : po.profiles;
                const clientName = prof?.company_name || prof?.contact_name || 'Cliente B2B';
                const audit = po.logistics_data?.pre_cut_price_audit as PreCutPriceAuditState | undefined;
                const discList = Array.isArray(audit?.discrepancies) ? audit.discrepancies : [];
                const itemsSummary = discList.length > 0
                    ? discList.slice(0, 3).map((d) => `#${d.accountingId ?? 'S/N'} ${d.productName}`).join(', ') + (discList.length > 3 ? ` (+${discList.length - 3})` : '')
                    : 'Diferencia tarifaria vs acuerdo vigente';

                generatedAlerts.push({
                    id: `pre-cut-audit-${po.id}`,
                    type: 'pre_cut_price_discrepancy',
                    severity: 'critical',
                    title: `REVISIÓN PRE-CORTE: Pedido #${po.sequence_id || po.id.slice(0, 8)}`,
                    subtitle: `${clientName} · ${itemsSummary}`,
                    dateInfo: po.delivery_date ? `Entrega: ${po.delivery_date} · Bloqueado en Facturación` : 'Bloqueado en Facturación',
                    linkUrl: `/admin/commercial/billing?search=${po.sequence_id || po.id.slice(0, 8)}`,
                    linkText: 'Revisar Tarifas',
                    orderId: po.id,
                    amount: Number(po.total || 0),
                });
            });

            const severityWeight = { critical: 0, warning: 1, info: 2 };
            generatedAlerts.sort((a, b) => severityWeight[a.severity] - severityWeight[b.severity]);
            setAlertsList(generatedAlerts);

            // --- GEOGRAPHIC CLIENT DISTRIBUTION & GPS MAPPING ---
            const zoneMap = new Map<string, {
                clientSet: Set<string>;
                orderCount: number;
                salesAmount: number;
                volumeKg: number;
            }>();

            const clientPinMap = new Map<string, ClientMapPin>();

            currentOrders.forEach(o => {
                const prof = profileMap.get(o.profile_id);
                const isB2B = prof?.role === 'b2b_client' || (prof?.company_name && prof?.role !== 'b2c_client');
                const amt = Number(o.total || 0);

                // Priority: order GPS -> profile GPS
                const lat = Number(o.latitude || prof?.latitude || 0);
                const lng = Number(o.longitude || prof?.longitude || 0);
                const hasValidGps = lat !== 0 && lng !== 0 && !isNaN(lat) && !isNaN(lng);

                const zName = getLocalityFromCoords(lat, lng, prof);

                if (!zoneMap.has(zName)) {
                    zoneMap.set(zName, { clientSet: new Set(), orderCount: 0, salesAmount: 0, volumeKg: 0 });
                }
                const rec = zoneMap.get(zName)!;
                rec.orderCount += 1;
                rec.salesAmount += amt;
                if (o.profile_id) rec.clientSet.add(o.profile_id);

                let orderVol = 0;
                const oItems = currentItemsByOrder.get(o.id) || [];
                oItems.forEach(it => {
                    const qKg = getItemWeight(it).kg;
                    rec.volumeKg += qKg;
                    orderVol += qKg;
                });

                // Client Map Pin aggregation
                if (o.profile_id && hasValidGps) {
                    if (!clientPinMap.has(o.profile_id)) {
                        clientPinMap.set(o.profile_id, {
                            id: o.profile_id,
                            name: prof?.company_name || prof?.contact_name || 'Cliente sin nombre',
                            type: isB2B ? 'Institucional' : 'Hogar',
                            address: prof?.address || 'Dirección no registrada',
                            zone: zName,
                            amount: 0,
                            volumeKg: 0,
                            orderCount: 0,
                            lat,
                            lng
                        });
                    }
                    const pin = clientPinMap.get(o.profile_id)!;
                    pin.amount += amt;
                    pin.volumeKg += orderVol;
                    pin.orderCount += 1;
                }
            });

            const calculatedZones: GeoZoneItem[] = [];
            const totalPeriodOrders = currentOrders.length || 1;
            const totalPeriodClients = activeClientSet.size || 1;
            const totalPeriodSales = totalSales || 1;

            zoneMap.forEach((val, zName) => {
                const orderSharePct = totalPeriodOrders > 0
                    ? Math.round((val.orderCount / totalPeriodOrders) * 1000) / 10
                    : 0;
                const clientSharePct = totalPeriodClients > 0
                    ? Math.round((val.clientSet.size / totalPeriodClients) * 1000) / 10
                    : 0;
                const salesSharePct = totalPeriodSales > 0
                    ? Math.round((val.salesAmount / totalPeriodSales) * 1000) / 10
                    : 0;

                calculatedZones.push({
                    zone: zName,
                    clientCount: val.clientSet.size,
                    orderCount: val.orderCount,
                    salesAmount: Math.round(val.salesAmount),
                    volumeKg: Math.round(val.volumeKg),
                    percentage: orderSharePct,
                    orderSharePct,
                    clientSharePct,
                    salesSharePct
                });
            });

            if (calculatedZones.length === 0) {
                const profZoneMap = new Map<string, number>();
                profileMap.forEach((p, id) => {
                    if (!activeRegisteredClientIds.has(id)) return;
                    const lat = Number(p.latitude || 0);
                    const lng = Number(p.longitude || 0);
                    const z = getLocalityFromCoords(lat, lng, p);
                    profZoneMap.set(z, (profZoneMap.get(z) || 0) + 1);
                });
                const totalProf = activeRegisteredClientIds.size || 1;
                profZoneMap.forEach((count, zName) => {
                    const clientSharePct = Math.round((count / totalProf) * 1000) / 10;
                    calculatedZones.push({
                        zone: zName,
                        clientCount: count,
                        orderCount: 0,
                        salesAmount: 0,
                        volumeKg: 0,
                        percentage: clientSharePct,
                        orderSharePct: clientSharePct,
                        clientSharePct,
                        salesSharePct: 0
                    });
                });
                calculatedZones.sort((a, b) => b.clientCount - a.clientCount);
            } else {
                // Sort by logistics frequency (orderCount) descending, then by sales
                calculatedZones.sort((a, b) => b.orderCount !== a.orderCount ? b.orderCount - a.orderCount : b.salesAmount - a.salesAmount);
            }

            const pinsPayload = Array.from(clientPinMap.values());
            setGeoZones(calculatedZones);
            setClientPins(pinsPayload);

            if (reqId !== requestSeqRef.current) return;
            rangeCacheRef.current.set(cacheKey, {
                kpis: kpisPayload,
                clientsData: clientList,
                topProducts: topProductsPayload,
                lowMarginProducts: lowMarginPayload,
                channelMixData: computedChannels,
                funnelData: funnelPayload,
                alertsList: generatedAlerts,
                geoZones: calculatedZones,
                clientPins: pinsPayload,
                costAlertStats: costAlertStatsPayload,
            });

        } catch (err) {
            console.error('Error in CommercialUnifiedDashboard fetchAllData:', err);
        } finally {
            if (reqId === requestSeqRef.current) {
                setLoading(false);
                setRefreshing(false);
            }
        }
    }, [timeRange, getDateRanges]);

    useEffect(() => {
        fetchLatestRef.current = fetchAllData;
    }, [fetchAllData]);

    useEffect(() => {
        fetchAllData(false);
    }, [fetchAllData]);

    const handleRefresh = () => {
        setRefreshing(true);
        fetchAllData(true);
    };

    // Filter & Sort Clients
    const filteredClients = useMemo(() => {
        let list = [...clientsData];
        if (searchClient.trim()) {
            const q = searchClient.toLowerCase().trim();
            list = list.filter(c => 
                c.name.toLowerCase().includes(q) || 
                (c.nit && c.nit.toLowerCase().includes(q))
            );
        }

        switch (clientSort) {
            case 'volume':
                list.sort((a, b) => b.currentVolume - a.currentVolume);
                break;
            case 'growth':
                list.sort((a, b) => b.growthPct - a.growthPct);
                break;
            case 'risk':
                list.sort((a, b) => a.growthPct - b.growthPct);
                break;
            case 'amount':
            default:
                list.sort((a, b) => b.currentAmount - a.currentAmount);
                break;
        }

        return list;
    }, [clientsData, searchClient, clientSort]);

    // Filter Commercial Alerts
    const filteredAlerts = useMemo(() => {
        if (alertFilter === 'critical') return alertsList.filter(a => a.severity === 'critical');
        if (alertFilter === 'costs') return alertsList.filter(a => a.type.startsWith('cost'));
        if (alertFilter === 'quotes') return alertsList.filter(a => a.type.startsWith('quote') || a.type.startsWith('agreement'));
        if (alertFilter === 'leads') return alertsList.filter(a => a.type === 'churn_risk');
        return alertsList;
    }, [alertsList, alertFilter]);

    // Critical alerts count for badge
    const criticalAlertsCount = useMemo(() => {
        return alertsList.filter(a => a.severity === 'critical').length;
    }, [alertsList]);

    return (
        <div style={{ maxWidth: '1600px', margin: '0 auto', padding: '1.5rem 2rem 3rem 2rem', display: 'flex', flexDirection: 'column', gap: '1.75rem' }}>
            
            {/* 1. HEADER & TIME RANGE SELECTOR */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.65rem', backgroundColor: 'white', padding: '1rem 1.25rem', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm }}>
                <div style={{ minWidth: 0 }}>
                    <h1 style={{ fontSize: '1.25rem', fontWeight: '900', color: THEME.colors.textMain, margin: 0, display: 'flex', alignItems: 'center', gap: '7px', whiteSpace: 'nowrap' }}>
                        <BarChart2 size={20} color={THEME.colors.primary} /> Cockpit Comercial & Telemetría BI
                    </h1>
                    <p style={{ margin: '0.15rem 0 0 0', fontSize: '0.78rem', color: THEME.colors.textSecondary, fontWeight: '500' }}>
                        Monitoreo en tiempo real de facturación, consumo de clientes, rotación y rentabilidad.
                    </p>
                </div>

                {/* Time range pills */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', backgroundColor: '#F1F5F9', padding: '2px', borderRadius: '9px', border: '1px solid #E2E8F0' }}>
                        {(
                            [
                                { id: 'today', label: 'Hoy' },
                                { id: '7d', label: '7 Días' },
                                { id: '15d', label: '15 Días' },
                                { id: '30d', label: '30 Días' },
                                { id: '90d', label: '90 Días' },
                                { id: 'all', label: 'Histórico' }
                            ] as const
                        ).map(t => {
                            const isSelected = timeRange === t.id;
                            return (
                                <button
                                    key={t.id}
                                    onClick={() => setTimeRange(t.id)}
                                    style={{
                                        padding: '0.3rem 0.58rem',
                                        fontSize: '0.73rem',
                                        fontWeight: isSelected ? '800' : '600',
                                        color: isSelected ? 'white' : THEME.colors.textSecondary,
                                        backgroundColor: isSelected ? THEME.colors.primary : 'transparent',
                                        border: 'none',
                                        borderRadius: '6px',
                                        cursor: 'pointer',
                                        whiteSpace: 'nowrap',
                                        transition: 'all 0.15s',
                                        boxShadow: isSelected ? '0 2px 4px rgba(13,122,87,0.2)' : 'none'
                                    }}
                                >
                                    {t.label}
                                </button>
                            );
                        })}
                    </div>

                    <button
                        onClick={handleRefresh}
                        disabled={loading || refreshing}
                        title="Actualizar métricas"
                        style={{
                            padding: '0.45rem',
                            borderRadius: '8px',
                            backgroundColor: '#F8FAFC',
                            border: `1px solid ${THEME.colors.border}`,
                            color: THEME.colors.textSecondary,
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                        }}
                    >
                        <RefreshCw size={16} className={refreshing ? 'animate-spin' : ''} />
                    </button>

                    {/* CENTINELAS TÁCTICOS COMPACTOS (OPCIÓN A: HOVER POPOVERS FLOTANTES) */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.35rem' }}>
                        
                        {/* 1. CENTINELA TÁCTICO: BOLETÍN AGRO-COMERCIAL */}
                        <div 
                            style={{ position: 'relative' }}
                            onMouseEnter={() => { if (!loading) setHoveredSentinel('bulletin'); }}
                            onMouseLeave={() => setHoveredSentinel(null)}
                        >
                            <button
                                type="button"
                                disabled={loading}
                                onClick={() => setIsBulletinModalOpen(true)}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '0.34rem 0.6rem',
                                    borderRadius: '9px',
                                    border: '1px solid #1E293B',
                                    backgroundColor: hoveredSentinel === 'bulletin' ? '#0F172A' : '#1E293B',
                                    color: '#A7F3D0',
                                    fontSize: '0.72rem',
                                    fontWeight: '800',
                                    whiteSpace: 'nowrap',
                                    cursor: loading ? 'wait' : 'pointer',
                                    transition: 'all 0.15s ease',
                                    boxShadow: '0 2px 5px rgba(15, 23, 42, 0.15)'
                                }}
                            >
                                <span style={{
                                    width: '7px',
                                    height: '7px',
                                    borderRadius: '999px',
                                    backgroundColor: '#10B981',
                                    boxShadow: '0 0 0 2px rgba(16, 185, 129, 0.4)',
                                    display: 'inline-block'
                                }} />
                                <Sprout size={13} color="#34D399" />
                                <span>Boletín</span>
                                <span style={{
                                    backgroundColor: 'rgba(5, 150, 105, 0.3)',
                                    color: '#6EE7B7',
                                    padding: '1px 5px',
                                    borderRadius: '5px',
                                    fontSize: '0.66rem',
                                    fontWeight: '900',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    minWidth: '28px',
                                    justifyContent: 'center'
                                }}>
                                    {loading ? (
                                        <AntigravityDotsSpinner size="xs" color="emerald" label="Cargando boletín" />
                                    ) : (
                                        <>{costDecreases.length}C/{costIncreases.length}A</>
                                    )}
                                </span>
                            </button>

                            {/* POPOVER FLOTANTE EN HOVER: BOLETÍN */}
                            {!loading && hoveredSentinel === 'bulletin' && (
                                <div 
                                    style={{
                                        position: 'absolute',
                                        top: 'calc(100% + 8px)',
                                        right: 0,
                                        zIndex: 1000,
                                        width: '460px',
                                        backgroundColor: '#0F172A',
                                        border: '1px solid #334155',
                                        borderRadius: '14px',
                                        padding: '1.25rem',
                                        boxShadow: '0 20px 40px -5px rgba(0, 0, 0, 0.45)',
                                        color: '#FFFFFF',
                                        animation: 'fadeIn 0.15s ease'
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: 'rgba(5, 150, 105, 0.25)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#34D399' }}>
                                                <Sprout size={18} />
                                            </div>
                                            <div>
                                                <h4 style={{ margin: 0, fontSize: '0.9rem', fontWeight: '900', color: '#FFFFFF' }}>
                                                    Boletín Agro-Comercial
                                                </h4>
                                                <span style={{ fontSize: '0.68rem', color: '#94A3B8' }}>
                                                    Centro de Tareas Semanales • HITL
                                                </span>
                                            </div>
                                        </div>
                                        {lastBulletinDispatch ? (
                                            <span style={{ fontSize: '0.68rem', fontWeight: '800', backgroundColor: '#064E3B', color: '#6EE7B7', padding: '2px 7px', borderRadius: '6px' }}>
                                                Despachado: {formatBogotaDate(lastBulletinDispatch.dispatched_at)}
                                            </span>
                                        ) : (
                                            <span style={{ fontSize: '0.68rem', fontWeight: '800', backgroundColor: '#78350F', color: '#FDE68A', padding: '2px 7px', borderRadius: '6px' }}>
                                                Pendiente de Envío
                                            </span>
                                        )}
                                    </div>
                                    <p style={{ margin: '0 0 0.85rem 0', fontSize: '0.74rem', color: '#94A3B8', lineHeight: 1.4 }}>
                                        Filtro inteligente por consumo real histórico ≤ 60d. Solo notifica a cuentas que compran los productos afectados (cero spam y protección de contratos).
                                    </p>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.75rem', borderTop: '1px solid #1E293B' }}>
                                        <div style={{ display: 'flex', gap: '6px' }}>
                                            <span style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)', padding: '3px 8px', borderRadius: '6px', fontSize: '0.7rem', color: '#A7F3D0', fontWeight: '700' }}>
                                                {costDecreases.length} Cosechas
                                            </span>
                                            <span style={{ backgroundColor: 'rgba(255, 255, 255, 0.08)', padding: '3px 8px', borderRadius: '6px', fontSize: '0.7rem', color: '#FCA5A5', fontWeight: '700' }}>
                                                {costIncreases.length} Alertas Plaza
                                            </span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => setIsBulletinModalOpen(true)}
                                            style={{
                                                backgroundColor: '#059669',
                                                color: '#FFFFFF',
                                                border: 'none',
                                                padding: '0.45rem 1rem',
                                                borderRadius: '8px',
                                                fontSize: '0.78rem',
                                                fontWeight: '800',
                                                cursor: 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '6px'
                                            }}
                                        >
                                            <Sparkles size={14} /> Abrir Despacho
                                        </button>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* 2. CENTINELA PREPONDERANTE: REMISIONES DESPACHADAS EN $0 (SIN PRECIO) */}
                        <div
                            style={{ position: 'relative' }}
                            onMouseEnter={() => { if (!loading) setHoveredSentinel('unpriced'); }}
                            onMouseLeave={() => setHoveredSentinel(null)}
                        >
                            <button
                                type="button"
                                disabled={loading}
                                onClick={() => {
                                    const initialDrafts: Record<string, string> = {};
                                    unpricedOrders.forEach((uo: any) => {
                                        (uo.order_items || []).forEach((it: any) => {
                                            initialDrafts[it.id] = Number(it.unit_price || 0) > 0 ? String(it.unit_price) : '';
                                        });
                                    });
                                    setUnpricedPriceDrafts(initialDrafts);
                                    setUnpricedFeedback(null);
                                    setReviewModalTab('unpriced');
                                    setIsUnpricedModalOpen(true);
                                }}
                                title="Remisiones despachadas sin precio ($0 COP, ej. obsequios o productos fuera de acuerdo)"
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '0.34rem 0.6rem',
                                    borderRadius: '9px',
                                    border: loading ? '1px solid #CBD5E1' : (unpricedOrders.length > 0 ? '1px solid #F59E0B' : '1px solid #A7F3D0'),
                                    backgroundColor: loading ? '#F8FAFC' : (unpricedOrders.length > 0 ? '#FEF3C7' : '#ECFDF5'),
                                    color: loading ? '#475569' : (unpricedOrders.length > 0 ? '#92400E' : '#065F46'),
                                    fontSize: '0.72rem',
                                    fontWeight: '800',
                                    whiteSpace: 'nowrap',
                                    cursor: loading ? 'wait' : 'pointer',
                                    transition: 'all 0.15s ease',
                                    boxShadow: (!loading && unpricedOrders.length > 0) ? '0 2px 6px rgba(245, 158, 11, 0.22)' : 'none'
                                }}
                            >
                                {loading ? (
                                    <>
                                        <AntigravityDotsSpinner size="xs" color="amber" label="Consultando remisiones en $0" />
                                        <span>en $0</span>
                                    </>
                                ) : (
                                    <>
                                        <DollarSign size={13} color={unpricedOrders.length > 0 ? '#D97706' : '#059669'} />
                                        <span>{unpricedOrders.length} en $0</span>
                                    </>
                                )}
                            </button>

                            {!loading && hoveredSentinel === 'unpriced' && (
                                <div
                                    style={{
                                        position: 'absolute',
                                        top: 'calc(100% + 8px)',
                                        right: 0,
                                        zIndex: 1000,
                                        width: '360px',
                                        backgroundColor: '#FFFFFF',
                                        border: '1px solid #FDE68A',
                                        borderLeft: '4px solid #D97706',
                                        borderRadius: '14px',
                                        padding: '1rem',
                                        boxShadow: '0 20px 40px -5px rgba(0, 0, 0, 0.22)',
                                        color: '#1E293B',
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.4rem' }}>
                                        <DollarSign size={16} color="#D97706" />
                                        <h4 style={{ margin: 0, fontSize: '0.84rem', fontWeight: '900', color: '#92400E' }}>
                                            Remisiones en $0 COP (Sin Tarifa)
                                        </h4>
                                    </div>
                                    <p style={{ margin: 0, fontSize: '0.74rem', color: '#475569', lineHeight: 1.45 }}>
                                        Muestra <strong>solo pedidos con ítems en $0</strong> (obsequios o productos fuera de acuerdo) retenidos para asignar precio antes de facturar. Si buscas diferencias de tarifa enviadas por Facturación, usa la pestaña o píldora <strong>Rev. Tarifas</strong>.
                                    </p>
                                </div>
                            )}
                        </div>

                        {/* 4. CENTINELA POKA-YOKE: REVISIÓN DE TARIFAS PRE-CORTE (ENVIADAS POR FACTURACIÓN) */}
                        <div
                            style={{ position: 'relative' }}
                            onMouseEnter={() => { if (!loading) setHoveredSentinel('precut'); }}
                            onMouseLeave={() => setHoveredSentinel(null)}
                        >
                            <button
                                type="button"
                                disabled={loading}
                                onClick={() => {
                                    setUnpricedFeedback(null);
                                    setReviewModalTab('precut');
                                    setIsUnpricedModalOpen(true);
                                }}
                                title="Pedidos con diferencia de precio frente al acuerdo enviados por Facturación para revisión comercial"
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '0.34rem 0.6rem',
                                    borderRadius: '9px',
                                    border: loading ? '1px solid #CBD5E1' : (preCutPendingOrders.length > 0 ? '1px solid #F87171' : '1px solid #A7F3D0'),
                                    backgroundColor: loading ? '#F8FAFC' : (preCutPendingOrders.length > 0 ? '#FEF2F2' : '#ECFDF5'),
                                    color: loading ? '#475569' : (preCutPendingOrders.length > 0 ? '#991B1B' : '#065F46'),
                                    fontSize: '0.72rem',
                                    fontWeight: '800',
                                    whiteSpace: 'nowrap',
                                    cursor: loading ? 'wait' : 'pointer',
                                    transition: 'all 0.15s ease',
                                    boxShadow: (!loading && preCutPendingOrders.length > 0) ? '0 2px 6px rgba(220, 38, 38, 0.18)' : 'none'
                                }}
                            >
                                {loading ? (
                                    <>
                                        <AntigravityDotsSpinner size="xs" color="danger" label="Consultando revisión de tarifas" />
                                        <span>Rev. Tarifas</span>
                                    </>
                                ) : (
                                    <>
                                        <ShieldAlert size={13} color={preCutPendingOrders.length > 0 ? '#DC2626' : '#059669'} />
                                        <span>{preCutPendingOrders.length} Rev. Tarifas</span>
                                    </>
                                )}
                            </button>

                            {!loading && hoveredSentinel === 'precut' && (
                                <div
                                    style={{
                                        position: 'absolute',
                                        top: 'calc(100% + 8px)',
                                        right: 0,
                                        zIndex: 1000,
                                        width: '380px',
                                        backgroundColor: '#FFFFFF',
                                        border: '1px solid #FECACA',
                                        borderLeft: '4px solid #DC2626',
                                        borderRadius: '14px',
                                        padding: '1rem',
                                        boxShadow: '0 20px 40px -5px rgba(0, 0, 0, 0.22)',
                                        color: '#1E293B',
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.4rem' }}>
                                        <ShieldAlert size={16} color="#DC2626" />
                                        <h4 style={{ margin: 0, fontSize: '0.84rem', fontWeight: '900', color: '#991B1B' }}>
                                            Revisión Comercial Pre-Corte (Facturación)
                                        </h4>
                                    </div>
                                    <p style={{ margin: '0 0 0.5rem 0', fontSize: '0.74rem', color: '#475569', lineHeight: 1.45 }}>
                                        Pedidos bloqueados antes de facturar porque su precio unitario difiere del acuerdo vigente (enviados por Facturación para que Comercial ajuste al acuerdo o ratifique tarifa especial).
                                    </p>
                                    {preCutPendingOrders.length > 0 && (
                                        <div style={{ fontSize: '0.71rem', color: '#991B1B', backgroundColor: '#FEF2F2', borderRadius: '8px', padding: '6px 8px', fontWeight: '700' }}>
                                            {preCutPendingOrders.slice(0, 2).map((po: any) => {
                                                const pr = Array.isArray(po.profiles) ? po.profiles[0] : po.profiles;
                                                return `#${po.sequence_id || po.id.slice(0, 6)} ${pr?.company_name || pr?.contact_name || ''}`;
                                            }).join(' · ')}
                                            {preCutPendingOrders.length > 2 ? ` (+${preCutPendingOrders.length - 2} más)` : ''}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            </div>

            {/* 2. HERO KPI CARDS */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: '1.25rem' }}>
                
                {/* CARD 1: VENTAS TOTALES & DUALIDAD FACTURADO / SIN FACTURAR */}
                <div style={{ backgroundColor: 'white', padding: '1.15rem 1.25rem', minHeight: '148px', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div style={{ flex: 1, minWidth: 0, paddingRight: '8px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                <span style={{ fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                    Ventas del Periodo
                                </span>
                                {!loading && (
                                    <span title={`${kpis.salesGrowthPct}% vs periodo anterior`} style={{ fontWeight: '800', color: kpis.salesGrowthPct >= 0 ? '#15803D' : '#DC2626', backgroundColor: kpis.salesGrowthPct >= 0 ? '#DCFCE7' : '#FEE2E2', padding: '1px 6px', borderRadius: '8px', fontSize: '0.67rem', display: 'inline-flex', alignItems: 'center', gap: '2px', whiteSpace: 'nowrap' }}>
                                        {kpis.salesGrowthPct >= 0 ? <ArrowUpRight size={11} /> : <ArrowDownRight size={11} />}
                                        {formatGrowthPct(kpis.salesGrowthPct)}
                                    </span>
                                )}
                            </div>
                            {loading ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '0.5rem' }}>
                                    <div className="shimmer" style={{ width: '140px', height: '28px', borderRadius: '6px', backgroundColor: '#E2E8F0' }} />
                                    <AntigravityDotsSpinner size="xs" color="emerald" label="Cargando ventas" />
                                </div>
                            ) : (
                                <div
                                    title={`${formatMoney(kpis.totalSales)} COP exactos`}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'baseline',
                                        gap: '6px',
                                        margin: '0.35rem 0 0 0',
                                        whiteSpace: 'nowrap',
                                        lineHeight: 1.2
                                    }}
                                >
                                    <span style={{ fontSize: '1.75rem', fontWeight: '900', color: THEME.colors.textMain, letterSpacing: '-0.02em' }}>
                                        {formatHeroSales(kpis.totalSales).val}
                                    </span>
                                    <span style={{ fontSize: '0.88rem', fontWeight: '800', color: '#64748B' }}>
                                        {formatHeroSales(kpis.totalSales).unit}
                                    </span>
                                </div>
                            )}
                        </div>
                        <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#ECFDF5', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            <DollarSign size={20} color="#059669" />
                        </div>
                    </div>
                    
                    {/* FOOTER DUAL: FACTURADO VS SIN FACTURAR & CANALES B2B / HOGAR */}
                    {loading ? (
                        <div style={{ marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid #F1F5F9', display: 'flex', flexDirection: 'column', gap: '6px' }}>
                            <div className="shimmer" style={{ width: '100%', height: '14px', borderRadius: '4px', backgroundColor: '#E2E8F0' }} />
                            <div className="shimmer" style={{ width: '75%', height: '12px', borderRadius: '4px', backgroundColor: '#E2E8F0' }} />
                        </div>
                    ) : (
                        <div style={{ marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid #F1F5F9', display: 'flex', flexDirection: 'column', gap: '5px' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem' }}>
                                <span title={`Facturado con corte contable o factura: ${formatMoney(kpis.billedSales)}`} style={{ color: '#059669', fontWeight: '700', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                    <CheckCircle2 size={12} /> Facturado: <strong>{formatCompactMoney(kpis.billedSales)}</strong>
                                </span>
                                <Link 
                                    href="/admin/commercial/billing" 
                                    style={{ color: '#D97706', fontWeight: '800', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '4px', textDecoration: 'none', backgroundColor: '#FEF3C7', padding: '1px 6px', borderRadius: '4px' }}
                                    title="Ver pedidos pendientes de corte contable en Facturación B2B"
                                >
                                    <Clock size={11} /> Sin Facturar: <strong>{formatCompactMoney(kpis.unbilledSales)}</strong>
                                </Link>
                            </div>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.68rem', color: THEME.colors.textSecondary, gap: '6px', flexWrap: 'wrap' }}>
                                <span title={`Institucional: ${formatMoney(kpis.b2bSales)} • Hogar: ${formatMoney(kpis.b2cSales)}${timeRange !== 'all' ? ' • Según fecha de entrega ≤ hoy (Bogotá)' : ''}`}>
                                    B2B: <strong>{formatCompactMoney(kpis.b2bSales)}</strong> &bull; Hogar: <strong>{formatCompactMoney(kpis.b2cSales)}</strong>
                                </span>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px' }}>
                                    {kpis.approvedCreditNotesAmount > 0 && (
                                        <span
                                            style={{ color: '#DC2626', fontWeight: '800' }}
                                            title={`${kpis.approvedCreditNotesCount} NC aprobadas asociadas a pedidos del periodo (${formatMoney(kpis.approvedCreditNotesAmount)})`}
                                        >
                                            NC Aprobadas: <strong>-{formatCompactMoney(kpis.approvedCreditNotesAmount)}</strong>
                                        </span>
                                    )}
                                    {kpis.unbilledDeliveredSales > 0 && (
                                        <span style={{ color: '#B45309', fontWeight: '700' }} title="Entregado físicamente al cliente, pendiente de corte contable">
                                            Entregado: <strong>{formatCompactMoney(kpis.unbilledDeliveredSales)}</strong>
                                        </span>
                                    )}
                                </div>
                            </div>
                        </div>
                    )}
                </div>
                {/* CARD 2: MARGEN BRUTO ESTIMADO */}
                <div style={{ backgroundColor: 'white', padding: '1.15rem 1.25rem', minHeight: '148px', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div>
                            <span style={{ fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                Margen Bruto Estimado
                            </span>
                            {loading ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '0.5rem' }}>
                                    <div className="shimmer" style={{ width: '96px', height: '28px', borderRadius: '6px', backgroundColor: '#E2E8F0' }} />
                                    <AntigravityDotsSpinner size="xs" color="primary" label="Cargando margen" />
                                </div>
                            ) : (
                                <div style={{ fontSize: '1.75rem', fontWeight: '900', color: kpis.weightedMargin === null ? '#64748B' : kpis.weightedMargin >= 20 ? THEME.colors.primary : '#D97706', margin: '0.35rem 0 0 0', letterSpacing: '-0.02em', lineHeight: 1.2 }}>
                                    {kpis.weightedMargin !== null ? `${kpis.weightedMargin}%` : '—'}
                                </div>
                            )}
                        </div>
                        <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#F0FDF4', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            <TrendingUp size={20} color={THEME.colors.primary} />
                        </div>
                    </div>
                    
                    {loading ? (
                        <div style={{ marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                            <div className="shimmer" style={{ width: '58%', height: '14px', borderRadius: '4px', backgroundColor: '#E2E8F0' }} />
                            <div className="shimmer" style={{ width: '24%', height: '18px', borderRadius: '12px', backgroundColor: '#E2E8F0' }} />
                        </div>
                    ) : (
                        <div style={{ marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem' }}>
                            <span
                                style={{ color: THEME.colors.textSecondary, fontWeight: '600' }}
                                title="Calculado usando el costo vigente en matriz comercial o última compra registrada sobre los ítems con costo > 0"
                            >
                                Costo vigente &bull; {kpis.costCoveragePct}% costeado
                            </span>
                            <span style={{ backgroundColor: '#DCFCE7', color: '#15803D', fontWeight: '800', padding: '2px 8px', borderRadius: '12px', fontSize: '0.7rem' }}>
                                Meta: &gt;20%
                            </span>
                        </div>
                    )}
                </div>

                {/* CARD 3: VOLUMEN FÍSICO ENTREGADO */}
                <div style={{ backgroundColor: 'white', padding: '1.15rem 1.25rem', minHeight: '148px', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div style={{ flex: 1, minWidth: 0, paddingRight: '8px' }}>
                            <span style={{ fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                Volumen Movilizado
                            </span>
                            {loading ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '0.5rem' }}>
                                    <div className="shimmer" style={{ width: '110px', height: '28px', borderRadius: '6px', backgroundColor: '#E2E8F0' }} />
                                    <AntigravityDotsSpinner size="xs" color="primary" label="Cargando volumen" />
                                </div>
                            ) : (
                                <div
                                    title={`${formatNumber(kpis.totalVolumeKg, 1)} Kg reales${kpis.nonWeightUnits > 0 ? ` (+ ${formatNumber(kpis.nonWeightUnits, 0)} unidades sin peso definido)` : ''}`}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'baseline',
                                        gap: '6px',
                                        margin: '0.35rem 0 0 0',
                                        whiteSpace: 'nowrap',
                                        lineHeight: 1.2
                                    }}
                                >
                                    <span style={{ fontSize: '1.75rem', fontWeight: '900', color: THEME.colors.textMain, letterSpacing: '-0.02em' }}>
                                        {kpis.totalVolumeKg === 0 && kpis.nonWeightUnits > 0
                                            ? formatNumber(kpis.nonWeightUnits, 0)
                                            : formatHeroVolume(kpis.totalVolumeKg).val}
                                    </span>
                                    <span style={{ fontSize: '0.88rem', fontWeight: '800', color: '#64748B' }}>
                                        {kpis.totalVolumeKg === 0 && kpis.nonWeightUnits > 0
                                            ? 'unds'
                                            : formatHeroVolume(kpis.totalVolumeKg).unit}
                                    </span>
                                </div>
                            )}
                        </div>
                        <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#EFF6FF', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            <Package size={20} color="#2563EB" />
                        </div>
                    </div>
                    
                    {loading ? (
                        <div style={{ marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                            <div className="shimmer" style={{ width: '55%', height: '14px', borderRadius: '4px', backgroundColor: '#E2E8F0' }} />
                            <div className="shimmer" style={{ width: '20%', height: '14px', borderRadius: '4px', backgroundColor: '#E2E8F0' }} />
                        </div>
                    ) : (
                        <div style={{ marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem', gap: '6px' }}>
                            <span style={{ color: THEME.colors.textSecondary, fontWeight: '600' }}>
                                {kpis.totalOrdersCount} pedidos activos
                                {kpis.totalVolumeKg > 0 && kpis.nonWeightUnits > 0 ? ` · +${formatNumber(kpis.nonWeightUnits, 0)} unds` : ''}
                            </span>
                            <span title={`${kpis.volumeGrowthPct}% vs periodo anterior`} style={{ fontWeight: '800', color: kpis.volumeGrowthPct >= 0 ? '#10B981' : '#EF4444', display: 'inline-flex', alignItems: 'center', gap: '2px', whiteSpace: 'nowrap' }}>
                                {kpis.volumeGrowthPct >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
                                {formatGrowthPct(kpis.volumeGrowthPct)}
                            </span>
                        </div>
                    )}
                </div>

                {/* CARD 4: COMPRADORES DEL PERIODO VS CARTERA HABILITADA */}
                <div style={{ backgroundColor: 'white', padding: '1.15rem 1.25rem', minHeight: '148px', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
                        <div style={{ flex: 1, minWidth: 0, paddingRight: '8px' }}>
                            <span style={{ fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                Compradores del Periodo
                            </span>
                            {loading ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '0.5rem' }}>
                                    <div className="shimmer" style={{ width: '115px', height: '28px', borderRadius: '6px', backgroundColor: '#E2E8F0' }} />
                                    <AntigravityDotsSpinner size="xs" color="primary" label="Cargando compradores" />
                                </div>
                            ) : (
                                <div style={{ display: 'flex', alignItems: 'baseline', gap: '6px', margin: '0.35rem 0 0 0', flexWrap: 'nowrap' }}>
                                    <span style={{ fontSize: '1.75rem', fontWeight: '900', color: THEME.colors.textMain, letterSpacing: '-0.02em', lineHeight: 1.2 }}>
                                        {kpis.portfolioBuyersCount}
                                    </span>
                                    <span style={{ fontSize: '0.85rem', fontWeight: '800', color: '#64748B', whiteSpace: 'nowrap' }}>
                                        en cartera
                                    </span>
                                </div>
                            )}
                        </div>
                        <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#F5F3FF', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            <Users size={20} color="#7C3AED" />
                        </div>
                    </div>
                    
                    {loading ? (
                        <div style={{ marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                            <div className="shimmer" style={{ width: '58%', height: '14px', borderRadius: '4px', backgroundColor: '#E2E8F0' }} />
                            <div className="shimmer" style={{ width: '26%', height: '14px', borderRadius: '4px', backgroundColor: '#E2E8F0' }} />
                        </div>
                    ) : (
                        <div style={{ marginTop: '0.75rem', paddingTop: '0.65rem', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem', gap: '6px' }}>
                            <span style={{ color: THEME.colors.textSecondary, fontWeight: '600' }}>
                                De {kpis.totalClientsCount} habilitados
                                {kpis.externalBuyersCount > 0 ? (
                                    <span title="Compradores fuera de cartera activa (perfiles inactivos o internos)">
                                        {` · +${kpis.externalBuyersCount} otros`}
                                    </span>
                                ) : null}
                            </span>
                            <span style={{ color: '#7C3AED', fontWeight: '800' }}>
                                {kpis.activePortfolioPenetrationPct}% Penetración
                            </span>
                        </div>
                    )}
                </div>

            </div>

            {/* 2. MATRIZ DE PARTICIPACIÓN MIXTA POR CANAL: VENTA VS UTILIDAD (SDD v1.9.290) */}
            <div style={{
                backgroundColor: 'white',
                borderRadius: THEME.radius.lg,
                border: `1px solid ${THEME.colors.border}`,
                boxShadow: THEME.shadow.sm,
                padding: '1.4rem',
                display: 'flex',
                flexDirection: 'column',
                gap: '1.25rem'
            }}>
                {/* Cabecera del Panel */}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                    <div>
                        <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <PieChartIcon size={20} color={THEME.colors.primary} /> Participación Mixta por Canal: Venta vs Utilidad
                        </h2>
                        <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                            Contribución real de ingresos, margen y rentabilidad por segmento operativo de mercado
                        </p>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <span style={{ fontSize: '0.72rem', fontWeight: '800', backgroundColor: '#F1F5F9', color: '#475569', padding: '4px 10px', borderRadius: '12px', border: '1px solid #E2E8F0', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <Layers size={13} /> 3 Canales Analizados
                        </span>
                        <span style={{ fontSize: '0.72rem', fontWeight: '800', backgroundColor: '#ECFDF5', color: '#059669', padding: '4px 10px', borderRadius: '12px', border: '1px solid #A7F3D0', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <TrendingUp size={13} /> Margen Promedio: {loading ? '...' : (kpis.weightedMargin !== null ? `${kpis.weightedMargin}%` : '—')}
                        </span>
                    </div>
                </div>

                {/* Barras de Progreso Duales de Participación (Mix Venta vs Mix Utilidad) */}
                <div style={{
                    backgroundColor: '#F8FAFC',
                    borderRadius: '10px',
                    border: '1px solid #E2E8F0',
                    padding: '1rem 1.25rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '1rem'
                }}>
                    {/* Barra 1: Mix de Ventas */}
                    <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', fontSize: '0.78rem', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <BarChart2 size={15} color={THEME.colors.primary} /> Mix de Venta Bruta Total:{' '}
                                {loading ? (
                                    <span className="shimmer" style={{ display: 'inline-block', width: '110px', height: '16px', borderRadius: '4px', backgroundColor: '#E2E8F0' }} />
                                ) : (
                                    <strong>{formatMoney(kpis.totalSales)}</strong>
                                )}
                            </span>
                            <span style={{ fontSize: '0.72rem', color: THEME.colors.textSecondary }}>
                                Facturado + Pendiente de corte
                            </span>
                        </div>
                        {loading ? (
                            <div className="shimmer" style={{ width: '100%', height: '14px', backgroundColor: '#E2E8F0', borderRadius: '999px' }} />
                        ) : (
                            <div
                                tabIndex={0}
                                onMouseEnter={() => setHoveredBarTooltip(prev => ({ bar: 'sales', activeChannelId: prev?.bar === 'sales' ? prev.activeChannelId : null }))}
                                onMouseLeave={() => setHoveredBarTooltip(null)}
                                onFocus={() => setHoveredBarTooltip({ bar: 'sales', activeChannelId: null })}
                                onBlur={() => setHoveredBarTooltip(null)}
                                style={{ position: 'relative', outline: 'none' }}
                            >
                                <div style={{ width: '100%', height: '14px', backgroundColor: '#E2E8F0', borderRadius: '999px', overflow: 'hidden', display: 'flex', cursor: 'pointer' }}>
                                    {channelMixData.map(c => {
                                        if (c.salesSharePct <= 0) return null;
                                        const highlightedId = hoveredChannelId || (hoveredBarTooltip?.bar === 'sales' ? hoveredBarTooltip.activeChannelId : null);
                                        const isDimmed = highlightedId !== null && highlightedId !== c.id;
                                        return (
                                            <div
                                                key={c.id + '_sales_bar'}
                                                onMouseEnter={() => setHoveredBarTooltip({ bar: 'sales', activeChannelId: c.id })}
                                                style={{
                                                    width: `${c.salesSharePct}%`,
                                                    backgroundColor: c.color,
                                                    height: '100%',
                                                    opacity: isDimmed ? 0.35 : 1,
                                                    transition: 'width 0.3s ease, opacity 0.15s ease'
                                                }}
                                            />
                                        );
                                    })}
                                </div>

                                {hoveredBarTooltip?.bar === 'sales' && (
                                    <div
                                        role="tooltip"
                                        style={{
                                            position: 'absolute',
                                            bottom: 'calc(100% + 8px)',
                                            right: 0,
                                            zIndex: 40,
                                            pointerEvents: 'none',
                                            backgroundColor: '#0F172A',
                                            color: '#FFFFFF',
                                            borderRadius: '10px',
                                            padding: '0.75rem 0.9rem',
                                            width: '360px',
                                            maxWidth: '100%',
                                            boxSizing: 'border-box',
                                            boxShadow: '0 14px 30px rgba(15, 23, 42, 0.35)',
                                            border: '1px solid #334155',
                                        }}
                                    >
                                        <div style={{ fontSize: '0.68rem', fontWeight: '800', color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>
                                            Distribución Venta Bruta Total
                                        </div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                            {channelMixData.map(ch => {
                                                const isRowActive = hoveredBarTooltip.activeChannelId === ch.id;
                                                return (
                                                    <div
                                                        key={ch.id + '_sales_tip'}
                                                        style={{
                                                            display: 'grid',
                                                            gridTemplateColumns: '10px minmax(0, 1fr) auto auto',
                                                            alignItems: 'center',
                                                            gap: '8px',
                                                            padding: '4px 6px',
                                                            borderRadius: '6px',
                                                            backgroundColor: isRowActive ? 'rgba(255, 255, 255, 0.12)' : 'transparent',
                                                            fontSize: '0.74rem',
                                                        }}
                                                    >
                                                        <span style={{ width: '8px', height: '8px', borderRadius: '999px', backgroundColor: ch.color, display: 'inline-block' }} />
                                                        <span style={{ fontWeight: isRowActive ? '800' : '600', color: '#FFFFFF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                            {ch.name}
                                                        </span>
                                                        <span style={{ fontWeight: '800', color: '#E2E8F0', fontVariantNumeric: 'tabular-nums' }}>
                                                            {ch.salesSharePct}%
                                                        </span>
                                                        <span style={{ fontWeight: '800', color: '#A7F3D0', fontVariantNumeric: 'tabular-nums' }}>
                                                            {formatMoney(ch.totalSales)}
                                                        </span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    {/* Barra 2: Mix de Utilidad Bruta */}
                    <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '6px', fontSize: '0.78rem', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <DollarSign size={15} color="#059669" /> Mix de Utilidad Bruta Estimada (Costo Vigente):{' '}
                                {loading ? (
                                    <span className="shimmer" style={{ display: 'inline-block', width: '110px', height: '16px', borderRadius: '4px', backgroundColor: '#E2E8F0' }} />
                                ) : (
                                    <strong>{formatMoney(channelMixData.reduce((s, c) => s + c.grossProfit, 0))}</strong>
                                )}
                            </span>
                            <span style={{ fontSize: '0.72rem', color: THEME.colors.textSecondary }}>
                                {loading ? 'Calculando cobertura...' : `Sobre ${kpis.costCoveragePct}% costeado`}
                            </span>
                        </div>
                        {loading ? (
                            <div className="shimmer" style={{ width: '100%', height: '14px', backgroundColor: '#E2E8F0', borderRadius: '999px' }} />
                        ) : (
                            <div
                                tabIndex={0}
                                onMouseEnter={() => setHoveredBarTooltip(prev => ({ bar: 'profit', activeChannelId: prev?.bar === 'profit' ? prev.activeChannelId : null }))}
                                onMouseLeave={() => setHoveredBarTooltip(null)}
                                onFocus={() => setHoveredBarTooltip({ bar: 'profit', activeChannelId: null })}
                                onBlur={() => setHoveredBarTooltip(null)}
                                style={{ position: 'relative', outline: 'none' }}
                            >
                                <div style={{ width: '100%', height: '14px', backgroundColor: '#E2E8F0', borderRadius: '999px', overflow: 'hidden', display: 'flex', cursor: 'pointer' }}>
                                    {channelMixData.map(c => {
                                        if (c.profitSharePct <= 0) return null;
                                        const highlightedId = hoveredChannelId || (hoveredBarTooltip?.bar === 'profit' ? hoveredBarTooltip.activeChannelId : null);
                                        const isDimmed = highlightedId !== null && highlightedId !== c.id;
                                        return (
                                            <div
                                                key={c.id + '_profit_bar'}
                                                onMouseEnter={() => setHoveredBarTooltip({ bar: 'profit', activeChannelId: c.id })}
                                                style={{
                                                    width: `${c.profitSharePct}%`,
                                                    backgroundColor: c.color,
                                                    height: '100%',
                                                    opacity: isDimmed ? 0.35 : 1,
                                                    transition: 'width 0.3s ease, opacity 0.15s ease'
                                                }}
                                            />
                                        );
                                    })}
                                </div>

                                {hoveredBarTooltip?.bar === 'profit' && (
                                    <div
                                        role="tooltip"
                                        style={{
                                            position: 'absolute',
                                            bottom: 'calc(100% + 8px)',
                                            right: 0,
                                            zIndex: 40,
                                            pointerEvents: 'none',
                                            backgroundColor: '#0F172A',
                                            color: '#FFFFFF',
                                            borderRadius: '10px',
                                            padding: '0.75rem 0.9rem',
                                            width: '360px',
                                            maxWidth: '100%',
                                            boxSizing: 'border-box',
                                            boxShadow: '0 14px 30px rgba(15, 23, 42, 0.35)',
                                            border: '1px solid #334155',
                                        }}
                                    >
                                        <div style={{ fontSize: '0.68rem', fontWeight: '800', color: '#94A3B8', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '6px' }}>
                                            Distribución Utilidad Bruta Estimada
                                        </div>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                            {channelMixData.map(ch => {
                                                const isRowActive = hoveredBarTooltip.activeChannelId === ch.id;
                                                const isNonPositive = ch.grossProfit <= 0;
                                                return (
                                                    <div
                                                        key={ch.id + '_profit_tip'}
                                                        style={{
                                                            display: 'grid',
                                                            gridTemplateColumns: '10px minmax(0, 1fr) auto auto',
                                                            alignItems: 'center',
                                                            gap: '8px',
                                                            padding: '4px 6px',
                                                            borderRadius: '6px',
                                                            backgroundColor: isRowActive ? 'rgba(255, 255, 255, 0.12)' : 'transparent',
                                                            fontSize: '0.74rem',
                                                        }}
                                                    >
                                                        <span style={{ width: '8px', height: '8px', borderRadius: '999px', backgroundColor: ch.color, display: 'inline-block' }} />
                                                        <span style={{ fontWeight: isRowActive ? '800' : '600', color: '#FFFFFF', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                            {ch.name}
                                                        </span>
                                                        <span style={{ fontWeight: '800', color: isNonPositive ? '#FCA5A5' : '#E2E8F0', fontVariantNumeric: 'tabular-nums' }}>
                                                            {ch.profitSharePct}%
                                                        </span>
                                                        <span style={{ fontWeight: '800', color: isNonPositive ? '#FCA5A5' : '#A7F3D0', fontVariantNumeric: 'tabular-nums' }}>
                                                            {formatMoney(ch.grossProfit)}
                                                        </span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* Tarjetas Comparativas de los 3 Canales */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '1rem' }}>
                    {loading ? (
                        [0, 1, 2].map(idx => (
                            <div
                                key={`channel_skeleton_${idx}`}
                                style={{
                                    backgroundColor: 'white',
                                    borderRadius: '10px',
                                    border: '1px solid #E2E8F0',
                                    padding: '1.15rem',
                                    minHeight: '216px',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    justifyContent: 'space-between',
                                    gap: '1rem',
                                }}
                            >
                                <div>
                                    <div className="shimmer" style={{ width: '110px', height: '18px', borderRadius: '6px', backgroundColor: '#E2E8F0', marginBottom: '8px' }} />
                                    <div className="shimmer" style={{ width: '72%', height: '20px', borderRadius: '6px', backgroundColor: '#E2E8F0', marginBottom: '6px' }} />
                                    <div className="shimmer" style={{ width: '90%', height: '14px', borderRadius: '4px', backgroundColor: '#E2E8F0' }} />
                                </div>
                                <div className="shimmer" style={{ width: '100%', height: '72px', borderRadius: '8px', backgroundColor: '#E2E8F0' }} />
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <div className="shimmer" style={{ width: '42%', height: '14px', borderRadius: '4px', backgroundColor: '#E2E8F0' }} />
                                    <div className="shimmer" style={{ width: '28%', height: '20px', borderRadius: '6px', backgroundColor: '#E2E8F0' }} />
                                </div>
                            </div>
                        ))
                    ) : (
                        channelMixData.map(ch => {
                            const isCardHighlighted = hoveredChannelId === ch.id || hoveredBarTooltip?.activeChannelId === ch.id;
                            return (
                                <div
                                    key={ch.id}
                                    onMouseEnter={() => setHoveredChannelId(ch.id)}
                                    onMouseLeave={() => setHoveredChannelId(null)}
                                    style={{
                                        backgroundColor: 'white',
                                        borderRadius: '10px',
                                        border: `1px solid ${isCardHighlighted ? ch.color : ch.borderColor}`,
                                        padding: '1.15rem',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        justifyContent: 'space-between',
                                        boxShadow: isCardHighlighted ? `0 8px 20px -4px rgba(15, 23, 42, 0.12)` : '0 1px 3px rgba(0,0,0,0.03)',
                                        position: 'relative',
                                        overflow: 'hidden',
                                        transition: 'border-color 0.15s ease, box-shadow 0.15s ease'
                                    }}
                                >
                                    <div style={{ width: '4px', height: '100%', position: 'absolute', left: 0, top: 0, backgroundColor: ch.color }} />

                                    <div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: '8px' }}>
                                            <div>
                                                <span style={{
                                                    fontSize: '0.68rem',
                                                    fontWeight: '800',
                                                    backgroundColor: ch.bgColor,
                                                    color: ch.color,
                                                    padding: '2px 8px',
                                                    borderRadius: '6px',
                                                    textTransform: 'uppercase',
                                                    letterSpacing: '0.04em'
                                                }}>
                                                    {ch.tag}
                                                </span>
                                                <div style={{ fontWeight: '800', fontSize: '0.98rem', color: THEME.colors.textMain, marginTop: '4px' }}>
                                                    {ch.name}
                                                </div>
                                            </div>
                                            <span style={{ fontSize: '0.72rem', fontWeight: '700', color: THEME.colors.textSecondary, backgroundColor: '#F8FAFC', padding: '2px 6px', borderRadius: '4px', border: '1px solid #E2E8F0' }}>
                                                {ch.ordersCount} pedidos
                                            </span>
                                        </div>

                                        <p style={{ margin: '0 0 1rem 0', fontSize: '0.74rem', color: THEME.colors.textSecondary, lineHeight: 1.35 }}>
                                            {ch.description}
                                        </p>
                                    </div>

                                    {/* Métricas Duales: Venta vs Utilidad */}
                                    <div style={{
                                        backgroundColor: '#F8FAFC',
                                        borderRadius: '8px',
                                        padding: '0.75rem 0.85rem',
                                        display: 'grid',
                                        gridTemplateColumns: '1fr 1fr',
                                        gap: '0.75rem',
                                        border: '1px solid #F1F5F9'
                                    }}>
                                        {/* Columna Venta */}
                                        <div>
                                            <div style={{ fontSize: '0.68rem', fontWeight: '700', color: THEME.colors.textSecondary, textTransform: 'uppercase' }}>
                                                Venta Bruta
                                            </div>
                                            <div style={{ fontWeight: '800', fontSize: '0.92rem', color: THEME.colors.textMain, marginTop: '2px' }}>
                                                {formatMoney(ch.totalSales)}
                                            </div>
                                            <div style={{ fontSize: '0.72rem', fontWeight: '800', color: ch.color, marginTop: '2px' }}>
                                                {ch.salesSharePct}% del total
                                            </div>
                                        </div>

                                        {/* Columna Utilidad */}
                                        <div>
                                            <div style={{ fontSize: '0.68rem', fontWeight: '700', color: THEME.colors.textSecondary, textTransform: 'uppercase' }}>
                                                Utilidad Bruta
                                            </div>
                                            <div style={{ fontWeight: '800', fontSize: '0.92rem', color: ch.grossProfit >= 0 ? '#0D7A57' : '#DC2626', marginTop: '2px' }}>
                                                {formatMoney(ch.grossProfit)}
                                            </div>
                                            <div style={{ fontSize: '0.72rem', fontWeight: '800', color: ch.grossProfit >= 0 ? '#0D7A57' : '#DC2626', marginTop: '2px' }}>
                                                {ch.profitSharePct}% del margen
                                            </div>
                                        </div>
                                    </div>

                                    {/* Margen del Canal */}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '0.85rem', paddingTop: '0.65rem', borderTop: '1px solid #F1F5F9', fontSize: '0.75rem' }}>
                                        <span style={{ color: THEME.colors.textSecondary, fontWeight: '600' }}>
                                            Margen Estimado{ch.costCoveragePct < 99.5 ? ` (${ch.costCoveragePct}% costeado)` : ''}:
                                        </span>
                                        <span style={{
                                            fontWeight: '900',
                                            fontSize: '0.82rem',
                                            color: ch.marginPct >= 25 ? '#0D7A57' : (ch.marginPct >= 18 ? '#D97706' : '#DC2626'),
                                            backgroundColor: ch.marginPct >= 25 ? '#DCFCE7' : (ch.marginPct >= 18 ? '#FEF3C7' : '#FEE2E2'),
                                            padding: '2px 8px',
                                            borderRadius: '5px'
                                        }}>
                                            {ch.marginPct.toFixed(1)}% margen
                                        </span>
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            </div>

            {/* 2.5 TABLERO ANDON COMERCIAL (ADQUISICIÓN VS. CARTERA ACTIVA) & CENTRO DE ALERTAS ACTIVAS */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(520px, 1fr))', gap: '1.25rem', alignItems: 'stretch' }}>
                
                {/* CARD 1: TABLERO ANDON COMERCIAL EN 2 BLOQUES */}
                <div style={{ backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, padding: '1.4rem', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', gap: '1rem' }}>
                    {/* Header del Tablero Andon */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: '0.75rem' }}>
                        <div>
                            <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <Compass size={20} color={THEME.colors.primary} /> Tablero Andon Comercial
                            </h2>
                            <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                                Adquisición de clientes nuevos vs. salud y retención de cartera activa.
                            </p>
                        </div>
                        {(() => {
                            const pen = funnelData.activePortfolioPenetrationPct;
                            const badgeStyle = pen >= 60
                                ? { bg: '#ECFDF5', color: '#059669', border: '#A7F3D0' }
                                : pen >= 40
                                    ? { bg: '#FFFBEB', color: '#B45309', border: '#FDE68A' }
                                    : { bg: '#FEF2F2', color: '#DC2626', border: '#FECACA' };
                            return (
                                <span style={{ fontSize: '0.72rem', fontWeight: '800', backgroundColor: badgeStyle.bg, color: badgeStyle.color, padding: '4px 10px', borderRadius: '12px', border: `1px solid ${badgeStyle.border}`, display: 'inline-flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>
                                    <ShieldCheck size={13} /> Cartera Activa: {loading ? <AntigravityDotsSpinner size="xs" color="primary" label="Calculando activación" /> : `${pen}%`}
                                </span>
                            );
                        })()}
                    </div>

                    {/* BLOQUE 1: ADQUISICIÓN DE CLIENTES NUEVOS */}
                    {(() => {
                        const isStopped = !loading && funnelData.leadsCount === 0;
                        const hasLeadsNoQuote = !loading && funnelData.leadsCount > 0 && funnelData.leadQuotesCount === 0;
                        const statusCfg = isStopped
                            ? { topBorder: '#DC2626', bg: '#FEF2F2', badgeBg: '#FEE2E2', badgeColor: '#B91C1C', badgeBorder: '#FECACA', label: 'Prospección detenida', Icon: AlertTriangle }
                            : hasLeadsNoQuote
                                ? { topBorder: '#D97706', bg: '#FFFBEB', badgeBg: '#FEF3C7', badgeColor: '#B45309', badgeBorder: '#FDE68A', label: 'Leads sin cotizar', Icon: Clock }
                                : { topBorder: '#059669', bg: '#F8FAFC', badgeBg: '#DCFCE7', badgeColor: '#15803D', badgeBorder: '#BBF7D0', label: 'Pipeline activo', Icon: CheckCircle2 };
                        const StatusIcon = statusCfg.Icon;

                        return (
                            <div style={{ backgroundColor: statusCfg.bg, borderRadius: '12px', borderTop: `3px solid ${statusCfg.topBorder}`, borderRight: '1px solid #E2E8F0', borderBottom: '1px solid #E2E8F0', borderLeft: '1px solid #E2E8F0', padding: '0.85rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                                    <span style={{ fontSize: '0.73rem', fontWeight: '800', color: THEME.colors.textMain, textTransform: 'uppercase', letterSpacing: '0.04em', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                        <Users size={14} color={statusCfg.topBorder} /> Bloque 1 · Adquisición (Clientes Nuevos)
                                    </span>
                                    <span style={{ fontSize: '0.69rem', fontWeight: '800', backgroundColor: statusCfg.badgeBg, color: statusCfg.badgeColor, border: `1px solid ${statusCfg.badgeBorder}`, padding: '2px 8px', borderRadius: '999px', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                        <StatusIcon size={12} /> {loading ? 'Verificando...' : statusCfg.label}
                                    </span>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr auto 1fr', alignItems: 'center', gap: '6px' }}>
                                    {/* Paso 1: Leads */}
                                    <div
                                        onClick={() => onNavigateToTab ? onNavigateToTab('clients', 'leads') : (window.location.href = '/admin/commercial?tab=clients&clientTab=leads')}
                                        title="Abrir Prospectos (Leads) en CRM"
                                        style={{ backgroundColor: 'white', borderRadius: '8px', border: '1px solid #E2E8F0', padding: '0.55rem 0.65rem', cursor: 'pointer' }}
                                    >
                                        <div style={{ fontSize: '0.68rem', fontWeight: '700', color: THEME.colors.textSecondary }}>1. Leads</div>
                                        <div style={{ fontSize: '1.15rem', fontWeight: '900', color: isStopped ? '#DC2626' : '#1E40AF', lineHeight: 1.2, marginTop: '2px' }}>
                                            {loading ? <AntigravityDotsSpinner size="xs" color="primary" label="Cargando leads" /> : funnelData.leadsCount}
                                        </div>
                                        <div style={{ fontSize: '0.63rem', color: THEME.colors.textSecondary, marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                            {funnelData.leadsNewCount} nuevos · {funnelData.leadsContactedCount} cont.
                                        </div>
                                    </div>

                                    <ChevronRight size={15} color="#94A3B8" />

                                    {/* Paso 2: Cotizaciones a Leads */}
                                    <div
                                        onClick={() => onNavigateToTab ? onNavigateToTab('operations', 'quotes') : (window.location.href = '/admin/commercial?tab=operations&subtab=quotes')}
                                        title="Ver Cotizaciones en Operaciones"
                                        style={{ backgroundColor: 'white', borderRadius: '8px', border: '1px solid #E2E8F0', padding: '0.55rem 0.65rem', cursor: 'pointer' }}
                                    >
                                        <div style={{ fontSize: '0.68rem', fontWeight: '700', color: THEME.colors.textSecondary }}>2. Cotiz. a Leads</div>
                                        <div style={{ fontSize: '1.15rem', fontWeight: '900', color: '#6B21A8', lineHeight: 1.2, marginTop: '2px' }}>
                                            {loading ? <AntigravityDotsSpinner size="xs" color="primary" label="Cargando cotizaciones a leads" /> : funnelData.leadQuotesCount}
                                        </div>
                                        <div style={{ fontSize: '0.63rem', color: THEME.colors.textSecondary, marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                            {funnelData.leadToQuotePct === null ? 'Sin base de leads' : `${funnelData.leadToQuotePct}% de leads`}
                                        </div>
                                    </div>

                                    <ChevronRight size={15} color="#94A3B8" />

                                    {/* Paso 3: Nuevos Convertidos */}
                                    <div
                                        onClick={() => onNavigateToTab ? onNavigateToTab('clients', 'leads') : (window.location.href = '/admin/commercial?tab=clients&clientTab=leads')}
                                        title="Ver Leads Convertidos en CRM"
                                        style={{ backgroundColor: 'white', borderRadius: '8px', border: '1px solid #E2E8F0', padding: '0.55rem 0.65rem', cursor: 'pointer' }}
                                    >
                                        <div style={{ fontSize: '0.68rem', fontWeight: '700', color: THEME.colors.textSecondary }}>3. Convertidos</div>
                                        <div style={{ fontSize: '1.15rem', fontWeight: '900', color: funnelData.leadsConvertedCount > 0 ? '#15803D' : '#64748B', lineHeight: 1.2, marginTop: '2px' }}>
                                            {loading ? <AntigravityDotsSpinner size="xs" color="primary" label="Cargando convertidos" /> : funnelData.leadsConvertedCount}
                                        </div>
                                        <div style={{ fontSize: '0.63rem', color: THEME.colors.textSecondary, marginTop: '2px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                            {funnelData.leadsRejectedCount} descartados
                                        </div>
                                    </div>
                                </div>
                            </div>
                        );
                    })()}

                    {/* BLOQUE 2: SALUD DE CARTERA ACTIVA (RETENCIÓN & RENOVACIÓN) */}
                    {(() => {
                        const totalPort = funnelData.totalActivePortfolioCount;
                        const recPct = totalPort > 0 ? Math.round((funnelData.recurringPortfolioCount / totalPort) * 100) : 0;
                        const onePct = totalPort > 0 ? Math.round((funnelData.oneTimePortfolioCount / totalPort) * 100) : 0;
                        const dorPct = totalPort > 0 ? Math.max(0, 100 - recPct - onePct) : 0;

                        return (
                            <div style={{ backgroundColor: '#F8FAFC', borderRadius: '12px', borderTop: '3px solid #15803D', borderRight: '1px solid #E2E8F0', borderBottom: '1px solid #E2E8F0', borderLeft: '1px solid #E2E8F0', padding: '0.9rem 1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.5rem' }}>
                                    <div>
                                        <div style={{ fontSize: '0.73rem', fontWeight: '800', color: THEME.colors.textMain, textTransform: 'uppercase', letterSpacing: '0.04em', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                            <CheckCircle2 size={14} color="#15803D" /> Bloque 2 · Salud de Cartera Activa ({loading ? '...' : totalPort} clientes)
                                        </div>
                                        <div style={{ fontSize: '0.67rem', color: THEME.colors.textSecondary, marginTop: '2px' }}>
                                            {loading ? 'Analizando compras del período...' : `${funnelData.b2bBuyersCount} B2B · ${funnelData.b2cBuyersCount} Hogar comprando · ${formatCompactMoney(funnelData.buyersAmount)} facturados`}
                                        </div>
                                    </div>
                                    <span style={{ fontSize: '0.69rem', fontWeight: '800', color: '#15803D', backgroundColor: '#DCFCE7', padding: '2px 8px', borderRadius: '999px', border: '1px solid #BBF7D0' }}>
                                        {loading ? '...' : `${funnelData.activeBuyersCount} compradores`}
                                    </span>
                                </div>

                                {/* Barra Horizontal Apilada Proporcional (100% Cartera Activa) */}
                                <div style={{ height: '10px', width: '100%', backgroundColor: '#E2E8F0', borderRadius: '999px', overflow: 'hidden', display: 'flex' }} title={`Recurrentes: ${recPct}% · Compra única: ${onePct}% · Sin pedido: ${dorPct}%`}>
                                    {recPct > 0 && <div style={{ width: `${recPct}%`, backgroundColor: '#15803D', height: '100%' }} />}
                                    {onePct > 0 && <div style={{ width: `${onePct}%`, backgroundColor: '#F59E0B', height: '100%' }} />}
                                    {dorPct > 0 && <div style={{ width: `${dorPct}%`, backgroundColor: '#EF4444', height: '100%' }} />}
                                </div>

                                {/* 3 Celdas Métricas de Retención */}
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '8px' }}>
                                    <div
                                        onClick={() => onNavigateToTab ? onNavigateToTab('clients', 'b2b') : (window.location.href = '/admin/commercial?tab=clients&clientTab=b2b')}
                                        title="Ver clientes recurrentes en CRM"
                                        style={{ backgroundColor: 'white', borderRadius: '8px', border: '1px solid #BBF7D0', borderLeft: '3px solid #15803D', padding: '0.55rem 0.65rem', cursor: 'pointer' }}
                                    >
                                        <div style={{ fontSize: '0.67rem', fontWeight: '700', color: '#166534' }}>Recurrentes (&ge;2)</div>
                                        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginTop: '2px' }}>
                                            <span style={{ fontSize: '1.1rem', fontWeight: '900', color: '#15803D' }}>
                                                {loading ? <AntigravityDotsSpinner size="xs" color="primary" label="Cargando recurrentes" /> : funnelData.recurringPortfolioCount}
                                            </span>
                                            <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#15803D' }}>{recPct}%</span>
                                        </div>
                                    </div>

                                    <div
                                        onClick={() => onNavigateToTab ? onNavigateToTab('clients', 'b2b') : (window.location.href = '/admin/commercial?tab=clients&clientTab=b2b')}
                                        title="Ver clientes de compra única en CRM"
                                        style={{ backgroundColor: 'white', borderRadius: '8px', border: '1px solid #FDE68A', borderLeft: '3px solid #D97706', padding: '0.55rem 0.65rem', cursor: 'pointer' }}
                                    >
                                        <div style={{ fontSize: '0.67rem', fontWeight: '700', color: '#92400E' }}>Compra Única (1)</div>
                                        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginTop: '2px' }}>
                                            <span style={{ fontSize: '1.1rem', fontWeight: '900', color: '#B45309' }}>
                                                {loading ? <AntigravityDotsSpinner size="xs" color="amber" label="Cargando compra única" /> : funnelData.oneTimePortfolioCount}
                                            </span>
                                            <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#B45309' }}>{onePct}%</span>
                                        </div>
                                    </div>

                                    <div
                                        onClick={() => onNavigateToTab ? onNavigateToTab('clients', 'b2b') : (window.location.href = '/admin/commercial?tab=clients&clientTab=b2b')}
                                        title="Cartera activa sin pedido en el período"
                                        style={{ backgroundColor: funnelData.dormantPortfolioCount > 0 ? '#FEF2F2' : 'white', borderRadius: '8px', border: '1px solid #FECACA', borderLeft: '3px solid #DC2626', padding: '0.55rem 0.65rem', cursor: 'pointer' }}
                                    >
                                        <div style={{ fontSize: '0.67rem', fontWeight: '700', color: '#991B1B' }}>Dormidos (0 ped.)</div>
                                        <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginTop: '2px' }}>
                                            <span style={{ fontSize: '1.1rem', fontWeight: '900', color: '#DC2626' }}>
                                                {loading ? <AntigravityDotsSpinner size="xs" color="primary" label="Cargando dormidos" /> : funnelData.dormantPortfolioCount}
                                            </span>
                                            <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#DC2626' }}>{dorPct}%</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Franja Andon de Acuerdos & Negociaciones */}
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', paddingTop: '0.55rem', borderTop: '1px solid #E2E8F0' }}>
                                    <div
                                        onClick={() => onNavigateToTab ? onNavigateToTab('clients', 'agreements') : (window.location.href = '/admin/commercial?tab=clients&clientTab=agreements')}
                                        title="Gestionar Acuerdos Comerciales y Vencimientos"
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', backgroundColor: 'white', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '5px 9px', cursor: 'pointer', fontSize: '0.7rem' }}
                                    >
                                        <Award size={13} color="#B45309" />
                                        <span style={{ fontWeight: '800', color: THEME.colors.textMain }}>
                                            {loading ? '...' : `${funnelData.activeAgreementsCount} acuerdos vigentes`}
                                        </span>
                                        <span style={{ color: THEME.colors.textSecondary }}>· {funnelData.specialModelsCount} modelos</span>
                                        {funnelData.expiredAgreementsCount > 0 ? (
                                            <span style={{ backgroundColor: '#FEE2E2', color: '#B91C1C', fontWeight: '800', padding: '1px 6px', borderRadius: '999px', fontSize: '0.65rem', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                <ShieldAlert size={11} /> {funnelData.expiredAgreementsCount} vencidos
                                            </span>
                                        ) : (
                                            <span style={{ backgroundColor: '#DCFCE7', color: '#15803D', fontWeight: '800', padding: '1px 6px', borderRadius: '999px', fontSize: '0.65rem' }}>
                                                Al día
                                            </span>
                                        )}
                                    </div>

                                    <div
                                        onClick={() => onNavigateToTab ? onNavigateToTab('operations', 'quotes') : (window.location.href = '/admin/commercial?tab=operations&subtab=quotes')}
                                        title="Ver Cotizaciones en Negociación"
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', backgroundColor: '#FAF5FF', border: '1px solid #E9D5FF', borderRadius: '8px', padding: '5px 9px', cursor: 'pointer', fontSize: '0.7rem', fontWeight: '800', color: '#6B21A8' }}
                                    >
                                        <FileText size={13} color="#7E22CE" />
                                        {loading ? '...' : `${funnelData.quotesOpenNegotiatingCount} cotiz. en negociación`}
                                        <ChevronRight size={12} />
                                    </div>
                                </div>
                            </div>
                        );
                    })()}
                </div>

                {/* CARD 2: CENTRO DE ALERTAS & VENCIMIENTOS EN TIEMPO REAL */}
                <div style={{ backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, padding: '1.4rem', display: 'flex', flexDirection: 'column', height: '100%' }}>
                    <div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem', marginBottom: '0.85rem' }}>
                            <div>
                                <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <AlertCircle size={20} color="#DC2626" /> Alertas & Vencimientos Comerciales
                                </h2>
                                <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                                    Control preventivo de costos, acuerdos por vencer y riesgo de fuga.
                                </p>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                {criticalAlertsCount > 0 && (
                                    <span style={{ fontSize: '0.7rem', fontWeight: '800', backgroundColor: '#FEE2E2', color: '#B91C1C', padding: '3px 8px', borderRadius: '12px', border: '1px solid #FCA5A5' }}>
                                        {criticalAlertsCount} Críticas
                                    </span>
                                )}
                                <span style={{ fontSize: '0.7rem', fontWeight: '700', backgroundColor: '#F1F5F9', color: '#475569', padding: '3px 8px', borderRadius: '12px' }}>
                                    {alertsList.length} Totales
                                </span>
                            </div>
                        </div>

                        {/* Filter pills */}
                        <div style={{ display: 'flex', gap: '6px', marginBottom: '0.85rem', flexWrap: 'wrap' }}>
                            {(
                                [
                                    { id: 'all', label: `Todas (${alertsList.length})` },
                                    { id: 'critical', label: `Críticas (${criticalAlertsCount})` },
                                    { id: 'costs', label: `Catálogo Total SLA (${costAlertStats.expiredCount})` },
                                    { id: 'quotes', label: 'Cotizaciones / Acuerdos' },
                                    { id: 'leads', label: 'Riesgo de Fuga' }
                                ] as const
                            ).map(f => {
                                const isSelected = alertFilter === f.id;
                                return (
                                    <button
                                        key={f.id}
                                        onClick={() => setAlertFilter(f.id)}
                                        style={{
                                            padding: '0.25rem 0.65rem',
                                            fontSize: '0.72rem',
                                            fontWeight: isSelected ? '800' : '600',
                                            color: isSelected ? 'white' : THEME.colors.textSecondary,
                                            backgroundColor: isSelected ? THEME.colors.primary : '#F8FAFC',
                                            border: `1px solid ${isSelected ? THEME.colors.primary : '#E2E8F0'}`,
                                            borderRadius: '6px',
                                            cursor: 'pointer'
                                        }}
                                    >
                                        {f.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Alerts List */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', flex: 1, maxHeight: '420px', overflowY: 'auto', paddingRight: '4px', scrollbarWidth: 'thin', scrollbarColor: '#CBD5E1 transparent' }}>
                        {filteredAlerts.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '3rem 1rem', color: THEME.colors.textSecondary, fontSize: '0.82rem' }}>
                                <CheckCircle2 size={32} color="#10B981" style={{ margin: '0 auto 8px auto', display: 'block' }} />
                                No hay alertas comerciales pendientes en este criterio.
                            </div>
                        ) : (
                            filteredAlerts.map(alert => {
                                const isCrit = alert.severity === 'critical';
                                const isWarn = alert.severity === 'warning';
                                return (
                                    <div
                                        key={alert.id}
                                        style={{
                                            padding: '0.7rem 0.85rem',
                                            borderRadius: '8px',
                                            backgroundColor: isCrit ? '#FEF2F2' : isWarn ? '#FFFBEB' : '#F8FAFC',
                                            borderTop: `1px solid ${isCrit ? '#FECACA' : isWarn ? '#FDE68A' : '#E2E8F0'}`,
                                            borderRight: `1px solid ${isCrit ? '#FECACA' : isWarn ? '#FDE68A' : '#E2E8F0'}`,
                                            borderBottom: `1px solid ${isCrit ? '#FECACA' : isWarn ? '#FDE68A' : '#E2E8F0'}`,
                                            borderLeft: `4px solid ${isCrit ? '#EF4444' : isWarn ? '#F59E0B' : '#3B82F6'}`,
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: '5px'
                                        }}
                                    >
                                        {/* Tier 1: Alert badge, amount, and date/clock */}
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <span style={{ fontWeight: '800', fontSize: '0.78rem', color: isCrit ? '#991B1B' : isWarn ? '#92400E' : THEME.colors.textMain }}>
                                                    {alert.title}
                                                </span>
                                                {alert.amount && alert.amount > 0 && (
                                                    <span title={formatMoney(alert.amount)} style={{ fontSize: '0.7rem', fontWeight: '800', color: THEME.colors.primary, backgroundColor: '#FFFFFF', padding: '1px 6px', borderRadius: '4px', border: '1px solid #E2E8F0' }}>
                                                        {formatCompactMoney(alert.amount)}
                                                    </span>
                                                )}
                                            </div>
                                            <div style={{ fontSize: '0.68rem', color: isCrit ? '#B91C1C' : isWarn ? '#B45309' : '#64748B', display: 'flex', alignItems: 'center', gap: '4px', whiteSpace: 'nowrap' }}>
                                                <Clock size={11} /> {alert.dateInfo}
                                            </div>
                                        </div>

                                        {/* Tier 2: Entity name and action button */}
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                            <div style={{ fontSize: '0.8rem', fontWeight: '700', color: THEME.colors.textMain, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', flex: 1 }}>
                                                {alert.subtitle}
                                            </div>
                                            {alert.type === 'pre_cut_price_discrepancy' && alert.orderId ? (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const targetOrder = preCutPendingOrders.find((po) => po.id === alert.orderId);
                                                        if (targetOrder) {
                                                            setSelectedPreCutOrder(targetOrder);
                                                            setPreCutJustification('');
                                                            setPreCutModalFeedback(null);
                                                        }
                                                    }}
                                                    style={{
                                                        border: 'none',
                                                        cursor: 'pointer',
                                                        fontSize: '0.7rem',
                                                        fontWeight: '800',
                                                        padding: '0.28rem 0.65rem',
                                                        borderRadius: '6px',
                                                        backgroundColor: '#DC2626',
                                                        color: 'white',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        whiteSpace: 'nowrap',
                                                        flexShrink: 0
                                                    }}
                                                >
                                                    {alert.linkText} <ChevronRight size={11} />
                                                </button>
                                            ) : alert.linkUrl.includes('subtab=cost-matrix') ? (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        if (onNavigateToCostMatrix) {
                                                            onNavigateToCostMatrix();
                                                        } else {
                                                            window.location.href = alert.linkUrl;
                                                        }
                                                    }}
                                                    style={{
                                                        border: 'none',
                                                        cursor: 'pointer',
                                                        fontSize: '0.7rem',
                                                        fontWeight: '800',
                                                        padding: '0.28rem 0.65rem',
                                                        borderRadius: '6px',
                                                        backgroundColor: isCrit ? '#DC2626' : THEME.colors.primary,
                                                        color: 'white',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        whiteSpace: 'nowrap',
                                                        flexShrink: 0
                                                    }}
                                                >
                                                    {alert.linkText} <ChevronRight size={11} />
                                                </button>
                                            ) : alert.linkUrl.includes('tab=clients') && onNavigateToTab ? (
                                                <button
                                                    type="button"
                                                    onClick={() => onNavigateToTab('clients')}
                                                    style={{
                                                        border: 'none',
                                                        cursor: 'pointer',
                                                        fontSize: '0.7rem',
                                                        fontWeight: '800',
                                                        padding: '0.28rem 0.65rem',
                                                        borderRadius: '6px',
                                                        backgroundColor: isCrit ? '#DC2626' : THEME.colors.primary,
                                                        color: 'white',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        whiteSpace: 'nowrap',
                                                        flexShrink: 0
                                                    }}
                                                >
                                                    {alert.linkText} <ChevronRight size={11} />
                                                </button>
                                            ) : (
                                                <Link
                                                    href={alert.linkUrl}
                                                    style={{
                                                        textDecoration: 'none',
                                                        fontSize: '0.7rem',
                                                        fontWeight: '800',
                                                        padding: '0.28rem 0.65rem',
                                                        borderRadius: '6px',
                                                        backgroundColor: isCrit ? '#DC2626' : THEME.colors.primary,
                                                        color: 'white',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        whiteSpace: 'nowrap',
                                                        flexShrink: 0
                                                    }}
                                                >
                                                    {alert.linkText} <ChevronRight size={11} />
                                                </Link>
                                            )}
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>

            </div>

            {/* 3. CONSUMPTION BY CLIENT & CHURN PREVENTION (INDICADORES 1 & 2 DE IMAGEN 2) */}
            <div style={{ backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, padding: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
                    <div>
                        <h2 style={{ margin: 0, fontSize: '1.2rem', fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <Users size={20} color={THEME.colors.primary} /> Consumo por Cliente & Detección de Fugas (Churn)
                        </h2>
                        <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.8rem', color: THEME.colors.textSecondary }}>
                            Seguimiento de volumen físico (Kg) y variación porcentual (Δ%) contra el periodo histórico equivalente.
                        </p>
                    </div>

                    {/* Filters & Sorting */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', flexWrap: 'wrap' }}>
                        {/* Search */}
                        <div style={{ position: 'relative', width: '240px' }}>
                            <Search size={14} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                            <input
                                type="text"
                                placeholder="Buscar cliente o NIT..."
                                value={searchClient}
                                onChange={e => setSearchClient(e.target.value)}
                                style={{
                                    width: '100%',
                                    padding: '0.4rem 0.75rem 0.4rem 2.2rem',
                                    borderRadius: '8px',
                                    border: `1px solid ${THEME.colors.border}`,
                                    fontSize: '0.8rem',
                                    outline: 'none'
                                }}
                            />
                        </div>

                        {/* Sort Selector */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px', backgroundColor: '#F8FAFC', padding: '3px', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                            {(
                                [
                                    { id: 'amount', label: 'Mayor Facturación' },
                                    { id: 'volume', label: useCompactUnits ? 'Mayor Ton' : 'Mayor Kg' },
                                    { id: 'growth', label: 'Creciendo (↑)' },
                                    { id: 'risk', label: 'En Riesgo (↓)' }
                                ] as const
                            ).map(s => {
                                const isSelected = clientSort === s.id;
                                return (
                                    <button
                                        key={s.id}
                                        onClick={() => setClientSort(s.id)}
                                        style={{
                                            padding: '0.3rem 0.65rem',
                                            fontSize: '0.72rem',
                                            fontWeight: isSelected ? '800' : '600',
                                            color: isSelected ? THEME.colors.primary : THEME.colors.textSecondary,
                                            backgroundColor: isSelected ? 'white' : 'transparent',
                                            border: 'none',
                                            borderRadius: '6px',
                                            cursor: 'pointer',
                                            boxShadow: isSelected ? '0 1px 3px rgba(0,0,0,0.05)' : 'none'
                                        }}
                                    >
                                        {s.label}
                                    </button>
                                );
                            })}
                        </div>

                        {/* Toggle Units: Compact (M / Ton) vs Detailed ($ / Kg) */}
                        <button
                            type="button"
                            onClick={() => setUseCompactUnits(prev => !prev)}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '0.3rem 0.7rem',
                                borderRadius: '8px',
                                border: useCompactUnits ? `1.5px solid ${THEME.colors.primary}` : '1px solid #CBD5E1',
                                backgroundColor: useCompactUnits ? '#ECFDF5' : '#FFFFFF',
                                color: useCompactUnits ? '#065F46' : '#64748B',
                                fontSize: '0.72rem',
                                fontWeight: '800',
                                cursor: 'pointer',
                                boxShadow: useCompactUnits ? '0 1px 3px rgba(16, 185, 129, 0.15)' : 'none',
                                transition: 'all 0.15s'
                            }}
                            title="Alternar entre cifras limpias (Millones / Toneladas) y cifras completas ($ / Kg)"
                        >
                            <Sparkles size={12} color={useCompactUnits ? '#059669' : '#94A3B8'} />
                            <span>{useCompactUnits ? 'Cifras en M / Ton' : 'Cifras en $ / Kg'}</span>
                        </button>
                    </div>
                </div>

                {/* Table */}
                <div style={{ overflowX: 'auto', maxHeight: '420px', overflowY: 'auto', border: `1px solid ${THEME.colors.border}`, borderRadius: '8px' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left', fontSize: '0.82rem' }}>
                        <thead style={{ position: 'sticky', top: 0, backgroundColor: '#F8FAFC', zIndex: 2, borderBottom: `1px solid ${THEME.colors.border}` }}>
                            <tr>
                                <th style={{ ...THEME.typography.tableHeader, padding: '0.75rem 1rem' }}>Cliente / Razón Social</th>
                                <th style={{ ...THEME.typography.tableHeader, padding: '0.75rem 1rem' }}>Canal</th>
                                <th style={{ ...THEME.typography.tableHeader, padding: '0.75rem 1rem', textAlign: 'right' }}>
                                    {useCompactUnits ? 'Volumen (Ton)' : 'Volumen (Kg)'}
                                </th>
                                <th style={{ ...THEME.typography.tableHeader, padding: '0.75rem 1rem', textAlign: 'right' }}>
                                    {useCompactUnits ? 'Facturado (M/K)' : 'Facturado ($)'}
                                </th>
                                <th style={{ ...THEME.typography.tableHeader, padding: '0.75rem 1rem', textAlign: 'right' }}>
                                    {useCompactUnits ? 'Histórico (M/K)' : 'Histórico ($)'}
                                </th>
                                <th style={{ ...THEME.typography.tableHeader, padding: '0.75rem 1rem', textAlign: 'center' }}>Variación (Δ%)</th>
                                <th style={{ ...THEME.typography.tableHeader, padding: '0.75rem 1rem', textAlign: 'right' }}>Pedidos</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredClients.length === 0 ? (
                                <tr>
                                    <td colSpan={7} style={{ textAlign: 'center', padding: '3rem', color: THEME.colors.textSecondary }}>
                                        No se encontraron registros de consumo para el periodo seleccionado.
                                    </td>
                                </tr>
                            ) : (
                                filteredClients.map((c, idx) => {
                                    const isRisk = c.growthPct < -15;
                                    const isGrowing = c.growthPct > 5;
                                    return (
                                        <tr key={c.id || idx} style={{ borderBottom: '1px solid #F1F5F9', backgroundColor: idx % 2 === 0 ? 'white' : '#FAFAFA' }}>
                                            <td style={{ padding: '0.75rem 1rem' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                    <span style={{ fontWeight: '800', color: THEME.colors.textMain }}>{c.name}</span>
                                                    <SpecialClientBadge state={c.specialAttention} />
                                                </div>
                                                {c.nit && <div style={{ fontSize: '0.72rem', color: THEME.colors.textSecondary }}>NIT: {c.nit}</div>}
                                            </td>
                                            <td style={{ padding: '0.75rem 1rem' }}>
                                                <span style={{
                                                    fontSize: '0.7rem',
                                                    fontWeight: '700',
                                                    padding: '2px 8px',
                                                    borderRadius: '12px',
                                                    backgroundColor: c.type === 'Institucional' ? '#EFF6FF' : '#F3F4F6',
                                                    color: c.type === 'Institucional' ? '#1D4ED8' : '#475569',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px'
                                                }}>
                                                    {c.type === 'Institucional' ? <Building2 size={11} /> : <Home size={11} />}
                                                    {c.type}
                                                </span>
                                            </td>
                                            <td 
                                                style={{ padding: '0.75rem 1rem', textAlign: 'right', fontWeight: '700', color: THEME.colors.textMain }}
                                                title={`${formatNumber(c.currentVolume, 1)} Kg exactos`}
                                            >
                                                {useCompactUnits ? formatVolumeTon(c.currentVolume) : `${formatNumber(c.currentVolume, 1)} Kg`}
                                            </td>
                                            <td 
                                                style={{ padding: '0.75rem 1rem', textAlign: 'right', fontWeight: '800', color: THEME.colors.primary }}
                                                title={`${formatMoney(c.currentAmount)} COP exactos`}
                                            >
                                                {useCompactUnits ? formatCompactMoney(c.currentAmount) : formatMoney(c.currentAmount)}
                                            </td>
                                            <td 
                                                style={{ padding: '0.75rem 1rem', textAlign: 'right', color: '#64748B' }}
                                                title={`${formatMoney(c.prevAmount)} COP exactos`}
                                            >
                                                {useCompactUnits ? (c.prevAmount > 0 ? formatCompactMoney(c.prevAmount) : '$0') : formatMoney(c.prevAmount)}
                                            </td>
                                            <td style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>
                                                <span style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '3px',
                                                    padding: '3px 8px',
                                                    borderRadius: '12px',
                                                    fontSize: '0.72rem',
                                                    fontWeight: '800',
                                                    backgroundColor: isRisk ? '#FEE2E2' : isGrowing ? '#DCFCE7' : '#F1F5F9',
                                                    color: isRisk ? '#B91C1C' : isGrowing ? '#15803D' : '#475569'
                                                }}>
                                                    {isRisk ? <ArrowDownRight size={12} /> : isGrowing ? <ArrowUpRight size={12} /> : <Minus size={12} />}
                                                    {c.growthPct > 0 ? `+${c.growthPct}%` : `${c.growthPct}%`}
                                                </span>
                                            </td>
                                            <td style={{ padding: '0.75rem 1rem', textAlign: 'right', fontWeight: '600' }}>
                                                {c.orderCount}
                                            </td>
                                        </tr>
                                    );
                                })
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* 3.5 DISTRIBUCIÓN GEOGRÁFICA & DENSIDAD DE PEDIDOS (MAPA LOGÍSTICO INTERACTIVO) */}
            <div style={{ backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, padding: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
                    <div>
                        <h2 style={{ margin: 0, fontSize: '1.2rem', fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <MapPin size={20} color={THEME.colors.primary} /> Distribución de Clientes por Zona Geográfica & Cobertura Logística
                        </h2>
                        <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.8rem', color: THEME.colors.textSecondary }}>
                            Desglose de facturación, volumen (Kg) y concentración de clientes por localidad en Bogotá D.C. y municipios de Cundinamarca.
                        </p>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        {/* Selector de modo de vista: Mapa vs Cuadrícula */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '3px', backgroundColor: '#F1F5F9', padding: '3px', borderRadius: '8px' }}>
                            <button
                                onClick={() => setGeoViewMode('map')}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '0.3rem 0.75rem',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: geoViewMode === 'map' ? 'white' : 'transparent',
                                    color: geoViewMode === 'map' ? THEME.colors.primary : THEME.colors.textSecondary,
                                    fontSize: '0.74rem',
                                    fontWeight: geoViewMode === 'map' ? '800' : '600',
                                    cursor: 'pointer',
                                    boxShadow: geoViewMode === 'map' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                                    transition: 'all 0.15s ease'
                                }}
                            >
                                <Globe size={13} /> Vista Mapa Logístico
                            </button>
                            <button
                                onClick={() => setGeoViewMode('grid')}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    padding: '0.3rem 0.75rem',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: geoViewMode === 'grid' ? 'white' : 'transparent',
                                    color: geoViewMode === 'grid' ? THEME.colors.primary : THEME.colors.textSecondary,
                                    fontSize: '0.74rem',
                                    fontWeight: geoViewMode === 'grid' ? '800' : '600',
                                    cursor: 'pointer',
                                    boxShadow: geoViewMode === 'grid' ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                                    transition: 'all 0.15s ease'
                                }}
                            >
                                <LayoutGrid size={13} /> Vista Cuadrícula
                            </button>
                        </div>

                        <span style={{ fontSize: '0.75rem', fontWeight: '700', backgroundColor: '#F1F5F9', color: '#475569', padding: '4px 10px', borderRadius: '12px' }}>
                            {geoZones.length} Localidades Monitoreadas
                        </span>
                        <span style={{ fontSize: '0.75rem', fontWeight: '700', backgroundColor: '#EFF6FF', color: '#1E40AF', padding: '4px 10px', borderRadius: '12px', border: '1px solid #BFDBFE', display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                            <MapPin size={13} color="#1E40AF" /> {clientPins.length} Clientes Georreferenciados (GPS)
                        </span>
                        {geoZones[0] && (
                            <span style={{ fontSize: '0.75rem', fontWeight: '800', backgroundColor: '#DCFCE7', color: '#15803D', padding: '4px 10px', borderRadius: '12px' }}>
                                Zona Líder: {geoZones[0].zone} ({geoZones[0].orderSharePct}%)
                            </span>
                        )}
                    </div>
                </div>

                {geoViewMode === 'map' ? (
                    /* ── SPLIT VIEW: MAPA LOGÍSTICO + RANKING LATERAL ── */
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(460px, 1fr))', gap: '1.25rem', alignItems: 'stretch' }}>
                        
                        {/* COLUMNA 1: GOOGLE MAPS INTERACTIVO */}
                        <div style={{ position: 'relative', height: '440px', borderRadius: '12px', overflow: 'hidden', border: `1px solid ${THEME.colors.border}`, boxShadow: '0 2px 8px rgba(0,0,0,0.06)' }}>
                            <GoogleMap
                                defaultCenter={{ lat: 4.655, lng: -74.090 }}
                                defaultZoom={11.5}
                                disableDefaultUI={true}
                                zoomControl={true}
                                style={{ width: '100%', height: '100%' }}
                            >
                                <MapFocusController target={focusTarget} />

                                {/* Hub Bodega Corabastos Marker */}
                                <Marker
                                    position={{ lat: CORABASTOS_HUB.lat, lng: CORABASTOS_HUB.lng }}
                                    title="Hub Logístico Central: Bodega Corabastos FruFresco"
                                    icon={{ url: 'https://maps.google.com/mapfiles/ms/icons/purple-dot.png' }}
                                />

                                {/* Destination Client Delivery Pins (GPS Reales) */}
                                {clientPins.map(pin => {
                                    const isInst = pin.type === 'Institucional';
                                    return (
                                        <Marker
                                            key={pin.id}
                                            position={{ lat: pin.lat, lng: pin.lng }}
                                            title={`${pin.name} (${pin.type} • ${pin.zone})`}
                                            icon={{
                                                url: isInst
                                                    ? 'https://maps.google.com/mapfiles/ms/icons/blue-dot.png'
                                                    : 'https://maps.google.com/mapfiles/ms/icons/green-dot.png'
                                            }}
                                            onClick={() => {
                                                setSelectedPin(pin);
                                                setSelectedZone(null);
                                                setFocusTarget({ lat: pin.lat, lng: pin.lng });
                                            }}
                                        />
                                    );
                                })}

                                {/* InfoWindow for Selected Individual Client Pin */}
                                {selectedPin && (
                                    <InfoWindow
                                        position={{ lat: selectedPin.lat, lng: selectedPin.lng }}
                                        onCloseClick={() => setSelectedPin(null)}
                                    >
                                        <div style={{ padding: '6px 4px', maxWidth: '240px', color: '#09090B' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px', marginBottom: '4px' }}>
                                                <span style={{ fontSize: '0.67rem', fontWeight: '800', padding: '2px 6px', borderRadius: '6px', backgroundColor: selectedPin.type === 'Institucional' ? '#EFF6FF' : '#ECFDF5', color: selectedPin.type === 'Institucional' ? '#1E40AF' : '#047857', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                    {selectedPin.type === 'Institucional' ? (
                                                        <><Building2 size={11} color="#1E40AF" /> Institucional</>
                                                    ) : (
                                                        <><Home size={11} color="#047857" /> Hogar</>
                                                    )}
                                                </span>
                                                <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#64748B' }}>
                                                    {selectedPin.zone}
                                                </span>
                                            </div>
                                            <div style={{ fontWeight: '900', fontSize: '0.88rem', color: THEME.colors.textMain, marginBottom: '4px', lineHeight: 1.2 }}>
                                                {selectedPin.name}
                                            </div>
                                            <div style={{ fontSize: '0.72rem', color: '#64748B', marginBottom: '6px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {selectedPin.address}
                                            </div>
                                            <div style={{ paddingTop: '5px', borderTop: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                                <div style={{ fontSize: '0.78rem', fontWeight: '800', color: THEME.colors.primary, display: 'flex', justifyContent: 'space-between' }} title={`${formatMoney(selectedPin.amount)} COP exactos`}>
                                                    <span>Facturación:</span>
                                                    <span>{formatCompactMoney(selectedPin.amount)}</span>
                                                </div>
                                                <div style={{ fontSize: '0.72rem', fontWeight: '700', color: '#1E40AF', display: 'flex', justifyContent: 'space-between' }} title={`${formatNumber(selectedPin.volumeKg, 1)} Kg exactos`}>
                                                    <span>Volumen:</span>
                                                    <span>{formatVolumeTon(selectedPin.volumeKg)}</span>
                                                </div>
                                                <div style={{ fontSize: '0.7rem', color: '#64748B', display: 'flex', justifyContent: 'space-between' }}>
                                                    <span>Despachos:</span>
                                                    <span>{selectedPin.orderCount} pedidos</span>
                                                </div>
                                            </div>
                                        </div>
                                    </InfoWindow>
                                )}

                                {/* InfoWindow for Selected Zone (from sidebar) */}
                                {selectedZone && getZoneCoord(selectedZone.zone) && !selectedPin && (
                                    <InfoWindow
                                        position={getZoneCoord(selectedZone.zone)!}
                                        onCloseClick={() => setSelectedZone(null)}
                                    >
                                        <div style={{ padding: '6px 4px', maxWidth: '240px', color: '#09090B' }}>
                                            <div style={{ fontWeight: '900', fontSize: '0.92rem', color: THEME.colors.primary, marginBottom: '4px' }}>
                                                {selectedZone.zone}
                                            </div>
                                            <div style={{ fontSize: '0.84rem', fontWeight: '800', color: '#09090B', marginBottom: '3px' }}>
                                                Facturado: <span style={{ color: THEME.colors.primary }} title={`${formatMoney(selectedZone.salesAmount)} COP exactos`}>{formatCompactMoney(selectedZone.salesAmount)}</span>
                                            </div>
                                            <div style={{ fontSize: '0.75rem', color: '#1E40AF', fontWeight: '700', marginBottom: '3px' }} title={`${formatNumber(selectedZone.volumeKg, 1)} Kg exactos`}>
                                                Volumen: <strong>{formatVolumeTon(selectedZone.volumeKg)}</strong>
                                            </div>
                                            <div style={{ fontSize: '0.72rem', color: '#64748B', marginBottom: '6px' }}>
                                                {selectedZone.clientCount} cliente(s) &bull; {selectedZone.orderCount} pedido(s)
                                            </div>
                                            <div style={{ paddingTop: '5px', borderTop: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                                                <div style={{ fontSize: '0.74rem', fontWeight: '800', color: '#059669', display: 'flex', justifyContent: 'space-between' }}>
                                                    <span>Concentración Despachos:</span>
                                                    <span>{selectedZone.orderSharePct}%</span>
                                                </div>
                                                <div style={{ fontSize: '0.7rem', color: '#64748B', display: 'flex', justifyContent: 'space-between' }}>
                                                    <span>Participación Clientes:</span>
                                                    <span>{selectedZone.clientSharePct}%</span>
                                                </div>
                                            </div>
                                        </div>
                                    </InfoWindow>
                                )}
                            </GoogleMap>

                            {/* Floating Legend HUD over map */}
                            <div style={{ position: 'absolute', top: '10px', left: '10px', backgroundColor: 'rgba(255, 255, 255, 0.95)', backdropFilter: 'blur(4px)', padding: '6px 12px', borderRadius: '8px', border: '1px solid #E2E8F0', boxShadow: '0 2px 8px rgba(0,0,0,0.08)', display: 'flex', alignItems: 'center', gap: '12px', fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textMain, pointerEvents: 'none', flexWrap: 'wrap' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#9333EA', display: 'inline-block' }} />
                                    <Navigation size={12} color="#9333EA" />
                                    <span>Hub Corabastos</span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#2563EB', display: 'inline-block' }} />
                                    <Building2 size={12} color="#2563EB" />
                                    <span>Institucional ({clientPins.filter(p => p.type === 'Institucional').length})</span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#10B981', display: 'inline-block' }} />
                                    <Home size={12} color="#10B981" />
                                    <span>Hogar ({clientPins.filter(p => p.type === 'Hogar').length})</span>
                                </div>
                            </div>
                        </div>

                        {/* COLUMNA 2: RANKING LOGÍSTICO Y CONCENTRACIÓN */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem', maxHeight: '440px', overflowY: 'auto', paddingRight: '4px', scrollbarWidth: 'thin', scrollbarColor: '#CBD5E1 transparent' }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '2px' }}>
                                <span style={{ fontSize: '0.74rem', fontWeight: '800', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                    Localidades en Cobertura ({geoZones.length})
                                </span>
                                <span style={{ fontSize: '0.7rem', color: THEME.colors.textSecondary }}>
                                    Clic en zona para enfocar mapa
                                </span>
                            </div>

                            {geoZones.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '3rem 1rem', color: THEME.colors.textSecondary, fontSize: '0.82rem' }}>
                                    Sin datos de georreferenciación en este periodo.
                                </div>
                            ) : (
                                geoZones.map((z, idx) => {
                                    const coord = getZoneCoord(z.zone);
                                    const isSelected = selectedZone?.zone === z.zone && !selectedPin;
                                    return (
                                        <div
                                            key={z.zone || idx}
                                            onClick={() => {
                                                setSelectedZone(z);
                                                setSelectedPin(null);
                                                if (coord) setFocusTarget(coord);
                                            }}
                                            onMouseEnter={() => {
                                                if (coord) setFocusTarget(coord);
                                                setSelectedZone(z);
                                                setSelectedPin(null);
                                            }}
                                            style={{
                                                padding: '0.75rem 0.95rem',
                                                borderRadius: '8px',
                                                backgroundColor: isSelected ? '#F0FDF4' : '#F8FAFC',
                                                borderTop: `1px solid ${isSelected ? THEME.colors.primary : '#E2E8F0'}`,
                                                borderRight: `1px solid ${isSelected ? THEME.colors.primary : '#E2E8F0'}`,
                                                borderBottom: `1px solid ${isSelected ? THEME.colors.primary : '#E2E8F0'}`,
                                                borderLeft: `4px solid ${idx === 0 ? '#10B981' : isSelected ? THEME.colors.primary : '#CBD5E1'}`,
                                                cursor: 'pointer',
                                                transition: 'all 0.15s ease',
                                                boxShadow: isSelected ? '0 2px 8px rgba(13, 122, 87, 0.12)' : 'none'
                                            }}
                                        >
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '5px', gap: '8px' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flex: 1, minWidth: 0 }}>
                                                    <div style={{ width: '22px', height: '22px', borderRadius: '50%', backgroundColor: idx === 0 ? '#FEF3C7' : '#E2E8F0', color: idx === 0 ? '#B45309' : '#475569', fontSize: '0.7rem', fontWeight: '900', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                                        {idx + 1}
                                                    </div>
                                                    <span style={{ fontWeight: '800', color: THEME.colors.textMain, fontSize: '0.86rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                        {z.zone}
                                                    </span>
                                                </div>
                                                <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                                    <span title={formatMoney(z.salesAmount)} style={{ fontWeight: '900', color: THEME.colors.primary, fontSize: '0.92rem', whiteSpace: 'nowrap' }}>
                                                        {formatCompactMoney(z.salesAmount)}
                                                    </span>
                                                </div>
                                            </div>

                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem', color: THEME.colors.textSecondary, marginBottom: '5px' }}>
                                                <span>
                                                    {z.clientCount} cliente(s) &bull; {z.orderCount} pedido(s)
                                                    <strong style={{ color: '#059669', marginLeft: '6px' }}>({z.orderSharePct}%)</strong>
                                                </span>
                                                {z.volumeKg > 0 && (
                                                    <span title={`${formatNumber(z.volumeKg, 1)} Kg exactos`} style={{ fontWeight: '700', color: '#1E40AF' }}>
                                                        {formatVolumeTon(z.volumeKg)}
                                                    </span>
                                                )}
                                            </div>

                                            {/* Barra de progreso */}
                                            <div style={{ width: '100%', height: '5px', backgroundColor: '#E2E8F0', borderRadius: '3px', overflow: 'hidden' }}>
                                                <div style={{ width: `${Math.max(4, z.percentage)}%`, height: '100%', backgroundColor: idx === 0 ? '#0D7A57' : '#10B981', borderRadius: '3px', transition: 'width 0.3s ease' }} />
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>

                    </div>
                ) : (
                    /* ── VISTA CUADRÍCULA / MOSAICO TRADICIONAL ── */
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: '1rem' }}>
                        {geoZones.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '2.5rem', color: THEME.colors.textSecondary, gridColumn: '1 / -1' }}>
                                Sin datos georreferenciados para el periodo seleccionado.
                            </div>
                        ) : (
                            geoZones.map((z, idx) => (
                                <div
                                    key={z.zone || idx}
                                    style={{
                                        backgroundColor: '#F8FAFC',
                                        borderRadius: '10px',
                                        border: '1px solid #E2E8F0',
                                        padding: '1rem',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        justifyContent: 'space-between'
                                    }}
                                >
                                    <div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', gap: '8px' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: 1, minWidth: 0 }}>
                                                <div style={{ width: '22px', height: '22px', borderRadius: '50%', backgroundColor: idx === 0 ? '#FEF3C7' : '#E2E8F0', color: idx === 0 ? '#B45309' : '#475569', fontSize: '0.7rem', fontWeight: '800', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                                    {idx + 1}
                                                </div>
                                                <span style={{ fontWeight: '800', color: THEME.colors.textMain, fontSize: '0.88rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                    {z.zone}
                                                </span>
                                            </div>
                                            <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                                <span title={`${formatMoney(z.salesAmount)} COP exactos`} style={{ fontWeight: '900', color: THEME.colors.primary, fontSize: '0.92rem', whiteSpace: 'nowrap' }}>
                                                    {formatCompactMoney(z.salesAmount)}
                                                </span>
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', color: THEME.colors.textSecondary, marginBottom: '8px' }}>
                                            <span>
                                                {z.clientCount} cliente(s) • {z.orderCount} pedido(s)
                                                <strong style={{ color: '#059669', marginLeft: '6px' }}>({z.orderSharePct}%)</strong>
                                            </span>
                                            {z.volumeKg > 0 && (
                                                <span title={`${formatNumber(z.volumeKg, 1)} Kg exactos`} style={{ fontWeight: '700', color: '#1E40AF' }}>
                                                    {formatVolumeTon(z.volumeKg)}
                                                </span>
                                            )}
                                        </div>
                                    </div>

                                    {/* Progress bar */}
                                    <div style={{ width: '100%', height: '6px', backgroundColor: '#E2E8F0', borderRadius: '3px', overflow: 'hidden' }}>
                                        <div style={{ width: `${Math.max(4, z.percentage)}%`, height: '100%', backgroundColor: idx === 0 ? '#0D7A57' : '#10B981', borderRadius: '3px' }} />
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                )}
            </div>

            {/* 4. PRODUCT INTELLIGENCE: TOP ROTATION VS SLOW MOVERS (INDICADORES 3, 4 & 5 DE IMAGEN 2) */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(480px, 1fr))', gap: '1.5rem' }}>
                
                {/* PANEL A: MATRIZ DE RENTABILIDAD TOP 20 VOLUMEN Y RENTABILIDAD VALOR TOTAL */}
                <div style={{ backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, padding: '1.5rem', display: 'flex', flexDirection: 'column' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                        <div>
                            <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <Award size={18} color="#0D7A57" /> Top 20 Volumen &amp; Rentabilidad Valor Total
                            </h3>
                            <p style={{ margin: '0.15rem 0 0 0', fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                                Matriz de los 20 productos de mayor volumen físico (Kg), facturación y utilidad total ($).
                            </p>
                        </div>
                        <span style={{ fontSize: '0.72rem', fontWeight: '700', backgroundColor: '#ECFDF5', color: '#065F46', padding: '3px 8px', borderRadius: '12px', border: '1px solid #A7F3D0' }}>
                            Top 20 Volumen
                        </span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', flex: 1, maxHeight: '680px', overflowY: 'auto', paddingRight: '4px' }}>
                        {topProducts.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '3rem', color: THEME.colors.textSecondary, fontSize: '0.85rem' }}>
                                Sin datos de rotación en este periodo.
                            </div>
                        ) : (
                            topProducts.map((p, index) => {
                                const profit = p.profit ?? (p.revenue - p.cost);
                                return (
                                    <div key={p.id || index} style={{ padding: '0.65rem 0.85rem', borderRadius: '8px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px', gap: '8px' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', minWidth: 0 }}>
                                                <span style={{ width: '20px', height: '20px', borderRadius: '50%', backgroundColor: index < 3 ? '#ECFDF5' : '#E2E8F0', color: index < 3 ? '#065F46' : '#475569', fontSize: '0.7rem', fontWeight: '800', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                                    {index + 1}
                                                </span>
                                                <span style={{ fontWeight: '800', color: THEME.colors.textMain, fontSize: '0.85rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                    {p.name}
                                                </span>
                                                <span style={{ fontSize: '0.68rem', color: '#64748B', backgroundColor: '#E2E8F0', padding: '1px 6px', borderRadius: '6px', flexShrink: 0 }}>
                                                    {p.category}
                                                </span>
                                            </div>
                                            <div style={{ textAlign: 'right', flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>
                                                <span title={`${formatNumber(p.quantity, 1)} ${p.unit} exactos`} style={{ fontWeight: '800', color: THEME.colors.primary, fontSize: '0.86rem' }}>
                                                    {p.unit?.toLowerCase().includes('kg') ? formatVolumeTon(p.quantity) : `${formatNumber(p.quantity, 1)} ${p.unit}`}
                                                </span>
                                                <span title={`Venta: ${formatMoney(p.revenue)}`} style={{ fontSize: '0.73rem', color: '#475569', marginLeft: '6px', fontWeight: '600' }}>
                                                    • Venta: {formatCompactMoney(p.revenue)}
                                                </span>
                                                <span title={`Rentabilidad Valor Total: ${formatMoney(profit)}`} style={{ fontSize: '0.75rem', color: profit >= 0 ? '#065F46' : '#DC2626', marginLeft: '6px', fontWeight: '800' }}>
                                                    • Util: {formatCompactMoney(profit)} ({p.marginPct}%)
                                                </span>
                                            </div>
                                        </div>
                                        {/* Share visual bar */}
                                        <div style={{ width: '100%', height: '6px', backgroundColor: '#E2E8F0', borderRadius: '3px', overflow: 'hidden' }}>
                                            <div style={{ width: `${p.sharePct}%`, height: '100%', backgroundColor: index < 3 ? '#0D7A57' : '#059669', borderRadius: '3px' }} />
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>

                {/* PANEL B: TOP 20 PRODUCTOS DE MENOR UTILIDAD / MARGEN CRÍTICO */}
                <div style={{ backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, padding: '1.5rem', display: 'flex', flexDirection: 'column' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                        <div>
                            <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <AlertTriangle size={18} color="#EF4444" /> Top 20 Productos de Menor Utilidad
                            </h3>
                            <p style={{ margin: '0.15rem 0 0 0', fontSize: '0.78rem', color: THEME.colors.textSecondary }}>
                                Ranking por menor margen bruto (%) y rentabilidad vendida. Alerta preventiva para compras y precios.
                            </p>
                        </div>
                        <span style={{ fontSize: '0.72rem', fontWeight: '700', backgroundColor: '#FEE2E2', color: '#B91C1C', padding: '3px 8px', borderRadius: '12px' }}>
                            Margen Crítico
                        </span>
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem', flex: 1, maxHeight: '680px', overflowY: 'auto', paddingRight: '4px' }}>
                        {lowMarginProducts.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '3rem', color: THEME.colors.textSecondary, fontSize: '0.85rem' }}>
                                No se registran ventas con margen crítico en este periodo.
                            </div>
                        ) : (
                            lowMarginProducts.map((p, index) => {
                                const isNegative = p.marginPct < 0;
                                const isCritical = p.marginPct < 15;
                                const profit = p.profit ?? (p.revenue - p.cost);
                                return (
                                    <div key={p.id || index} style={{ padding: '0.65rem 0.85rem', borderRadius: '8px', backgroundColor: isNegative ? '#FEF2F2' : '#FFFBEB', border: `1px solid ${isNegative ? '#FECACA' : '#FDE68A'}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                                        <div style={{ minWidth: 0, flex: 1 }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                <span style={{ width: '22px', height: '22px', borderRadius: '50%', backgroundColor: isNegative ? '#FEE2E2' : '#FEF3C7', color: isNegative ? '#DC2626' : '#B45309', fontSize: '0.7rem', fontWeight: '800', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                                    {index + 1}
                                                </span>
                                                <span style={{ fontWeight: '800', color: isNegative ? '#991B1B' : '#92400E', fontSize: '0.85rem', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                    {p.name}
                                                </span>
                                                <span style={{ fontSize: '0.68rem', color: '#64748B', backgroundColor: '#E2E8F0', padding: '1px 6px', borderRadius: '6px', flexShrink: 0 }}>
                                                    {p.category}
                                                </span>
                                            </div>
                                            <div style={{ fontSize: '0.7rem', color: isNegative ? '#991B1B' : '#78350F', display: 'flex', gap: '8px', marginTop: '4px', alignItems: 'center', flexWrap: 'wrap' }}>
                                                <span>ID Contable: <strong>{p.accountingId ?? p.sku ?? 'N/A'}</strong></span>
                                                <span>&bull;</span>
                                                <span>Salida: <strong>{p.unit?.toLowerCase().includes('kg') ? formatVolumeTon(p.quantity) : `${formatNumber(p.quantity, 1)} ${p.unit}`}</strong></span>
                                                <span>&bull;</span>
                                                <span>Facturado: <strong>{formatCompactMoney(p.revenue)}</strong></span>
                                            </div>
                                        </div>
                                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '6px' }}>
                                                <span style={{ fontSize: '0.88rem', fontWeight: '900', color: isNegative ? '#DC2626' : isCritical ? '#D97706' : '#15803D' }}>
                                                    {p.marginPct}%
                                                </span>
                                                <span style={{ fontSize: '0.65rem', fontWeight: '800', padding: '2px 6px', borderRadius: '6px', backgroundColor: isNegative ? '#FEE2E2' : '#FEF3C7', color: isNegative ? '#DC2626' : '#B45309' }}>
                                                    {isNegative ? 'A Pérdida' : 'Bajo Margen'}
                                                </span>
                                            </div>
                                            <div style={{ fontSize: '0.72rem', color: profit < 0 ? '#DC2626' : '#64748B', fontWeight: '700', marginTop: '2px' }}>
                                                Utilidad: {formatCompactMoney(profit)}
                                            </div>
                                        </div>
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>

            </div>

            {/* 5. SUPPLY CHAIN & COSTS INTELLIGENCE: ALZAS VS BAJAS EN CENTRAL DE ABASTOS */}
            <div style={{ backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, padding: '1.5rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem', marginBottom: '1.25rem' }}>
                    <div>
                        <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <TrendingUp size={20} color={THEME.colors.primary} /> Variación de Costos de Compra vs Matriz Autorizada
                        </h3>
                        <p style={{ margin: '0.2rem 0 0 0', fontSize: '0.8rem', color: THEME.colors.textSecondary }}>
                            Detección temprana de variaciones de costos en Corabastos: Alzas críticas (riesgo de margen) vs Bajas (oportunidades comerciales).
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            if (onNavigateToCostMatrix) {
                                onNavigateToCostMatrix();
                            } else {
                                window.location.href = '/admin/commercial?tab=operations&subtab=cost-matrix';
                            }
                        }}
                        style={{
                            border: '1px solid #BBF7D0',
                            backgroundColor: '#F0FDF4',
                            cursor: 'pointer',
                            color: THEME.colors.primary,
                            fontSize: '0.78rem',
                            fontWeight: '800',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '0.4rem 0.85rem',
                            borderRadius: '8px',
                            transition: 'all 0.15s ease'
                        }}
                    >
                        Gestionar Matriz de Costos <ExternalLink size={13} />
                    </button>
                </div>

                {/* 2-COLUMN SPLIT: ALZAS (ROJO/ÁMBAR) VS BAJAS (VERDE) */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(380px, 1fr))', gap: '1.5rem' }}>
                    
                    {/* COLUMNA 1: MAYORES ALZAS (RIESGO DE MARGEN) */}
                    <div style={{ backgroundColor: '#FFFBFB', borderRadius: '10px', border: '1px solid #FEE2E2', padding: '1.1rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
                            <span style={{ fontSize: '0.84rem', fontWeight: '800', color: '#991B1B', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <ArrowUpRight size={16} color="#DC2626" /> Mayores Alzas en Central de Abastos
                            </span>
                            <span style={{ fontSize: '0.68rem', fontWeight: '800', backgroundColor: '#FEE2E2', color: '#B91C1C', padding: '2px 8px', borderRadius: '10px', border: '1px solid #FCA5A5' }}>
                                {costIncreases.length} Productos en Alerta
                            </span>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                            {costIncreases.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: '#94A3B8', fontSize: '0.8rem' }}>
                                    No se detectan alzas críticas sobre la matriz autorizada.
                                </div>
                            ) : (
                                costIncreases.map((ct, idx) => (
                                    <div
                                        key={ct.id || idx}
                                        style={{
                                            padding: '0.65rem 0.85rem',
                                            borderRadius: '8px',
                                            backgroundColor: 'white',
                                            borderTop: '1px solid #FED7AA',
                                            borderRight: '1px solid #FED7AA',
                                            borderBottom: '1px solid #FED7AA',
                                            borderLeft: '3.5px solid #DC2626',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            boxShadow: '0 1px 3px rgba(0,0,0,0.03)'
                                        }}
                                    >
                                        <div style={{ minWidth: 0, flex: 1, paddingRight: '8px' }}>
                                            <div style={{ fontWeight: '800', fontSize: '0.84rem', color: '#1F2937', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {ct.name}
                                            </div>
                                            <div style={{ fontSize: '0.68rem', color: '#6B7280', marginTop: '1px' }}>
                                                <span>Matriz: <strong>{formatMoney(ct.matrixCost)}</strong></span>
                                                <span style={{ margin: '0 5px' }}>&bull;</span>
                                                <span>Última Compra: <strong style={{ color: '#B91C1C' }}>{formatMoney(ct.purchaseCost)}</strong></span>
                                            </div>
                                        </div>
                                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                            <span style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '2px',
                                                padding: '2px 8px',
                                                borderRadius: '12px',
                                                fontSize: '0.72rem',
                                                fontWeight: '800',
                                                backgroundColor: '#FEE2E2',
                                                color: '#B91C1C',
                                                border: '1px solid #FECACA'
                                            }}>
                                                <ArrowUpRight size={12} /> +{ct.variancePct}%
                                            </span>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>

                    {/* COLUMNA 2: MAYORES BAJAS & OPORTUNIDADES (MARGEN FAVORABLE) */}
                    <div style={{ backgroundColor: '#F0FDF4', borderRadius: '10px', border: '1px solid #BBF7D0', padding: '1.1rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.85rem' }}>
                            <span style={{ fontSize: '0.84rem', fontWeight: '800', color: '#166534', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <ArrowDownRight size={16} color="#16A34A" /> Mayores Bajas & Oportunidades de Compra
                            </span>
                            <span style={{ fontSize: '0.68rem', fontWeight: '800', backgroundColor: '#DCFCE7', color: '#15803D', padding: '2px 8px', borderRadius: '10px', border: '1px solid #86EFAC' }}>
                                {costDecreases.length} Oportunidades
                            </span>
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.55rem' }}>
                            {costDecreases.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '2.5rem 1rem', color: '#94A3B8', fontSize: '0.8rem' }}>
                                    No se detectan bajas significativas en los precios de compra.
                                </div>
                            ) : (
                                costDecreases.map((ct, idx) => (
                                    <div
                                        key={ct.id || idx}
                                        style={{
                                            padding: '0.65rem 0.85rem',
                                            borderRadius: '8px',
                                            backgroundColor: 'white',
                                            borderTop: '1px solid #BBF7D0',
                                            borderRight: '1px solid #BBF7D0',
                                            borderBottom: '1px solid #BBF7D0',
                                            borderLeft: '3.5px solid #16A34A',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center',
                                            boxShadow: '0 1px 3px rgba(0,0,0,0.03)'
                                        }}
                                    >
                                        <div style={{ minWidth: 0, flex: 1, paddingRight: '8px' }}>
                                            <div style={{ fontWeight: '800', fontSize: '0.84rem', color: '#1F2937', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                {ct.name}
                                            </div>
                                            <div style={{ fontSize: '0.68rem', color: '#6B7280', marginTop: '1px' }}>
                                                <span>Matriz: <strong>{formatMoney(ct.matrixCost)}</strong></span>
                                                <span style={{ margin: '0 5px' }}>&bull;</span>
                                                <span>Última Compra: <strong style={{ color: '#15803D' }}>{formatMoney(ct.purchaseCost)}</strong></span>
                                            </div>
                                        </div>
                                        <div style={{ textAlign: 'right', flexShrink: 0 }}>
                                            <span style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '2px',
                                                padding: '2px 8px',
                                                borderRadius: '12px',
                                                fontSize: '0.72rem',
                                                fontWeight: '800',
                                                backgroundColor: '#DCFCE7',
                                                color: '#15803D',
                                                border: '1px solid #A7F3D0'
                                            }}>
                                                <ArrowDownRight size={12} /> {ct.variancePct}%
                                            </span>
                                        </div>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>

                </div>
            </div>

            {/* MODAL URGENTE: TARIFAR REMISIONES DESPACHADAS EN $0 */}
            {isUnpricedModalOpen && (
                <div style={{
                    position: 'fixed',
                    inset: 0,
                    backgroundColor: 'rgba(15, 23, 42, 0.65)',
                    backdropFilter: 'blur(4px)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 1100,
                    padding: '16px'
                }}>
                    <div style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: '16px',
                        maxWidth: 'min(980px, 95vw)',
                        width: '100%',
                        maxHeight: '88vh',
                        display: 'flex',
                        flexDirection: 'column',
                        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                        border: '1px solid #E2E8F0',
                        overflow: 'hidden'
                    }}>
                        <div style={{
                            padding: '16px 24px 0',
                            borderBottom: '1px solid #E2E8F0',
                            backgroundColor: reviewModalTab === 'precut' ? '#FEF2F2' : '#FFFBEB'
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px' }}>
                                <div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        {reviewModalTab === 'precut'
                                            ? <ShieldAlert size={18} color="#DC2626" />
                                            : <DollarSign size={18} color="#D97706" />}
                                        <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: '#0F172A' }}>
                                            {reviewModalTab === 'precut'
                                                ? 'Revisión Comercial Pre-Corte (Facturación)'
                                                : 'Remisiones / Pedidos Despachados en $0 COP'}
                                        </h3>
                                    </div>
                                    <p style={{ margin: '4px 0 0 0', fontSize: '0.8rem', color: '#64748B' }}>
                                        {reviewModalTab === 'precut'
                                            ? 'Pedidos bloqueados antes de facturar por diferencia de precio frente al acuerdo vigente.'
                                            : 'Asigna la tarifa unitaria real para recalcular el total, limpiar el bloqueo $0 y liberar el pedido a facturación.'}
                                    </p>
                                </div>
                                <button
                                    onClick={() => setIsUnpricedModalOpen(false)}
                                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748B', padding: '4px' }}
                                >
                                    <X size={20} />
                                </button>
                            </div>
                            <div style={{ display: 'flex', gap: '8px' }}>
                                <button
                                    type="button"
                                    onClick={() => setReviewModalTab('unpriced')}
                                    style={{
                                        padding: '8px 14px',
                                        borderRadius: '10px 10px 0 0',
                                        border: '1px solid',
                                        borderColor: reviewModalTab === 'unpriced' ? '#E2E8F0' : 'transparent',
                                        borderBottom: reviewModalTab === 'unpriced' ? '2px solid #D97706' : 'none',
                                        backgroundColor: reviewModalTab === 'unpriced' ? '#FFFFFF' : 'transparent',
                                        color: reviewModalTab === 'unpriced' ? '#92400E' : '#64748B',
                                        fontWeight: 800,
                                        fontSize: '0.8rem',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px'
                                    }}
                                >
                                    <DollarSign size={14} /> Remisiones en $0 ({unpricedOrders.length})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setReviewModalTab('precut')}
                                    style={{
                                        padding: '8px 14px',
                                        borderRadius: '10px 10px 0 0',
                                        border: '1px solid',
                                        borderColor: reviewModalTab === 'precut' ? '#E2E8F0' : 'transparent',
                                        borderBottom: reviewModalTab === 'precut' ? '2px solid #DC2626' : 'none',
                                        backgroundColor: reviewModalTab === 'precut' ? '#FFFFFF' : 'transparent',
                                        color: reviewModalTab === 'precut' ? '#991B1B' : '#64748B',
                                        fontWeight: 800,
                                        fontSize: '0.8rem',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px'
                                    }}
                                >
                                    <ShieldAlert size={14} /> Revisión Pre-Corte ({preCutPendingOrders.length})
                                </button>
                            </div>
                        </div>

                        {unpricedFeedback && (
                            <div style={{
                                margin: '12px 24px 0',
                                padding: '10px 14px',
                                borderRadius: '10px',
                                backgroundColor: unpricedFeedback.type === 'success' ? '#ECFDF5' : '#FEF2F2',
                                border: `1px solid ${unpricedFeedback.type === 'success' ? '#A7F3D0' : '#FECACA'}`,
                                color: unpricedFeedback.type === 'success' ? '#065F46' : '#991B1B',
                                fontSize: '0.82rem',
                                fontWeight: 700
                            }}>
                                {unpricedFeedback.message}
                            </div>
                        )}

                        <div style={{ flex: 1, overflowY: 'auto', padding: '16px 24px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                            {reviewModalTab === 'precut' ? (
                                preCutPendingOrders.length === 0 ? (
                                    <div style={{ textAlign: 'center', padding: '40px 20px', color: '#64748B' }}>
                                        <CheckCircle2 size={36} color="#059669" style={{ margin: '0 auto 10px' }} />
                                        <p style={{ margin: 0, fontWeight: 700, color: '#0F172A' }}>
                                            ¡Al día! No hay pedidos bloqueados por diferencia de tarifa Pre-Corte.
                                        </p>
                                    </div>
                                ) : (
                                    preCutPendingOrders.map((po: any) => {
                                        const prof = Array.isArray(po.profiles) ? po.profiles[0] : po.profiles;
                                        const clientName = prof?.company_name || prof?.contact_name || 'Cliente B2B';
                                        const audit = po.logistics_data?.pre_cut_price_audit as PreCutPriceAuditState | undefined;
                                        const discList = Array.isArray(audit?.discrepancies) ? audit.discrepancies : [];
                                        return (
                                            <div key={po.id} style={{ border: '1px solid #FECACA', borderRadius: '12px', padding: '14px 16px', backgroundColor: '#FFFBFB' }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap', marginBottom: '10px' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                        <span style={{ backgroundColor: '#991B1B', color: '#FFFFFF', fontSize: '0.75rem', fontWeight: 800, padding: '2px 8px', borderRadius: '6px' }}>
                                                            #{po.sequence_id || po.id.slice(0, 6)}
                                                        </span>
                                                        <strong style={{ fontSize: '0.9rem', color: '#0F172A' }}>{clientName}</strong>
                                                        <span style={{ fontSize: '0.75rem', color: '#64748B' }}>
                                                            Entrega: {po.delivery_date || 'N/D'} · Solicitado por: {audit?.requested_by || 'Facturación'}
                                                        </span>
                                                    </div>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setIsUnpricedModalOpen(false);
                                                            setSelectedPreCutOrder(po);
                                                            setPreCutJustification('');
                                                            setPreCutModalFeedback(null);
                                                        }}
                                                        style={{
                                                            backgroundColor: '#DC2626',
                                                            color: '#FFFFFF',
                                                            border: 'none',
                                                            borderRadius: '8px',
                                                            padding: '7px 14px',
                                                            fontSize: '0.78rem',
                                                            fontWeight: 800,
                                                            cursor: 'pointer'
                                                        }}
                                                    >
                                                        Revisar Tarifas
                                                    </button>
                                                </div>
                                                {discList.length > 0 && (
                                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                                        {discList.map((d, idx) => (
                                                            <div key={`${po.id}-${idx}`} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem', backgroundColor: '#FFFFFF', border: '1px solid #F1F5F9', borderRadius: '8px', padding: '6px 10px' }}>
                                                                <span style={{ fontWeight: 700, color: '#1E293B' }}>
                                                                    #{d.accountingId ?? 'S/N'} · {d.productName}
                                                                </span>
                                                                <span style={{ color: '#475569' }}>
                                                                    Pedido: <strong style={{ color: '#DC2626' }}>{formatMoney(d.orderUnitPrice)}</strong> vs. Acuerdo: <strong style={{ color: '#059669' }}>{formatMoney(d.agreementUnitPrice)}</strong>
                                                                </span>
                                                            </div>
                                                        ))}
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })
                                )
                            ) : unpricedOrders.length === 0 ? (
                                <div style={{ textAlign: 'center', padding: '40px 20px', color: '#64748B' }}>
                                    <CheckCircle2 size={36} color="#059669" style={{ margin: '0 auto 10px' }} />
                                    <p style={{ margin: 0, fontWeight: 700, color: '#0F172A' }}>
                                        ¡Al día! No hay remisiones ni pedidos pendientes de tarifa en $0.
                                    </p>
                                </div>
                            ) : (
                                unpricedOrders.map((uo: any) => {
                                    const prof = Array.isArray(uo.profiles) ? uo.profiles[0] : uo.profiles;
                                    const clientName = prof?.company_name || prof?.contact_name || 'Cliente';
                                    const items: any[] = uo.order_items || [];
                                    const isSavingThis = savingUnpricedOrderId === uo.id;

                                    const handleSaveOrderPrices = async () => {
                                        setSavingUnpricedOrderId(uo.id);
                                        setUnpricedFeedback(null);
                                        try {
                                            let newSubtotal = 0;
                                            let newTax = 0;
                                            let allPriced = true;

                                            for (const it of items) {
                                                const rawVal = unpricedPriceDrafts[it.id] ?? String(it.unit_price || '');
                                                const parsedPrice = parseFloat(String(rawVal).replace(',', '.')) || 0;
                                                if (parsedPrice <= 0) allPriced = false;

                                                const qty = Number(it.quantity || 0);
                                                const taxRate = Number(it.products?.iva_rate || 0);
                                                newSubtotal += qty * parsedPrice;
                                                newTax += (qty * parsedPrice) * (taxRate / 100);

                                                if (parsedPrice !== Number(it.unit_price || 0)) {
                                                    const nextOpts = it.selected_options ? { ...it.selected_options } : {};
                                                    if (parsedPrice > 0) {
                                                        delete nextOpts.tarifa_pendiente;
                                                        delete nextOpts._off_agreement;
                                                    }
                                                    const { error: itemErr } = await supabase
                                                        .from('order_items')
                                                        .update({ unit_price: parsedPrice, selected_options: nextOpts })
                                                        .eq('id', it.id);
                                                    if (itemErr) throw itemErr;
                                                }
                                            }

                                            const roundedSub = Math.round(newSubtotal);
                                            const roundedTax = Math.round(newTax);
                                            const roundedTotal = roundedSub + roundedTax;

                                            const updatePayload: any = {
                                                subtotal: roundedSub,
                                                tax: roundedTax,
                                                total: roundedTotal
                                            };

                                            if (allPriced) {
                                                const cleanedNotes = String(uo.admin_notes || '')
                                                    .replace(/\[FUERA DE ACUERDO - DESPACHADO SIN PRECIO[^\]]*\]\s*/g, '')
                                                    .replace(/\[DESPACHADO SIN PRECIO[^\]]*\]\s*/g, '')
                                                    .trim();
                                                updatePayload.admin_notes = cleanedNotes || null;

                                                const nextLog = { ...(uo.logistics_data || {}), off_agreement_priced: true };
                                                if (nextLog.document_type_override === 'remission' && nextLog.remission_with_prices_override === false) {
                                                    delete nextLog.document_type_override;
                                                    delete nextLog.remission_with_prices_override;
                                                }
                                                updatePayload.logistics_data = nextLog;
                                            }

                                            const { error: ordErr } = await supabase
                                                .from('orders')
                                                .update(updatePayload)
                                                .eq('id', uo.id);
                                            if (ordErr) throw ordErr;

                                            setUnpricedFeedback({
                                                type: 'success',
                                                message: allPriced
                                                    ? `Pedido #${uo.sequence_id || uo.id.slice(0, 8)} (${clientName}) tarifado en $${roundedTotal.toLocaleString('es-CO')} y liberado para facturación.`
                                                    : `Precios parciales guardados en #${uo.sequence_id || uo.id.slice(0, 8)}. Aún quedan ítems en $0.`
                                            });
                                            handleRefresh();
                                        } catch (err: any) {
                                            setUnpricedFeedback({
                                                type: 'error',
                                                message: `Error guardando tarifas: ${err?.message || 'Error desconocido'}`
                                            });
                                        } finally {
                                            setSavingUnpricedOrderId(null);
                                        }
                                    };

                                    return (
                                        <div key={uo.id} style={{ border: '1px solid #E2E8F0', borderRadius: '12px', padding: '14px 16px', backgroundColor: '#F8FAFC' }}>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '10px' }}>
                                                <div>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                        <span style={{ fontFamily: 'monospace', fontWeight: 800, fontSize: '0.85rem', backgroundColor: '#0F172A', color: '#FFFFFF', padding: '2px 8px', borderRadius: '6px' }}>
                                                            #{uo.sequence_id || uo.id.slice(0, 8)}
                                                        </span>
                                                        <span style={{ fontWeight: 800, fontSize: '0.92rem', color: '#0F172A' }}>{clientName}</span>
                                                        <span style={{ fontSize: '0.72rem', fontWeight: 700, color: '#64748B' }}>
                                                            Entrega: {uo.delivery_date || 'N/A'}
                                                        </span>
                                                    </div>
                                                </div>
                                                <a
                                                    href={`/admin/commercial/billing?search=${uo.sequence_id || uo.id.slice(0, 8)}&assign_price=1&order_id=${uo.id}${uo.delivery_date ? `&date=${uo.delivery_date}` : ''}`}
                                                    style={{ fontSize: '0.76rem', fontWeight: 700, color: '#0D7A57', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}
                                                >
                                                    Abrir en Facturación <ExternalLink size={12} />
                                                </a>
                                            </div>

                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                                                {items.map((it: any) => {
                                                    const currentDraft = unpricedPriceDrafts[it.id] ?? (Number(it.unit_price || 0) > 0 ? String(it.unit_price) : '');
                                                    const isZero = (parseFloat(currentDraft) || 0) <= 0;
                                                    return (
                                                        <div key={it.id} style={{
                                                            display: 'grid',
                                                            gridTemplateColumns: '1fr auto auto',
                                                            alignItems: 'center',
                                                            gap: '10px',
                                                            padding: '8px 10px',
                                                            borderRadius: '8px',
                                                            backgroundColor: '#FFFFFF',
                                                            border: isZero ? '1px solid #FCD34D' : '1px solid #E2E8F0'
                                                        }}>
                                                            <div style={{ minWidth: 0 }}>
                                                                <div style={{ fontSize: '0.82rem', fontWeight: 700, color: '#0F172A' }}>
                                                                    {it.products?.accounting_id ? `#${it.products.accounting_id} • ` : ''}
                                                                    {it.products?.name || 'Producto'}
                                                                </div>
                                                                <div style={{ fontSize: '0.74rem', color: '#64748B' }}>
                                                                    Cantidad: <strong>{it.quantity} {it.unit || it.products?.unit_of_measure || 'Und'}</strong>
                                                                </div>
                                                            </div>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                                <span style={{ fontSize: '0.8rem', fontWeight: 800, color: '#64748B' }}>$</span>
                                                                <input
                                                                    type="text"
                                                                    inputMode="decimal"
                                                                    placeholder="Precio unit."
                                                                    value={currentDraft}
                                                                    onChange={(e) => {
                                                                        const clean = e.target.value.replace(/[^0-9.,]/g, '').replace(',', '.').replace(/^0+(?=\d)/, '');
                                                                        setUnpricedPriceDrafts(prev => ({ ...prev, [it.id]: clean }));
                                                                    }}
                                                                    style={{
                                                                        width: '120px',
                                                                        padding: '6px 10px',
                                                                        borderRadius: '8px',
                                                                        border: isZero ? '1px solid #F59E0B' : '1px solid #CBD5E1',
                                                                        fontWeight: 800,
                                                                        fontSize: '0.85rem',
                                                                        textAlign: 'right',
                                                                        color: '#0F172A',
                                                                        outline: 'none'
                                                                    }}
                                                                />
                                                            </div>
                                                            <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#334155', minWidth: '85px', textAlign: 'right' }}>
                                                                ${Math.round((parseFloat(currentDraft) || 0) * Number(it.quantity || 0)).toLocaleString('es-CO')}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>

                                            <div style={{ marginTop: '10px', display: 'flex', justifyContent: 'flex-end' }}>
                                                <button
                                                    disabled={isSavingThis}
                                                    onClick={handleSaveOrderPrices}
                                                    style={{
                                                        padding: '8px 16px',
                                                        borderRadius: '8px',
                                                        border: 'none',
                                                        backgroundColor: '#0D7A57',
                                                        color: '#FFFFFF',
                                                        fontWeight: 700,
                                                        fontSize: '0.8rem',
                                                        cursor: isSavingThis ? 'wait' : 'pointer'
                                                    }}
                                                >
                                                    {isSavingThis ? 'Guardando...' : 'Guardar Tarifas y Liberar Pedido'}
                                                </button>
                                            </div>
                                        </div>
                                    );
                                })
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* F10: MODAL DE REVISIÓN PRE-CORTE (BIDIRECCIONAL FACTURACIÓN <-> COMERCIAL) */}
            {selectedPreCutOrder && (() => {
                const prof = Array.isArray(selectedPreCutOrder.profiles) ? selectedPreCutOrder.profiles[0] : selectedPreCutOrder.profiles;
                const clientName = prof?.company_name || prof?.contact_name || 'Cliente B2B';
                const audit = selectedPreCutOrder.logistics_data?.pre_cut_price_audit as PreCutPriceAuditState | undefined;
                const discrepancies = Array.isArray(audit?.discrepancies) ? audit.discrepancies : [];

                const handleResolvePreCut = async (action: 'align_to_agreement' | 'ratify_special_price') => {
                    if (action === 'ratify_special_price' && preCutJustification.trim().length < 5) {
                        setPreCutModalFeedback({
                            type: 'error',
                            message: 'Ingresa una justificación de al menos 5 caracteres para ratificar el precio especial.',
                        });
                        return;
                    }
                    setResolvingPreCutAction(action);
                    setPreCutModalFeedback(null);
                    try {
                        const { data: sessionData } = await supabase.auth.getSession();
                        const accessToken = sessionData?.session?.access_token;
                        if (!accessToken) throw new Error('Sesión expirada.');

                        const resp = await fetch('/api/commercial/billing/resolve-price-audit', {
                            method: 'POST',
                            headers: {
                                'Content-Type': 'application/json',
                                Authorization: `Bearer ${accessToken}`,
                            },
                            body: JSON.stringify({
                                action,
                                orderId: selectedPreCutOrder.id,
                                justification: preCutJustification.trim(),
                            }),
                        });
                        const payload = await resp.json().catch(() => ({}));
                        if (!resp.ok || !payload?.success) {
                            throw new Error(payload?.error || 'Error resolviendo revisión pre-corte.');
                        }

                        setPreCutModalFeedback({
                            type: 'success',
                            message:
                                action === 'align_to_agreement'
                                    ? 'Pedido alineado al acuerdo vigente, totales recalculados y habilitado en Facturación.'
                                    : 'Precio especial ratificado y pedido habilitado (Verde) en Facturación.',
                        });
                        setPreCutPendingOrders((prev) => prev.filter((o) => o.id !== selectedPreCutOrder.id));
                        staticDataRef.current = null;
                        rangeCacheRef.current.clear();
                        if (preCutRefreshTimerRef.current) {
                            clearTimeout(preCutRefreshTimerRef.current);
                        }
                        preCutRefreshTimerRef.current = setTimeout(() => {
                            preCutRefreshTimerRef.current = null;
                            setSelectedPreCutOrder(null);
                            setRefreshing(true);
                            fetchLatestRef.current(true);
                        }, 900);
                    } catch (err: any) {
                        setPreCutModalFeedback({
                            type: 'error',
                            message: err?.message || 'No se pudo procesar la resolución.',
                        });
                    } finally {
                        setResolvingPreCutAction(null);
                    }
                };

                return (
                    <div style={{ position: 'fixed', inset: 0, zIndex: 120, backgroundColor: 'rgba(15, 23, 42, 0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '1rem' }}>
                        <div style={{ backgroundColor: 'white', borderRadius: '14px', width: '100%', maxWidth: '680px', maxHeight: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
                            <div style={{ padding: '1rem 1.25rem', backgroundColor: '#FEF2F2', borderBottom: '1px solid #FECACA', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#991B1B', fontWeight: '800', fontSize: '0.95rem' }}>
                                    <ShieldAlert size={19} style={{ color: '#DC2626' }} />
                                    <span>Revisión Pre-Corte (F10) · Pedido #{selectedPreCutOrder.sequence_id || selectedPreCutOrder.id.slice(0, 8)}</span>
                                </div>
                                <button type="button" onClick={() => setSelectedPreCutOrder(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#991B1B' }}>
                                    <X size={18} />
                                </button>
                            </div>
                            <div style={{ padding: '1rem 1.25rem', overflowY: 'auto', flex: 1 }}>
                                <div style={{ fontSize: '0.82rem', color: '#0F172A', fontWeight: '800', marginBottom: '4px' }}>{clientName}</div>
                                <div style={{ fontSize: '0.75rem', color: '#64748B', marginBottom: '0.75rem' }}>
                                    {audit?.requested_by ? `Solicitado por: ${audit.requested_by}` : 'Reportado desde Facturación'} {selectedPreCutOrder.delivery_date ? `· Entrega: ${selectedPreCutOrder.delivery_date}` : ''}
                                </div>

                                <div style={{ border: '1px solid #E2E8F0', borderRadius: '8px', overflow: 'hidden', marginBottom: '0.85rem' }}>
                                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.76rem' }}>
                                        <thead>
                                            <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#475569' }}>
                                                <th style={{ padding: '0.5rem 0.65rem', textAlign: 'left' }}>Producto (#ID)</th>
                                                <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>Precio Pedido</th>
                                                <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>Precio Acuerdo</th>
                                                <th style={{ padding: '0.5rem 0.65rem', textAlign: 'right' }}>Diferencia</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {discrepancies.map((d) => (
                                                <tr key={d.orderItemId} style={{ borderBottom: '1px solid #F1F5F9' }}>
                                                    <td style={{ padding: '0.5rem 0.65rem', fontWeight: '700', color: '#0F172A' }}>
                                                        #{d.accountingId ?? 'S/N'} {d.productName}
                                                    </td>
                                                    <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>{formatMoney(d.orderUnitPrice)}</td>
                                                    <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#0D7A57', fontWeight: '700' }}>{formatMoney(d.agreementUnitPrice)}</td>
                                                    <td style={{ padding: '0.5rem 0.65rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums', color: '#DC2626', fontWeight: '800' }}>
                                                        {d.diffAmount > 0 ? `+${formatMoney(d.diffAmount)}` : formatMoney(d.diffAmount)}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>

                                <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: '700', color: '#334155', marginBottom: '4px' }}>
                                    Justificación Comercial (obligatoria si ratificas precio especial):
                                </label>
                                <textarea
                                    value={preCutJustification}
                                    onChange={(e) => setPreCutJustification(e.target.value)}
                                    rows={2}
                                    placeholder="Ej. Tarifa promocional aprobada por Gerencia para esta entrega..."
                                    style={{ width: '100%', padding: '0.55rem', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.78rem', resize: 'vertical' }}
                                />

                                {preCutModalFeedback && (
                                    <div style={{
                                        marginTop: '0.65rem',
                                        padding: '0.55rem 0.75rem',
                                        borderRadius: '8px',
                                        fontSize: '0.76rem',
                                        fontWeight: '700',
                                        backgroundColor: preCutModalFeedback.type === 'success' ? '#ECFDF5' : '#FEF2F2',
                                        color: preCutModalFeedback.type === 'success' ? '#065F46' : '#991B1B',
                                        border: `1px solid ${preCutModalFeedback.type === 'success' ? '#A7F3D0' : '#FECACA'}`,
                                    }}>
                                        {preCutModalFeedback.message}
                                    </div>
                                )}
                            </div>
                            <div style={{ padding: '0.85rem 1.25rem', borderTop: '1px solid #E2E8F0', display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', flexWrap: 'wrap', backgroundColor: '#F8FAFC' }}>
                                <button
                                    type="button"
                                    onClick={() => setSelectedPreCutOrder(null)}
                                    disabled={resolvingPreCutAction !== null}
                                    style={{ backgroundColor: '#FFFFFF', color: '#64748B', border: '1px solid #CBD5E1', padding: '0.45rem 0.9rem', borderRadius: '8px', fontWeight: '700', fontSize: '0.78rem', cursor: 'pointer' }}
                                >
                                    Cerrar
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleResolvePreCut('ratify_special_price')}
                                    disabled={resolvingPreCutAction !== null}
                                    style={{ backgroundColor: '#0F172A', color: 'white', border: 'none', padding: '0.45rem 0.95rem', borderRadius: '8px', fontWeight: '700', fontSize: '0.78rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                                >
                                    <ShieldCheck size={14} /> {resolvingPreCutAction === 'ratify_special_price' ? 'Ratificando...' : 'Ratificar Precio Especial'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => handleResolvePreCut('align_to_agreement')}
                                    disabled={resolvingPreCutAction !== null}
                                    style={{ backgroundColor: '#0D7A57', color: 'white', border: 'none', padding: '0.45rem 0.95rem', borderRadius: '8px', fontWeight: '800', fontSize: '0.78rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '5px' }}
                                >
                                    <CheckCircle2 size={14} /> {resolvingPreCutAction === 'align_to_agreement' ? 'Alineando...' : 'Alinear al Acuerdo Vigente'}
                                </button>
                            </div>
                        </div>
                    </div>
                );
            })()}

            {/* WEEKLY MARKET BULLETIN HITL MODAL */}
            <WeeklyMarketBulletinModal
                isOpen={isBulletinModalOpen}
                onClose={() => setIsBulletinModalOpen(false)}
                onDispatchSuccess={(payload) => {
                    setLastBulletinDispatch({
                        dispatched_at: new Date().toISOString(),
                        week_label: payload.weekLabel,
                        author_name: 'German Higuera',
                        clients_count: payload.clientsCount,
                        emails_enqueued: payload.emailsCount
                    });
                    handleRefresh();
                }}
                currentUser={{ id: '', name: 'German Higuera', role: 'Dirección Comercial' }}
            />

        </div>
    );
}
