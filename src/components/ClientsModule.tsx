'use client';

import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { supabase } from '@/lib/supabase';
import { logAuditEventClient } from '@/lib/audit/auditClient';
import { useAuth, checkUserPermission } from '@/lib/authContext';
import Toast from '@/components/Toast';
import { parseLogisticsText, formatTimeWindow, LogisticsData } from '@/lib/logistics-parser';
import { THEME, formatNumber, formatMoney } from '@/lib/adminTheme';
import { AntigravityDotsSpinner } from '@/components/ui/AntigravityDotsSpinner';
import { addBogotaDays, diffBogotaDays, formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import { buildUnifiedMasterClientLinks } from '@/lib/commercial/specialAgreementLinks';
import {
    AlertTriangle,
    Check,
    Cpu,
    Edit2,
    FileText,
    Folder,
    Loader2,
    Mail,
    MapPin,
    Package,
    Phone,
    Printer,
    Search,
    Sliders,
    Sparkles,
    Trash2,
    X,
    RefreshCw,
    FileDown,
    FileUp,
    BarChart3,
    Building2,
    Users,
    ChevronRight,
    ChevronDown,
    Filter,
    Home,
    HelpCircle,
    Info,
    UploadCloud,
    Download,
    Plus,
    User,
    List,
    Grid,
    Lock,
    CheckCircle2,
    XCircle,
    AlertCircle,
    ExternalLink,
    ArrowLeft,
    Settings,
    ClipboardList,
    UserCheck,
    CreditCard,
    MessageSquare,
    Scale,
    DollarSign,
    Calendar,
    PackageX,
    Clock,
    ShieldAlert,
    ShieldCheck,
    Truck,
    Wallet,
    Unlock,
    Gift,
    Zap,
    TrendingUp,
    Layers,
    BookOpen,
    Palette,
    Tag,
    Upload,
    CopyPlus,
    ArrowRightLeft,
    Crown,
    Star,
    Megaphone,
    Handshake,
    Ban
} from 'lucide-react';
import CommercialAgreementsModule, { extractRowsFromExcelSheet } from './CommercialAgreementsModule';
import SpecialClientBadge from '@/components/SpecialClientBadge';
import { evaluateSpecialClientAttention } from '@/lib/specialClientAttention';
import { normalizeCityName, CANONICAL_CITIES, normalizeSearchText, searchIncludes } from '@/lib/locationNorm';

declare global {
    interface Window {
        showToast?: (message: string, type: 'success' | 'error' | 'info') => void;
    }
}

interface Profile {
    id: string;
    company_name?: string;
    razon_social?: string;
    nit?: string;
    contact_name?: string;
    phone?: string;
    contact_phone?: string;
    email?: string;
    contact_email?: string;
    address?: string;
    address_complement?: string;
    city?: string;
    municipality?: string;
    department?: string;
    crate_balance?: number;
    role: string;
    pricing_model_id?: string;
    credit_limit?: number;
    payment_terms?: string;
    delivery_restrictions?: string;
    latitude?: number;
    longitude?: number;
    geocoding_status?: string;
    logistics_data?: LogisticsData;
    needs_crates?: boolean;
    document_type?: string;
    remission_with_prices?: boolean;
    print_invoice?: boolean;
    total_orders?: number;
    total_spent?: number;
    last_order?: string;
    is_corporate_parent?: boolean;
    parent_id?: string;
    branch_id?: string;
    billing_nit?: string;
    billing_razon_social?: string;
    corporate_role?: string;
    additional_billing_emails?: string;
    rut_url?: string;
    mercantile_registry_url?: string;
    iva_responsible?: boolean;
    is_gran_contribuyente?: boolean;
    is_autorretenedor?: boolean;
    is_regimen_simple?: boolean;
    economic_activity_code?: string;
    collection_responsible_name?: string;
    collection_responsible_email?: string;
    collection_responsible_phone?: string;
    is_verified_dev?: boolean;
    tags?: string[];
    comm_ref_1_name?: string;
    comm_ref_1_nit?: string;
    comm_ref_1_phone?: string;
    comm_ref_1_email?: string;
    comm_ref_2_name?: string;
    comm_ref_2_nit?: string;
    comm_ref_2_phone?: string;
    comm_ref_2_email?: string;
    remission_copies?: number;
    id_zr?: string;
    id_lp?: string;
    payment_days?: number;
    is_active?: boolean;
    created_at: string;
}

export const getDocumentBadgeStyle = (docType?: string, remissionWithPrices?: boolean) => {
    if (docType === 'invoice') {
        return {
            label: 'Factura Impresa',
            title: 'Factura Electrónica Impresa Obligatoria en Muelle (World Office)',
            bg: '#FEF2F2',
            color: '#B91C1C',
            border: '#F87171'
        };
    }
    if (docType === 'batch_remission') {
        return {
            label: 'Facturación por Lotes',
            title: 'Facturación por Lotes / Remisiones Acumuladas',
            bg: '#ECFDF5',
            color: '#065F46',
            border: '#A7F3D0'
        };
    }
    if (docType === 'gift_remission') {
        return {
            label: 'Remisión Obsequio',
            title: 'Remisión de Obsequio ($0 COP)',
            bg: '#FDF4FF',
            color: '#A21CAF',
            border: '#F0ABFC'
        };
    }
    if (remissionWithPrices === false) {
        return {
            label: 'Remisión sin Precios',
            title: 'Remisión Ciega Oficial (Sin Precios / Solo Kilos)',
            bg: '#F8FAFC',
            color: '#475569',
            border: '#CBD5E1'
        };
    }
    return {
        label: 'Remisión con Precios',
        title: 'Remisión Valorizada Oficial (Con Precios y Totales)',
        bg: '#EFF6FF',
        color: '#1D4ED8',
        border: '#93C5FD'
    };
};

interface Lead {
    id: string;
    company_name?: string;
    nit?: string;
    contact_name: string;
    phone: string;
    email?: string;
    status: string;
    notes?: string;
    business_type?: string;
    business_size?: string;
    latitude?: number;
    longitude?: number;
    address?: string;
    municipality?: string;
    last_contact_date?: string;
    next_contact_date?: string;
    contact_count?: number;
    logistics_data?: LogisticsData;
    created_at: string;
}

interface PricingModel {
    id: string;
    name: string;
    base_margin_percent: number;
    description?: string;
}

interface Order {
    id: string;
    total: number;
    profile_id?: string;
    is_b2b: boolean;
}

function splitContactName(fullName: string): { firstName: string; lastName: string } {
    const clean = (fullName || '').trim();
    if (!clean) return { firstName: '', lastName: '' };
    const parts = clean.split(/\s+/).filter(Boolean);
    if (parts.length === 1) return { firstName: parts[0], lastName: '' };
    if (parts.length === 2) return { firstName: parts[0], lastName: parts[1] };
    if (parts.length === 3) return { firstName: `${parts[0]} ${parts[1]}`, lastName: parts[2] };
    // 4 o más palabras: las dos primeras como nombres, el resto como apellidos
    return { firstName: `${parts[0]} ${parts[1]}`, lastName: parts.slice(2).join(' ') };
}

export default function ClientsModule({ initialTab }: { initialTab?: string } = {}) {
    const { profile } = useAuth();
    const [roles, setRoles] = useState<any[]>([]);

    const hasEditPermission = () => {
        if (!profile) return false;
        if (profile.role === 'admin' || profile.role === 'sys_admin') return true;
        return checkUserPermission(profile, 'admin.clients.edit', roles) || 
               checkUserPermission(profile, 'admin.commercial.clients.edit', roles) || 
               checkUserPermission(profile, 'admin.commercial.clients', roles) ||
               checkUserPermission(profile, 'admin.clients', roles) ||
               checkUserPermission(profile, 'admin.commercial', roles);
    };

    const [activeTab, setActiveTab] = useState(initialTab || 'b2b');

    useEffect(() => {
        if (initialTab && ['b2b', 'leads', 'agreements', 'b2c'].includes(initialTab)) {
            setActiveTab(initialTab);
        }
    }, [initialTab]);

    useEffect(() => {
        if (typeof window !== 'undefined') {
            const params = new URLSearchParams(window.location.search);
            const ct = params.get('clientTab');
            if (ct && ['b2b', 'leads', 'agreements', 'b2c'].includes(ct)) {
                setActiveTab(ct);
            }
        }
    }, []);

    const [hoveredTab, setHoveredTab] = useState<string | null>(null);
    const [clientsB2B, setClientsB2B] = useState<Profile[]>([]);
    const [clientsB2C, setClientsB2C] = useState<Profile[]>([]);
    const [leads, setLeads] = useState<Lead[]>([]);
    const [pricingModels, setPricingModels] = useState<PricingModel[]>([]);
    const [orders, setOrders] = useState<Order[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [isFormModalOpen, setIsFormModalOpen] = useState(false);
    const [isLeadModalOpen, setIsLeadModalOpen] = useState(false);
    const [editTarget, setEditTarget] = useState<Partial<Profile> | null>(null);
    const [viewMode, setViewMode] = useState<'grid' | 'list'>('list');
    const [showHelpTooltip, setShowHelpTooltip] = useState(false);
    const [isNicknameModalOpen, setIsNicknameModalOpen] = useState(false);
    const [nicknameClientId, setNicknameClientId] = useState<string | null>(null);
    const [isBulkModalOpen, setIsBulkModalOpen] = useState(false);
    const [dragging, setDragging] = useState(false);
    const [selectedFile, setSelectedFile] = useState<File | null>(null);
    const [isFormReadOnly, setIsFormReadOnly] = useState(false);
    const [allowSundayDeliveries, setAllowSundayDeliveries] = useState<boolean>(false);
    const [allowHolidayDeliveries, setAllowHolidayDeliveries] = useState<boolean>(false);

    // Lead Conversion Modal State
    const [conversionLead, setConversionLead] = useState<Lead | null>(null);
    const [conversionCompanyName, setConversionCompanyName] = useState('');
    const [conversionNit, setConversionNit] = useState('');
    const [conversionPhone, setConversionPhone] = useState('');
    const [conversionAddress, setConversionAddress] = useState('');
    const [conversionCreateAgreement, setConversionCreateAgreement] = useState(false);
    const [conversionStartDate, setConversionStartDate] = useState(getBogotaDateString());
    const [conversionDurationValue, setConversionDurationValue] = useState<number>(2);
    const [conversionDurationUnit, setConversionDurationUnit] = useState<string>('weeks');
    const [conversionFile, setConversionFile] = useState<File | null>(null);
    const [conversionItems, setConversionItems] = useState<{ accounting_id: string; unit_price: number; product_name?: string }[]>([]);
    const [converting, setConverting] = useState(false);
    const [parsingFile, setParsingFile] = useState(false);

    // SKU Scarcity Control States
    const [scarcityLockedMap, setScarcityLockedMap] = useState<Record<string, { id: string; sku: string; name: string; disabledAt: string; message: string; disabledBy: string }>>({});
    const [isScarcityModalOpen, setIsScarcityModalOpen] = useState(false);
    const [scarcityProductSearch, setScarcityProductSearch] = useState('');
    const [scarcitySearchResults, setScarcitySearchResults] = useState<any[]>([]);
    const [selectedScarcityProduct, setSelectedScarcityProduct] = useState<any | null>(null);
    const [scarcityCustomMessage, setScarcityCustomMessage] = useState('Insumo temporalmente agotado por escasez en el mercado. Notificaremos su disponibilidad tan pronto se restablezca el abastecimiento.');
    const [isScarcitySaving, setIsScarcitySaving] = useState(false);
    const [isSearchingScarcity, setIsSearchingScarcity] = useState(false);

    // Table Header Dropdown Filters State (Like Maestro SKU)
    const [openHeaderDropdown, setOpenHeaderDropdown] = useState<string | null>(null);
    const [filterStructureHeader, setFilterStructureHeader] = useState<string>('all');
    const [filterLocationHeader, setFilterLocationHeader] = useState<string>('all');
    const [filterStatusHeader, setFilterStatusHeader] = useState<string>(initialTab === 'leads' ? 'all' : 'activo');
    const [filterAgreementGpsHeader, setFilterAgreementGpsHeader] = useState<string>('all');
    const [filterDevHeader, setFilterDevHeader] = useState<string>('all');

    useEffect(() => {
        if (activeTab === 'leads') {
            setFilterStatusHeader('all');
        } else if (['new', 'contacted', 'converted', 'rejected', 'all'].includes(filterStatusHeader)) {
            setFilterStatusHeader('activo');
        }
    }, [activeTab]);

    useEffect(() => {
        const handleClickOutside = () => setOpenHeaderDropdown(null);
        window.addEventListener('click', handleClickOutside);
        return () => window.removeEventListener('click', handleClickOutside);
    }, []);

    const availableLocations = useMemo(() => {
        const currentList = activeTab === 'b2b' ? clientsB2B : activeTab === 'b2c' ? clientsB2C : leads;
        const locs = new Set<string>();
        currentList.forEach((c: any) => {
            const raw = c.municipality || c.city;
            if (raw && typeof raw === 'string' && raw.trim() && raw !== '---') {
                locs.add(normalizeCityName(raw));
            }
        });
        return Array.from(locs).sort((a, b) => a.localeCompare(b));
    }, [activeTab, clientsB2B, clientsB2C, leads]);

    const hasActiveHeaderFilters = filterStructureHeader !== 'all' || filterLocationHeader !== 'all' || (activeTab === 'leads' ? filterStatusHeader !== 'all' : (filterStatusHeader !== 'activo' && filterStatusHeader !== 'all')) || filterAgreementGpsHeader !== 'all' || filterDevHeader !== 'all';

    const clearAllHeaderFilters = () => {
        setFilterStructureHeader('all');
        setFilterLocationHeader('all');
        setFilterStatusHeader(activeTab === 'leads' ? 'all' : 'activo');
        setFilterAgreementGpsHeader('all');
        setFilterDevHeader('all');
        setOpenHeaderDropdown(null);
    };

    useEffect(() => {
        fetchData();

        const channel = supabase
            .channel('clients-agreements-live-sync')
            .on('postgres_changes', { event: '*', schema: 'public', table: 'quotes' }, () => {
                fetchData();
            })
            .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => {
                fetchData();
            })
            .subscribe();

        return () => {
            supabase.removeChannel(channel);
        };
    }, []);

    const [scarcityFocusedIndex, setScarcityFocusedIndex] = useState(-1);

    const formatCategoryName = (cat: string) => {
        if (!cat) return 'General';
        const map: Record<string, string> = {
            'TU': 'Tubérculo',
            'HO': 'Hortaliza',
            'LA': 'Lácteo',
            'DE': 'Despensa',
            'FR': 'Fruta',
            'VE': 'Verdura',
            'AB': 'Abarrotes',
            'HI': 'Hierba'
        };
        return map[cat.toUpperCase()] || cat;
    };

    // Product Search for Scarcity Modal
    useEffect(() => {
        if (!scarcityProductSearch || scarcityProductSearch.trim().length < 2) {
            setScarcitySearchResults([]);
            setIsSearchingScarcity(false);
            setScarcityFocusedIndex(-1);
            return;
        }

        setIsSearchingScarcity(true);
        const timer = setTimeout(async () => {
            try {
                const q = scarcityProductSearch.trim();
                const isNum = /^\d+$/.test(q);

                let query = supabase
                    .from('products')
                    .select('id, name, sku, accounting_id, category, unit_of_measure')
                    .eq('is_active', true);

                if (isNum) {
                    query = query.or(`accounting_id.eq.${parseInt(q, 10)},name.ilike.%${q}%,sku.ilike.%${q}%`);
                } else {
                    query = query.or(`name.ilike.%${q}%,sku.ilike.%${q}%`);
                }

                const { data, error } = await query.limit(20);
                if (error) throw error;

                setScarcitySearchResults(data || []);
                setScarcityFocusedIndex(data && data.length > 0 ? 0 : -1);
            } catch (err) {
                console.error('Error searching products for scarcity:', err);
                setScarcitySearchResults([]);
                setScarcityFocusedIndex(-1);
            } finally {
                setIsSearchingScarcity(false);
            }
        }, 200);

        return () => clearTimeout(timer);
    }, [scarcityProductSearch]);

    const scarcityItemRefs = useRef<Record<number, HTMLDivElement | null>>({});

    useEffect(() => {
        if (scarcityFocusedIndex >= 0 && scarcityItemRefs.current[scarcityFocusedIndex]) {
            scarcityItemRefs.current[scarcityFocusedIndex]?.scrollIntoView({
                block: 'nearest',
                behavior: 'smooth'
            });
        }
    }, [scarcityFocusedIndex]);

    const handleScarcityKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
        if (scarcitySearchResults.length === 0) return;

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            setScarcityFocusedIndex(prev => (prev < scarcitySearchResults.length - 1 ? prev + 1 : 0));
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setScarcityFocusedIndex(prev => (prev > 0 ? prev - 1 : scarcitySearchResults.length - 1));
        } else if (e.key === 'Enter' || e.key === 'Tab') {
            e.preventDefault();
            const targetIdx = scarcityFocusedIndex >= 0 && scarcityFocusedIndex < scarcitySearchResults.length ? scarcityFocusedIndex : 0;
            const targetProd = scarcitySearchResults[targetIdx];
            if (targetProd) {
                setSelectedScarcityProduct(targetProd);
                setScarcitySearchResults([]);
                setScarcityFocusedIndex(-1);
            }
        } else if (e.key === 'Escape') {
            setScarcitySearchResults([]);
            setScarcityFocusedIndex(-1);
        }
    };

    const handleLockSkuByScarcity = async () => {
        if (!selectedScarcityProduct) {
            alert('Por favor selecciona un producto para deshabilitar.');
            return;
        }
        setIsScarcitySaving(true);
        try {
            const prodId = selectedScarcityProduct.id;
            const nowIso = new Date().toISOString();
            const userTag = profile?.contact_name || (profile as any)?.email || 'Comercial';

            const newRecord = {
                id: prodId,
                sku: selectedScarcityProduct.sku || 'N/A',
                accounting_id: selectedScarcityProduct.accounting_id || selectedScarcityProduct.sku || 'N/A',
                category: selectedScarcityProduct.category || 'General',
                name: selectedScarcityProduct.name,
                disabledAt: nowIso,
                message: scarcityCustomMessage.trim() || 'Insumo temporalmente agotado por escasez en el mercado. Notificaremos su disponibilidad tan pronto se restablezca el abastecimiento.',
                disabledBy: userTag
            };

            const updatedMap = {
                ...scarcityLockedMap,
                [prodId]: newRecord
            };

            // 1. Guardar en app_settings
            const { error: setErr } = await supabase
                .from('app_settings')
                .upsert({
                    key: 'scarcity_locked_skus',
                    value: JSON.stringify(updatedMap),
                    description: 'SKUs bloqueados temporalmente por escasez de mercado'
                }, { onConflict: 'key' });

            if (setErr) throw setErr;

            // 2. Auditoría de Seguridad
            await logAuditEventClient({
                action: 'UPDATE_products',
                module: 'PRODUCTS',
                details: {
                    record_id: prodId,
                    product_name: selectedScarcityProduct?.name || null,
                    changes: {
                        scarcity_status: {
                            old: 'active',
                            new: 'temp_disabled_scarcity',
                        },
                    },
                    message: newRecord.message,
                },
            });

            setScarcityLockedMap(updatedMap);
            setIsScarcityModalOpen(false);
            setSelectedScarcityProduct(null);
            setScarcityProductSearch('');

            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(`${selectedScarcityProduct.name} bloqueado por escasez. Tarea de reactivación creada.`, 'success');
            }
        } catch (err: any) {
            console.error('Error locking SKU:', err);
            alert('Error al bloquear SKU: ' + err.message);
        } finally {
            setIsScarcitySaving(false);
        }
    };

    const handleReactivateSku = async (prodId: string, prodName: string) => {
        if (!confirm(`¿Confirmas la reactivación en mercado de "${prodName}"? Volverá a estar disponible en todos los canales.`)) return;

        try {
            const updatedMap = { ...scarcityLockedMap };
            delete updatedMap[prodId];

            // 1. Guardar en app_settings
            const { error: setErr } = await supabase
                .from('app_settings')
                .upsert({
                    key: 'scarcity_locked_skus',
                    value: JSON.stringify(updatedMap),
                    description: 'SKUs bloqueados temporalmente por escasez de mercado'
                }, { onConflict: 'key' });

            if (setErr) throw setErr;

            // 2. Auditoría de Seguridad
            await logAuditEventClient({
                action: 'UPDATE_products',
                module: 'PRODUCTS',
                details: {
                    record_id: prodId,
                    product_name: prodName,
                    changes: {
                        scarcity_status: {
                            old: 'temp_disabled_scarcity',
                            new: 'active',
                        },
                    },
                },
            });

            setScarcityLockedMap(updatedMap);
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(`"${prodName}" reactivado con éxito en todos los canales.`, 'success');
            }
        } catch (err: any) {
            console.error('Error reactivando SKU:', err);
            alert('Error al reactivar SKU: ' + err.message);
        }
    };

    const fetchData = async () => {
        setLoading(true);
        try {
            // 1. Clientes B2B (Profiles)
            const { data: b2bData } = await supabase
                .from('profiles')
                .select('*')
                .eq('role', 'b2b_client')
                .order('created_at', { ascending: false });

            // 2. Leads (Prospectos)
            const { data: leadData } = await supabase
                .from('leads')
                .select('*')
                .order('created_at', { ascending: false });

            // 3. Modelos de Precios
            const { data: pmData } = await supabase
                .from('pricing_models')
                .select('*')
                .order('name', { ascending: true });

            const { data: b2cData } = await supabase
                .from('profiles')
                .select('*')
                .in('role', ['b2c_client', 'client'])
                .order('created_at', { ascending: false });
            
            // 5. Órdenes para ventas
            const { data: orderData } = await supabase
                .from('orders')
                .select('id, total, profile_id');

            // 6. Acuerdos Activos (Camino 3 Individual + Camino 2 Listas Maestras)
            const [{ data: agreementData }, { data: samData }, { data: samcData }] = await Promise.all([
                supabase
                    .from('quotes')
                    .select('client_id, valid_until')
                    .eq('status', 'agreement'),
                supabase
                    .from('special_agreement_models')
                    .select('id, name, valid_until')
                    .eq('is_active', true),
                supabase
                    .from('special_agreement_model_clients')
                    .select('model_id, client_id')
            ]);

            const samById = new Map<string, { name: string; valid_until: string | null }>();
            (samData || []).forEach((m: any) => {
                samById.set(m.id, { name: m.name, valid_until: m.valid_until || null });
            });
            const camino2Agreements: Array<{ client_id: string; valid_until: string | null; model_name: string; is_camino2: boolean }> = [];
            (samcData || []).forEach((row: any) => {
                const mod = samById.get(row.model_id);
                if (row.client_id && mod) {
                    camino2Agreements.push({
                        client_id: row.client_id,
                        valid_until: mod.valid_until,
                        model_name: mod.name,
                        is_camino2: true
                    });
                }
            });
            setSpecialModelAgreements(camino2Agreements);
            
            // 7. SKUs Bloqueados por Escasez, Roles & Reglas Globales de Entrega
            const { data: settingsData } = await supabase
                .from('app_settings')
                .select('key, value')
                .in('key', ['scarcity_locked_skus', 'allow_sunday_deliveries', 'allow_holiday_deliveries', 'system_roles']);

            if (settingsData) {
                const rolesRow = settingsData.find(s => s.key === 'system_roles');
                if (rolesRow && rolesRow.value) {
                    try {
                        setRoles(JSON.parse(rolesRow.value));
                    } catch (e) {
                        console.error('Error parsing system_roles in ClientsModule:', e);
                    }
                }

                const scarcityRow = settingsData.find(s => s.key === 'scarcity_locked_skus');
                if (scarcityRow && scarcityRow.value) {
                    try {
                        setScarcityLockedMap(JSON.parse(scarcityRow.value));
                    } catch(e) {
                        console.error('Error parsing scarcity_locked_skus setting:', e);
                    }
                } else {
                    setScarcityLockedMap({});
                }

                setAllowSundayDeliveries(settingsData.find(s => s.key === 'allow_sunday_deliveries')?.value === 'true');
                setAllowHolidayDeliveries(settingsData.find(s => s.key === 'allow_holiday_deliveries')?.value === 'true');
            }

            const normalizeProfile = (p: any) => ({
                ...p,
                phone: p.phone || p.contact_phone || '',
                is_active: p.is_active !== false
            });
            setClientsB2B((b2bData || []).map(normalizeProfile));
            setClientsB2C((b2cData || []).map(normalizeProfile));
            setLeads(leadData || []);
            setPricingModels(pmData || []);
            const b2bIdSet = new Set((b2bData || []).map((c: any) => c.id));
            setOrders((orderData || []).map((o: any) => ({
                id: o.id,
                total: o.total,
                profile_id: o.profile_id,
                is_b2b: o.profile_id ? b2bIdSet.has(o.profile_id) : false
            })));
            setAllAgreements(agreementData || []);
        } catch (error) {
            console.error('Error fetching client data:', error);
        } finally {
            setLoading(false);
        }
    };

    const [allAgreements, setAllAgreements] = useState<any[]>([]);
    const [specialModelAgreements, setSpecialModelAgreements] = useState<Array<{ client_id: string; valid_until: string | null; model_name: string; is_camino2: boolean }>>([]);

    const getAgreementInfo = (clientId: string, parentId?: string): {
        status: 'active' | 'warning' | 'expired' | 'none';
        daysRemaining: number | null;
        validUntil: string | null;
        isInherited: boolean;
    } => {
        const combinedPool = [...allAgreements, ...specialModelAgreements];
        let clientAgreements = combinedPool.filter(a => a.client_id === clientId);
        let isInherited = false;
        if (clientAgreements.length === 0 && parentId) {
            clientAgreements = combinedPool.filter(a => a.client_id === parentId);
            if (clientAgreements.length > 0) isInherited = true;
        }
        if (clientAgreements.length === 0) {
            return { status: 'none', daysRemaining: null, validUntil: null, isInherited: false };
        }
        
        const todayStr = getBogotaDateString();

        // Sort by valid_until descending to prioritize most recent agreement
        const sorted = [...clientAgreements].sort((a, b) => {
            if (!a.valid_until) return 1;
            if (!b.valid_until) return -1;
            return new Date(b.valid_until).getTime() - new Date(a.valid_until).getTime();
        });
        const latest = sorted[0];

        if (!latest.valid_until) {
            return { status: 'active', daysRemaining: null, validUntil: null, isInherited };
        }

        const cleanDateStr = getBogotaDateString(latest.valid_until);
        const diffDays = diffBogotaDays(todayStr, cleanDateStr);

        if (diffDays < 0) {
            return { status: 'expired', daysRemaining: diffDays, validUntil: latest.valid_until, isInherited };
        }

        // Umbral exacto solicitado: cuando falten 5 días o menos
        if (diffDays <= 5) {
            return { status: 'warning', daysRemaining: diffDays, validUntil: latest.valid_until, isInherited };
        }

        return { status: 'active', daysRemaining: diffDays, validUntil: latest.valid_until, isInherited };
    };

    const getAgreementStatus = (clientId: string, parentId?: string): 'active' | 'warning' | 'expired' | 'none' => {
        return getAgreementInfo(clientId, parentId).status;
    };

    const isAgreementInherited = (clientId: string, parentId?: string) => {
        const combinedPool = [...allAgreements, ...specialModelAgreements];
        const hasOwn = combinedPool.some(a => a.client_id === clientId);
        return !hasOwn && !!parentId && combinedPool.some(a => a.client_id === parentId);
    };

    const handleUpdateLeadStatus = async (id: string, newStatus: string) => {
        if (newStatus === 'converted') {
            const lead = leads.find(l => l.id === id);
            if (lead) {
                let parsedAddress = lead.address || '';
                let parsedNit = lead.nit ? String(lead.nit) : '';
                if (!parsedAddress) {
                    const notesText = lead.notes || '';
                    if (notesText.includes('ORIG:')) {
                        const origMatch = notesText.match(/ORIG:\s*([^|]+)/);
                        if (origMatch) parsedAddress = origMatch[1].trim();
                    }
                }
                setConversionLead(lead);
                setConversionCompanyName(lead.company_name || lead.contact_name || '');
                setConversionNit(parsedNit);
                setConversionPhone(lead.phone || '');
                setConversionAddress(parsedAddress);
                setConversionCreateAgreement(false);
                setConversionStartDate(getBogotaDateString());
                setConversionDurationValue(2);
                setConversionDurationUnit('weeks');
                setConversionFile(null);
                setConversionItems([]);
                return;
            }
        }

        const { error } = await supabase
            .from('leads')
            .update({ status: newStatus })
            .eq('id', id);

        if (error) {
            window.showToast?.('Error al actualizar lead', 'error');
        } else {
            setLeads(leads.map(l => l.id === id ? { ...l, status: newStatus } : l));
            window.showToast?.('Estado de lead actualizado', 'success');
        }
    };

    const handleUpdateDevVerified = async (clientId: string, isVerified: boolean) => {
        const client = clientsB2B.find(c => c.id === clientId) || clientsB2C.find(c => c.id === clientId);
        const updatedTags = isVerified 
            ? Array.from(new Set([...(client?.tags || []), 'verified_dev']))
            : (client?.tags || []).filter(t => t !== 'verified_dev');

        setClientsB2B(prev => prev.map(c => c.id === clientId ? { ...c, is_verified_dev: isVerified, tags: updatedTags } : c));
        setClientsB2C(prev => prev.map(c => c.id === clientId ? { ...c, is_verified_dev: isVerified, tags: updatedTags } : c));

        let { error } = await supabase
            .from('profiles')
            .update({ is_verified_dev: isVerified, tags: updatedTags })
            .eq('id', clientId);

        if (error && error.message?.includes('column "is_verified_dev" does not exist')) {
            await supabase
                .from('profiles')
                .update({ tags: updatedTags })
                .eq('id', clientId);
        }

        window.showToast?.(isVerified ? 'Cliente marcado como REVISADO (Dev)' : 'Cliente marcado como PENDIENTE (Dev)', 'success');
    };

    const downloadConversionTemplate = async () => {
        try {
            const { data: costMatrixData } = await supabase
                .from('commercial_cost_matrix')
                .select('product_id, manual_cost')
                .eq('is_active', true);
            const costMap: Record<string, number> = {};
            (costMatrixData || []).forEach((c: any) => {
                if (c.manual_cost) costMap[c.product_id] = Number(c.manual_cost);
            });

            const { data: products, error } = await supabase
                .from('products')
                .select('id, accounting_id, name, unit_of_measure')
                .eq('is_active', true)
                .order('name');
            
            if (error) throw error;
            if (!products || products.length === 0) {
                window.showToast?.('No se encontraron productos activos', 'error');
                return;
            }
            
            const rows = products.map(p => ({
                'ID Producto (Cod. Contable)': p.accounting_id,
                'Nombre del Producto': p.name,
                'U.M.': p.unit_of_measure || 'Unidad',
                'Costo Base (Referencia)': costMap[p.id] || 0,
                'Precio Acordado': ''
            }));
            
            const XLSX = await import('xlsx');
            const worksheet = XLSX.utils.json_to_sheet(rows);
            const workbook = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(workbook, worksheet, 'Plantilla Precios B2B');
            XLSX.writeFile(workbook, 'Plantilla_Acuerdo_Comercial.xlsx');
            window.showToast?.('Plantilla descargada con éxito', 'success');
        } catch (err: any) {
            console.error(err);
            window.showToast?.('Error al descargar plantilla: ' + err.message, 'error');
        }
    };

    const handleConversionFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        
        setConversionFile(file);
        setParsingFile(true);
        
        const reader = new FileReader();
        reader.onload = async (evt) => {
            try {
                const XLSX = await import('xlsx');
                const bstr = evt.target?.result;
                const wb = XLSX.read(bstr, { type: 'binary' });
                const wsname = wb.SheetNames[0];
                const ws = wb.Sheets[wsname];
                
                const parsedItems = extractRowsFromExcelSheet(ws, XLSX);
                
                setConversionItems(parsedItems);
                window.showToast?.(`Se cargaron ${parsedItems.length} productos válidos desde el Excel`, 'success');
            } catch (err: any) {
                console.error(err);
                window.showToast?.(err.message || 'Error al procesar el archivo Excel', 'error');
                setConversionFile(null);
                setConversionItems([]);
            } finally {
                setParsingFile(false);
            }
        };
        reader.readAsBinaryString(file);
    };

    const handleConversionSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!conversionLead) return;
        
        setConverting(true);
        try {
            const { data: newProfile, error: profileErr } = await supabase
                .from('profiles')
                .insert({
                    company_name: conversionCompanyName,
                    contact_name: conversionLead.contact_name,
                    email: conversionLead.email,
                    phone: conversionPhone,
                    address: conversionAddress,
                    nit: conversionNit ? parseInt(conversionNit.replace(/[^0-9]/g, '')) : null,
                    role: 'b2b_client',
                    is_active: true
                })
                .select()
                .single();
                
            if (profileErr) throw profileErr;
            
            const { error: leadErr } = await supabase
                .from('leads')
                .update({ status: 'converted' })
                .eq('id', conversionLead.id);
                
            if (leadErr) throw leadErr;
            
            window.showToast?.('Prospecto convertido a cliente con éxito', 'success');
            setConversionLead(null);
            
            fetchData();
        } catch (err: any) {
            console.error(err);
            window.showToast?.('Error en conversión: ' + err.message, 'error');
        } finally {
            setConverting(false);
        }
    };

    const handleUpdatePricingModel = async (clientId: string, modelId: string) => {
        const client = clientsB2B.find(c => c.id === clientId);
        
        // DOBLE CONFIRMACIÓN (Crítica para integridad de datos)
        if (client?.pricing_model_id && modelId !== client.pricing_model_id) {
            const currentModel = pricingModels.find(m => m.id === client.pricing_model_id);
            const newModel = pricingModels.find(m => m.id === modelId);
            
            // Primera confirmación
            const confirm1 = window.confirm(
                `¿Deseas cambiar el modelo de precios de este cliente?\n\n` +
                `Actual: ${currentModel?.name || 'Varios'}\n` +
                `Nuevo: ${newModel?.name || 'Ninguno'}\n\n` +
                `Esta acción afectará los márgenes de las futuras cotizaciones.`
            );
            if (!confirm1) return;

            // Segunda confirmación (Énfasis en la criticidad)
            const confirm2 = window.confirm(
                `ATENCIÓN: Esta acción es CRÍTICA.\n\n` +
                `El cambio de modelo re-estructurará cómo se calculan los precios para este cliente. ¿Estás absolutamente seguro de proceder?`
            );
            if (!confirm2) return;
        }

        const { error } = await supabase
            .from('profiles')
            .update({ pricing_model_id: modelId || null })
            .eq('id', clientId);

        if (error) {
            window.showToast?.('Error al actualizar el modelo', 'error');
        } else {
            setClientsB2B(clientsB2B.map(c => c.id === clientId ? { ...c, pricing_model_id: modelId } : c));
            window.showToast?.('Modelo de precios actualizado', 'success');
        }
    };

    const handleUpdateLeadContact = async (id: string, contactMade: boolean = true) => {
        const lead = leads.find(l => l.id === id);
        if (!lead) return;

        const { error } = await supabase
            .from('leads')
            .update({ 
                last_contact_date: new Date().toISOString(),
                contact_count: (lead.contact_count || 0) + (contactMade ? 1 : 0),
                status: lead.status === 'new' ? 'contacted' : lead.status
            })
            .eq('id', id);

        if (error) {
            window.showToast?.('Error al registrar contacto', 'error');
        } else {
            setLeads(leads.map(l => l.id === id ? { 
                ...l, 
                last_contact_date: new Date().toISOString(),
                contact_count: (l.contact_count || 0) + (contactMade ? 1 : 0),
                status: l.status === 'new' ? 'contacted' : l.status
            } : l));
            window.showToast?.('Contacto registrado con éxito', 'success');
        }
    };

    const handleScheduleLeadTask = async (id: string, date: string) => {
        const { error } = await supabase
            .from('leads')
            .update({ next_contact_date: date })
            .eq('id', id);

        if (error) {
            window.showToast?.('Error al programar tarea', 'error');
        } else {
            setLeads(leads.map(l => l.id === id ? { ...l, next_contact_date: date } : l));
            window.showToast?.('Tarea programada', 'success');
        }
    };

    const handleViewDetails = (client: Profile) => {
        setEditTarget(client);
        setIsFormReadOnly(true);
        setIsFormModalOpen(true);
    };

    const handleEditClient = (client: Profile) => {
        setEditTarget(client);
        setIsFormReadOnly(false);
        setIsFormModalOpen(true);
    };

    const handleCreateClient = (role: 'b2b_client' | 'b2c_client' = 'b2b_client') => {
        setEditTarget({ role }); // Send role even if new
        setIsFormReadOnly(false);
        setIsFormModalOpen(true);
    };

    const downloadClientsMaster = async () => {
        const XLSX = await import('xlsx');
        // Ordenamiento Jerárquico: Matriz primero, sucursales vinculadas inmediatamente abajo
        const sortedClients: Profile[] = [];
        const addedIds = new Set<string>();

        // 1. Matrices y sus sucursales (DEBT-003: Indexado O(1) por parent_id)
        const branchesByParentId = new Map<string, Profile[]>();
        for (const c of clientsB2B) {
            if (c.parent_id) {
                const list = branchesByParentId.get(c.parent_id);
                if (list) list.push(c);
                else branchesByParentId.set(c.parent_id, [c]);
            }
        }
        const parents = clientsB2B.filter(c => c.is_corporate_parent);
        parents.forEach(parent => {
            sortedClients.push(parent);
            addedIds.add(parent.id);
            
            const branches = branchesByParentId.get(parent.id) || [];
            branches.forEach(b => {
                sortedClients.push(b);
                addedIds.add(b.id);
            });
        });

        // 2. Clientes B2B independientes (sin matriz)
        clientsB2B.forEach(c => {
            if (!addedIds.has(c.id)) {
                sortedClients.push(c);
                addedIds.add(c.id);
            }
        });

        // 3. Clientes B2C (Hogar)
        clientsB2C.forEach(c => {
            if (!addedIds.has(c.id)) {
                sortedClients.push(c);
                addedIds.add(c.id);
            }
        });

        // Tab 1: Clientes Base
        const exportData = sortedClients.map(c => {
            const parent = clientsB2B.find(p => p.id === c.parent_id);
            const pModel = pricingModels.find(m => m.id === c.pricing_model_id);
            const isBranch = !!c.parent_id && !c.is_corporate_parent;

            let jerarquiaVisual = 'INDEPENDIENTE';
            if (c.role === 'b2c_client') jerarquiaVisual = 'HOGAR';
            else if (c.is_corporate_parent) jerarquiaVisual = 'CASA MATRIZ';
            else if (isBranch) jerarquiaVisual = '  ↳ SUCURSAL';

            return {
                Estado: c.is_active !== false ? 'ACTIVO' : 'INACTIVO',
                Revisado_Dev: (c.is_verified_dev || (c.tags && c.tags.includes('verified_dev'))) ? 'SI' : 'NO',
                Tags: Array.isArray(c.tags) ? c.tags.join(',') : '',
                Permite_Fuera_Convenio: (c as any).allow_off_agreement_purchases !== false ? 'SI' : 'NO',
                Override_Matriz_Convenio: (c as any).override_parent_off_agreement ? 'SI' : 'NO',
                Jerarquia_Visual: jerarquiaVisual,
                ID_INTERNO: c.id,
                NIT_CEDULA: c.nit || '',
                Nombre_Comercial: c.company_name || c.contact_name || '',
                Razon_Social: c.razon_social || c.company_name || '',
                Nombres_Contacto: splitContactName(c.contact_name || '').firstName,
                Apellidos_Contacto: splitContactName(c.contact_name || '').lastName,
                Nombre_Contacto: c.contact_name || '',
                Telefono: c.phone || c.contact_phone || '',
                Email: c.email || '',
                Email_Notificacion_2: (c as any).email_2 || '',
                Email_Notificacion_3: (c as any).email_3 || '',
                Direccion: c.address || '',
                Complemento_Direccion: (c as any).address_complement || '',
                Ciudad: c.city || 'Bogotá',
                Municipio: c.municipality || c.city || 'Bogotá',
                Departamento: c.department || 'Cundinamarca',
                Tipo_Cliente: c.role === 'b2c_client' ? 'HOGAR' : 'INSTITUCIONAL',
                Modelo_Precios_Nombre: pModel ? pModel.name : (isBranch ? 'HEREDADO_MATRIZ' : ''),
                
                // Jerarquía Comercial
                Es_Matriz: c.is_corporate_parent ? 'SI' : 'NO',
                NIT_Matriz_Padre: parent?.nit || '',
                Nombre_Matriz_Padre: parent?.company_name || '',
                Codigo_Sucursal: c.branch_id || '',
                Rol_Corporativo: c.corporate_role || '',

                // Configuración Financiera y Facturación (Institucional / Matriz)
                Cupo_Credito: c.credit_limit || 0,
                Condicion_Pago: c.payment_terms || 'Contado',
                Responsable_IVA: c.iva_responsible ? 'SI' : 'NO',
                Gran_Contribuyente: c.is_gran_contribuyente ? 'SI' : 'NO',
                Autorretenedor: c.is_autorretenedor ? 'SI' : 'NO',
                Regimen_Simple: c.is_regimen_simple ? 'SI' : 'NO',
                Actividad_Economica: c.economic_activity_code || '',
                Correos_Facturacion_Adicionales: c.additional_billing_emails || '',

                // Contacto Cartera (Institucional / Matriz)
                Responsable_Cartera: c.collection_responsible_name || '',
                Email_Cartera: c.collection_responsible_email || '',
                Telefono_Cartera: c.collection_responsible_phone || '',

                // Referencias Comerciales
                Ref_Comercial_1_Nombre: c.comm_ref_1_name || '',
                Ref_Comercial_1_NIT: c.comm_ref_1_nit || '',
                Ref_Comercial_1_Telefono: c.comm_ref_1_phone || '',
                Ref_Comercial_1_Email: c.comm_ref_1_email || '',
                Ref_Comercial_2_Nombre: c.comm_ref_2_name || '',
                Ref_Comercial_2_NIT: c.comm_ref_2_nit || '',
                Ref_Comercial_2_Telefono: c.comm_ref_2_phone || '',
                Ref_Comercial_2_Email: c.comm_ref_2_email || '',

                // Operaciones y Logística (Sucursal / Hogar)
                Requiere_Canastillas: c.needs_crates ? 'SI' : 'NO',
                Tipo_Documento: c.document_type || 'invoice', // invoice | remission
                Imprimir_Factura_Fisica: c.print_invoice ? 'SI' : 'NO',
                Remision_Con_Precios: c.remission_with_prices ? 'SI' : 'NO',
                Restricciones_Entrega: c.delivery_restrictions || '',
                Copias_Remision: c.remission_copies || 2,
                Latitud: c.latitude || '',
                Longitud: c.longitude || '',
                URL_RUT: c.rut_url || '',
                URL_Camara_Comercio: c.mercantile_registry_url || '',
                
                // Códigos ERP de Integración
                Codigo_ZR: c.id_zr || '',
                Codigo_LP: c.id_lp || '',
                Dias_Pago: c.payment_days || 0
            };
        });

        // Tab 2: Guía de Datos
        const guideHeaders = ["Campo Excel", "Requerido", "Aplica A", "Descripción y Valores Permitidos"];
        const guideRows = [
            ["Estado", "NO", "Todos", "ACTIVO = Cuenta habilitada para ventas. INACTIVO = Cuenta archivada/deshabilitada."],
            ["Revisado_Dev", "NO", "Todos", "SI / NO. Estado de revisión técnica dev del cliente."],
            ["ID_INTERNO", "NO", "Todos", "ID único de Supabase. Dejar intacto para actualizar cliente existente. Dejar vacío si es nuevo."],
            ["NIT_CEDULA", "SÍ", "Todos", "NIT de la empresa o Cédula de Ciudadanía."],
            ["Nombre_Comercial", "SÍ", "Todos", "Nombre de fantasía o del negocio."],
            ["Razon_Social", "SÍ (Institucionales)", "Institucional", "Razón social legal para facturación electrónica."],
            ["Nombres_Contacto", "SÍ", "Todos", "Nombre(s) de la persona encargada de compras/recepción."],
            ["Apellidos_Contacto", "SÍ", "Todos", "Apellido(s) de la persona encargada de compras/recepción."],
            ["Nombre_Contacto", "NO", "Todos", "Nombre completo de referencia (opcional si se especifican Nombres y Apellidos)."],
            ["Telefono", "SÍ", "Todos", "Teléfono celular principal."],
            ["Email", "SÍ", "Todos", "Correo electrónico de contacto y recepción."],
            ["Direccion", "SÍ", "Todos", "Dirección de entrega."],
            ["Ciudad", "SÍ", "Todos", "Ciudad (ej: Bogotá, Villavicencio)."],
            ["Municipio", "SÍ", "Todos", "Municipio específico."],
            ["Departamento", "SÍ", "Todos", "Departamento político (ej: Cundinamarca, Meta)."],
            ["Tipo_Cliente", "SÍ", "Todos", "INSTITUCIONAL o HOGAR."],
            ["Modelo_Precios_Nombre", "NO", "Institucional", "Nombre exacto del esquema de precios (ej: Lista Base, Lista VIP)."],
            ["Es_Matriz", "NO", "Institucional", "SI = Si centraliza la facturación y cartera. NO = Si es punto de entrega o independiente."],
            ["NIT_Matriz_Padre", "NO", "Sucursal", "NIT de la casa matriz vinculada."],
            ["Nombre_Matriz_Padre", "NO", "Sucursal", "Nombre de la matriz como referencia."],
            ["Codigo_Sucursal", "NO", "Sucursal", "Código interno de sucursal (ej: SUC-01)."],
            ["Rol_Corporativo", "NO", "Sucursal", "Descripción del rol (ej: Punto de Venta Mall)."],
            ["Cupo_Credito", "NO", "Matriz / Indep.", "Monto máximo en pesos aprobado a crédito."],
            ["Condicion_Pago", "NO", "Matriz / Indep.", "Condición de pago (ej: Contado, 8 Días, 15 Días, 30 Días)."],
            ["Responsable_IVA", "NO", "Matriz / Indep.", "SI / NO."],
            ["Gran_Contribuyente", "NO", "Matriz / Indep.", "SI / NO."],
            ["Autorretenedor", "NO", "Matriz / Indep.", "SI / NO."],
            ["Regimen_Simple", "NO", "Matriz / Indep.", "SI / NO."],
            ["Actividad_Economica", "NO", "Matriz / Indep.", "Código CIIU de actividad económica."],
            ["Correos_Facturacion_Adicionales", "NO", "Matriz / Indep.", "Correos adicionales separados por comas."],
            ["Responsable_Cartera", "NO", "Matriz / Indep.", "Nombre del contacto de contabilidad/pagos."],
            ["Email_Cartera", "NO", "Matriz / Indep.", "Correo de pagos/cartera."],
            ["Telefono_Cartera", "NO", "Matriz / Indep.", "Teléfono de pagos."],
            ["Ref_Comercial_1_Nombre", "NO", "Matriz / Indep.", "Razón social proveedor de referencia 1."],
            ["Ref_Comercial_1_NIT", "NO", "Matriz / Indep.", "NIT ref 1."],
            ["Ref_Comercial_1_Telefono", "NO", "Matriz / Indep.", "Teléfono ref 1."],
            ["Ref_Comercial_1_Email", "NO", "Matriz / Indep.", "Email ref 1."],
            ["Ref_Comercial_2_Nombre", "NO", "Matriz / Indep.", "Razón social proveedor de referencia 2."],
            ["Ref_Comercial_2_NIT", "NO", "Matriz / Indep.", "NIT ref 2."],
            ["Ref_Comercial_2_Telefono", "NO", "Matriz / Indep.", "Teléfono ref 2."],
            ["Ref_Comercial_2_Email", "NO", "Matriz / Indep.", "Email ref 2."],
            ["Requiere_Canastillas", "NO", "Todos", "SI / NO."],
            ["Tipo_Documento", "SÍ", "Todos", "invoice = Factura Electrónica. remission = Remisión."],
            ["Imprimir_Factura_Fisica", "NO", "Todos", "SI / NO."],
            ["Remision_Con_Precios", "NO", "Todos", "SI / NO."],
            ["Restricciones_Entrega", "NO", "Todos", "Horarios y notas logísticas."],
            ["Copias_Remision", "NO", "Todos", "Número de copias físicas."],
            ["Latitud", "NO", "Todos", "Coordenada latitud (ej: 4.6097)."],
            ["Longitud", "NO", "Todos", "Coordenada longitud (ej: -74.0817)."],
            ["URL_RUT", "NO", "Matriz / Indep.", "Enlace al documento RUT."],
            ["URL_Camara_Comercio", "NO", "Matriz / Indep.", "Enlace a Cámara de Comercio."],
            ["Codigo_ZR", "NO", "Todos", "Código de zona ruteo ERP."],
            ["Codigo_LP", "NO", "Todos", "Código lista de precios ERP."],
            ["Dias_Pago", "NO", "Todos", "Días de plazo en número (ej: 15)."]
        ];
        const guideSheetData = [guideHeaders, ...guideRows];

        const workbook = XLSX.utils.book_new();
        const wsClients = XLSX.utils.json_to_sheet(exportData);
        const wsGuide = XLSX.utils.aoa_to_sheet(guideSheetData);

        // Ajustar anchos
        wsClients['!cols'] = Object.keys(exportData[0] || {}).map(() => ({ wch: 20 }));
        wsGuide['!cols'] = [{ wch: 30 }, { wch: 15 }, { wch: 15 }, { wch: 65 }];

        XLSX.utils.book_append_sheet(workbook, wsClients, "Clientes_Master");
        XLSX.utils.book_append_sheet(workbook, wsGuide, "Guia_Campos");

        XLSX.writeFile(workbook, `CRM_Clientes_${getBogotaDateString()}.xlsx`);
        window.showToast?.('Base completa de clientes exportada con éxito', 'success');
    };

    const downloadClientsTemplate = async () => {
        const XLSX = await import('xlsx');
        const headers = [
            "ID_INTERNO", "Estado", "Revisado_Dev", "Tags", "Permite_Fuera_Convenio", "Override_Matriz_Convenio", "Jerarquia_Visual", "NIT_CEDULA", "Nombre_Comercial", "Razon_Social", "Nombres_Contacto", "Apellidos_Contacto", "Nombre_Contacto", "Telefono", 
            "Email", "Email_Notificacion_2", "Email_Notificacion_3", "Direccion", "Complemento_Direccion", "Ciudad", "Municipio", "Departamento", "Tipo_Cliente", "Modelo_Precios_Nombre",
            "Es_Matriz", "NIT_Matriz_Padre", "Nombre_Matriz_Padre", "Codigo_Sucursal", "Rol_Corporativo",
            "Cupo_Credito", "Condicion_Pago", "Responsable_IVA", "Gran_Contribuyente", "Autorretenedor", 
            "Regimen_Simple", "Actividad_Economica", "Correos_Facturacion_Adicionales", "Responsable_Cartera", 
            "Email_Cartera", "Telefono_Cartera", "Ref_Comercial_1_Nombre", "Ref_Comercial_1_NIT", 
            "Ref_Comercial_1_Telefono", "Ref_Comercial_1_Email", "Ref_Comercial_2_Nombre", "Ref_Comercial_2_NIT", 
            "Ref_Comercial_2_Telefono", "Ref_Comercial_2_Email", "Requiere_Canastillas", "Tipo_Documento", 
            "Imprimir_Factura_Fisica", "Remision_Con_Precios", "Restricciones_Entrega", "Copias_Remision", 
            "Latitud", "Longitud", "URL_RUT", "URL_Camara_Comercio", "Codigo_ZR", "Codigo_LP", "Dias_Pago"
        ];

        const sample1 = [
            "", "ACTIVO", "SI", "vip,corporativo", "SI", "NO", "CASA MATRIZ", "901234567-1", "Restaurante El Gourmet", "Gourmet SAS", "Carlos", "Mendoza", "Carlos Mendoza", "3159998877", 
            "carlos@elgourmet.com", "facturacion2@elgourmet.com", "", "Calle 100 # 15-30", "Oficina 502", "Bogotá", "Bogotá", "Cundinamarca", "INSTITUCIONAL", "Lista Base",
            "SI", "", "", "", "", 
            5000000, "15 Días", "SI", "NO", "NO", 
            "NO", "5611", "contabilidad@elgourmet.com", "Luz Marina Pérez", 
            "pagos@elgourmet.com", "3001112233", "Distribuidora La 80", "800111222-3",
            "3108889900", "ventas@la80.com", "Comercializadora del Valle", "890333444-5",
            "3127776655", "contacto@delvalle.com", "SI", "invoice", 
            "NO", "SI", "Entregar por bahía de carga antes de las 11 AM", 2,
            4.6853, -74.0521, "", "", "ZR-Norte", "LP-01", 15
        ];

        const sample2 = [
            "", "ACTIVO", "NO", "", "SI", "NO", "  ↳ SUCURSAL", "901234567-1", "Sucursal Gourmet Unicentro", "Gourmet SAS", "Diana", "Restrepo", "Diana Restrepo", "3204445566", 
            "unicentro@elgourmet.com", "", "", "Avenida Carrera 15 # 124-30", "Local 12 - Zona Comercial", "Bogotá", "Bogotá", "Cundinamarca", "INSTITUCIONAL", "HEREDADO_MATRIZ",
            "NO", "901234567-1", "Restaurante El Gourmet", "SUC-02", "Punto de Venta Mall", 
            0, "Contado", "SI", "NO", "NO", 
            "NO", "5611", "", "", 
            "", "", "", "",
            "", "", "", "",
            "", "", "NO", "HEREDADO", 
            "NO", "SI", "Acceso por sótano de servicios, requiere carnet ARL", 2,
            4.7022, -74.0411, "", "", "ZR-Norte", "LP-01", 0
        ];

        const sample3 = [
            "", "ACTIVO", "SI", "hogar,nuevo", "SI", "NO", "HOGAR", "1020304050", "Familia Rincón", "", "Marcela", "Rincón", "Marcela Rincón", "3115556677", 
            "marcela.rincon@gmail.com", "", "", "Carrera 7 # 150-10", "Apto 402 - Torre B", "Bogotá", "Bogotá", "Cundinamarca", "HOGAR", "",
            "NO", "", "", "", "", 
            0, "Contado", "NO", "NO", "NO", 
            "NO", "", "", "", 
            "", "", "", "",
            "", "", "", "",
            "", "", "NO", "remission", 
            "NO", "NO", "Dejar en portería si no se encuentra", 1,
            4.7255, -74.0289, "", "", "ZR-Hogar-Norte", "LP-B2C", 0
        ];

        const dataSheet = [headers, sample1, sample2, sample3];

        const workbook = XLSX.utils.book_new();
        const wsTemplate = XLSX.utils.aoa_to_sheet(dataSheet);
        wsTemplate['!cols'] = headers.map(() => ({ wch: 20 }));

        XLSX.utils.book_append_sheet(workbook, wsTemplate, "Plantilla_Clientes");
        XLSX.writeFile(workbook, "plantilla_carga_masiva_clientes.xlsx");
        window.showToast?.('Plantilla completa de clientes descargada', 'success');
    };

    const processClientsFile = async () => {
        if (!selectedFile) return;

        const reader = new FileReader();
        reader.onload = async (readerEvent) => {
            const XLSX = await import('xlsx');
            const data = readerEvent.target?.result;
            const workbook = XLSX.read(data, { type: 'binary' });
            const sheetName = workbook.SheetNames[0];
            const worksheet = workbook.Sheets[sheetName];
            const rows = XLSX.utils.sheet_to_json(worksheet) as Record<string, any>[];

            if (rows.length === 0) {
                window.showToast?.('El archivo está vacío o tiene formato incorrecto', 'error');
                return;
            }

            setLoading(true);
            try {
                const cleanBool = (val: any) => val === 'SI' || val === 'si' || val === true || val === '1' || val === 'TRUE' || val === 'true';

                const cleanTags = (val: any): string[] => {
                    if (!val) return [];
                    if (Array.isArray(val)) return val;
                    return val.toString().split(',').map((t: string) => t.trim()).filter(Boolean);
                };

                // 1. Cargar catálogo de clientes existentes en la BD para hacer match automático por NIT/Email si ID_INTERNO no está
                const { data: existingProfiles } = await supabase.from('profiles').select('id, nit, email, tags');
                const nitMap: Record<string, string> = {};
                const emailMap: Record<string, string> = {};
                const existingTagsMap: Record<string, string[]> = {};
                existingProfiles?.forEach(p => {
                    if (p.nit) nitMap[p.nit.trim().toLowerCase()] = p.id;
                    if (p.email) emailMap[p.email.trim().toLowerCase()] = p.id;
                    if (p.id) existingTagsMap[p.id] = p.tags || [];
                });

                // Mapearemos todos los clientes con sus 52+ atributos
                const clientsToInsert = rows.map(row => {
                    const type_client = (row.Tipo_Cliente || '').toString().toUpperCase();
                    const estadoVal = (row.Estado || row.Activo || row['Estado (ACTIVO/INACTIVO)'] || '').toString().trim().toUpperCase();
                    const is_active = estadoVal === 'INACTIVO' || estadoVal === 'NO' || estadoVal === 'FALSE' || estadoVal === '0' ? false : true;
                    const is_verified_dev = cleanBool(row.Revisado_Dev || row.is_verified_dev || row.REVISADO_DEV);

                    // Detección de ID UUID existente o resolución inteligente por NIT/Email
                    const rawId = row.ID_INTERNO || row.id || row['ID Interno'] || row['id_interno'];
                    const isUUID = rawId && typeof rawId === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(rawId.trim());
                    
                    const cleanNit = (row.NIT_CEDULA || row.nit || '').toString().trim().toLowerCase();
                    const cleanEmail = (row.Email || row.email || '').toString().trim().toLowerCase();

                    const matchedId = isUUID ? rawId.trim() : (nitMap[cleanNit] || emailMap[cleanEmail] || undefined);

                    // Manejo seguro de Tags
                    let tags = cleanTags(row.Tags || row.tags);
                    if (tags.length === 0 && matchedId && existingTagsMap[matchedId]) {
                        tags = [...existingTagsMap[matchedId]];
                    }
                    if (is_verified_dev && !tags.includes('verified_dev')) {
                        tags.push('verified_dev');
                    } else if (!is_verified_dev && tags.includes('verified_dev') && (row.Revisado_Dev !== undefined || row.is_verified_dev !== undefined)) {
                        tags = tags.filter(t => t !== 'verified_dev');
                    }

                    // Compras fuera de convenio
                    const allow_off_agreement_purchases = row.Permite_Fuera_Convenio !== undefined 
                        ? cleanBool(row.Permite_Fuera_Convenio) 
                        : (row.allow_off_agreement_purchases !== undefined ? cleanBool(row.allow_off_agreement_purchases) : true);
                    const override_parent_off_agreement = row.Override_Matriz_Convenio !== undefined ? cleanBool(row.Override_Matriz_Convenio) : false;

                    const credit_limit = parseFloat(row.Cupo_Credito || '0') || 0;
                    const payment_terms = (row.Condicion_Pago || 'Contado').toString().trim();

                    // Buscar id de modelo de precios si especificaron nombre
                    const modelName = (row.Modelo_Precios_Nombre || row.Modelo_Precios || '').toString().trim().toLowerCase();
                    const matchedModel = pricingModels.find(m => m.name.toLowerCase() === modelName);

                    const rawFullName = (row.Nombre_Contacto || row.Nombre_Contacto_Completo || '').toString().trim();
                    const rawFirst = (row.Nombres_Contacto || row.Nombre_Contacto_Nombres || row.Nombre || '').toString().trim();
                    const rawLast = (row.Apellidos_Contacto || row.Nombre_Contacto_Apellidos || row.Apellido || '').toString().trim();
                    const resolvedContactName = (rawFirst || rawLast) 
                        ? `${rawFirst} ${rawLast}`.trim() 
                        : (rawFullName || (row.Nombre_Comercial || '').toString().trim());

                    return {
                        id: matchedId,
                        is_active: is_active,
                        is_verified_dev: is_verified_dev,
                        tags: tags,
                        allow_off_agreement_purchases: allow_off_agreement_purchases,
                        override_parent_off_agreement: override_parent_off_agreement,
                        credit_limit: credit_limit,
                        payment_terms: payment_terms,
                        nit: (row.NIT_CEDULA || '').toString().trim(),
                        company_name: (row.Nombre_Comercial || '').toString().trim(),
                        razon_social: (row.Razon_Social || row.Nombre_Comercial || '').toString().trim(),
                        contact_name: resolvedContactName,
                        phone: (row.Telefono || '').toString().trim(),
                        contact_phone: (row.Telefono || '').toString().trim(),
                        email: (row.Email || '').toString().trim(),
                        email_2: (row.Email_Notificacion_2 || '').toString().trim() || null,
                        email_3: (row.Email_Notificacion_3 || '').toString().trim() || null,
                        notify_email_1: !!row.Email,
                        notify_email_2: !!row.Email_Notificacion_2,
                        notify_email_3: !!row.Email_Notificacion_3,
                        address: (row.Direccion || '').toString().trim(),
                        address_complement: (row.Complemento_Direccion || '').toString().trim() || null,
                        city: normalizeCityName(row.Ciudad || 'Bogotá'),
                        municipality: normalizeCityName(row.Municipio || row.Ciudad || 'Bogotá'),
                        department: (row.Departamento || 'Cundinamarca').toString().trim(),
                        role: type_client === 'HOGAR' ? 'b2c_client' : 'b2b_client',
                        pricing_model_id: matchedModel ? matchedModel.id : (row.pricing_model_id || null),
                        
                        // Jerarquía
                        is_corporate_parent: cleanBool(row.Es_Matriz),
                        branch_id: (row.Codigo_Sucursal || '').toString().trim() || null,
                        corporate_role: (row.Rol_Corporativo || '').toString().trim() || null,
                        
                        // Financiera (Guardada en root y logistics_data JSON)
                        logistics_data: {
                            credit_limit: credit_limit,
                            payment_terms: payment_terms,
                            allow_off_agreement_purchases: allow_off_agreement_purchases,
                            override_parent_off_agreement: override_parent_off_agreement
                        },
                        iva_responsible: cleanBool(row.Responsable_IVA),
                        is_gran_contribuyente: cleanBool(row.Gran_Contribuyente),
                        is_autorretenedor: cleanBool(row.Autorretenedor),
                        is_regimen_simple: cleanBool(row.Regimen_Simple),
                        economic_activity_code: (row.Actividad_Economica || '').toString().trim() || null,
                        additional_billing_emails: (row.Correos_Facturacion_Adicionales || '').toString().trim() || null,

                        // Cartera
                        collection_responsible_name: (row.Responsable_Cartera || '').toString().trim() || null,
                        collection_responsible_email: (row.Email_Cartera || '').toString().trim() || null,
                        collection_responsible_phone: (row.Telefono_Cartera || '').toString().trim() || null,

                        // Referencias Comerciales
                        comm_ref_1_name: (row.Ref_Comercial_1_Nombre || '').toString().trim() || null,
                        comm_ref_1_nit: (row.Ref_Comercial_1_NIT || '').toString().trim() || null,
                        comm_ref_1_phone: (row.Ref_Comercial_1_Telefono || '').toString().trim() || null,
                        comm_ref_1_email: (row.Ref_Comercial_1_Email || '').toString().trim() || null,
                        comm_ref_2_name: (row.Ref_Comercial_2_Nombre || '').toString().trim() || null,
                        comm_ref_2_nit: (row.Ref_Comercial_2_NIT || '').toString().trim() || null,
                        comm_ref_2_phone: (row.Ref_Comercial_2_Telefono || '').toString().trim() || null,
                        comm_ref_2_email: (row.Ref_Comercial_2_Email || '').toString().trim() || null,

                        // Operaciones y Logística
                        needs_crates: cleanBool(row.Requiere_Canastillas),
                        document_type: (row.Tipo_Documento || 'invoice').toString().trim().toLowerCase(),
                        print_invoice: cleanBool(row.Imprimir_Factura_Fisica),
                        remission_with_prices: cleanBool(row.Remision_Con_Precios),
                        delivery_restrictions: (row.Restricciones_Entrega || '').toString().trim() || null,
                        remission_copies: parseInt(row.Copias_Remision || '2') || 2,
                        latitude: parseFloat(row.Latitud || '0') || null,
                        longitude: parseFloat(row.Longitud || '0') || null,
                        rut_url: (row.URL_RUT || '').toString().trim() || null,
                        mercantile_registry_url: (row.URL_Camara_Comercio || '').toString().trim() || null,

                        // ERP
                        id_zr: (row.Codigo_ZR || '').toString().trim() || null,
                        id_lp: (row.Codigo_LP || '').toString().trim() || null,
                        payment_days: parseInt(row.Dias_Pago || '0') || 0,
                        geocoding_status: 'manual'
                    };
                });

                // Cargar en bloques de 50
                const chunkSize = 50;
                const insertedClients: any[] = [];

                for (let i = 0; i < clientsToInsert.length; i += chunkSize) {
                    const chunk = clientsToInsert.slice(i, i + chunkSize);
                    // Usamos upsert para actualizar por ID o insertar si es nuevo
                    const { data, error } = await supabase.from('profiles').upsert(chunk).select('id, nit');
                    if (error) throw error;
                    if (data) insertedClients.push(...data);
                }

                // Vinculación parent_id si es Sucursal y especificaron NIT_Matriz_Padre
                const branches = rows.filter(r => (r.NIT_Matriz_Padre || '').toString().trim() !== '' && !cleanBool(r.Es_Matriz));
                if (branches.length > 0) {
                    const { data: allParents } = await supabase.from('profiles').select('*').eq('is_corporate_parent', true);
                    
                    if (allParents) {
                        for (const row of branches) {
                            const cleanNit = (row.NIT_CEDULA || '').toString().trim();
                            const cleanParentNit = (row.NIT_Matriz_Padre || '').toString().trim();
                            const branchProfile = insertedClients.find(c => c.nit === cleanNit);
                            const parentProfile = allParents.find(p => p.nit === cleanParentNit) || insertedClients.find(c => c.nit === cleanParentNit);
                            
                            if (branchProfile && parentProfile) {
                                const docVal = (row.Tipo_Documento || '').toString().trim().toUpperCase();
                                const isInheritedDoc = docVal === 'HEREDADO' || docVal === 'HEREDADO_MATRIZ' || docVal === '';

                                const branchUpdate: any = { parent_id: parentProfile.id };
                                if (isInheritedDoc) {
                                    branchUpdate.document_type = parentProfile.document_type || 'invoice';
                                    branchUpdate.needs_crates = parentProfile.needs_crates || false;
                                    branchUpdate.remission_with_prices = parentProfile.remission_with_prices !== undefined ? parentProfile.remission_with_prices : true;
                                    branchUpdate.print_invoice = parentProfile.print_invoice || false;
                                }

                                const modelVal = (row.Modelo_Precios_Nombre || row.Modelo_Precios || '').toString().trim().toUpperCase();
                                if (modelVal === 'HEREDADO' || modelVal === 'HEREDADO_MATRIZ' || modelVal === '') {
                                    branchUpdate.pricing_model_id = null; // Hereda lista de precios de la Casa Matriz
                                }

                                await supabase.from('profiles')
                                    .update(branchUpdate)
                                    .eq('id', branchProfile.id);
                            }
                        }
                    }
                }

                window.showToast?.(`Base de datos de clientes actualizada: ${clientsToInsert.length} registros procesados exitosamente`, 'success');
                setIsBulkModalOpen(false);
                setSelectedFile(null);
                fetchData();
            } catch (err: any) {
                console.error('Error en carga masiva de clientes:', err);
                window.showToast?.('Error al procesar el archivo: ' + err.message, 'error');
            } finally {
                setLoading(false);
            }
        };
        reader.readAsBinaryString(selectedFile);
    };

    const tabs = [
        { id: 'b2b', label: 'Institucionales', icon: <Building2 size={16} /> },
        { id: 'leads', label: 'Prospectos', icon: <Mail size={16} /> },
        { id: 'agreements', label: 'Acuerdos Institucionales', icon: <FileText size={16} /> },
        { id: 'b2c', label: 'Hogar', icon: <Users size={16} /> },
    ];

    const filterData = <T extends object>(data: T[], fields: string[]): T[] => {
        let result = data;

        // 0. Header Dropdown Filter: Estructura (Matriz / Sucursal / Individual)
        if (filterStructureHeader !== 'all' && activeTab === 'b2b') {
            result = result.filter((item: any) => {
                if (filterStructureHeader === 'matriz') {
                    return item.is_corporate_parent === true;
                }
                if (filterStructureHeader === 'sucursal') {
                    return !!item.parent_id;
                }
                if (filterStructureHeader === 'individual') {
                    return !item.is_corporate_parent && !item.parent_id;
                }
                return true;
            });
        }

        // 1. Header Dropdown Filter: Ubicación
        if (filterLocationHeader !== 'all') {
            result = result.filter((item: any) => {
                if (filterLocationHeader === 'sin_ubicacion') {
                    const noCity = !item.city || item.city === '---';
                    const noMuni = !item.municipality || item.municipality === '---';
                    const noAddr = !item.address || item.address === '---';
                    return noCity && noMuni && noAddr;
                }
                const locTerm = filterLocationHeader;
                return searchIncludes(item.city, locTerm) || searchIncludes(item.municipality, locTerm) || searchIncludes(item.department, locTerm) || searchIncludes(item.address, locTerm);
            });
        }

        // 2. Header Dropdown Filter: Estado Cuenta / Lead Status
        if (filterStatusHeader !== 'all') {
            result = result.filter((item: any) => {
                if (activeTab === 'leads') {
                    return String(item.status || '').toLowerCase() === filterStatusHeader.toLowerCase();
                }
                if (filterStatusHeader === 'activo') return item.is_active !== false;
                if (filterStatusHeader === 'inactivo') return item.is_active === false;
                return true;
            });
        }

        // 3. Header Dropdown Filter: Acuerdo / GPS
        if (filterAgreementGpsHeader !== 'all') {
            result = result.filter((item: any) => {
                if (filterAgreementGpsHeader === 'agreement_active') {
                    return getAgreementStatus(String(item.id || ''), String(item.parent_id || '')) === 'active';
                }
                if (filterAgreementGpsHeader === 'agreement_warning') {
                    return getAgreementStatus(String(item.id || ''), String(item.parent_id || '')) === 'warning';
                }
                if (filterAgreementGpsHeader === 'agreement_expired') {
                    return getAgreementStatus(String(item.id || ''), String(item.parent_id || '')) === 'expired';
                }
                if (filterAgreementGpsHeader === 'agreement_inherited') {
                    return isAgreementInherited(String(item.id || ''), String(item.parent_id || '')) === true;
                }
                if (filterAgreementGpsHeader === 'agreement_none') {
                    return getAgreementStatus(String(item.id || ''), String(item.parent_id || '')) === 'none';
                }
                if (filterAgreementGpsHeader === 'gps_ok') {
                    return !!(item.latitude && item.longitude);
                }
                if (filterAgreementGpsHeader === 'gps_missing') {
                    return !item.is_corporate_parent && (!item.latitude || !item.longitude);
                }
                return true;
            });
        }

        // 4. Header Dropdown Filter: DEV (Revisado)
        if (filterDevHeader !== 'all') {
            result = result.filter((item: any) => {
                const isVerifiedDev = item.is_verified_dev || (item.tags && item.tags.includes('verified_dev'));
                if (filterDevHeader === 'verified') return !!isVerifiedDev;
                if (filterDevHeader === 'pending') return !isVerifiedDev;
                return true;
            });
        }

        // 5. Text Search (and @commands)
        if (searchTerm) {
            const searchTerms = searchTerm.split(',').map(term => term.trim()).filter(term => term.length > 0);
            if (searchTerms.length > 0) {
                result = result.filter(item => {
                    const record = item as Record<string, unknown>;
                    return searchTerms.every(rawTerm => {
                        // Special command handlers starting with @
                        if (rawTerm.startsWith('@')) {
                            const cleanCmd = normalizeSearchText(rawTerm.slice(1));
                            if (!cleanCmd) return true;

                            if (cleanCmd === 'branch' || cleanCmd === 'sucursal' || cleanCmd === 'sucursales') {
                                return !!record.parent_id;
                            }
                            if (cleanCmd === 'matrix' || cleanCmd === 'matriz') {
                                return record.is_corporate_parent === true || !record.parent_id;
                            }
                            if (cleanCmd === 'activo') {
                                return record.is_active !== false;
                            }
                            if (cleanCmd === 'inactivo' || cleanCmd === 'archivado') {
                                return record.is_active === false;
                            }
                            if (cleanCmd === 'acuerdo_activo' || cleanCmd === 'acuerdoactivo' || cleanCmd === 'acuerdo') {
                                return getAgreementStatus(String(record.id || ''), String(record.parent_id || '')) === 'active';
                            }
                            if (cleanCmd === 'por_vencer' || cleanCmd === 'porvencer') {
                                return getAgreementStatus(String(record.id || ''), String(record.parent_id || '')) === 'warning';
                            }
                            if (cleanCmd === 'vencido' || cleanCmd === 'expirado') {
                                return getAgreementStatus(String(record.id || ''), String(record.parent_id || '')) === 'expired';
                            }
                            if (cleanCmd === 'sin_acuerdo' || cleanCmd === 'sinacuerdo' || cleanCmd === 'sin acuerdo') {
                                return getAgreementStatus(String(record.id || ''), String(record.parent_id || '')) === 'none';
                            }
                            if (cleanCmd === 'nogps' || cleanCmd === 'singps') {
                                return !record.is_corporate_parent && (!record.latitude || !record.longitude);
                            }
                            if (cleanCmd === 'gps' || cleanCmd === 'congps') {
                                return !!record.latitude && !!record.longitude;
                            }
                            if (cleanCmd.startsWith('nit')) {
                                const valuePart = cleanCmd.replace('nit', '').replace(':', '').trim();
                                if (!valuePart) {
                                    return !!record.nit;
                                }
                                return searchIncludes(record.nit, valuePart);
                            }

                            // Dinámico para cualquier ciudad / ubicación
                            return searchIncludes(record.city, cleanCmd) || 
                                   searchIncludes(record.municipality, cleanCmd) || 
                                   searchIncludes(record.department, cleanCmd) || 
                                   searchIncludes(record.address, cleanCmd) || 
                                   searchIncludes(record.company_name, cleanCmd);
                        }

                        // Default field searching con normalización universal ñ/n y acentos
                        return fields.some(field => searchIncludes(record[field], rawTerm));
                    });
                });
            }
        }

        // Identifica la Matriz principal en los resultados
        const matrizProfile = result.find((item: any) => item.is_corporate_parent === true || item.classification === 'matriz' || !item.parent_id);
        const matrizId = matrizProfile ? (matrizProfile as any).id : null;

        // Orden de Jerarquía Visual Solicitado:
        // 1. Estado: Activos primero (is_active !== false), Inactivos al fondo (is_active === false)
        // 2. Jerarquía dentro de Activos:
        //    2.1 Casa Matriz (is_corporate_parent === true || classification === 'matriz' || !parent_id)
        //    2.2 Sucursales directas / vinculadas (parent_id)
        //    2.3 Lo demás
        // 3. Jerarquía dentro de Inactivos:
        //    3.1 Matrices inactivas
        //    3.2 Sucursales inactivas
        //    3.3 Lo demás
        // 4. Orden alfabético por nombre
        return [...result].sort((a: any, b: any) => {
            const aActive = a.is_active !== false;
            const bActive = b.is_active !== false;

            // 1. Estado: Activos primero (0), Inactivos después (1)
            if (aActive !== bActive) {
                return aActive ? -1 : 1;
            }

            // 2. Jerarquía Corporativa (Matrices -> Sucursales -> Otros)
            const aIsMatriz = a.is_corporate_parent === true || a.classification === 'matriz' || !a.parent_id;
            const bIsMatriz = b.is_corporate_parent === true || b.classification === 'matriz' || !b.parent_id;

            const aIsBranch = !aIsMatriz && !!a.parent_id;
            const bIsBranch = !bIsMatriz && !!b.parent_id;

            const aTier = aIsMatriz ? 0 : aIsBranch ? 1 : 2;
            const bTier = bIsMatriz ? 0 : bIsBranch ? 1 : 2;

            if (aTier !== bTier) return aTier - bTier;

            // 3. Nombre alfabético
            const aName = String(a.company_name || a.contact_name || '').trim();
            const bName = String(b.company_name || b.contact_name || '').trim();
            return aName.localeCompare(bName, 'es', { sensitivity: 'base' });
        });
    };

    const getActiveFilteredCount = (): number | null => {
        if (!searchTerm && !hasActiveHeaderFilters) return null;
        if (activeTab === 'b2b') {
            return filterData(clientsB2B, ['company_name', 'razon_social', 'nit', 'contact_name', 'phone', 'email', 'city', 'municipality', 'department', 'address']).length;
        }
        if (activeTab === 'b2c') {
            return filterData(clientsB2C, ['company_name', 'contact_name', 'phone', 'email', 'nit', 'address', 'municipality', 'department']).length;
        }
        if (activeTab === 'leads') {
            return filterData(leads, ['company_name', 'contact_name', 'phone', 'email', 'nit', 'notes', 'business_type', 'municipality', 'department', 'address']).length;
        }
        return null;
    };

    return (
        <div style={{ backgroundColor: THEME.colors.background, height: '100%' }}>
            <Toast />



            {/* MODAL FORMULARIO (NUEVO / EDITAR) */}
            {isFormModalOpen && (
                <ClientFormModal 
                    key={editTarget?.id || 'new'}
                    onClose={() => {
                        setIsFormModalOpen(false);
                        fetchData();
                    }} 
                    onRefresh={fetchData}
                    pricingModels={pricingModels}
                    editData={editTarget}
                    setNicknameClientId={setNicknameClientId}
                    setIsNicknameModalOpen={setIsNicknameModalOpen}
                    isReadOnly={isFormReadOnly}
                    allowSundayDeliveries={allowSundayDeliveries}
                    allowHolidayDeliveries={allowHolidayDeliveries}
                    onSwitchClient={(client) => {
                        setEditTarget(client);
                        // Preserve the active mode (edit vs view-only) when switching between parent and branch
                    }}
                    onUpdateDevVerified={handleUpdateDevVerified}
                />
            )}

            {/* MODAL FORMULARIO PROSPECTO MANUAL (NUEVO) */}
            {isLeadModalOpen && (
                <LeadFormModal 
                    onClose={() => setIsLeadModalOpen(false)} 
                    onRefresh={fetchData}
                />
            )}

            {/* MODAL EXCEPCIONES (NICKNAMES) */}
            {isNicknameModalOpen && nicknameClientId && (
                <ClientExceptionsModal 
                    clientId={nicknameClientId}
                    onClose={() => {
                        setIsNicknameModalOpen(false);
                        setNicknameClientId(null);
                    }}
                />
            )}

            <div style={{ maxWidth: '1600px', width: '100%', margin: '0 auto', padding: '0.75rem 1.5rem' }}>
                <header style={{ 
                    marginBottom: '0.85rem', 
                    display: 'flex', 
                    justifyContent: 'space-between', 
                    alignItems: 'center', 
                    flexWrap: 'wrap', 
                    gap: '0.85rem',
                    borderBottom: '1px solid #E2E8F0',
                    paddingBottom: '0.65rem'
                }}>
                    <div>
                        <h1 style={{ fontSize: '1.8rem', fontWeight: '900', color: THEME.colors.textMain, margin: 0, letterSpacing: '-0.05rem' }}>Core de <span style={{ color: THEME.colors.primary }}>Clientes</span></h1>
                        <p style={{ color: '#4A5568', fontSize: '0.85rem', marginTop: '0.1rem', fontWeight: '500' }}>Gestión integral de la base comercial y prospectos.</p>
                    </div>

                    {/* TABS MOVIDAS ARRIBA */}
                    <div style={{ 
                        display: 'flex', 
                        gap: '0.25rem', 
                        backgroundColor: '#EAEFEA', 
                        padding: '4px', 
                        borderRadius: '12px', 
                        boxShadow: 'inset 0 2px 4px rgba(0,0,0,0.03)',
                        border: '1px solid rgba(13, 122, 87, 0.08)'
                    }}>
                        {tabs.map(tab => {
                            const isActive = activeTab === tab.id;
                            const isHovered = hoveredTab === tab.id;
                            return (
                                <button
                                    key={tab.id}
                                    onClick={() => { 
                                        setActiveTab(tab.id); 
                                        setSearchTerm(''); 
                                        if (typeof window !== 'undefined') {
                                            const url = new URL(window.location.href);
                                            url.searchParams.set('clientTab', tab.id);
                                            window.history.replaceState({}, '', url.toString());
                                        }
                                    }}
                                    onMouseEnter={() => setHoveredTab(tab.id)}
                                    onMouseLeave={() => setHoveredTab(null)}
                                    style={{
                                        padding: '0.45rem 1.1rem',
                                        border: 'none',
                                        borderRadius: '8px',
                                        background: isActive 
                                            ? THEME.colors.primary 
                                            : (isHovered ? THEME.colors.primaryLight : 'transparent'),
                                        color: isActive 
                                            ? 'white' 
                                            : (isHovered ? THEME.colors.textMain : '#4E6157'),
                                        fontWeight: isActive ? '700' : '500',
                                        cursor: 'pointer',
                                        transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        fontSize: '0.8rem',
                                        boxShadow: isActive ? '0 4px 12px rgba(13, 122, 87, 0.25)' : 'none'
                                    }}
                                >
                                    <span style={{ 
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        color: isActive ? 'white' : (isHovered ? THEME.colors.textMain : '#4E6157'),
                                        opacity: isActive ? 1 : 0.8
                                    }}>{tab.icon}</span>
                                    {tab.label}
                                </button>
                            );
                        })}
                    </div>
                </header>

                {/* SEGUNDA FILA: ACCIONES Y BUSCADOR (STICKY) */}
                {activeTab !== 'dashboard' && activeTab !== 'agreements' && (
                    <div style={{ 
                        display: 'flex', 
                        gap: '0.8rem', 
                        alignItems: 'center', 
                        marginBottom: '1.2rem',
                        backgroundColor: 'rgba(255, 255, 255, 0.98)',
                        backdropFilter: 'blur(16px)',
                        padding: '0.65rem 1.2rem',
                        borderRadius: '20px',
                        boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.07), 0 1px 3px rgba(0, 0, 0, 0.05)',
                        border: '1px solid #E2E8F0',
                        position: 'sticky',
                        top: '85px',
                        zIndex: 90,
                        transition: 'all 0.2s ease-in-out'
                    }}>
                        {/* BOTÓN DE CREACIÓN */}
                        {activeTab === 'b2b' && hasEditPermission() && (
                            <button 
                                onClick={() => handleCreateClient('b2b_client')}
                                onMouseEnter={e => e.currentTarget.style.backgroundColor = THEME.colors.primaryHover}
                                onMouseLeave={e => e.currentTarget.style.backgroundColor = THEME.colors.primary}
                                style={{ 
                                    backgroundColor: THEME.colors.primary, 
                                    color: 'white', 
                                    padding: '0 1.2rem', 
                                    borderRadius: '10px', 
                                    border: 'none', 
                                    fontWeight: '800', 
                                    cursor: 'pointer',
                                    boxShadow: '0 4px 12px rgba(13, 122, 87, 0.2)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    whiteSpace: 'nowrap',
                                    height: '40px',
                                    fontSize: '0.85rem',
                                    transition: 'background-color 0.2s'
                                }}
                            >
                                <Plus size={16} strokeWidth={1.5} /> Nuevo Institucional
                            </button>
                        )}
                        {activeTab === 'b2c' && hasEditPermission() && (
                            <button 
                                onClick={() => handleCreateClient('b2c_client')}
                                onMouseEnter={e => e.currentTarget.style.backgroundColor = THEME.colors.primaryHover}
                                onMouseLeave={e => e.currentTarget.style.backgroundColor = THEME.colors.primary}
                                style={{ 
                                    backgroundColor: THEME.colors.primary, 
                                    color: 'white', 
                                    padding: '0 1.2rem', 
                                    borderRadius: '10px', 
                                    border: 'none', 
                                    fontWeight: '800', 
                                    cursor: 'pointer',
                                    boxShadow: '0 4px 12px rgba(13, 122, 87, 0.2)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    whiteSpace: 'nowrap',
                                    height: '40px',
                                    fontSize: '0.85rem',
                                    transition: 'background-color 0.2s'
                                }}
                            >
                                <User size={16} strokeWidth={1.5} /> Nuevo Cliente Hogar
                            </button>
                        )}
                        {activeTab === 'leads' && hasEditPermission() && (
                            <button 
                                onClick={() => setIsLeadModalOpen(true)}
                                onMouseEnter={e => e.currentTarget.style.backgroundColor = THEME.colors.primaryHover}
                                onMouseLeave={e => e.currentTarget.style.backgroundColor = THEME.colors.primary}
                                style={{ 
                                    backgroundColor: THEME.colors.primary, 
                                    color: 'white', 
                                    padding: '0 1.2rem', 
                                    borderRadius: '10px', 
                                    border: 'none', 
                                    fontWeight: '800', 
                                    cursor: 'pointer',
                                    boxShadow: '0 4px 12px rgba(13, 122, 87, 0.2)',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '8px',
                                    whiteSpace: 'nowrap',
                                    height: '40px',
                                    fontSize: '0.85rem',
                                    transition: 'background-color 0.2s'
                                }}
                            >
                                <Mail size={16} strokeWidth={1.5} /> Nuevo Prospecto
                            </button>
                        )}

                        {/* BOTONES DE IMPORTACIÓN/EXPORTACIÓN DE CLIENTES */}
                        {(activeTab === 'b2b' || activeTab === 'b2c') && (
                            <div style={{ display: 'flex', gap: '0.4rem' }}>
                                <button
                                    onClick={downloadClientsMaster}
                                    style={{
                                        backgroundColor: 'white',
                                        color: '#475569',
                                        border: '1px solid #E2E8F0',
                                        borderRadius: '10px',
                                        width: '40px',
                                        height: '40px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        cursor: 'pointer',
                                        transition: 'all 0.15s'
                                    }}
                                    onMouseEnter={e => e.currentTarget.style.borderColor = '#94A3B8'}
                                    onMouseLeave={e => e.currentTarget.style.borderColor = '#E2E8F0'}
                                    title="Exportar Clientes a Excel"
                                >
                                    <FileDown size={18} />
                                </button>
                                <button
                                    onClick={() => setIsBulkModalOpen(true)}
                                    style={{
                                        backgroundColor: 'white',
                                        color: '#475569',
                                        border: '1px solid #E2E8F0',
                                        borderRadius: '10px',
                                        width: '40px',
                                        height: '40px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        cursor: 'pointer',
                                        transition: 'all 0.15s'
                                    }}
                                    onMouseEnter={e => e.currentTarget.style.borderColor = '#94A3B8'}
                                    onMouseLeave={e => e.currentTarget.style.borderColor = '#E2E8F0'}
                                    title="Carga Masiva de Clientes"
                                >
                                    <FileUp size={18} />
                                </button>
                            </div>
                        )}

                        {/* TOGGLE VISTA */}
                        <div style={{ 
                            display: 'flex', 
                            backgroundColor: '#F1F5F9', 
                            padding: '3px', 
                            borderRadius: '10px', 
                            height: '40px',
                            alignItems: 'center',
                            border: '1px solid #E2E8F0'
                        }}>
                            <button 
                                onClick={() => setViewMode('list')}
                                style={{
                                    padding: '0.3rem 0.6rem',
                                    borderRadius: '7px',
                                    border: 'none',
                                    backgroundColor: viewMode === 'list' ? 'white' : 'transparent',
                                    boxShadow: viewMode === 'list' ? '0 2px 4px rgba(0,0,0,0.1)' : 'none',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    width: '32px',
                                    height: '32px'
                                }}
                            >
                                <List size={16} strokeWidth={1.5} style={{ color: viewMode === 'list' ? THEME.colors.primary : '#64748B' }} />
                            </button>
                            <button 
                                onClick={() => setViewMode('grid')}
                                style={{
                                    padding: '0.3rem 0.6rem',
                                    borderRadius: '7px',
                                    border: 'none',
                                    backgroundColor: viewMode === 'grid' ? 'white' : 'transparent',
                                    boxShadow: viewMode === 'grid' ? '0 2px 4px rgba(0,0,0,0.1)' : 'none',
                                    cursor: 'pointer',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    width: '32px',
                                    height: '32px'
                                }}
                            >
                                <Grid size={16} strokeWidth={1.5} style={{ color: viewMode === 'grid' ? THEME.colors.primary : '#64748B' }} />
                            </button>
                        </div>

                        {/* FILTRO RÁPIDO DE ESTADO (ACTIVOS / INACTIVOS / TODOS) */}
                        {(activeTab === 'b2b' || activeTab === 'b2c') && (
                            <div style={{
                                display: 'flex',
                                backgroundColor: '#F1F5F9',
                                padding: '3px',
                                borderRadius: '10px',
                                height: '40px',
                                alignItems: 'center',
                                border: '1px solid #E2E8F0',
                                gap: '2px',
                                flexShrink: 0
                            }}>
                                <button
                                    onClick={() => setFilterStatusHeader('activo')}
                                    style={{
                                        padding: '0 0.8rem',
                                        height: '32px',
                                        borderRadius: '7px',
                                        border: 'none',
                                        backgroundColor: filterStatusHeader === 'activo' ? '#10B981' : 'transparent',
                                        color: filterStatusHeader === 'activo' ? 'white' : '#047857',
                                        boxShadow: filterStatusHeader === 'activo' ? '0 2px 4px rgba(16,185,129,0.25)' : 'none',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '5px',
                                        fontWeight: '800',
                                        fontSize: '0.78rem',
                                        transition: 'all 0.15s'
                                    }}
                                    title="Ver únicamente clientes activos"
                                >
                                    <CheckCircle2 size={13} strokeWidth={2.5} />
                                    <span>Activos ({activeTab === 'b2b' ? clientsB2B.filter(c => c.is_active !== false).length : clientsB2C.filter(c => c.is_active !== false).length})</span>
                                </button>

                                <button
                                    onClick={() => setFilterStatusHeader('all')}
                                    style={{
                                        padding: '0 0.75rem',
                                        height: '32px',
                                        borderRadius: '7px',
                                        border: 'none',
                                        backgroundColor: filterStatusHeader === 'all' ? 'white' : 'transparent',
                                        color: filterStatusHeader === 'all' ? THEME.colors.textMain : '#64748B',
                                        boxShadow: filterStatusHeader === 'all' ? '0 2px 4px rgba(0,0,0,0.08)' : 'none',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        fontWeight: '700',
                                        fontSize: '0.78rem',
                                        transition: 'all 0.15s'
                                    }}
                                    title="Ver todos los clientes (activos e inactivos)"
                                >
                                    <span>Todos ({activeTab === 'b2b' ? clientsB2B.length : clientsB2C.length})</span>
                                </button>

                                <button
                                    onClick={() => setFilterStatusHeader('inactivo')}
                                    style={{
                                        padding: '0 0.75rem',
                                        height: '32px',
                                        borderRadius: '7px',
                                        border: 'none',
                                        backgroundColor: filterStatusHeader === 'inactivo' ? '#EF4444' : 'transparent',
                                        color: filterStatusHeader === 'inactivo' ? 'white' : '#B91C1C',
                                        boxShadow: filterStatusHeader === 'inactivo' ? '0 2px 4px rgba(239,68,68,0.25)' : 'none',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '5px',
                                        fontWeight: '800',
                                        fontSize: '0.78rem',
                                        transition: 'all 0.15s'
                                    }}
                                    title="Ver únicamente clientes inactivos / archivados"
                                >
                                    <XCircle size={13} strokeWidth={2.5} />
                                    <span>Inactivos ({activeTab === 'b2b' ? clientsB2B.filter(c => c.is_active === false).length : clientsB2C.filter(c => c.is_active === false).length})</span>
                                </button>
                            </div>
                        )}

                        {/* BUSCADOR ESTÁNDAR FLEXIBLE (OCUPANDO TODO EL ESPACIO) */}
                        <div style={{ position: 'relative', flex: 1 }}>
                            <span style={{ position: 'absolute', left: '0.85rem', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center', pointerEvents: 'none' }}>
                                <Search size={16} strokeWidth={1.5} style={{ color: '#94A3B8' }} />
                            </span>
                            <input 
                                type="text"
                                placeholder={activeTab === 'b2b' ? "Buscar por NIT, nombre comercial, contacto, sucursal, ciudad, email o teléfono..." : activeTab === 'b2c' ? "Buscar cliente hogar por nombre, nit, contacto o teléfono..." : "Buscar prospecto por empresa, nombre, notas, tipo o contacto..."}
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                style={{
                                    width: '100%',
                                    padding: '0.65rem 1rem 0.65rem 2.2rem',
                                    border: '1px solid #E2E8F0',
                                    borderRadius: '12px',
                                    outline: 'none',
                                    fontSize: '0.85rem',
                                    transition: 'all 0.15s',
                                    boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.02)'
                                }}
                                onFocus={e => {
                                    e.target.style.borderColor = '#0891B2';
                                    e.target.style.boxShadow = '0 0 0 3px rgba(8, 145, 178, 0.1), inset 0 1px 2px rgba(0,0,0,0.02)';
                                }}
                                onBlur={e => {
                                    e.target.style.borderColor = '#E2E8F0';
                                    e.target.style.boxShadow = 'inset 0 1px 2px rgba(0,0,0,0.02)';
                                }}
                            />
                            {searchTerm && (
                                <button 
                                    onClick={() => setSearchTerm('')} 
                                    style={{
                                        position: 'absolute',
                                        right: '0.8rem',
                                        top: '50%',
                                        transform: 'translateY(-50%)',
                                        background: 'none',
                                        border: 'none',
                                        color: '#A0AEC0',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        padding: '2px'
                                    }}
                                >
                                    <X size={14} />
                                </button>
                            )}
                        </div>

                        {/* Botón Informativo (i) */}
                        <div style={{ position: 'relative' }}>
                            <button 
                                onClick={(e) => {
                                    e.stopPropagation();
                                    setShowHelpTooltip(!showHelpTooltip);
                                }}
                                style={{ 
                                    width: '40px', 
                                    height: '40px', 
                                    borderRadius: '10px', 
                                    backgroundColor: showHelpTooltip ? '#ECFDF5' : '#EFF6FF', 
                                    color: showHelpTooltip ? '#059669' : '#2563EB', 
                                    display: 'flex', 
                                    alignItems: 'center', 
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                    border: '1px solid',
                                    borderColor: showHelpTooltip ? '#A7F3D0' : '#DBEAFE',
                                    fontSize: '1rem',
                                    fontWeight: '900',
                                    flexShrink: 0,
                                    transition: 'all 0.2s',
                                    boxShadow: showHelpTooltip ? '0 0 0 3px rgba(16, 185, 129, 0.15)' : 'none'
                                }}
                                title="Ver comandos de búsqueda (@)"
                            >
                                i
                                {getActiveFilteredCount() !== null && (
                                    <div style={{
                                        position: 'absolute',
                                        top: '-6px',
                                        right: '-6px',
                                        backgroundColor: '#10B981', // Emerald green
                                        color: 'white',
                                        fontSize: '0.65rem',
                                        fontWeight: '900',
                                        borderRadius: '9999px',
                                        height: '18px',
                                        minWidth: '18px',
                                        padding: '0 5px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        border: '2px solid white',
                                        boxShadow: '0 2px 5px rgba(0,0,0,0.2)',
                                        animation: 'popIn 0.25s cubic-bezier(0.175, 0.885, 0.32, 1.275)',
                                        pointerEvents: 'none'
                                    }}>
                                        {getActiveFilteredCount()}
                                    </div>
                                )}
                            </button>

                            {showHelpTooltip && (
                                <>
                                    {/* Backdrop transparente para cerrar al hacer clic afuera */}
                                    <div 
                                        onClick={() => setShowHelpTooltip(false)} 
                                        style={{ position: 'fixed', inset: 0, zIndex: 999, cursor: 'default' }} 
                                    />

                                    <div 
                                        onClick={(e) => e.stopPropagation()}
                                        style={{
                                            position: 'absolute',
                                            top: '48px',
                                            right: '0',
                                            width: '390px',
                                            backgroundColor: '#FFFFFF',
                                            color: '#1E293B',
                                            padding: '1.25rem',
                                            borderRadius: '20px',
                                            boxShadow: '0 20px 40px -10px rgba(0, 0, 0, 0.15), 0 0 0 1px rgba(0, 0, 0, 0.05)',
                                            border: '1px solid #E2E8F0',
                                            zIndex: 1000,
                                            fontSize: '0.75rem',
                                            lineHeight: '1.5',
                                            animation: 'fadeInDown 0.2s ease-out'
                                        }}
                                    >
                                        {/* Encabezado Estilo FruFresco */}
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '12px', borderBottom: '1px solid #F1F5F9', paddingBottom: '10px' }}>
                                            <div>
                                                <div style={{ fontWeight: '900', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem' }}>
                                                    <Sparkles size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /> Comandos de Búsqueda (@)
                                                </div>
                                                <div style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: '500', marginTop: '2px' }}>
                                                    Haz clic en una opción o escribe cualquier ciudad (ej: <code style={{ backgroundColor: '#F1F5F9', color: '#059669', padding: '1px 5px', borderRadius: '4px', fontWeight: '800' }}>@villavicencio</code>)
                                                </div>
                                            </div>
                                            <button 
                                                onClick={() => setShowHelpTooltip(false)}
                                                style={{ border: 'none', background: '#F1F5F9', color: '#64748B', width: '26px', height: '26px', borderRadius: '8px', cursor: 'pointer', fontWeight: '900', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                                            >
                                                <X size={14} strokeWidth={2} />
                                            </button>
                                        </div>

                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                                            {/* SECCIÓN: ESTADO DE LA CUENTA */}
                                            <div style={{ backgroundColor: '#F8FAFC', padding: '0.75rem 0.9rem', borderRadius: '14px', border: '1px solid #F1F5F9' }}>
                                                <div style={{ fontSize: '0.62rem', fontWeight: '900', color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04rem', marginBottom: '6px' }}>
                                                    Estado de la Cuenta
                                                </div>
                                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                                    <button
                                                        onClick={() => setSearchTerm('@activo')}
                                                        style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', color: '#047857', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', transition: 'all 0.15s' }}
                                                    >
                                                        <Check size={13} strokeWidth={2.5} style={{ color: '#059669' }} /> @activo <span style={{ color: '#059669', fontWeight: '500' }}>Activas</span>
                                                    </button>
                                                    <button
                                                        onClick={() => setSearchTerm('@inactivo')}
                                                        style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#B91C1C', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', transition: 'all 0.15s' }}
                                                    >
                                                        <X size={13} strokeWidth={2.5} style={{ color: '#DC2626' }} /> @inactivo <span style={{ color: '#DC2626', fontWeight: '500' }}>Inactivas</span>
                                                    </button>
                                                </div>
                                            </div>

                                            {/* SECCIÓN: ESTRUCTURA CLIENTE */}
                                            <div style={{ backgroundColor: '#F8FAFC', padding: '0.75rem 0.9rem', borderRadius: '14px', border: '1px solid #F1F5F9' }}>
                                                <div style={{ fontSize: '0.62rem', fontWeight: '900', color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04rem', marginBottom: '6px' }}>
                                                    Estructura Comercial
                                                </div>
                                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                                    <button
                                                        onClick={() => setSearchTerm('@matriz')}
                                                        style={{ background: '#F0F9FF', border: '1px solid #BAE6FD', color: '#0369A1', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', transition: 'all 0.15s' }}
                                                    >
                                                        <Building2 size={13} strokeWidth={2} style={{ color: '#0284C7' }} /> @matriz <span style={{ color: '#0284C7', fontWeight: '500' }}>Casas Matriz</span>
                                                    </button>
                                                    <button
                                                        onClick={() => setSearchTerm('@sucursal')}
                                                        style={{ background: '#FFF7ED', border: '1px solid #FFEDD5', color: '#C2410C', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', transition: 'all 0.15s' }}
                                                    >
                                                        <MapPin size={13} strokeWidth={2} style={{ color: '#EA580C' }} /> @sucursal <span style={{ color: '#EA580C', fontWeight: '500' }}>Sucursales</span>
                                                    </button>
                                                </div>
                                            </div>

                                            {/* SECCIÓN: ACUERDOS COMERCIALES */}
                                            <div style={{ backgroundColor: '#F8FAFC', padding: '0.75rem 0.9rem', borderRadius: '14px', border: '1px solid #F1F5F9' }}>
                                                <div style={{ fontSize: '0.62rem', fontWeight: '900', color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04rem', marginBottom: '6px' }}>
                                                    Acuerdos Comerciales
                                                </div>
                                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                                    <button
                                                        onClick={() => setSearchTerm('@acuerdo_activo')}
                                                        style={{ background: '#ECFDF5', border: '1px solid #A7F3D0', color: '#047857', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', transition: 'all 0.15s' }}
                                                    >
                                                        <Sparkles size={13} strokeWidth={2} style={{ color: '#059669' }} /> @acuerdo_activo <span style={{ color: '#059669', fontWeight: '500' }}>Vigente</span>
                                                    </button>
                                                    <button
                                                        onClick={() => setSearchTerm('@vencido')}
                                                        style={{ background: '#FFFBEB', border: '1px solid #FDE68A', color: '#B45309', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', transition: 'all 0.15s' }}
                                                    >
                                                        <AlertTriangle size={13} strokeWidth={2} style={{ color: '#D97706' }} /> @vencido <span style={{ color: '#D97706', fontWeight: '500' }}>Por Vencer</span>
                                                    </button>
                                                    <button
                                                        onClick={() => setSearchTerm('@sin_acuerdo')}
                                                        style={{ background: '#F8FAFC', border: '1px solid #E2E8F0', color: '#64748B', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', transition: 'all 0.15s' }}
                                                    >
                                                        <FileText size={13} strokeWidth={2} style={{ color: '#64748B' }} /> @sin_acuerdo <span style={{ color: '#475569', fontWeight: '500' }}>Sin Acuerdo</span>
                                                    </button>
                                                </div>
                                            </div>

                                            {/* SECCIÓN: UBICACIÓN Y CIUDADES (DINÁMICO) */}
                                            <div style={{ backgroundColor: '#F8FAFC', padding: '0.75rem 0.9rem', borderRadius: '14px', border: '1px solid #F1F5F9' }}>
                                                <div style={{ fontSize: '0.62rem', fontWeight: '900', color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04rem', marginBottom: '6px' }}>
                                                    Ciudades y Geolocalización
                                                </div>
                                                <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                                                    <button
                                                        onClick={() => setSearchTerm('@villavicencio')}
                                                        style={{ background: '#F3E8FF', border: '1px solid #E9D5FF', color: '#7E22CE', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', transition: 'all 0.15s' }}
                                                    >
                                                        <MapPin size={13} strokeWidth={2} style={{ color: '#7E22CE' }} /> @villavicencio
                                                    </button>
                                                    <button
                                                        onClick={() => setSearchTerm('@bogota')}
                                                        style={{ background: '#F3E8FF', border: '1px solid #E9D5FF', color: '#7E22CE', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', transition: 'all 0.15s' }}
                                                    >
                                                        <MapPin size={13} strokeWidth={2} style={{ color: '#7E22CE' }} /> @bogota
                                                    </button>
                                                    <button
                                                        onClick={() => setSearchTerm('@nogps')}
                                                        style={{ background: '#FEF2F2', border: '1px solid #FCA5A5', color: '#B91C1C', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', transition: 'all 0.15s' }}
                                                    >
                                                        <MapPin size={13} strokeWidth={2} style={{ color: '#DC2626' }} /> @nogps <span style={{ color: '#DC2626', fontWeight: '500' }}>Sin GPS</span>
                                                    </button>
                                                    <button
                                                        onClick={() => setSearchTerm('@nit')}
                                                        style={{ background: '#EEF2FF', border: '1px solid #C7D2FE', color: '#4338CA', padding: '4px 10px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '5px', transition: 'all 0.15s' }}
                                                    >
                                                        <FileText size={13} strokeWidth={2} style={{ color: '#4F46E5' }} /> @nit <span style={{ color: '#4F46E5', fontWeight: '500' }}>Filtro NIT</span>
                                                    </button>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>
                    </div>
                )}

                {loading ? (
                    <div style={{ textAlign: 'center', padding: '10rem' }}>
                        <div style={{ display: 'flex', justifyContent: 'center' }}>
                            <Loader2 size={64} className="animate-spin" style={{ color: THEME.colors.primary }} />
                        </div>
                        <p style={{ fontWeight: '700', color: '#718096', marginTop: '1rem' }}>Sincronizando base de datos...</p>
                    </div>
                ) : (
                    <>
                        {/* DASHBOARD VIEW */}
                        {activeTab === 'dashboard' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                                {/* Top Row: Main KPIs */}
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1.25rem' }}>
                                    <KPICard title="CLIENTES B2B" value={clientsB2B.length} icon={<Building2 size={18} strokeWidth={1.5} />} color="#EAEFEA" textColor="#0D7A57" subtitle="Institucionales" />
                                    <KPICard title="CLIENTES B2C" value={clientsB2C.length} icon={<Home size={18} strokeWidth={1.5} />} color="#EAEFEA" textColor="#0D7A57" subtitle="Consumidores" />
                                    <KPICard 
                                        title="TAREAS CRÍTICAS" 
                                        value={leads.filter(l => l.status !== 'converted' && l.status !== 'rejected' && l.next_contact_date && new Date(l.next_contact_date) <= new Date()).length + Object.keys(scarcityLockedMap).length} 
                                        icon={<AlertTriangle size={18} strokeWidth={1.5} />} 
                                        color="#EAEFEA" 
                                        textColor="#0D7A57" 
                                        subtitle={`${Object.keys(scarcityLockedMap).length} SKUs en escasez`} 
                                    />
                                    <div 
                                        onClick={() => setIsScarcityModalOpen(true)}
                                        style={{
                                            backgroundColor: Object.keys(scarcityLockedMap).length > 0 ? '#FEF2F2' : '#F0FDFA',
                                            borderRadius: '12px',
                                            padding: '1.2rem 1.5rem',
                                            border: `1.5px solid ${Object.keys(scarcityLockedMap).length > 0 ? '#FCA5A5' : '#99F6E4'}`,
                                            display: 'flex',
                                            flexDirection: 'column',
                                            justifyContent: 'space-between',
                                            cursor: 'pointer',
                                            boxShadow: '0 2px 6px rgba(0,0,0,0.03)',
                                            transition: 'all 0.2s'
                                        }}
                                    >
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <span style={{ fontSize: '0.72rem', fontWeight: '900', color: Object.keys(scarcityLockedMap).length > 0 ? '#B91C1C' : '#0D7A57', letterSpacing: '0.05em', textTransform: 'uppercase' }}>
                                                CONTROL DE ESCASEZ
                                            </span>
                                            <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: Object.keys(scarcityLockedMap).length > 0 ? '#FEE2E2' : '#CCFBF1', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                <PackageX size={18} style={{ color: Object.keys(scarcityLockedMap).length > 0 ? '#DC2626' : '#0D7A57' }} />
                                            </div>
                                        </div>
                                        <div>
                                            <div style={{ fontSize: '1.4rem', fontWeight: '900', color: Object.keys(scarcityLockedMap).length > 0 ? '#991B1B' : '#065F46' }}>
                                                {Object.keys(scarcityLockedMap).length} SKUs
                                            </div>
                                            <div style={{ fontSize: '0.75rem', fontWeight: '700', color: Object.keys(scarcityLockedMap).length > 0 ? '#DC2626' : '#0D7A57', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                <Zap size={13} /> Bloquear / Reactivar en Mercado →
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Middle Row: Funnel & Critical Tasks & Sales */}
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(350px, 1fr))', gap: '1.5rem' }}>
                                    {/* Funnel Box */}
                                    <div style={{ backgroundColor: 'white', borderRadius: '12px', padding: '1.5rem', boxShadow: THEME.shadow.sm, border: `1px solid ${THEME.colors.border}` }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.2rem' }}>
                                            <div>
                                                <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                    <BarChart3 size={18} style={{ color: '#0D7A57' }} /> Embudo Comercial
                                                </h3>
                                                <p style={{ margin: '0.1rem 0 0 0', fontSize: '0.8rem', color: THEME.colors.textSecondary, fontWeight: '500' }}>Trayectoria del prospecto</p>
                                            </div>
                                            <div style={{ backgroundColor: '#F1F5F9', padding: '0.35rem 0.75rem', borderRadius: '8px', border: `1px solid ${THEME.colors.border}`, textAlign: 'center', minWidth: '54px' }}>
                                                <div style={{ fontSize: '0.55rem', fontWeight: '700', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em' }}>ITEMS</div>
                                                <div style={{ fontSize: '1rem', fontWeight: '800', color: THEME.colors.textMain, lineHeight: '1.2' }}>{leads.length}</div>
                                            </div>
                                        </div>
                                        <FunnelGraphic leads={leads} />
                                    </div>

                                    {/* Sales Distribution Pie Chart */}
                                    <div style={{ backgroundColor: 'white', borderRadius: '12px', padding: '1.5rem', boxShadow: THEME.shadow.sm, border: `1px solid ${THEME.colors.border}` }}>
                                        <div style={{ marginBottom: '1.2rem' }}>
                                            <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                <BarChart3 size={18} style={{ color: '#0D7A57' }} /> Distribución de Ventas
                                            </h3>
                                            <p style={{ margin: '0.1rem 0 0 0', fontSize: '0.8rem', color: THEME.colors.textSecondary, fontWeight: '500' }}>Balance B2B vs B2C</p>
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '160px' }}>
                                            <SalesPieChart 
                                                totalB2B={orders.filter(o => o.is_b2b).reduce((sum, o) => sum + (o.total || 0), 0)}
                                                totalB2C={orders.filter(o => !o.is_b2b).reduce((sum, o) => sum + (o.total || 0), 0)}
                                            />
                                        </div>
                                    </div>

                                    {/* Task Box */}
                                    <div style={{ backgroundColor: 'white', borderRadius: '12px', padding: '1.5rem', boxShadow: THEME.shadow.sm, border: `1px solid ${THEME.colors.border}`, display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <div>
                                                <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '800', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                    <AlertTriangle size={18} style={{ color: '#0D7A57' }} /> Alertas de Seguimiento
                                                </h3>
                                                <p style={{ margin: '0.1rem 0 0 0', fontSize: '0.8rem', color: '#64748B', fontWeight: '500' }}>Tareas críticas pendientes</p>
                                            </div>
                                            <button
                                                onClick={() => setIsScarcityModalOpen(true)}
                                                style={{
                                                    padding: '4px 10px',
                                                    borderRadius: '8px',
                                                    backgroundColor: '#F0FDFA',
                                                    color: '#0D7A57',
                                                    border: '1px solid #99F6E4',
                                                    fontSize: '0.72rem',
                                                    fontWeight: '800',
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px'
                                                }}
                                            >
                                                <PackageX size={13} /> Bloquear SKU
                                            </button>
                                        </div>

                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', overflowY: 'auto', maxHeight: '500px', paddingRight: '0.5rem' }}>
                                            {/* TARJETAS DE TAREAS CRÍTICAS: SKUs BLOQUEADOS POR ESCASEZ DE MERCADO */}
                                            {Object.values(scarcityLockedMap).map((lockedItem: any) => {
                                                const disabledDate = new Date(lockedItem.disabledAt || Date.now());
                                                const daysElapsed = Math.floor((Date.now() - disabledDate.getTime()) / (1000 * 60 * 60 * 24));
                                                const formattedDateStr = formatBogotaDate(disabledDate, { day: '2-digit', month: 'short' });
                                                const isUrgentAlert = daysElapsed >= 3;

                                                return (
                                                    <div 
                                                        key={lockedItem.id} 
                                                        style={{
                                                            backgroundColor: isUrgentAlert ? '#FEF2F2' : '#FFFBEB',
                                                            borderRadius: '12px',
                                                            border: `1.5px solid ${isUrgentAlert ? '#FCA5A5' : '#FDE68A'}`,
                                                            padding: '1rem 1.1rem',
                                                            display: 'flex',
                                                            flexDirection: 'column',
                                                            gap: '0.6rem',
                                                            boxShadow: '0 2px 6px rgba(0,0,0,0.03)'
                                                        }}
                                                    >
                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                                <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: isUrgentAlert ? '#FEE2E2' : '#FEF3C7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                                                    <PackageX size={18} style={{ color: isUrgentAlert ? '#DC2626' : '#D97706' }} />
                                                                </div>
                                                                <div>
                                                                    <div style={{ fontWeight: '900', fontSize: '0.9rem', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                                        <span>{lockedItem.name}</span>
                                                                        <span style={{ fontSize: '0.68rem', backgroundColor: 'white', padding: '1px 6px', borderRadius: '4px', border: '1px solid #CBD5E1', color: '#475569', fontWeight: '700' }}>
                                                                            ID Contable: {lockedItem.accounting_id || lockedItem.sku || 'N/A'}
                                                                        </span>
                                                                    </div>
                                                                    <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: '600', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                                        <Clock size={12} /> Desactivado el <b>{formattedDateStr}</b> ({daysElapsed === 0 ? 'Hoy' : `hace ${daysElapsed} día${daysElapsed > 1 ? 's' : ''}`})
                                                                    </div>
                                                                </div>
                                                            </div>
                                                            <span style={{
                                                                fontSize: '0.65rem',
                                                                fontWeight: '900',
                                                                textTransform: 'uppercase',
                                                                letterSpacing: '0.04em',
                                                                padding: '3px 8px',
                                                                borderRadius: '12px',
                                                                backgroundColor: isUrgentAlert ? '#DC2626' : '#D97706',
                                                                color: 'white',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '4px',
                                                                whiteSpace: 'nowrap'
                                                            }}>
                                                                <AlertTriangle size={11} /> {isUrgentAlert ? 'CRÍTICO: MONITOREAR REACTIVACIÓN' : 'REACTIVACIÓN PENDIENTE'}
                                                            </span>
                                                        </div>

                                                        <p style={{ margin: 0, fontSize: '0.78rem', color: '#334155', fontStyle: 'italic', backgroundColor: 'rgba(255,255,255,0.7)', padding: '6px 10px', borderRadius: '6px', border: '1px solid rgba(0,0,0,0.06)', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                            <MessageSquare size={13} style={{ color: '#059669', flexShrink: 0 }} /> "{lockedItem.message}"
                                                        </p>

                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '2px' }}>
                                                            <span style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: '600' }}>
                                                                Gestor: {lockedItem.disabledBy || 'Comercial'}
                                                            </span>
                                                            <button
                                                                onClick={() => handleReactivateSku(lockedItem.id, lockedItem.name)}
                                                                style={{
                                                                    backgroundColor: '#059669',
                                                                    color: 'white',
                                                                    border: 'none',
                                                                    padding: '5px 12px',
                                                                    borderRadius: '8px',
                                                                    fontSize: '0.75rem',
                                                                    fontWeight: '800',
                                                                    cursor: 'pointer',
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '5px',
                                                                    boxShadow: '0 2px 4px rgba(5, 150, 105, 0.2)'
                                                                }}
                                                            >
                                                                <RefreshCw size={13} /> Reactivar SKU en Mercado
                                                            </button>
                                                        </div>
                                                    </div>
                                                );
                                            })}

                                            {/* TAREAS DE PROSPECTOS/LEADS */}
                                            {leads.filter(l => l.status !== 'converted' && l.status !== 'rejected' && l.next_contact_date && new Date(l.next_contact_date) <= new Date()).length > 0 ? (
                                                leads.filter(l => l.status !== 'converted' && l.status !== 'rejected' && l.next_contact_date && new Date(l.next_contact_date) <= new Date())
                                                    .sort((a, b) => new Date(a.next_contact_date!).getTime() - new Date(b.next_contact_date!).getTime())
                                                    .map(lead => (
                                                        <CriticalLeadRow 
                                                            key={lead.id} 
                                                            lead={lead} 
                                                            onWaitlist={() => {
                                                                setActiveTab('leads');
                                                                setSearchTerm(lead.company_name || lead.contact_name);
                                                            }} 
                                                        />
                                                    ))
                                            ) : (
                                                Object.keys(scarcityLockedMap).length === 0 && (
                                                    <div style={{ textAlign: 'center', padding: '4rem 2rem', backgroundColor: THEME.colors.primaryLight, borderRadius: THEME.radius.lg, border: '1px dashed #A7F3D0', display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
                                                        <Check size={28} strokeWidth={1.5} style={{ color: THEME.colors.primary, marginBottom: '1rem' }} />
                                                        <h4 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '800', color: THEME.colors.textMain }}>¡Gran trabajo comercial!</h4>
                                                        <p style={{ margin: '0.5rem 0 0 0', fontSize: '0.85rem', color: THEME.colors.textSecondary, fontWeight: '600' }}>No tienes tareas pendientes ni SKUs deshabilitados en este momento.</p>
                                                    </div>
                                                )
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* B2B VIEW */}
                        {activeTab === 'b2b' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                                {viewMode === 'grid' ? (
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(350px, 1fr))', gap: '2rem' }}>
                                        {(() => {
                                            const filtered = filterData(clientsB2B, ['company_name', 'razon_social', 'nit', 'contact_name', 'phone', 'email', 'city', 'municipality', 'department', 'address']);
                                            if (filtered.length === 0) {
                                                return (
                                                    <div style={{ gridColumn: '1 / -1', padding: '3rem 1rem', textAlign: 'center', backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                                                        <Filter size={32} style={{ color: '#CBD5E1' }} />
                                                        <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: '700', color: THEME.colors.textMain }}>No se encontraron clientes B2B</h4>
                                                        <p style={{ margin: 0, fontSize: '0.8rem', color: THEME.colors.textSecondary }}>Intenta cambiar los filtros seleccionados o buscar con otros términos.</p>
                                                        <button
                                                            onClick={() => {
                                                                setFilterStructureHeader('all');
                                                                setFilterLocationHeader('all');
                                                                setFilterStatusHeader('all');
                                                                setFilterAgreementGpsHeader('all');
                                                                setFilterDevHeader('all');
                                                                setSearchTerm('');
                                                            }}
                                                            style={{ marginTop: '8px', background: '#F1F5F9', border: '1px solid #E2E8F0', padding: '6px 14px', borderRadius: '8px', fontSize: '0.78rem', fontWeight: '800', color: THEME.colors.primary, cursor: 'pointer' }}
                                                        >
                                                            Limpiar filtros
                                                        </button>
                                                    </div>
                                                );
                                            }
                                            return filtered.map(client => {
                                                const agInfo = getAgreementInfo(client.id, client.parent_id);
                                                return (
                                                    <ClientCard 
                                                        key={client.id} 
                                                        type="b2b" 
                                                        data={client} 
                                                        pricingModels={pricingModels} 
                                                        onUpdatePricingModel={handleUpdatePricingModel}
                                                        onUpdateDevVerified={handleUpdateDevVerified}
                                                        onViewDetails={() => handleViewDetails(client)}
                                                        onEdit={hasEditPermission() ? () => handleEditClient(client) : undefined}
                                                        agreementStatus={agInfo.status}
                                                        agreementDaysRemaining={agInfo.daysRemaining}
                                                        agreementValidUntil={agInfo.validUntil}
                                                        isInheritedAgreement={agInfo.isInherited}
                                                        branchCount={clientsB2B.filter(c => c.parent_id === client.id).length}
                                                    />
                                                );
                                            });
                                        })()}
                                    </div>
                                ) : (
                                    <div style={{ backgroundColor: 'white', borderRadius: THEME.radius.lg, minHeight: '380px', boxShadow: THEME.shadow.sm, border: `1px solid ${THEME.colors.border}`, position: 'relative' }}>
                                        <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, textAlign: 'left' }}>
                                            <thead style={{ position: 'sticky', top: '148px', zIndex: 40 }}>
                                                <tr style={{ backgroundColor: '#F9FAFB' }}>
                                                    {/* IDENTIFICACIÓN / CLIENTE */}
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', borderTopLeftRadius: '12px', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                                                            <span>IDENTIFICACIÓN / CLIENTE</span>
                                                            <button 
                                                                type="button"
                                                                onClick={(e) => { e.stopPropagation(); setOpenHeaderDropdown(openHeaderDropdown === 'b2b_structure' ? null : 'b2b_structure'); }}
                                                                style={{ 
                                                                    background: filterStructureHeader !== 'all' ? THEME.colors.primary : '#E2E8F0', 
                                                                    color: filterStructureHeader !== 'all' ? 'white' : '#475569', 
                                                                    border: 'none', 
                                                                    borderRadius: '4px', 
                                                                    padding: '2px 6px', 
                                                                    cursor: 'pointer', 
                                                                    display: 'flex', 
                                                                    alignItems: 'center',
                                                                    gap: '3px',
                                                                    fontSize: '0.68rem',
                                                                    fontWeight: '800'
                                                                }}
                                                                title="Filtrar por Casas Matrices, Sucursales o Cuentas Individuales"
                                                            >
                                                                {filterStructureHeader === 'matriz' ? 'Matriz' : filterStructureHeader === 'sucursal' ? 'Sucursal' : filterStructureHeader === 'individual' ? 'Individual' : ''}
                                                                <ChevronDown size={12} />
                                                            </button>
                                                        </div>
                                                        {openHeaderDropdown === 'b2b_structure' && (
                                                            <div onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', top: '100%', left: 0, zIndex: 9999, backgroundColor: 'white', border: '1px solid #CBD5E1', borderRadius: '8px', boxShadow: '0 10px 25px rgba(0,0,0,0.15)', minWidth: '240px', padding: '0.4rem', fontWeight: 'normal', textTransform: 'none' }}>
                                                                <div onClick={() => { setFilterStructureHeader('all'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStructureHeader === 'all' ? 'bold' : 'normal', backgroundColor: filterStructureHeader === 'all' ? '#F1F5F9' : 'transparent' }}>
                                                                    <Filter size={13} style={{ color: '#64748B' }} /> Todos los tipos ({clientsB2B.length})
                                                                </div>
                                                                <div onClick={() => { setFilterStructureHeader('matriz'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStructureHeader === 'matriz' ? 'bold' : 'normal', backgroundColor: filterStructureHeader === 'matriz' ? '#EFF6FF' : 'transparent', color: '#1E40AF' }}>
                                                                    Solo Casas Matrices ({clientsB2B.filter(c => c.is_corporate_parent).length})
                                                                </div>
                                                                <div onClick={() => { setFilterStructureHeader('sucursal'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStructureHeader === 'sucursal' ? 'bold' : 'normal', backgroundColor: filterStructureHeader === 'sucursal' ? '#EFF6FF' : 'transparent', color: '#0369A1' }}>
                                                                    Solo Sucursales ({clientsB2B.filter(c => !!c.parent_id).length})
                                                                </div>
                                                                <div onClick={() => { setFilterStructureHeader('individual'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStructureHeader === 'individual' ? 'bold' : 'normal', backgroundColor: filterStructureHeader === 'individual' ? '#F1F5F9' : 'transparent', color: '#475569' }}>
                                                                    Cuentas Individuales ({clientsB2B.filter(c => !c.is_corporate_parent && !c.parent_id).length})
                                                                </div>
                                                            </div>
                                                        )}
                                                    </th>
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>CONTACTO</th>
                                                    
                                                    {/* UBICACIÓN */}
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                            <span>UBICACIÓN</span>
                                                            <button 
                                                                type="button"
                                                                onClick={(e) => { e.stopPropagation(); setOpenHeaderDropdown(openHeaderDropdown === 'b2b_location' ? null : 'b2b_location'); }}
                                                                style={{ 
                                                                    background: filterLocationHeader !== 'all' ? THEME.colors.primary : '#E2E8F0', 
                                                                    color: filterLocationHeader !== 'all' ? 'white' : '#475569', 
                                                                    border: 'none', 
                                                                    borderRadius: '4px', 
                                                                    padding: '2px 4px', 
                                                                    cursor: 'pointer', 
                                                                    display: 'flex', 
                                                                    alignItems: 'center' 
                                                                }}
                                                                title="Filtrar por Ubicación"
                                                            >
                                                                <ChevronDown size={12} />
                                                            </button>
                                                        </div>
                                                        {openHeaderDropdown === 'b2b_location' && (
                                                            <div onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', top: '100%', left: 0, zIndex: 9999, backgroundColor: 'white', border: '1px solid #CBD5E1', borderRadius: '8px', boxShadow: '0 10px 25px rgba(0,0,0,0.15)', minWidth: '180px', maxHeight: '280px', overflowY: 'auto', padding: '0.4rem', fontWeight: 'normal', textTransform: 'none' }}>
                                                                <div onClick={() => { setFilterLocationHeader('all'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterLocationHeader === 'all' ? 'bold' : 'normal', backgroundColor: filterLocationHeader === 'all' ? '#F1F5F9' : 'transparent' }}>
                                                                    <Filter size={13} style={{ color: '#64748B' }} /> Todas las ubicaciones
                                                                </div>
                                                                {availableLocations.map(loc => (
                                                                    <div key={loc} onClick={() => { setFilterLocationHeader(loc); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterLocationHeader === loc ? 'bold' : 'normal', backgroundColor: filterLocationHeader === loc ? '#F1F5F9' : 'transparent' }}>
                                                                        {loc}
                                                                    </div>
                                                                ))}
                                                                <div onClick={() => { setFilterLocationHeader('sin_ubicacion'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterLocationHeader === 'sin_ubicacion' ? 'bold' : 'normal', backgroundColor: filterLocationHeader === 'sin_ubicacion' ? '#F1F5F9' : 'transparent', color: '#94A3B8' }}>
                                                                    Sin ubicación
                                                                </div>
                                                            </div>
                                                        )}
                                                    </th>

                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>FECHA REGISTRO</th>

                                                    {/* ESTADO CUENTA */}
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                            <span>ESTADO CUENTA</span>
                                                            <button 
                                                                type="button"
                                                                onClick={(e) => { e.stopPropagation(); setOpenHeaderDropdown(openHeaderDropdown === 'b2b_status' ? null : 'b2b_status'); }}
                                                                style={{ 
                                                                    background: filterStatusHeader !== 'all' ? THEME.colors.primary : '#E2E8F0', 
                                                                    color: filterStatusHeader !== 'all' ? 'white' : '#475569', 
                                                                    border: 'none', 
                                                                    borderRadius: '4px', 
                                                                    padding: '2px 4px', 
                                                                    cursor: 'pointer', 
                                                                    display: 'flex', 
                                                                    alignItems: 'center' 
                                                                }}
                                                                title="Filtrar por Estado de Cuenta"
                                                            >
                                                                <ChevronDown size={12} />
                                                            </button>
                                                        </div>
                                                        {openHeaderDropdown === 'b2b_status' && (
                                                            <div onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', top: '100%', left: 0, zIndex: 9999, backgroundColor: 'white', border: '1px solid #CBD5E1', borderRadius: '8px', boxShadow: '0 10px 25px rgba(0,0,0,0.15)', minWidth: '160px', padding: '0.4rem', fontWeight: 'normal', textTransform: 'none' }}>
                                                                <div onClick={() => { setFilterStatusHeader('all'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStatusHeader === 'all' ? 'bold' : 'normal', backgroundColor: filterStatusHeader === 'all' ? '#F1F5F9' : 'transparent' }}>
                                                                    <Filter size={13} style={{ color: '#64748B' }} /> Todos los estados
                                                                </div>
                                                                <div onClick={() => { setFilterStatusHeader('activo'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStatusHeader === 'activo' ? 'bold' : 'normal', backgroundColor: filterStatusHeader === 'activo' ? '#F1F5F9' : 'transparent' }}>
                                                                    Activos
                                                                </div>
                                                                <div onClick={() => { setFilterStatusHeader('inactivo'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStatusHeader === 'inactivo' ? 'bold' : 'normal', backgroundColor: filterStatusHeader === 'inactivo' ? '#F1F5F9' : 'transparent' }}>
                                                                    Inactivos
                                                                </div>
                                                            </div>
                                                        )}
                                                    </th>

                                                    {/* ACUERDO / GPS */}
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                            <span>ACUERDO / GPS</span>
                                                            <button 
                                                                type="button"
                                                                onClick={(e) => { e.stopPropagation(); setOpenHeaderDropdown(openHeaderDropdown === 'b2b_agreement' ? null : 'b2b_agreement'); }}
                                                                style={{ 
                                                                    background: filterAgreementGpsHeader !== 'all' ? THEME.colors.primary : '#E2E8F0', 
                                                                    color: filterAgreementGpsHeader !== 'all' ? 'white' : '#475569', 
                                                                    border: 'none', 
                                                                    borderRadius: '4px', 
                                                                    padding: '2px 4px', 
                                                                    cursor: 'pointer', 
                                                                    display: 'flex', 
                                                                    alignItems: 'center' 
                                                                }}
                                                                title="Filtrar por Acuerdo / GPS"
                                                            >
                                                                <ChevronDown size={12} />
                                                            </button>
                                                        </div>
                                                        {openHeaderDropdown === 'b2b_agreement' && (
                                                            <div onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', top: '100%', left: 0, zIndex: 9999, backgroundColor: 'white', border: '1px solid #CBD5E1', borderRadius: '8px', boxShadow: '0 10px 25px rgba(0,0,0,0.15)', minWidth: '190px', padding: '0.4rem', fontWeight: 'normal', textTransform: 'none' }}>
                                                                <div onClick={() => { setFilterAgreementGpsHeader('all'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterAgreementGpsHeader === 'all' ? 'bold' : 'normal', backgroundColor: filterAgreementGpsHeader === 'all' ? '#F1F5F9' : 'transparent' }}>
                                                                    <Filter size={13} style={{ color: '#64748B' }} /> Todos
                                                                </div>
                                                                <div style={{ fontSize: '0.65rem', fontWeight: '800', color: '#94A3B8', padding: '4px 8px 2px', textTransform: 'uppercase' }}>Acuerdos de Precios</div>
                                                                <div onClick={() => { setFilterAgreementGpsHeader('agreement_active'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterAgreementGpsHeader === 'agreement_active' ? 'bold' : 'normal', backgroundColor: filterAgreementGpsHeader === 'agreement_active' ? '#F1F5F9' : 'transparent' }}>
                                                                    Al Día
                                                                </div>
                                                                <div onClick={() => { setFilterAgreementGpsHeader('agreement_warning'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterAgreementGpsHeader === 'agreement_warning' ? 'bold' : 'normal', backgroundColor: filterAgreementGpsHeader === 'agreement_warning' ? '#F1F5F9' : 'transparent' }}>
                                                                    Por Vencer
                                                                </div>
                                                                <div onClick={() => { setFilterAgreementGpsHeader('agreement_expired'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterAgreementGpsHeader === 'agreement_expired' ? 'bold' : 'normal', backgroundColor: filterAgreementGpsHeader === 'agreement_expired' ? '#F1F5F9' : 'transparent' }}>
                                                                    Vencido
                                                                </div>
                                                                <div onClick={() => { setFilterAgreementGpsHeader('agreement_inherited'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterAgreementGpsHeader === 'agreement_inherited' ? 'bold' : 'normal', backgroundColor: filterAgreementGpsHeader === 'agreement_inherited' ? '#F1F5F9' : 'transparent', color: '#0369A1' }}>
                                                                    Heredado Matriz
                                                                </div>
                                                                <div onClick={() => { setFilterAgreementGpsHeader('agreement_none'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterAgreementGpsHeader === 'agreement_none' ? 'bold' : 'normal', backgroundColor: filterAgreementGpsHeader === 'agreement_none' ? '#F1F5F9' : 'transparent' }}>
                                                                    Sin Acuerdo
                                                                </div>
                                                                <div style={{ fontSize: '0.65rem', fontWeight: '800', color: '#94A3B8', padding: '6px 8px 2px', borderTop: '1px solid #F1F5F9', textTransform: 'uppercase', marginTop: '4px' }}>Geolocalización</div>
                                                                <div onClick={() => { setFilterAgreementGpsHeader('gps_ok'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterAgreementGpsHeader === 'gps_ok' ? 'bold' : 'normal', backgroundColor: filterAgreementGpsHeader === 'gps_ok' ? '#F1F5F9' : 'transparent' }}>
                                                                    GPS OK
                                                                </div>
                                                                <div onClick={() => { setFilterAgreementGpsHeader('gps_missing'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterAgreementGpsHeader === 'gps_missing' ? 'bold' : 'normal', backgroundColor: filterAgreementGpsHeader === 'gps_missing' ? '#F1F5F9' : 'transparent' }}>
                                                                    Sin GPS
                                                                </div>
                                                            </div>
                                                        )}
                                                    </th>

                                                    <th style={{ padding: '0.65rem 0.75rem 0.65rem 0.25rem', textAlign: 'right', whiteSpace: 'nowrap', width: '80px', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', borderTopRightRadius: '12px', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>ACCIONES</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {(() => {
                                                    const filtered = filterData(clientsB2B, ['company_name', 'razon_social', 'nit', 'contact_name', 'phone', 'email', 'city', 'municipality', 'department', 'address']);
                                                    if (filtered.length === 0) {
                                                        return (
                                                            <tr>
                                                                <td colSpan={6} style={{ padding: '3.5rem 1rem', textAlign: 'center', color: '#94A3B8' }}>
                                                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                                                                        <Filter size={28} style={{ color: '#CBD5E1' }} />
                                                                        <span style={{ fontWeight: '700', fontSize: '0.9rem', color: THEME.colors.textMain }}>No se encontraron clientes B2B</span>
                                                                        <span style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary }}>No hay coincidencias con los filtros aplicados en esta tabla.</span>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setFilterStructureHeader('all');
                                                                                setFilterLocationHeader('all');
                                                                                setFilterStatusHeader('all');
                                                                                setFilterAgreementGpsHeader('all');
                                                                                setFilterDevHeader('all');
                                                                                setSearchTerm('');
                                                                            }}
                                                                            style={{ marginTop: '8px', background: '#F1F5F9', border: '1px solid #E2E8F0', padding: '5px 14px', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '800', color: THEME.colors.primary, cursor: 'pointer' }}
                                                                        >
                                                                            Limpiar filtros
                                                                        </button>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        );
                                                    }
                                                    return filtered.map(client => {
                                                        const agInfo = getAgreementInfo(client.id, client.parent_id);
                                                        return (
                                                            <ClientListRow 
                                                                key={client.id} 
                                                                client={client} 
                                                                pricingModels={pricingModels}
                                                                onUpdateDevVerified={handleUpdateDevVerified}
                                                                onViewDetails={() => handleViewDetails(client)}
                                                                onEdit={hasEditPermission() ? () => handleEditClient(client) : undefined}
                                                                agreementStatus={agInfo.status}
                                                                agreementDaysRemaining={agInfo.daysRemaining}
                                                                agreementValidUntil={agInfo.validUntil}
                                                                isInheritedAgreement={agInfo.isInherited}
                                                                branchCount={clientsB2B.filter(c => c.parent_id === client.id).length}
                                                            />
                                                        );
                                                    });
                                                })()}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* B2C VIEW */}
                        {activeTab === 'b2c' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                                {viewMode === 'grid' ? (
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(350px, 1fr))', gap: '2rem' }}>
                                        {(() => {
                                            const filtered = filterData(clientsB2C, ['company_name', 'contact_name', 'phone', 'email', 'nit', 'address', 'municipality', 'department']);
                                            if (filtered.length === 0) {
                                                return (
                                                    <div style={{ gridColumn: '1 / -1', padding: '3rem 1rem', textAlign: 'center', backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                                                        <Filter size={32} style={{ color: '#CBD5E1' }} />
                                                        <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: '700', color: THEME.colors.textMain }}>No se encontraron clientes hogar</h4>
                                                        <p style={{ margin: 0, fontSize: '0.8rem', color: THEME.colors.textSecondary }}>Intenta cambiar los filtros seleccionados o buscar con otros términos.</p>
                                                        <button
                                                            onClick={() => {
                                                                setFilterLocationHeader('all');
                                                                setFilterStatusHeader('all');
                                                                setFilterDevHeader('all');
                                                                setSearchTerm('');
                                                            }}
                                                            style={{ marginTop: '8px', background: '#F1F5F9', border: '1px solid #E2E8F0', padding: '6px 14px', borderRadius: '8px', fontSize: '0.78rem', fontWeight: '800', color: THEME.colors.primary, cursor: 'pointer' }}
                                                        >
                                                            Limpiar filtros
                                                        </button>
                                                    </div>
                                                );
                                            }
                                            return filtered.map((client, idx) => (
                                                <ClientCard 
                                                    key={client.id || idx} 
                                                    type="b2c" 
                                                    data={client} 
                                                    onUpdateDevVerified={handleUpdateDevVerified}
                                                    onViewDetails={() => handleViewDetails(client)}
                                                    onEdit={hasEditPermission() ? () => handleEditClient(client) : undefined}
                                                />
                                            ));
                                        })()}
                                    </div>
                                ) : (
                                    <div style={{ backgroundColor: 'white', borderRadius: THEME.radius.lg, minHeight: '380px', boxShadow: THEME.shadow.sm, border: `1px solid ${THEME.colors.border}`, position: 'relative' }}>
                                        <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, textAlign: 'left' }}>
                                            <thead style={{ position: 'sticky', top: '148px', zIndex: 40 }}>
                                                <tr style={{ backgroundColor: '#F9FAFB' }}>
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', borderTopLeftRadius: '12px', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>CLIENTE / IDENTIFICACIÓN</th>
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>CONTACTO</th>
                                                    
                                                    {/* DIRECCIÓN / UBICACIÓN */}
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                            <span>DIRECCIÓN</span>
                                                            <button 
                                                                type="button"
                                                                onClick={(e) => { e.stopPropagation(); setOpenHeaderDropdown(openHeaderDropdown === 'b2c_location' ? null : 'b2c_location'); }}
                                                                style={{ 
                                                                    background: filterLocationHeader !== 'all' ? THEME.colors.primary : '#E2E8F0', 
                                                                    color: filterLocationHeader !== 'all' ? 'white' : '#475569', 
                                                                    border: 'none', 
                                                                    borderRadius: '4px', 
                                                                    padding: '2px 4px', 
                                                                    cursor: 'pointer', 
                                                                    display: 'flex', 
                                                                    alignItems: 'center' 
                                                                }}
                                                                title="Filtrar por Ubicación"
                                                            >
                                                                <ChevronDown size={12} />
                                                            </button>
                                                        </div>
                                                        {openHeaderDropdown === 'b2c_location' && (
                                                            <div onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', top: '100%', left: 0, zIndex: 9999, backgroundColor: 'white', border: '1px solid #CBD5E1', borderRadius: '8px', boxShadow: '0 10px 25px rgba(0,0,0,0.15)', minWidth: '180px', maxHeight: '280px', overflowY: 'auto', padding: '0.4rem', fontWeight: 'normal', textTransform: 'none' }}>
                                                                <div onClick={() => { setFilterLocationHeader('all'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterLocationHeader === 'all' ? 'bold' : 'normal', backgroundColor: filterLocationHeader === 'all' ? '#F1F5F9' : 'transparent' }}>
                                                                    <Filter size={13} style={{ color: '#64748B' }} /> Todas las ubicaciones
                                                                </div>
                                                                {availableLocations.map(loc => (
                                                                    <div key={loc} onClick={() => { setFilterLocationHeader(loc); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterLocationHeader === loc ? 'bold' : 'normal', backgroundColor: filterLocationHeader === loc ? '#F1F5F9' : 'transparent' }}>
                                                                        {loc}
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </th>

                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>FECHA REGISTRO</th>

                                                    {/* ESTADO */}
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                            <span>ESTADO</span>
                                                            <button 
                                                                type="button"
                                                                onClick={(e) => { e.stopPropagation(); setOpenHeaderDropdown(openHeaderDropdown === 'b2c_status' ? null : 'b2c_status'); }}
                                                                style={{ 
                                                                    background: filterStatusHeader !== 'all' ? THEME.colors.primary : '#E2E8F0', 
                                                                    color: filterStatusHeader !== 'all' ? 'white' : '#475569', 
                                                                    border: 'none', 
                                                                    borderRadius: '4px', 
                                                                    padding: '2px 4px', 
                                                                    cursor: 'pointer', 
                                                                    display: 'flex', 
                                                                    alignItems: 'center' 
                                                                }}
                                                                title="Filtrar por Estado"
                                                            >
                                                                <ChevronDown size={12} />
                                                            </button>
                                                        </div>
                                                        {openHeaderDropdown === 'b2c_status' && (
                                                            <div onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', top: '100%', left: 0, zIndex: 9999, backgroundColor: 'white', border: '1px solid #CBD5E1', borderRadius: '8px', boxShadow: '0 10px 25px rgba(0,0,0,0.15)', minWidth: '160px', padding: '0.4rem', fontWeight: 'normal', textTransform: 'none' }}>
                                                                <div onClick={() => { setFilterStatusHeader('all'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStatusHeader === 'all' ? 'bold' : 'normal', backgroundColor: filterStatusHeader === 'all' ? '#F1F5F9' : 'transparent' }}>
                                                                    <Filter size={13} style={{ color: '#64748B' }} /> Todos los estados
                                                                </div>
                                                                <div onClick={() => { setFilterStatusHeader('activo'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStatusHeader === 'activo' ? 'bold' : 'normal', backgroundColor: filterStatusHeader === 'activo' ? '#F1F5F9' : 'transparent' }}>
                                                                    Activos
                                                                </div>
                                                                <div onClick={() => { setFilterStatusHeader('inactivo'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStatusHeader === 'inactivo' ? 'bold' : 'normal', backgroundColor: filterStatusHeader === 'inactivo' ? '#F1F5F9' : 'transparent' }}>
                                                                    Inactivos
                                                                </div>
                                                            </div>
                                                        )}
                                                    </th>

                                                    <th style={{ padding: '0.65rem 0.75rem 0.65rem 0.25rem', textAlign: 'right', whiteSpace: 'nowrap', width: '80px', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', borderTopRightRadius: '12px', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>ACCIONES</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {(() => {
                                                    const filtered = filterData(clientsB2C, ['company_name', 'contact_name', 'phone', 'email', 'nit', 'address', 'municipality', 'department']);
                                                    if (filtered.length === 0) {
                                                        return (
                                                            <tr>
                                                                <td colSpan={6} style={{ padding: '3.5rem 1rem', textAlign: 'center', color: '#94A3B8' }}>
                                                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                                                                        <Filter size={28} style={{ color: '#CBD5E1' }} />
                                                                        <span style={{ fontWeight: '700', fontSize: '0.9rem', color: THEME.colors.textMain }}>No se encontraron clientes hogar</span>
                                                                        <span style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary }}>No hay coincidencias con los filtros aplicados en esta tabla.</span>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setFilterLocationHeader('all');
                                                                                setFilterStatusHeader('all');
                                                                                setFilterDevHeader('all');
                                                                                setSearchTerm('');
                                                                            }}
                                                                            style={{ marginTop: '8px', background: '#F1F5F9', border: '1px solid #E2E8F0', padding: '5px 14px', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '800', color: THEME.colors.primary, cursor: 'pointer' }}
                                                                        >
                                                                            Limpiar filtros
                                                                        </button>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        );
                                                    }
                                                    return filtered.map(client => (
                                                        <ClientListRow 
                                                            key={client.id} 
                                                            client={client} 
                                                            onUpdateDevVerified={handleUpdateDevVerified}
                                                            onViewDetails={() => handleViewDetails(client)}
                                                            onEdit={hasEditPermission() ? () => handleEditClient(client) : undefined}
                                                        />
                                                    ));
                                                })()}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* LEADS VIEW */}
                        {activeTab === 'leads' && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                                {viewMode === 'grid' ? (
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(350px, 1fr))', gap: '2rem' }}>
                                        {(() => {
                                            const filtered = filterData(leads, ['company_name', 'contact_name', 'phone', 'email', 'nit', 'notes', 'business_type', 'municipality', 'department', 'address']);
                                            if (filtered.length === 0) {
                                                return (
                                                    <div style={{ gridColumn: '1 / -1', padding: '3rem 1rem', textAlign: 'center', backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                                                        <Filter size={32} style={{ color: '#CBD5E1' }} />
                                                        <h4 style={{ margin: 0, fontSize: '1rem', fontWeight: '700', color: THEME.colors.textMain }}>No se encontraron prospectos</h4>
                                                        <p style={{ margin: 0, fontSize: '0.8rem', color: THEME.colors.textSecondary }}>Intenta cambiar los filtros seleccionados o buscar con otros términos.</p>
                                                        <button
                                                            onClick={() => {
                                                                setFilterLocationHeader('all');
                                                                setFilterStatusHeader('all');
                                                                setSearchTerm('');
                                                            }}
                                                            style={{ marginTop: '8px', background: '#F1F5F9', border: '1px solid #E2E8F0', padding: '6px 14px', borderRadius: '8px', fontSize: '0.78rem', fontWeight: '800', color: THEME.colors.primary, cursor: 'pointer' }}
                                                        >
                                                            Limpiar filtros
                                                        </button>
                                                    </div>
                                                );
                                            }
                                            return filtered.map(lead => (
                                                <ClientCard 
                                                    key={lead.id} 
                                                    type="lead" 
                                                    data={lead} 
                                                    onUpdateStatus={handleUpdateLeadStatus} 
                                                    onViewDetails={() => handleViewDetails(lead as unknown as Profile)}
                                                    onRegisterContact={() => handleUpdateLeadContact(lead.id)}
                                                    onScheduleTask={(date) => handleScheduleLeadTask(lead.id, date)}
                                                />
                                            ));
                                        })()}
                                    </div>
                                ) : (
                                    <div style={{ backgroundColor: 'white', borderRadius: THEME.radius.lg, minHeight: '380px', boxShadow: THEME.shadow.sm, border: `1px solid ${THEME.colors.border}`, position: 'relative' }}>
                                        <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, textAlign: 'left' }}>
                                            <thead style={{ position: 'sticky', top: '148px', zIndex: 40 }}>
                                                <tr style={{ backgroundColor: '#F9FAFB' }}>
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', borderTopLeftRadius: '12px', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>PROSPECTO / EMPRESA</th>
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>CONTACTO</th>
                                                    
                                                    {/* UBICACIÓN */}
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                            <span>UBICACIÓN</span>
                                                            <button 
                                                                type="button"
                                                                onClick={(e) => { e.stopPropagation(); setOpenHeaderDropdown(openHeaderDropdown === 'lead_location' ? null : 'lead_location'); }}
                                                                style={{ 
                                                                    background: filterLocationHeader !== 'all' ? THEME.colors.primary : '#E2E8F0', 
                                                                    color: filterLocationHeader !== 'all' ? 'white' : '#475569', 
                                                                    border: 'none', 
                                                                    borderRadius: '4px', 
                                                                    padding: '2px 4px', 
                                                                    cursor: 'pointer', 
                                                                    display: 'flex', 
                                                                    alignItems: 'center' 
                                                                }}
                                                                title="Filtrar por Ubicación"
                                                            >
                                                                <ChevronDown size={12} />
                                                            </button>
                                                        </div>
                                                        {openHeaderDropdown === 'lead_location' && (
                                                            <div onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', top: '100%', left: 0, zIndex: 9999, backgroundColor: 'white', border: '1px solid #CBD5E1', borderRadius: '8px', boxShadow: '0 10px 25px rgba(0,0,0,0.15)', minWidth: '180px', maxHeight: '280px', overflowY: 'auto', padding: '0.4rem', fontWeight: 'normal', textTransform: 'none' }}>
                                                                <div onClick={() => { setFilterLocationHeader('all'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterLocationHeader === 'all' ? 'bold' : 'normal', backgroundColor: filterLocationHeader === 'all' ? '#F1F5F9' : 'transparent' }}>
                                                                    <Filter size={13} style={{ color: '#64748B' }} /> Todas las ubicaciones
                                                                </div>
                                                                {availableLocations.map(loc => (
                                                                    <div key={loc} onClick={() => { setFilterLocationHeader(loc); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterLocationHeader === loc ? 'bold' : 'normal', backgroundColor: filterLocationHeader === loc ? '#F1F5F9' : 'transparent' }}>
                                                                        {loc}
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </th>

                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>FECHA REGISTRO</th>

                                                    {/* ESTADO */}
                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                            <span>ESTADO</span>
                                                            <button 
                                                                type="button"
                                                                onClick={(e) => { e.stopPropagation(); setOpenHeaderDropdown(openHeaderDropdown === 'lead_status' ? null : 'lead_status'); }}
                                                                style={{ 
                                                                    background: filterStatusHeader !== 'all' ? THEME.colors.primary : '#E2E8F0', 
                                                                    color: filterStatusHeader !== 'all' ? 'white' : '#475569', 
                                                                    border: 'none', 
                                                                    borderRadius: '4px', 
                                                                    padding: '2px 4px', 
                                                                    cursor: 'pointer', 
                                                                    display: 'flex', 
                                                                    alignItems: 'center' 
                                                                }}
                                                                title="Filtrar por Estado de Prospecto"
                                                            >
                                                                <ChevronDown size={12} />
                                                            </button>
                                                        </div>
                                                        {openHeaderDropdown === 'lead_status' && (
                                                            <div onClick={(e) => e.stopPropagation()} style={{ position: 'absolute', top: '100%', left: 0, zIndex: 9999, backgroundColor: 'white', border: '1px solid #CBD5E1', borderRadius: '8px', boxShadow: '0 10px 25px rgba(0,0,0,0.15)', minWidth: '160px', padding: '0.4rem', fontWeight: 'normal', textTransform: 'none' }}>
                                                                <div onClick={() => { setFilterStatusHeader('all'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStatusHeader === 'all' ? 'bold' : 'normal', backgroundColor: filterStatusHeader === 'all' ? '#F1F5F9' : 'transparent' }}>
                                                                    <Filter size={13} style={{ color: '#64748B' }} /> Todos los estados
                                                                </div>
                                                                <div onClick={() => { setFilterStatusHeader('new'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStatusHeader === 'new' ? 'bold' : 'normal', backgroundColor: filterStatusHeader === 'new' ? '#F1F5F9' : 'transparent' }}>
                                                                    Nuevos
                                                                </div>
                                                                <div onClick={() => { setFilterStatusHeader('contacted'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStatusHeader === 'contacted' ? 'bold' : 'normal', backgroundColor: filterStatusHeader === 'contacted' ? '#F1F5F9' : 'transparent' }}>
                                                                    Contactados
                                                                </div>
                                                                <div onClick={() => { setFilterStatusHeader('converted'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStatusHeader === 'converted' ? 'bold' : 'normal', backgroundColor: filterStatusHeader === 'converted' ? '#F1F5F9' : 'transparent' }}>
                                                                    Convertidos
                                                                </div>
                                                                <div onClick={() => { setFilterStatusHeader('rejected'); setOpenHeaderDropdown(null); }} style={{ padding: '0.45rem 0.6rem', fontSize: '0.75rem', cursor: 'pointer', borderRadius: '4px', display: 'flex', alignItems: 'center', gap: '6px', fontWeight: filterStatusHeader === 'rejected' ? 'bold' : 'normal', backgroundColor: filterStatusHeader === 'rejected' ? '#F1F5F9' : 'transparent' }}>
                                                                    Descartados
                                                                </div>
                                                            </div>
                                                        )}
                                                    </th>

                                                    <th style={{ padding: '0.65rem 0.6rem', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>SEGUIMIENTO</th>
                                                    <th style={{ padding: '0.65rem 0.75rem 0.65rem 0.25rem', textAlign: 'right', whiteSpace: 'nowrap', width: '80px', position: 'sticky', top: '148px', zIndex: 40, backgroundColor: '#F9FAFB', borderBottom: '2px solid #E2E8F0', borderTopRightRadius: '12px', boxShadow: '0 4px 6px -2px rgba(0, 0, 0, 0.05)', ...THEME.typography.tableHeader }}>ACCIONES</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {(() => {
                                                    const filtered = filterData(leads, ['company_name', 'contact_name', 'phone', 'email', 'nit', 'notes', 'business_type', 'municipality', 'department', 'address']);
                                                    if (filtered.length === 0) {
                                                        return (
                                                            <tr>
                                                                <td colSpan={6} style={{ padding: '3.5rem 1rem', textAlign: 'center', color: '#94A3B8' }}>
                                                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '8px' }}>
                                                                        <Filter size={28} style={{ color: '#CBD5E1' }} />
                                                                        <span style={{ fontWeight: '700', fontSize: '0.9rem', color: THEME.colors.textMain }}>No se encontraron prospectos</span>
                                                                        <span style={{ fontSize: '0.78rem', color: THEME.colors.textSecondary }}>No hay coincidencias con los filtros aplicados en esta tabla.</span>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => {
                                                                                setFilterLocationHeader('all');
                                                                                setFilterStatusHeader('all');
                                                                                setSearchTerm('');
                                                                            }}
                                                                            style={{ marginTop: '8px', background: '#F1F5F9', border: '1px solid #E2E8F0', padding: '5px 14px', borderRadius: '6px', fontSize: '0.75rem', fontWeight: '800', color: THEME.colors.primary, cursor: 'pointer' }}
                                                                        >
                                                                            Limpiar filtros
                                                                        </button>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        );
                                                    }
                                                    return filtered.map(lead => (
                                                        <ClientListRow 
                                                            key={lead.id} 
                                                            client={lead as any} 
                                                            onViewDetails={() => handleViewDetails(lead as any)}
                                                            onRegisterContact={() => handleUpdateLeadContact(lead.id)}
                                                        />
                                                    ));
                                                })()}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </div>
                        )}

                        {/* AGREEMENTS VIEW */}
                        {activeTab === 'agreements' && (
                            <CommercialAgreementsModule />
                        )}
                    </>
                )}
            </div>

            {/* MODAL CARGA MASIVA DE CLIENTES */}
            {isBulkModalOpen && (
                <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.4)', zIndex: 1000, display: 'flex', alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(8px)' }}>
                    <div style={{ backgroundColor: '#FFFFFF', padding: 0, borderRadius: '20px', width: '90%', maxWidth: '500px', border: `1px solid #E2E8F0`, boxShadow: '0 20px 40px rgba(0,0,0,0.1)', overflow: 'hidden' }}>
                        {/* Header */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '1rem 1.5rem', borderBottom: `1px solid #E2E8F0` }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <div style={{ backgroundColor: '#ECFDF5', color: '#10B981', padding: '6px', borderRadius: '8px' }}>
                                    <FileUp size={16} strokeWidth={1.5} />
                                </div>
                                <h2 style={{ fontSize: '0.95rem', fontWeight: '700', color: '#1E293B', margin: 0 }}>Cargue Masivo (Clientes CRM)</h2>
                            </div>
                            <button onClick={() => setIsBulkModalOpen(false)} style={{ background: 'none', border: 'none', color: '#64748B', cursor: 'pointer', padding: '4px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                <X size={20} />
                            </button>
                        </div>

                        <div style={{ padding: '1.5rem' }}>
                            <p style={{ color: '#64748B', fontSize: '0.8rem', textAlign: 'center', marginBottom: '1rem', lineHeight: '1.4' }}>
                                Sube la planilla de clientes para crear nuevos registros o actualizar la cartera, cupos y logística de los existentes masivamente.
                            </p>

                            {/* Drop Zone */}
                            <div 
                                onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
                                onDragLeave={() => setDragging(false)}
                                onDrop={(e) => {
                                    e.preventDefault();
                                    setDragging(false);
                                    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
                                        setSelectedFile(e.dataTransfer.files[0]);
                                    }
                                }}
                                style={{ 
                                    border: dragging ? `2px solid #0891B2` : `2px dashed #E2E8F0`,
                                    backgroundColor: dragging ? '#ECFDF5' : '#F8FAFC',
                                    borderRadius: '12px',
                                    height: '180px',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    cursor: 'pointer',
                                    position: 'relative',
                                    transition: 'all 0.15s'
                                }}
                                onClick={() => document.getElementById('clients-file-input')?.click()}
                            >
                                <input 
                                    id="clients-file-input"
                                    type="file" 
                                    accept=".xlsx, .xls"
                                    onChange={(e) => {
                                        if (e.target.files && e.target.files[0]) {
                                            setSelectedFile(e.target.files[0]);
                                        }
                                    }}
                                    style={{ display: 'none' }}
                                />
                                <div style={{ marginBottom: "8px", display: "flex", justifyContent: "center" }}><Folder size={40} color="#94A3B8" /></div>
                                {selectedFile ? (
                                    <div style={{ textAlign: 'center', padding: '0 1rem' }}>
                                        <div style={{ fontSize: '0.8rem', fontWeight: '700', color: '#0F172A', wordBreak: 'break-all' }}>{selectedFile.name}</div>
                                        <div style={{ fontSize: '0.7rem', color: '#64748B', marginTop: '4px' }}>{(selectedFile.size / 1024).toFixed(1)} KB</div>
                                    </div>
                                ) : (
                                    <div style={{ textAlign: 'center', padding: '0 1rem' }}>
                                        <div style={{ fontSize: '0.8rem', fontWeight: '600', color: '#334155' }}>Arrastra tu archivo aquí</div>
                                        <div style={{ fontSize: '0.7rem', color: '#94A3B8', marginTop: '2px' }}>o haz clic para explorar en tu equipo (.xlsx)</div>
                                    </div>
                                )}
                            </div>

                            <div style={{ marginTop: '1.5rem', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                <button 
                                    disabled={!selectedFile || loading}
                                    onClick={processClientsFile}
                                    style={{ 
                                        width: '100%', 
                                        padding: '0.6rem', 
                                        backgroundColor: selectedFile ? '#0891B2' : '#94A3B8', 
                                        color: 'white', 
                                        border: 'none', 
                                        borderRadius: '8px', 
                                        fontWeight: '700', 
                                        cursor: selectedFile ? 'pointer' : 'not-allowed',
                                        fontSize: '0.85rem',
                                        transition: 'all 0.15s'
                                    }}
                                >
                                    {loading ? 'Procesando...' : 'Procesar Clientes'}
                                </button>
                                
                                <button 
                                    onClick={downloadClientsTemplate}
                                    style={{ 
                                        width: '100%', 
                                        padding: '0.6rem', 
                                        backgroundColor: '#F1F5F9', 
                                        color: '#334155', 
                                        border: `1px solid #E2E8F0`, 
                                        borderRadius: '8px', 
                                        fontWeight: '600', 
                                        cursor: 'pointer',
                                        fontSize: '0.8rem',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '6px'
                                    }}
                                >
                                    <FileDown size={14} />
                                    Descargar Plantilla Limpia (.xlsx)
                                </button>
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL CONVERSIÓN DE LEAD */}
            {conversionLead && (
                <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', zIndex: 2000, display: 'flex', alignItems: 'center', justifyContent: 'center', backdropFilter: 'blur(4px)' }}>
                    <form 
                        onSubmit={handleConversionSubmit}
                        style={{ 
                            backgroundColor: 'white', 
                            borderRadius: THEME.radius.lg || '12px', 
                            width: '95%', 
                            maxWidth: '540px', 
                            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)', 
                            overflow: 'hidden',
                            display: 'flex',
                            flexDirection: 'column',
                            maxHeight: '90vh'
                        }}
                    >
                        {/* Modal Header */}
                        <div style={{ padding: '1.25rem 1.5rem', borderBottom: `1px solid #E2E8F0`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <Building2 size={18} style={{ color: '#0D7A57' }} />
                                <h3 style={{ margin: 0, fontWeight: '900', color: '#1E293B' }}>Convertir Prospecto a Cliente B2B</h3>
                            </div>
                            <button 
                                type="button" 
                                onClick={() => setConversionLead(null)} 
                                style={{ background: 'none', border: 'none', fontSize: '1.5rem', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Modal Body */}
                        <div style={{ padding: '1.5rem', display: 'flex', flexDirection: 'column', gap: '1.25rem', overflowY: 'auto' }}>
                            
                            {/* Client Information */}
                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 'bold', color: '#64748B', marginBottom: '6px', textTransform: 'uppercase' }}>Razón Social / Nombre Comercial:</label>
                                <input 
                                    type="text" 
                                    required
                                    value={conversionCompanyName} 
                                    onChange={(e) => setConversionCompanyName(e.target.value)}
                                    style={{ 
                                        width: '100%', 
                                        padding: '10px', 
                                        borderRadius: '8px', 
                                        border: `1px solid #CBD5E1`,
                                        fontSize: '0.85rem'
                                    }}
                                />
                            </div>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 'bold', color: '#64748B', marginBottom: '6px', textTransform: 'uppercase' }}>NIT / Identificación:</label>
                                    <input 
                                        type="text" 
                                        value={conversionNit} 
                                        onChange={(e) => setConversionNit(e.target.value)}
                                        placeholder="Ej: 900123456"
                                        style={{ 
                                            width: '100%', 
                                            padding: '10px', 
                                            borderRadius: '8px', 
                                            border: `1px solid #CBD5E1`,
                                            fontSize: '0.85rem'
                                        }}
                                    />
                                </div>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 'bold', color: '#64748B', marginBottom: '6px', textTransform: 'uppercase' }}>Teléfono:</label>
                                    <input 
                                        type="text" 
                                        required
                                        value={conversionPhone} 
                                        onChange={(e) => setConversionPhone(e.target.value)}
                                        style={{ 
                                            width: '100%', 
                                            padding: '10px', 
                                            borderRadius: '8px', 
                                            border: `1px solid #CBD5E1`,
                                            fontSize: '0.85rem'
                                        }}
                                    />
                                </div>
                            </div>

                            <div>
                                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 'bold', color: '#64748B', marginBottom: '6px', textTransform: 'uppercase' }}>Dirección:</label>
                                <input 
                                    type="text" 
                                    required
                                    value={conversionAddress} 
                                    onChange={(e) => setConversionAddress(e.target.value)}
                                    style={{ 
                                        width: '100%', 
                                        padding: '10px', 
                                        borderRadius: '8px', 
                                        border: `1px solid #CBD5E1`,
                                        fontSize: '0.85rem'
                                    }}
                                />
                            </div>

                                                        <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', padding: '0.85rem 1rem', borderRadius: '10px', fontSize: '0.78rem', color: '#475569', lineHeight: '1.4' }}>
                                💡 <strong>Nota:</strong> Para formalizar un acuerdo comercial de precios congelados para este cliente, utilice los canales oficiales: <strong>Cotizaciones</strong> o <strong>Acuerdos Comerciales Institucionales</strong>.
                            </div>
                        </div>

                        {/* Modal Footer */}
                        <div style={{ padding: '1.25rem 1.5rem', borderTop: `1px solid #E2E8F0`, display: 'flex', gap: '10px', backgroundColor: '#F9FAFB' }}>
                            <button 
                                type="button" 
                                onClick={() => setConversionLead(null)} 
                                style={{ 
                                    flex: 1, 
                                    padding: '10px', 
                                    borderRadius: '8px', 
                                    border: `1px solid #CBD5E1`, 
                                    backgroundColor: 'white', 
                                    fontWeight: 'bold',
                                    cursor: 'pointer' 
                                }}
                            >
                                Cancelar
                            </button>
                            <button 
                                type="submit" 
                                disabled={converting || parsingFile || (conversionCreateAgreement && conversionItems.length === 0)}
                                style={{ 
                                    flex: 2, 
                                    padding: '10px', 
                                    borderRadius: '8px', 
                                    border: 'none', 
                                    backgroundColor: (conversionCreateAgreement && conversionItems.length === 0) || converting ? '#CBD5E1' : '#0D7A57', 
                                    color: 'white', 
                                    fontWeight: 'bold',
                                    cursor: (conversionCreateAgreement && conversionItems.length === 0) || converting ? 'not-allowed' : 'pointer'
                                }}
                            >
                                {converting ? 'Procesando...' : 'Convertir y Guardar'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* MODAL DE CONTROL DE ESCASEZ DE SKUs */}
            {isScarcityModalOpen && (
                <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.65)', backdropFilter: 'blur(4px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1200, padding: '1rem' }}>
                    <div style={{ backgroundColor: 'white', borderRadius: '16px', width: '100%', maxWidth: '580px', padding: '1.75rem', boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '1.2rem', maxHeight: '90vh', overflowY: 'auto' }}>
                        {/* Header */}
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', borderBottom: '1px solid #E2E8F0', paddingBottom: '1rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div style={{ width: '40px', height: '40px', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                    <PackageX size={22} style={{ color: '#DC2626' }} />
                                </div>
                                <div>
                                    <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '900', color: '#0F172A' }}>Control de Escasez de SKUs</h3>
                                    <p style={{ margin: 0, fontSize: '0.8rem', color: '#64748B', fontWeight: '500' }}>Bloqueo temporal por desabastecimiento en el mercado</p>
                                </div>
                            </div>
                            <button onClick={() => { setIsScarcityModalOpen(false); setSelectedScarcityProduct(null); setScarcityProductSearch(''); }} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748B', padding: '4px' }}>
                                <X size={20} />
                            </button>
                        </div>

                        {/* Content */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            {/* 1. Buscador de SKUs */}
                            <div>
                                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.4rem' }}>
                                    1. Seleccionar SKU o Producto Activo
                                </label>
                                {selectedScarcityProduct ? (
                                    <div style={{ backgroundColor: '#F0FDFA', border: '1.5px solid #99F6E4', padding: '0.8rem 1rem', borderRadius: '10px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                        <div>
                                            <div style={{ fontWeight: '900', fontSize: '0.92rem', color: '#065F46' }}>{selectedScarcityProduct.name}</div>
                                            <div style={{ fontSize: '0.75rem', color: '#0D7A57', fontWeight: '700' }}>
                                                ID Contable: {selectedScarcityProduct.accounting_id || selectedScarcityProduct.sku || 'N/A'} | Categoría: {formatCategoryName(selectedScarcityProduct.category)}
                                            </div>
                                        </div>
                                        <button
                                            onClick={() => setSelectedScarcityProduct(null)}
                                            style={{ backgroundColor: '#FEE2E2', border: 'none', color: '#B91C1C', padding: '4px 8px', borderRadius: '6px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer' }}
                                        >
                                            Cambiar
                                        </button>
                                    </div>
                                ) : (
                                    <div style={{ position: 'relative' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', border: '1.5px solid #CBD5E1', borderRadius: '10px', padding: '0.6rem 0.8rem', backgroundColor: 'white' }}>
                                            <Search size={16} style={{ color: '#64748B', marginRight: '8px' }} />
                                            <input
                                                type="text"
                                                autoFocus
                                                placeholder="Buscar por nombre, ID Contable o SKU (ej: Tomate, 1504)..."
                                                value={scarcityProductSearch}
                                                onChange={e => setScarcityProductSearch(e.target.value)}
                                                onKeyDown={handleScarcityKeyDown}
                                                style={{ border: 'none', outline: 'none', width: '100%', fontSize: '0.88rem', fontWeight: '600' }}
                                            />
                                            {isSearchingScarcity && <Loader2 size={16} className="animate-spin" style={{ color: '#059669' }} />}
                                        </div>

                                        {/* Dropdown de Resultados con Navegación por Teclado */}
                                        {scarcitySearchResults.length > 0 && (
                                            <div style={{ position: 'absolute', top: '105%', left: 0, right: 0, backgroundColor: 'white', borderRadius: '12px', border: '1.5px solid #059669', boxShadow: '0 12px 24px -4px rgba(0,0,0,0.15)', maxHeight: '220px', overflowY: 'auto', zIndex: 10 }}>
                                                {scarcitySearchResults.map((prod, idx) => {
                                                    const isFocused = idx === scarcityFocusedIndex;
                                                    return (
                                                        <div
                                                            key={prod.id}
                                                            ref={el => { scarcityItemRefs.current[idx] = el; }}
                                                            onClick={() => {
                                                                setSelectedScarcityProduct(prod);
                                                                setScarcitySearchResults([]);
                                                                setScarcityFocusedIndex(-1);
                                                            }}
                                                            onMouseEnter={() => setScarcityFocusedIndex(idx)}
                                                            style={{ 
                                                                padding: '0.65rem 1rem', 
                                                                cursor: 'pointer', 
                                                                borderBottom: '1px solid #F1F5F9', 
                                                                backgroundColor: isFocused ? '#ECFDF5' : 'white',
                                                                borderLeft: isFocused ? '4px solid #059669' : '4px solid transparent',
                                                                transition: 'all 0.12s ease'
                                                            }}
                                                        >
                                                            <div style={{ fontWeight: '800', fontSize: '0.86rem', color: isFocused ? '#065F46' : '#0F172A' }}>
                                                                {prod.name}
                                                            </div>
                                                            <div style={{ fontSize: '0.72rem', color: isFocused ? '#047857' : '#64748B', fontWeight: '600' }}>
                                                                ID Contable: {prod.accounting_id || prod.sku || 'N/A'} • {formatCategoryName(prod.category)}
                                                            </div>
                                                        </div>
                                                    );
                                                })}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* 2. Mensaje Editable */}
                            <div>
                                <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.4rem' }}>
                                    2. Mensaje Explicativo al Cliente (Editable)
                                </label>
                                <textarea
                                    rows={3}
                                    value={scarcityCustomMessage}
                                    onChange={e => setScarcityCustomMessage(e.target.value)}
                                    placeholder="Escribe el aviso para los clientes institucionales..."
                                    style={{ width: '100%', padding: '0.7rem', borderRadius: '10px', border: '1.5px solid #CBD5E1', fontSize: '0.84rem', fontWeight: '500', outline: 'none', resize: 'none' }}
                                />
                                <div style={{ fontSize: '0.7rem', color: '#64748B', marginTop: '4px', fontStyle: 'italic' }}>
                                    Este mensaje aparecerá en la plataforma B2B para informar por qué el insumo no está disponible.
                                </div>
                            </div>

                            {/* Resumen de Impacto */}
                            <div style={{ backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', padding: '0.8rem 1rem', borderRadius: '10px', fontSize: '0.78rem', color: '#991B1B', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                <div style={{ fontWeight: '900', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                    <ShieldAlert size={15} /> Impacto Multicanal de esta acción:
                                </div>
                                <ul style={{ margin: 0, paddingLeft: '1.2rem', fontWeight: '600' }}>
                                    <li><b>B2C (Tienda Hogar):</b> El producto se ocultará 100% automáticamente.</li>
                                    <li><b>B2B (Portal Institucional):</b> Quedará marcado como `Agotado por Escasez` con pedido inhabilitado.</li>
                                    <li><b>CRM Alertas:</b> Se creará una Tarea Crítica de Reactivación.</li>
                                </ul>
                            </div>
                        </div>

                        {/* Footer buttons */}
                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.6rem', borderTop: '1px solid #E2E8F0', paddingTop: '1rem' }}>
                            <button
                                type="button"
                                onClick={() => { setIsScarcityModalOpen(false); setSelectedScarcityProduct(null); setScarcityProductSearch(''); }}
                                style={{ padding: '0.6rem 1.2rem', borderRadius: '10px', border: '1px solid #CBD5E1', backgroundColor: 'white', color: '#475569', fontWeight: '800', fontSize: '0.85rem', cursor: 'pointer' }}
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                disabled={!selectedScarcityProduct || isScarcitySaving}
                                onClick={handleLockSkuByScarcity}
                                style={{
                                    padding: '0.6rem 1.4rem',
                                    borderRadius: '10px',
                                    border: 'none',
                                    backgroundColor: selectedScarcityProduct ? '#DC2626' : '#94A3B8',
                                    color: 'white',
                                    fontWeight: '800',
                                    fontSize: '0.85rem',
                                    cursor: selectedScarcityProduct ? 'pointer' : 'not-allowed',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    boxShadow: selectedScarcityProduct ? '0 4px 12px rgba(220, 38, 38, 0.25)' : 'none'
                                }}
                            >
                                {isScarcitySaving ? <Loader2 size={16} className="animate-spin" /> : <Lock size={16} />} Bloquear SKU por Escasez
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}



function KPICard({ title, value, icon, color, textColor, subtitle }: { title: string, value: number | string, icon: React.ReactNode, color: string, textColor: string, subtitle: string }) {
    return (
        <div style={{
            backgroundColor: 'white',
            padding: '1.5rem',
            borderRadius: THEME.radius.lg,
            boxShadow: THEME.shadow.sm,
            display: 'flex',
            alignItems: 'center',
            gap: '1.5rem',
            border: `1px solid ${THEME.colors.border}`,
            transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
            cursor: 'default',
            fontFamily: THEME.typography.fontFamilySecondary
        }} onMouseEnter={(e) => {
            e.currentTarget.style.transform = 'translateY(-1px)';
            e.currentTarget.style.boxShadow = THEME.shadow.lg;
        }} onMouseLeave={(e) => {
            e.currentTarget.style.transform = 'translateY(0)';
            e.currentTarget.style.boxShadow = THEME.shadow.sm;
        }}>
            <div style={{ backgroundColor: color, width: '40px', height: '40px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: textColor, flexShrink: 0 }}>
                {icon}
            </div>
            <div>
                <div style={{ fontSize: '0.75rem', color: THEME.colors.textSecondary, fontWeight: '700', textTransform: 'uppercase', letterSpacing: '0.05rem', fontFamily: THEME.typography.fontFamilyMain }}>{title}</div>
                <div style={{ fontSize: '1.3rem', fontWeight: '700', color: THEME.colors.textMain, margin: '0.2rem 0', lineHeight: 1.1 }}>{value}</div>
                <div style={{ fontSize: '0.75rem', color: '#94A3B8', fontWeight: '500' }}>{subtitle}</div>
            </div>
        </div>
    );
}

function SalesPieChart({ totalB2B, totalB2C }: { totalB2B: number, totalB2C: number }) {
    const total = totalB2B + totalB2C;
    const b2bPercent = total > 0 ? (totalB2B / total) * 100 : 0;
    const b2cPercent = total > 0 ? (totalB2C / total) * 100 : 0;

    return (
        <div style={{ display: 'flex', alignItems: 'center', gap: '2rem', width: '100%', justifyContent: 'center', fontFamily: 'var(--font-inter), sans-serif' }}>
            <div style={{
                width: '130px',
                height: '130px',
                borderRadius: '50%',
                background: total > 0 ? `conic-gradient(#5C728D ${b2bPercent}%, #7E8F9F 0)` : '#5C728D',
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                flexShrink: 0
            }}>
                <div style={{
                    width: '94px',
                    height: '94px',
                    backgroundColor: 'white',
                    borderRadius: '50%',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'center',
                    justifyContent: 'center'
                }}>
                    <span style={{ fontSize: '0.65rem', fontWeight: '700', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05em' }}>TOTAL</span>
                    <span style={{ fontSize: '1.25rem', fontWeight: '800', color: THEME.colors.textMain, marginTop: '2px' }}>{formatMoney(total)}</span>
                </div>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                    <div style={{ width: '12px', height: '12px', borderRadius: '4px', backgroundColor: '#0D7A57', marginTop: '4px' }} />
                    <div>
                        <div style={{ fontSize: '0.75rem', fontWeight: '800', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.03em' }}>CANAL B2B</div>
                        <div style={{ fontSize: '1.1rem', fontWeight: '800', color: '#0D7A57', marginTop: '2px' }}>{formatMoney(totalB2B)}</div>
                        <div style={{ fontSize: '0.75rem', fontWeight: '500', color: '#94A3B8', marginTop: '1px' }}>{Math.round(b2bPercent)}% del total</div>
                    </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', borderTop: `1px solid ${THEME.colors.border}`, paddingTop: '1rem' }}>
                    <div style={{ width: '12px', height: '12px', borderRadius: '4px', backgroundColor: '#7E8F9F', marginTop: '4px' }} />
                    <div>
                        <div style={{ fontSize: '0.75rem', fontWeight: '800', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.03em' }}>CANAL B2C</div>
                        <div style={{ fontSize: '1.1rem', fontWeight: '800', color: THEME.colors.textMain, marginTop: '2px' }}>{formatMoney(totalB2C)}</div>
                        <div style={{ fontSize: '0.75rem', fontWeight: '500', color: '#94A3B8', marginTop: '1px' }}>{Math.round(b2cPercent)}% del total</div>
                    </div>
                </div>
            </div>
        </div>
    );
}

function FunnelGraphic({ leads }: { leads: Lead[] }) {
    const stages = [
        { label: 'Prospectos', status: 'new', color: '#5C728D' },
        { label: 'En Gestión', status: 'contacted', color: '#E28743' },
        { label: 'Convertidos', status: 'converted', color: '#0D7A57' },
        { label: 'Descartados', status: 'rejected', color: '#D9534F' }
    ];

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.85rem', width: '100%', fontFamily: 'var(--font-inter), sans-serif' }}>
            {stages.map((stage) => {
                const count = leads.filter(l => l.status === stage.status).length;
                const percent = leads.length > 0 ? (count / leads.length) * 100 : 0;
                return (
                    <div key={stage.status} style={{ width: '100%', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.75rem', fontWeight: '700', color: '#64748B' }}>
                            <span style={{ textTransform: 'uppercase', letterSpacing: '0.03em' }}>{stage.label}</span>
                            <span style={{ fontWeight: '800', color: '#1E293B' }}>{count} <span style={{ fontWeight: '500', color: '#94A3B8', fontSize: '0.7rem' }}>({Math.round(percent)}%)</span></span>
                        </div>
                        <div style={{ 
                            height: '10px', 
                            backgroundColor: '#F1F5F9', 
                            borderRadius: '9999px', 
                            display: 'flex',
                            justifyContent: 'center',
                            overflow: 'hidden'
                        }}>
                            <div style={{ 
                                height: '100%', 
                                width: `${percent}%`, 
                                backgroundColor: stage.color, 
                                borderRadius: '9999px',
                                transition: 'all 0.8s cubic-bezier(0.4, 0, 0.2, 1)'
                            }} />
                        </div>
                    </div>
                );
            })}
        </div>
    );
}

function CriticalLeadRow({ lead, onWaitlist }: { lead: Lead, onWaitlist: () => void }) {
    const overdueTime = lead.next_contact_date ? new Date().getTime() - new Date(lead.next_contact_date).getTime() : 0;
    const overdueDays = Math.floor(overdueTime / (1000 * 3600 * 24));
    
    return (
        <div style={{ 
            backgroundColor: '#FFF1F2', 
            padding: '1.4rem', 
            borderRadius: '20px', 
            border: '1px solid #FFE4E6', 
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'space-between',
            gap: '1.2rem',
            boxShadow: '0 4px 10px rgba(159, 18, 57, 0.05)',
            transition: 'all 0.2s ease'
        }} onMouseEnter={(e) => {
            e.currentTarget.style.transform = 'translateX(5px)';
            e.currentTarget.style.borderColor = '#FDA4AF';
        }} onMouseLeave={(e) => {
            e.currentTarget.style.transform = 'translateX(0)';
            e.currentTarget.style.borderColor = '#FFE4E6';
        }}>
            <div style={{ flex: 1 }}>
                <div style={{ fontWeight: '900', color: '#9F1239', fontSize: '1rem', marginBottom: '0.2rem' }}>{lead.company_name || lead.contact_name}</div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <span style={{ fontSize: "0.75rem", padding: "0.2rem 0.5rem", backgroundColor: "#BE123C", color: "white", borderRadius: "6px", fontWeight: "900", display: "inline-flex", alignItems: "center", gap: "4px" }}><AlertTriangle size={12} /> VENCIDA</span>
                    <span style={{ fontSize: '0.8rem', color: '#E11D48', fontWeight: '700' }}>
                        {overdueDays <= 0 ? 'Para hoy' : `Hace ${overdueDays} días`}
                    </span>
                </div>
            </div>
            <div style={{ display: 'flex', gap: '0.8rem' }}>
                <button 
                    onClick={() => {
                        const cleanPhone = lead.phone.replace(/\D/g, '');
                        window.open(`https://wa.me/57${cleanPhone}?text=Hola ${lead.contact_name}, te escribimos de Frubana Express...`, '_blank');
                    }}
                    style={{ backgroundColor: '#10B981', color: 'white', border: 'none', width: '42px', height: '42px', borderRadius: '12px', cursor: 'pointer', fontSize: '1.2rem', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 4px 10px rgba(16, 185, 129, 0.2)' }}
                    title="WhatsApp Directo"
                >
                    <MessageSquare size={18} strokeWidth={2} />
                </button>
                <button 
                    onClick={onWaitlist}
                    style={{ backgroundColor: 'white', color: '#9F1239', border: '2px solid #FFE4E6', padding: '0 1.2rem', borderRadius: '12px', cursor: 'pointer', fontSize: '0.8rem', fontWeight: '800', height: '42px' }}
                >
                    Gestionar
                </button>
            </div>
        </div>
    );
}

function ClientCard({ type, data, pricingModels, onUpdatePricingModel, onUpdateStatus, onUpdateDevVerified, onViewDetails, onEdit, onRegisterContact, onScheduleTask, agreementStatus, agreementDaysRemaining, agreementValidUntil, isInheritedAgreement, branchCount }: { 
    type: 'b2b' | 'b2c' | 'lead', 
    data: Profile | Lead, 
    pricingModels?: PricingModel[],
    onUpdatePricingModel?: (id: string, modelId: string) => void,
    onUpdateStatus?: (id: string, status: string) => void,
    onUpdateDevVerified?: (id: string, verified: boolean) => void,
    onViewDetails?: () => void,
    onEdit?: () => void,
    onRegisterContact?: () => void,
    onScheduleTask?: (date: string) => void,
    agreementStatus?: 'active' | 'warning' | 'expired' | 'none',
    agreementDaysRemaining?: number | null,
    agreementValidUntil?: string | null,
    isInheritedAgreement?: boolean,
    branchCount?: number
}) {
    const isB2B = type === 'b2b';
    const isB2C = type === 'b2c';
    const isLead = type === 'lead';

    const profileData = (isB2B || isB2C) ? (data as Profile) : null;
    const leadData = isLead ? (data as Lead) : null;

    const selectedModel = isB2B ? pricingModels?.find((m: PricingModel) => m.id === profileData?.pricing_model_id) : null;

    const handleWhatsApp = () => {
        if (!data.phone) return alert('No hay teléfono registrado');
        const cleanPhone = data.phone.replace(/\D/g, '');
        const contactName = isLead ? leadData?.contact_name : profileData?.contact_name;
        const message = encodeURIComponent(`Hola ${contactName || ''}, te contactamos de Frubana Express.`);
        window.open(`https://wa.me/57${cleanPhone}?text=${message}`, '_blank');
    };

    const isSucursal = isB2B && Boolean(profileData?.parent_id);
    const isMatriz = isB2B && !profileData?.parent_id && (profileData?.is_corporate_parent === true || (profileData as any)?.classification === 'matriz' || (branchCount !== undefined && branchCount > 0));

    const isVerifiedDev = profileData?.is_verified_dev || (profileData?.tags && profileData?.tags.includes('verified_dev'));

    return (
        <div 
            onClick={onViewDetails}
            onMouseEnter={(e) => {
                e.currentTarget.style.transform = 'translateY(-1px)';
                e.currentTarget.style.boxShadow = THEME.shadow.lg;
            }}
            onMouseLeave={(e) => {
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.boxShadow = THEME.shadow.md;
            }}
            style={{ 
                backgroundColor: isMatriz ? '#F8FAFC' : 'white', 
                borderRadius: THEME.radius.lg, 
                padding: '2rem', 
                boxShadow: THEME.shadow.md,
                border: isMatriz ? '2px solid #1E3A8A' : isSucursal ? '2px solid #FB923C' : `1px solid ${THEME.colors.border}`,
                display: 'flex',
                flexDirection: 'column',
                gap: '1.5rem',
                position: 'relative',
                overflow: 'hidden',
                cursor: 'pointer',
                transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)'
            }}
        >
            {/* Tag / Status Area */}
            <div 
                onClick={(e) => e.stopPropagation()}
                style={{ 
                    position: 'absolute', 
                    top: '1.5rem', 
                    right: '1.5rem',
                    display: 'flex',
                    flexDirection: 'column',
                    alignItems: 'flex-end',
                    gap: '6px'
                }}
            >
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    {isMatriz && (
                        <span style={{ fontSize: '0.62rem', backgroundColor: '#1E3A8A', color: '#FFFFFF', padding: '0.35rem 0.7rem', borderRadius: '8px', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'inline-flex', alignItems: 'center', gap: '4px', boxShadow: '0 2px 4px rgba(30,58,138,0.25)' }}><Building2 size={11} strokeWidth={2} style={{ color: '#FFFFFF' }} /> MATRIZ</span>
                    )}
                    {isMatriz && branchCount !== undefined && branchCount > 0 && (
                        <span title="Sucursales vinculadas a esta Casa Matriz" style={{ fontSize: '0.62rem', backgroundColor: '#EFF6FF', color: '#1E40AF', padding: '0.35rem 0.7rem', borderRadius: '8px', fontWeight: '900', border: '1px solid #BFDBFE', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <Building2 size={12} strokeWidth={2} /> {branchCount} {branchCount === 1 ? 'Sucursal' : 'Sucursales'}
                        </span>
                    )}
                    {isSucursal && (
                        <span style={{ fontSize: '0.62rem', backgroundColor: '#FFF7ED', color: '#C2410C', padding: '0.35rem 0.7rem', borderRadius: '8px', fontWeight: '900', border: '1px solid #FFEDD5', textTransform: 'uppercase', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                            <MapPin size={10} strokeWidth={2} /> SUCURSAL
                        </span>
                    )}
                    {!isMatriz && !isSucursal && (
                        <div style={{ 
                            padding: '0.4rem 0.8rem',
                            borderRadius: '8px',
                            fontSize: '0.7rem',
                            fontWeight: '900',
                            backgroundColor: isB2B ? '#E0F2FE' : isB2C ? '#DCFCE7' : '#FEE2E2',
                            color: isB2B ? '#0369A1' : isB2C ? '#15803D' : '#991B1B',
                            textTransform: 'uppercase'
                        }}>
                            {isB2B ? 'Institucional' : isB2C ? 'Hogar' : 'Prospecto'}
                        </div>
                    )}
                </div>

                {/* TRAFFIC LIGHT (Semáforo Comercial) */}
                {isB2B && agreementStatus && (() => {
                    let bg = '#F8FAFC';
                    let border = '#E2E8F0';
                    let color = '#64748B';
                    let dotColor = '#94A3B8';
                    let text = 'Sin Acuerdo';

                    if (agreementStatus === 'active') {
                        if (isInheritedAgreement) {
                            bg = '#F0F9FF';
                            border = '#BAE6FD';
                            color = '#0284C7';
                            dotColor = '#0EA5E9';
                            text = 'Acuerdo Heredado';
                        } else {
                            bg = '#ECFDF5';
                            border = '#A7F3D0';
                            color = '#047857';
                            dotColor = '#10B981';
                            text = 'Acuerdo Activo';
                        }
                    } else if (agreementStatus === 'warning') {
                        bg = '#FEF3C7';
                        border = '#F59E0B';
                        color = '#92400E';
                        dotColor = '#F59E0B';
                        const daysText = agreementDaysRemaining !== null && agreementDaysRemaining !== undefined
                            ? (agreementDaysRemaining <= 0 ? 'Vence hoy' : agreementDaysRemaining === 1 ? '1 día' : `${agreementDaysRemaining} días`)
                            : '';
                        text = isInheritedAgreement 
                            ? (daysText ? `Heredado (${daysText})` : 'Heredado Por Vencer')
                            : (daysText ? `Por Vencer (${daysText})` : 'Por Vencer');
                    } else if (agreementStatus === 'expired') {
                        bg = '#FEF2F2';
                        border = '#FCA5A5';
                        color = '#991B1B';
                        dotColor = '#EF4444';
                        text = isInheritedAgreement ? 'Heredado Vencido' : 'Acuerdo Vencido';
                    }

                    return (
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            backgroundColor: bg,
                            padding: '4px 10px',
                            borderRadius: '10px',
                            border: `1px solid ${border}`,
                            boxShadow: '0 2px 4px rgba(0,0,0,0.02)',
                            whiteSpace: 'nowrap'
                        }}>
                            <div style={{
                                width: '8px',
                                height: '8px',
                                borderRadius: '50%',
                                backgroundColor: dotColor,
                                boxShadow: `0 0 6px ${dotColor}aa`
                            }} />
                            <span style={{ 
                                fontSize: '0.6rem', 
                                fontWeight: '900', 
                                color: color,
                                textTransform: 'uppercase',
                                letterSpacing: '0.02rem'
                            }}>
                                {text}
                            </span>
                        </div>
                    );
                })()}

                {/* INACTIVE / ARCHIVED BADGE */}
                {(isB2B || isB2C) && profileData?.is_active === false && (
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        backgroundColor: '#FEF2F2',
                        padding: '4px 10px',
                        borderRadius: '10px',
                        border: '1px solid #FCA5A5',
                        boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
                    }}>
                        <div style={{
                            width: '8px',
                            height: '8px',
                            borderRadius: '50%',
                            backgroundColor: '#EF4444',
                            boxShadow: '0 0 6px #EF444488'
                        }} />
                        <span style={{ 
                            fontSize: '0.6rem', 
                            fontWeight: '900', 
                            color: '#DC2626',
                            textTransform: 'uppercase',
                            letterSpacing: '0.02rem'
                        }}>
                            INACTIVO / ARCHIVADO
                        </span>
                    </div>
                )}

                {/* GPS INDICATOR (Gerencia Visual) */}
                {(isB2B || isB2C) && (
                    (profileData?.latitude && profileData?.longitude) ? (
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            backgroundColor: 'rgba(255, 255, 255, 0.9)',
                            padding: '4px 10px',
                            borderRadius: '10px',
                            border: '1px solid #A7F3D0',
                            boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
                        }}>
                            <div style={{
                                width: '8px',
                                height: '8px',
                                borderRadius: '50%',
                                backgroundColor: '#10B981',
                                boxShadow: '0 0 6px #10B98188'
                            }} />
                            <span style={{ 
                                fontSize: '0.6rem', 
                                fontWeight: '900', 
                                color: '#059669',
                                textTransform: 'uppercase',
                                letterSpacing: '0.02rem'
                            }}>
                                GPS OK
                            </span>
                        </div>
                    ) : !profileData?.is_corporate_parent ? (
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            backgroundColor: 'rgba(255, 255, 255, 0.9)',
                            padding: '4px 10px',
                            borderRadius: '10px',
                            border: '1px solid #FECACA',
                            boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
                        }}>
                            <div style={{
                                width: '8px',
                                height: '8px',
                                borderRadius: '50%',
                                backgroundColor: '#EF4444',
                                boxShadow: '0 0 6px #EF444488'
                            }} />
                            <span style={{ 
                                fontSize: '0.6rem', 
                                fontWeight: '900', 
                                color: '#B91C1C',
                                textTransform: 'uppercase',
                                letterSpacing: '0.02rem'
                            }}>
                                FALTA GPS
                            </span>
                        </div>
                    ) : null
                )}

                {/* CORPORATE BADGE */}
                {isB2B && (profileData?.is_corporate_parent || profileData?.parent_id) && (
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        backgroundColor: profileData.is_corporate_parent ? '#F0F9FF' : '#FFF7ED',
                        padding: '4px 10px',
                        borderRadius: '10px',
                        border: '1px solid',
                        borderColor: profileData.is_corporate_parent ? '#BAE6FD' : '#FFEDD5',
                        boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
                    }}>
                        <span style={{ display: 'flex', alignItems: 'center' }}>
                            {profileData.is_corporate_parent ? <Building2 size={12} strokeWidth={1.5} /> : <MapPin size={12} strokeWidth={1.5} />}
                        </span>
                        <span style={{ 
                            fontSize: '0.6rem', 
                            fontWeight: '900', 
                            color: profileData.is_corporate_parent ? '#0369A1' : '#C2410C',
                            textTransform: 'uppercase',
                            letterSpacing: '0.02rem'
                        }}>
                            {profileData.is_corporate_parent ? 'Casa Matriz' : 'Sucursal'}
                        </span>
                    </div>
                )}
            </div>

            {/* Header Info */}
            <div style={{ marginTop: '0.5rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', paddingRight: '100px' }}>
                    <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '900', color: THEME.colors.textMain, lineHeight: '1.3' }}>
                        {isB2B ? profileData?.company_name : isB2C ? profileData?.contact_name : leadData?.company_name}
                    </h3>
                    {profileData && (
                        <SpecialClientBadge state={evaluateSpecialClientAttention({ profile: profileData, profileId: profileData.id })} />
                    )}
                </div>
                {data?.created_at && !isNaN(new Date(data.created_at).getTime()) && (
                    <div style={{ fontSize: '0.7rem', color: '#64748B', display: 'inline-flex', alignItems: 'center', gap: '4px', marginTop: '3px' }} title="Fecha y hora de registro en el sistema">
                        <Calendar size={11} style={{ color: '#94A3B8' }} />
                        <span>Reg: {formatBogotaDate(data.created_at, { day: '2-digit', month: '2-digit', year: 'numeric' })} - {new Date(data.created_at).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: true })}</span>
                    </div>
                )}
                {isB2B && profileData?.razon_social && <p style={{ margin: '0.1rem 0', fontSize: '0.75rem', color: THEME.colors.textSecondary, fontStyle: 'italic', lineHeight: '1.2' }}>{profileData.razon_social}</p>}
                {(isB2B || isLead) && <p style={{ margin: '0.4rem 0', fontSize: '0.8rem', color: THEME.colors.textSecondary, fontWeight: '700' }}>{isB2B ? profileData?.contact_name : leadData?.contact_name}</p>}
            </div>

            {/* Content Fields */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '0.8rem' }}>
                {(isB2B || isLead || isB2C) && (
                    <InfoRow icon="" label="Contacto" value={data.phone} />
                )}
                {(isB2B || isLead || isB2C) && (
                    <InfoRow icon="" label="Email" value={data.email} />
                )}
                {((isB2B && profileData?.nit) || (isLead && leadData?.nit)) && (
                    <InfoRow icon="" label="NIT" value={isB2B ? profileData?.nit : leadData?.nit} />
                )}
                {(isB2B || isB2C) && profileData && (
                    <InfoRow 
                        icon="" 
                        label="Ubicación" 
                        value={(() => {
                            const addr = (profileData.address || '').trim();
                            const city = (profileData.municipality || profileData.city || '').trim();
                            const dept = (profileData.department || '').trim();
                            let out = addr;
                            if (city && !out.toLowerCase().includes(city.toLowerCase())) out += (out ? `, ${city}` : city);
                            if (dept && !out.toLowerCase().includes(dept.toLowerCase())) out += (out ? `, ${dept}` : dept);
                            return out;
                        })()} 
                    />
                )}
                {isLead && leadData && (
                    <InfoRow 
                        icon="" 
                        label="Ubicación" 
                        value={`${leadData.address || ''}${leadData.municipality ? `, ${leadData.municipality}` : ''}`} 
                    />
                )}
                {((isB2B || isB2C) && profileData && profileData.latitude && profileData.longitude) || (isLead && leadData && leadData.latitude && leadData.longitude) ? (
                    <div style={{ fontSize: '0.75rem', color: THEME.colors.primary, fontWeight: '700', paddingLeft: '1.5rem', display: 'flex', alignItems: 'center', gap: '4px' }}>
                        <MapPin size={12} strokeWidth={1.5} /> {isLead ? leadData?.latitude?.toFixed(4) : profileData?.latitude?.toFixed(4)}, {isLead ? leadData?.longitude?.toFixed(4) : profileData?.longitude?.toFixed(4)} 
                        <span style={{ marginLeft: "8px", color: "#059669", display: "inline-flex", alignItems: "center", gap: "3px" }}><Check size={12} strokeWidth={2.5} /> Geo</span>
                    </div>
                ) : null}
                {isB2B && profileData && (
                    <div style={{ padding: '1rem', backgroundColor: '#F8FAFC', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}` }}>
                        <label style={{ fontSize: '0.75rem', fontWeight: '800', color: THEME.colors.textSecondary, display: 'block', marginBottom: '0.6rem' }}>MODELO DE COTIZACIÓN</label>
                        <select 
                            value={profileData.pricing_model_id || ''} 
                            onChange={(e) => onUpdatePricingModel && onUpdatePricingModel(profileData.id, e.target.value)}
                            style={{ 
                                width: '100%', 
                                padding: '0.6rem', 
                                borderRadius: '10px', 
                                border: '1px solid #CBD5E0', 
                                fontSize: '0.85rem', 
                                fontWeight: '700',
                                backgroundColor: profileData.pricing_model_id ? '#EFF6FF' : 'white',
                                color: profileData.pricing_model_id ? '#1D4ED8' : '#4A5568'
                            }}
                        >
                            <option value="">-- Sin Modelo Asignado --</option>
                            {pricingModels?.map((pm: PricingModel) => (
                                <option key={pm.id} value={pm.id}>{pm.name} ({pm.base_margin_percent}%)</option>
                            ))}
                        </select>
                        {selectedModel && (
                            <div style={{ marginTop: '0.8rem' }}>
                                {selectedModel.description && (
                                    <p style={{ margin: '0 0 0.4rem 0', fontSize: '0.8rem', color: '#64748B', fontStyle: 'italic', lineHeight: '1.2' }}>
                                        &quot;{selectedModel.description}&quot;
                                    </p>
                                )}
                                <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748B' }}>
                                    Margen base: <span style={{ color: '#059669', fontWeight: '800' }}>{selectedModel.base_margin_percent}%</span>
                                </p>
                            </div>
                        )}
                    </div>
                )}

                {(isB2B || isB2C) && profileData && (
                    <div style={{ display: 'flex', gap: '0.8rem', flexWrap: 'wrap' }}>
                        {profileData.needs_crates && (
                            <div style={{ backgroundColor: '#F0F9FF', color: '#0369A1', padding: '0.4rem 0.8rem', borderRadius: '8px', fontSize: '0.7rem', fontWeight: '900', border: '1px solid #BAE6FD', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <Package size={12} strokeWidth={1.5} /> CON CANASTAS
                            </div>
                        )}
                        <div style={{ backgroundColor: '#F8FAFC', color: '#475569', padding: '0.4rem 0.8rem', borderRadius: '8px', fontSize: '0.7rem', fontWeight: '900', border: '1px solid #E2E8F0', display: 'flex', alignItems: 'center', gap: '4px' }}>
                            <FileText size={12} strokeWidth={1.5} /> {
                                profileData.document_type === 'batch_remission'
                                    ? 'FACTURACIÓN POR LOTES'
                                    : (profileData.document_type === 'invoice' 
                                        ? 'FACTURA IMPRESA'
                                        : (profileData.remission_with_prices ? 'REMISIÓN ($)' : 'REMISIÓN (Sin $)'))
                            }
                        </div>
                        {profileData?.logistics_data?.billing_weight_unit === 'lb' && (
                            <div style={{ backgroundColor: '#F5F3FF', color: '#6D28D9', padding: '0.4rem 0.8rem', borderRadius: '8px', fontSize: '0.7rem', fontWeight: '900', border: '1px solid #DDD6FE', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <Scale size={12} strokeWidth={1.5} /> FACTURACIÓN: LIBRAS (LB)
                            </div>
                        )}
                    </div>
                )}

                {isB2B && profileData && profileData.delivery_restrictions && (
                    <div style={{ backgroundColor: '#FFFBEB', padding: '0.8rem', borderRadius: '12px', border: '1px solid #FEF3C7' }}>
                        <span style={{ fontSize: '0.75rem', fontWeight: '800', color: '#B45309', display: 'flex', alignItems: 'center', gap: '4px', marginBottom: '0.2rem' }}><AlertTriangle size={12} strokeWidth={1.5} /> RESTRICCIONES</span>
                        <span style={{ fontSize: '0.8rem', color: '#92400E', display: 'block', marginBottom: '0.4rem' }}>{profileData.delivery_restrictions}</span>
                        
                        {profileData.logistics_data && profileData.logistics_data.windows && profileData.logistics_data.windows.length > 0 && (
                            <div style={{ 
                                backgroundColor: '#FEF3C7', 
                                padding: '0.6rem', 
                                borderRadius: '8px', 
                                border: '1px solid #F59E0B',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                marginTop: '0.5rem'
                            }}>
                                <Cpu size={12} strokeWidth={1.5} style={{ color: '#92400E' }} />
                                <span style={{ fontSize: '0.72rem', fontWeight: '800', color: '#92400E', lineHeight: '1.2' }}>
                                    FRANJA ESTRUCTURADA: {formatTimeWindow(profileData.logistics_data)}
                                </span>
                            </div>
                        )}
                    </div>
                )}
                {isB2C && profileData && profileData.total_orders !== undefined && (
                    <>
                        <InfoRow icon="" label="Actividad" value={`${formatNumber(profileData.total_orders || 0)} Pedidos | ${formatMoney(profileData.total_spent || 0)} totales`} />
                        {profileData.last_order && <InfoRow icon="" label="Último pedido" value={formatBogotaDate(profileData.last_order as string)} />}
                    </>
                )}
                {isLead && leadData && (
                    <>
                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.8rem', backgroundColor: '#F8FAFC', padding: '1rem', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
                            <div>
                                <label style={{ fontSize: '0.65rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>Tipo Negocio</label>
                                <div style={{ fontSize: '0.85rem', fontWeight: '700', color: '#334155' }}>{leadData.business_type || 'No especificado'}</div>
                            </div>
                            <div>
                                <label style={{ fontSize: '0.65rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>Tamaño</label>
                                <div style={{ 
                                    fontSize: '0.85rem', 
                                    fontWeight: '800', 
                                    color: (() => {
                                        const size = leadData.business_size || '';
                                        if (size.includes('Grande') || size.includes('30M')) return '#15803D';
                                        if (size.includes('Mediano') || size.includes('10M')) return '#B45309';
                                        if (size.includes('Pequeño') || size.includes('< 10M')) return '#B91C1C';
                                        return '#334155';
                                    })(),
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    marginTop: '2px'
                                }}>
                                    {(() => {
                                        const size = leadData.business_size || '';
                                        if (size.includes('Grande') || size.includes('30M')) return size;
                                        if (size.includes('Mediano') || size.includes('10M')) return size;
                                        if (size.includes('Pequeño') || size.includes('< 10M')) return size;
                                        return size || 'No especificado';
                                    })()}
                                </div>
                            </div>
                        </div>

                        <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', padding: '0.8rem', backgroundColor: '#F1F5F9', borderRadius: '12px' }}>
                            <div style={{ flex: 1 }}>
                                <label style={{ fontSize: '0.65rem', fontWeight: '800', color: '#64748B', display: 'block' }}>CONTACTOS</label>
                                <div style={{ fontSize: '0.9rem', fontWeight: '800', color: '#1E293B' }}>{leadData.contact_count || 0} veces</div>
                            </div>
                            {leadData.last_contact_date && (
                                <div style={{ flex: 2 }}>
                                    <label style={{ fontSize: '0.65rem', fontWeight: '800', color: '#64748B', display: 'block' }}>ÚLTIMO CONTACTO</label>
                                    <div style={{ fontSize: '0.8rem', fontWeight: '600', color: '#475569' }}>{formatBogotaDate(leadData.last_contact_date as string)}</div>
                                </div>
                            )}
                        </div>

                        {leadData.next_contact_date && (
                            <div style={{ 
                                padding: '0.8rem', 
                                borderRadius: '12px', 
                                backgroundColor: new Date(leadData.next_contact_date as string) < new Date() ? '#FEF2F2' : '#F0FDF4',
                                border: `1px solid ${new Date(leadData.next_contact_date as string) < new Date() ? '#FEE2E2' : '#DCFCE7'}`,
                                display: 'flex',
                                alignItems: 'center',
                                gap: '10px'
                            }}>
                                <span style={{ fontSize: '1.2rem' }}>{new Date(leadData.next_contact_date as string) < new Date() ? <AlertTriangle size={18} color="#DC2626" /> : <Calendar size={18} color="#16A34A" />}</span>
                                <div>
                                    <label style={{ fontSize: '0.65rem', fontWeight: '800', color: new Date(leadData.next_contact_date as string) < new Date() ? '#991B1B' : '#166534', display: 'block' }}>
                                        {new Date(leadData.next_contact_date as string) < new Date() ? 'TAREA VENCIDA' : 'SIGUIENTE CONTACTO'}
                                    </label>
                                    <div style={{ fontSize: '0.85rem', fontWeight: '800', color: new Date(leadData.next_contact_date as string) < new Date() ? '#B91C1C' : '#15803D' }}>
                                        {formatBogotaDate(leadData.next_contact_date as string)}
                                    </div>
                                </div>
                            </div>
                        )}

                        <div style={{ marginBottom: '1rem' }}>
                            <label style={{ fontSize: '0.75rem', fontWeight: '800', color: THEME.colors.textSecondary, display: 'block', marginBottom: '0.4rem' }}>ESTADO DE GESTIÓN</label>
                            <select
                                value={leadData.status}
                                onChange={(e) => onUpdateStatus && onUpdateStatus(leadData.id, e.target.value)}
                                style={{ 
                                    width: '100%', 
                                    padding: '0.8rem', 
                                    borderRadius: '12px', 
                                    border: `1px solid ${THEME.colors.border}`,
                                    fontWeight: '700',
                                    backgroundColor: '#F8FAFC'
                                }}
                            >
                                <option value="new">Nuevo Contacto</option>
                                <option value="contacted">Contactado</option>
                                <option value="converted">Convertido a Cliente</option>
                                <option value="rejected">Descartado</option>
                            </select>
                        </div>

                        {leadData.latitude && leadData.longitude ? (
                            <div style={{ marginBottom: '1rem', padding: '0.8rem', backgroundColor: THEME.colors.primaryLight, borderRadius: '12px', border: '1px solid #A7F3D0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <MapPin size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} />
                                <div>
                                    <label style={{ fontSize: '0.65rem', fontWeight: '800', color: THEME.colors.primary, display: 'block' }}>UBICACIÓN VERIFICADA</label>
                                    <div style={{ fontSize: '0.8rem', fontWeight: '800', color: THEME.colors.textMain }}>
                                        {leadData.latitude.toFixed(6)}, {leadData.longitude.toFixed(6)}
                                        <a 
                                            href={`https://www.google.com/maps?q=${leadData.latitude},${leadData.longitude}`} 
                                            target="_blank" 
                                            rel="noopener noreferrer"
                                            style={{ marginLeft: '10px', color: THEME.colors.primary, textDecoration: 'none', fontSize: '0.75rem', fontWeight: '900' }}
                                        >
                                            Abrir Mapa ↗
                                        </a>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <div style={{ marginBottom: '1rem', padding: '0.8rem', backgroundColor: '#FEF2F2', borderRadius: '12px', border: '1px solid #FEE2E2', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <AlertTriangle size={16} strokeWidth={1.5} style={{ color: '#EF4444' }} />
                                <div>
                                    <label style={{ fontSize: '0.65rem', fontWeight: '800', color: '#991B1B', display: 'block' }}>SIN UBICACIÓN GPS</label>
                                    <div style={{ fontSize: '0.75rem', fontWeight: '600', color: '#B91C1C' }}>
                                        Ubicación no capturada por el bot (v1.0 o error)
                                    </div>
                                </div>
                            </div>
                        )}
                        {leadData.notes && (
                            <div style={{ backgroundColor: THEME.colors.primaryLight, padding: '0.8rem', borderRadius: '12px', border: '1px solid #A7F3D0' }}>
                                <span style={{ fontSize: '0.75rem', fontWeight: '800', color: THEME.colors.primary, display: 'block', marginBottom: '0.2rem' }}>NOTA</span>
                                <span style={{ fontSize: '0.8rem', color: THEME.colors.textMain }}>{leadData.notes}</span>
                            </div>
                        )}
                    </>
                )}
            </div>

            {/* Actions */}
            <div 
                onClick={(e) => e.stopPropagation()}
                style={{ marginTop: 'auto', paddingTop: '1.5rem', borderTop: `1px solid ${THEME.colors.border}`, display: 'flex', gap: '0.5rem' }}
            >
                {onViewDetails && (
                    <button 
                        onClick={onViewDetails}
                        style={{ flex: 1, padding: '0.5rem 0.8rem', border: '1px solid #D1D5DB', color: '#64748B', fontSize: '0.75rem', fontWeight: 600, borderRadius: '8px', backgroundColor: 'white', cursor: 'pointer', transition: 'all 0.2s', display: 'flex', alignItems: 'center', justifyContent: 'center' }} 
                        onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F9FAFB'} 
                        onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'white'}
                    >
                        Ficha
                    </button>
                )}
                {(isB2B || isB2C) && onEdit && (
                    <button 
                        onClick={onEdit}
                        style={{ flex: 1, padding: '0.5rem 0.8rem', border: '1px solid #D1D5DB', color: '#64748B', fontSize: '0.75rem', fontWeight: 600, borderRadius: '8px', backgroundColor: 'white', cursor: 'pointer', transition: 'all 0.2s', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                        onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F9FAFB'} 
                        onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'white'}
                    >
                        Editar
                    </button>
                )}
                {isLead && onRegisterContact && (
                    <button 
                        onClick={onRegisterContact}
                        style={{ flex: 1.5, padding: '0.5rem 0.8rem', borderRadius: '8px', border: 'none', background: THEME.colors.primary, color: 'white', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px', fontSize: '0.75rem' }}
                    >
                        <Check size={14} strokeWidth={1.5} /> Contacto
                    </button>
                )}
                {isLead && onScheduleTask && (
                    <button 
                        onClick={() => {
                            const date = window.prompt('Fecha de siguiente contacto (AAAA-MM-DD):', addBogotaDays(getBogotaDateString(), 1));
                            if (date) onScheduleTask(date);
                        }}
                        style={{ flex: 1, padding: '0.5rem 0.8rem', border: '1px solid #D1D5DB', color: '#64748B', fontSize: '0.75rem', fontWeight: 600, borderRadius: '8px', backgroundColor: 'white', cursor: 'pointer', transition: 'all 0.2s', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}
                        onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F9FAFB'} 
                        onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'white'}
                    >
                        <Sliders size={14} strokeWidth={1.5} /> Tarea
                    </button>
                )}
                <button 
                    onClick={handleWhatsApp}
                    style={{ padding: '0.5rem 0.8rem', borderRadius: '8px', border: 'none', background: '#25D366', color: 'white', fontWeight: '800', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px', fontSize: '0.75rem' }}
                >
                    <Phone size={14} strokeWidth={1.5} /> WhatsApp
                </button>
            </div>
        </div>
    );
}

function ClientListRow({ client, pricingModels, onViewDetails, onEdit, onUpdateDevVerified, agreementStatus, agreementDaysRemaining, agreementValidUntil, isInheritedAgreement, onRegisterContact, branchCount }: { 
    client: Profile, 
    pricingModels?: PricingModel[], 
    onViewDetails: () => void, 
    onEdit?: () => void, 
    onUpdateDevVerified?: (id: string, verified: boolean) => void,
    agreementStatus?: 'active' | 'warning' | 'expired' | 'none',
    agreementDaysRemaining?: number | null,
    agreementValidUntil?: string | null,
    isInheritedAgreement?: boolean,
    onRegisterContact?: () => void,
    branchCount?: number
}) {
    const isB2C = client.role === 'b2c_client';
    const isLead = (client as any).status !== undefined;
    const isB2B = client.role === 'b2b_client' || (!isLead && !isB2C);
    const selectedModel = isB2B ? pricingModels?.find(m => m.id === client.pricing_model_id) : null;

    const handleWhatsApp = () => {
        if (!client.phone) return alert('No hay teléfono');
        const cleanPhone = client.phone.replace(/\D/g, '');
        window.open(`https://wa.me/57${cleanPhone}`, '_blank');
    };

    let displayMunicipality = client.municipality || '';
    let displayAddress = client.address || '';
    let displayCity = client.city || '';

    if (isLead) {
        if (!displayCity) displayCity = 'Prospecto';
        if (!displayAddress || !displayMunicipality) {
            const notesText = (client as any).notes || '';
            if (notesText.includes('MUN:') || notesText.includes('ORIG:')) {
                const munMatch = notesText.match(/MUN:\s*([^|]+)/);
                const origMatch = notesText.match(/ORIG:\s*([^|]+)/);
                if (munMatch && !displayMunicipality) displayMunicipality = munMatch[1].trim();
                if (origMatch && !displayAddress) displayAddress = origMatch[1].trim();
            }
        }
    }

    const isSucursal = isB2B && Boolean(client.parent_id);
    const isMatriz = isB2B && !client.parent_id && (client.is_corporate_parent === true || (client as any).classification === 'matriz' || (branchCount !== undefined && branchCount > 0));

    return (
        <tr 
            style={{ 
                borderBottom: `1px solid ${THEME.colors.border}`, 
                borderLeft: isMatriz ? '4px solid #1E3A8A' : isSucursal ? '4px solid #EA580C' : '4px solid transparent',
                backgroundColor: isMatriz ? '#F8FAFC' : 'transparent',
                transition: 'background 0.2s', 
                cursor: 'pointer' 
            }}
            onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = isMatriz ? '#F1F5F9' : '#F8FAF9')}
            onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = isMatriz ? '#F8FAFC' : 'transparent')}
            onClick={onViewDetails}
        >
            <td style={{ padding: '0.65rem 0.6rem' }}>
                <div style={{ fontWeight: '800', color: THEME.colors.textMain, fontSize: '0.95rem', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span>{client.company_name || client.contact_name}</span>
                    <SpecialClientBadge state={evaluateSpecialClientAttention({ profile: client, profileId: client.id })} />
                </div>
                {isLead ? (
                    <>
                        {client.nit && <div style={{ fontSize: '0.75rem', color: THEME.colors.textSecondary, fontWeight: '600' }}>NIT: {client.nit}</div>}
                        <div style={{ display: 'flex', gap: '6px', marginTop: '4px', flexWrap: 'wrap' }}>
                            {(client as any).business_type && <span style={{ fontSize: '0.65rem', backgroundColor: THEME.colors.primaryLight, color: THEME.colors.primary, padding: '2px 6px', borderRadius: '4px', fontWeight: '800' }}>{(client as any).business_type}</span>}
                            {(client as any).business_size && (() => {
                                const size = (client as any).business_size;
                                let bg = '#F3F4F6';
                                let textCol = '#374151';
                                if (size.includes('Grande') || size.includes('30M')) { bg = '#DCFCE7'; textCol = '#15803D'; }
                                else if (size.includes('Mediano') || size.includes('10M')) { bg = '#FEF3C7'; textCol = '#B45309'; }
                                else if (size.includes('Pequeño') || size.includes('< 10M') || size.includes('Peq')) { bg = '#FEE2E2'; textCol = '#B91C1C'; }
                                return (
                                    <span style={{ fontSize: '0.65rem', backgroundColor: bg, color: textCol, padding: '2px 6px', borderRadius: '4px', fontWeight: '800' }}>
                                        {size}
                                    </span>
                                );
                            })()}
                        </div>
                    </>
                ) : isB2C ? (
                    <>
                        <div style={{ fontSize: '0.75rem', color: THEME.colors.textSecondary, fontWeight: '600' }}>
                            {client.nit ? `CC: ${client.nit}` : 'Consumidor Final'}
                        </div>
                        <div style={{ display: 'flex', gap: '6px', marginTop: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                            <span style={{ fontSize: '0.62rem', backgroundColor: '#ECFDF5', color: '#059669', padding: '2px 8px', borderRadius: '6px', fontWeight: '900', border: '1px solid #A7F3D0', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                <Home size={10} style={{ color: '#059669' }} /> HOGAR
                            </span>
                            {(() => {
                                const bList = (client as any).beneficiaries || (client as any).logistics_data?.beneficiaries || [];
                                const bCount = Array.isArray(bList) ? bList.length : 0;
                                if (bCount > 0) {
                                    return (
                                        <span title="Destinatarios de regalo registrados en su histórico" style={{ fontSize: '0.62rem', backgroundColor: '#FEF3C7', color: '#92400E', padding: '2px 8px', borderRadius: '6px', fontWeight: '800', border: '1px solid #FDE68A', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                            <Gift size={10} style={{ color: '#92400E' }} /> {bCount} {bCount === 1 ? 'Destinatario' : 'Destinatarios'}
                                        </span>
                                    );
                                }
                                return null;
                            })()}
                            {(() => {
                                const docBadge = getDocumentBadgeStyle(client.document_type, client.remission_with_prices);
                                return (
                                    <span title={docBadge.title} style={{ fontSize: '0.62rem', backgroundColor: docBadge.bg, color: docBadge.color, padding: '2px 7px', borderRadius: '5px', fontWeight: '900', border: `1px solid ${docBadge.border}`, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                        <FileText size={10} strokeWidth={2} /> {docBadge.label}
                                    </span>
                                );
                            })()}
                        </div>
                    </>
                ) : (
                    <>
                        <div style={{ fontSize: '0.75rem', color: THEME.colors.textSecondary, fontWeight: '600' }}>NIT: {client.nit || '---'}</div>
                        <div style={{ display: 'flex', gap: '6px', marginTop: '4px', flexWrap: 'wrap', alignItems: 'center' }}>
                            {isMatriz ? (
                                <>
                                    <span style={{ fontSize: '0.62rem', backgroundColor: '#1E3A8A', color: '#FFFFFF', padding: '2px 8px', borderRadius: '6px', fontWeight: '900', textTransform: 'uppercase', letterSpacing: '0.04em', display: 'inline-flex', alignItems: 'center', gap: '3px', boxShadow: '0 1px 3px rgba(30,58,138,0.25)' }}><Building2 size={11} strokeWidth={2} style={{ color: '#FFFFFF' }} /> MATRIZ</span>
                                    {branchCount !== undefined && branchCount > 0 && (
                                        <span title="Sucursales vinculadas a esta Casa Matriz" style={{ fontSize: '0.62rem', backgroundColor: '#EFF6FF', color: '#1E40AF', padding: '2px 8px', borderRadius: '6px', fontWeight: '800', border: '1px solid #BFDBFE', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                            <Building2 size={11} strokeWidth={2} /> {branchCount} {branchCount === 1 ? 'Sucursal' : 'Sucursales'}
                                        </span>
                                    )}
                                </>
                            ) : isSucursal ? (
                                <span style={{ fontSize: '0.62rem', backgroundColor: '#FFF7ED', color: '#C2410C', padding: '2px 8px', borderRadius: '6px', fontWeight: '900', border: '1px solid #FFEDD5', textTransform: 'uppercase', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                    <MapPin size={10} strokeWidth={2} /> SUCURSAL
                                </span>
                            ) : null}
                            {client.needs_crates && <span title="Requiere Canastillas" style={{ fontSize: '0.6rem', backgroundColor: '#ECFDF5', color: '#059669', padding: '1px 6px', borderRadius: '4px', fontWeight: '900', border: '1px solid #A7F3D0', display: 'flex', alignItems: 'center', gap: '2px' }}><Package size={10} strokeWidth={1.5} /> SI</span>}
                            {(() => {
                                const docBadge = getDocumentBadgeStyle(client.document_type, client.remission_with_prices);
                                return (
                                    <span title={docBadge.title} style={{ fontSize: '0.62rem', backgroundColor: docBadge.bg, color: docBadge.color, padding: '2px 7px', borderRadius: '5px', fontWeight: '900', border: `1px solid ${docBadge.border}`, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                        <FileText size={10} strokeWidth={2} /> {docBadge.label}
                                    </span>
                                );
                            })()}
                            {client.logistics_data?.billing_weight_unit === 'lb' && (
                                <span title="Facturación en Libras (1 Kg = 2 Lb)" style={{ fontSize: '0.6rem', backgroundColor: '#F5F3FF', color: '#6D28D9', padding: '1px 6px', borderRadius: '4px', fontWeight: '900', border: '1px solid #DDD6FE', display: 'flex', alignItems: 'center', gap: '2px' }}>
                                    <Scale size={10} strokeWidth={1.5} /> LB
                                </span>
                            )}
                        </div>
                    </>
                )}
            </td>
            <td style={{ padding: '0.65rem 0.6rem' }}>
                <div style={{ fontSize: '0.85rem', fontWeight: '700', color: '#475569' }}>{client.contact_name}</div>
                <div style={{ fontSize: '0.8rem', color: THEME.colors.textSecondary }}>{client.phone}</div>
                {client.email && <div style={{ fontSize: '0.75rem', color: THEME.colors.primary, fontWeight: '600', marginTop: '2px' }}>{client.email}</div>}
            </td>
            <td style={{ padding: '0.65rem 0.6rem' }}>
                <div style={{ fontSize: '0.8rem', fontWeight: '600', color: '#475569' }}>
                    {displayCity ? `${displayCity} / ` : ''}{displayMunicipality || '---'}
                </div>
                <div style={{ fontSize: '0.75rem', color: '#94A3B8' }}>{displayAddress || '---'}</div>
            </td>
            <td style={{ padding: '0.65rem 0.6rem' }}>
                {client.created_at && !isNaN(new Date(client.created_at).getTime()) ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2px' }}>
                        <div style={{ fontSize: '0.78rem', fontWeight: '700', color: '#334155', display: 'flex', alignItems: 'center', gap: '5px' }}>
                            <Calendar size={12} style={{ color: '#059669' }} />
                            <span>{formatBogotaDate(client.created_at, { day: '2-digit', month: '2-digit', year: 'numeric' })}</span>
                        </div>
                        <div style={{ fontSize: '0.71rem', color: '#64748B', fontWeight: '600', paddingLeft: '17px' }}>
                            {new Date(client.created_at).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: true })}
                        </div>
                    </div>
                ) : (
                    <span style={{ fontSize: '0.75rem', color: '#94A3B8' }}>---</span>
                )}
            </td>
            <td style={{ padding: '0.65rem 0.6rem' }}>
                {isB2B || client.role === 'b2c_client' ? (
                    <div>
                        {client.is_active !== false ? (
                            <span style={{ 
                                fontSize: '0.7rem', 
                                padding: '3px 8px', 
                                borderRadius: '6px', 
                                fontWeight: '900', 
                                backgroundColor: '#ECFDF5',
                                color: '#059669',
                                border: '1px solid #A7F3D0',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                            }}>
                                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#10B981' }} />
                                ACTIVO
                            </span>
                        ) : (
                            <span style={{ 
                                fontSize: '0.7rem', 
                                padding: '3px 8px', 
                                borderRadius: '6px', 
                                fontWeight: '900', 
                                backgroundColor: '#FEF2F2',
                                color: '#DC2626',
                                border: '1px solid #FCA5A5',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                            }}>
                                <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: '#EF4444' }} />
                                INACTIVO
                            </span>
                        )}
                        {selectedModel?.name && selectedModel?.name !== 'Varios' && (
                            <div style={{ fontSize: '0.68rem', color: '#64748B', marginTop: '4px', fontWeight: '600' }}>
                                {selectedModel.name}
                            </div>
                        )}
                    </div>
                ) : isLead ? (
                    <span style={{ 
                        fontSize: '0.7rem', 
                        padding: '4px 8px', 
                        borderRadius: '6px', 
                        fontWeight: '900', 
                        textTransform: 'uppercase',
                        backgroundColor: (client as any).status === 'new' ? '#EEF2FF' : '#FFFBEB',
                        color: (client as any).status === 'new' ? '#4F46E5' : '#D97706'
                    }}>
                        {(client as any).status === 'new' ? 'NUEVO' : 
                         (client as any).status === 'contacted' ? 'CONTACTADO' : 
                         (client as any).status === 'converted' ? 'CONVERTIDO' : 
                         (client as any).status === 'rejected' ? 'DESCARTADO' : 
                         (client as any).status}
                    </span>
                ) : (
                    <span style={{ fontSize: '0.85rem', color: '#94A3B8' }}>Hogar</span>
                )}
            </td>
            <td style={{ padding: '0.65rem 0.6rem' }}>
                {isLead ? (
                    <div>
                        {(client as any).last_contact_date ? (
                            <div style={{ fontSize: '0.75rem', fontWeight: '600', color: '#475569' }}>Último: {formatBogotaDate((client as any).last_contact_date)}</div>
                        ) : (
                            <div style={{ fontSize: '0.75rem', color: '#94A3B8' }}>Sin contacto</div>
                        )}
                        {(client as any).next_contact_date ? (
                            <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#D97706', marginTop: '2px' }}>Tarea: {formatBogotaDate((client as any).next_contact_date)}</div>
                        ) : (
                            <div style={{ fontSize: '0.75rem', color: '#94A3B8', marginTop: '2px' }}>Sin tareas</div>
                        )}
                    </div>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', alignItems: 'flex-start' }}>
                        {agreementStatus && (() => {
                            let bg = '#F8FAFC';
                            let border = '#E2E8F0';
                            let color = '#64748B';
                            let dotColor = '#94A3B8';
                            let text = 'SIN ACUERDO';
                            let icon = null;

                            if (agreementStatus === 'active') {
                                if (isInheritedAgreement) {
                                    bg = '#F0F9FF';
                                    border = '#BAE6FD';
                                    color = '#0284C7';
                                    dotColor = '#0EA5E9';
                                    text = 'HEREDADO';
                                    icon = <Building2 size={11} color="#0284C7" />;
                                } else {
                                    bg = '#ECFDF5';
                                    border = '#A7F3D0';
                                    color = '#047857';
                                    dotColor = '#10B981';
                                    text = 'AL DÍA';
                                    icon = <CheckCircle2 size={11} color="#047857" />;
                                }
                            } else if (agreementStatus === 'warning') {
                                bg = '#FEF3C7';
                                border = '#F59E0B';
                                color = '#92400E';
                                dotColor = '#D97706';
                                icon = <AlertTriangle size={11} color="#D97706" />;
                                const daysText = agreementDaysRemaining !== null && agreementDaysRemaining !== undefined
                                    ? (agreementDaysRemaining <= 0 ? 'HOY' : agreementDaysRemaining === 1 ? '1 DÍA' : `${agreementDaysRemaining} DÍAS`)
                                    : '';
                                text = isInheritedAgreement 
                                    ? (daysText ? `HEREDADO (${daysText})` : 'HEREDADO POR VENCER')
                                    : `POR VENCER (${daysText})`;
                            } else if (agreementStatus === 'expired') {
                                bg = '#FEF2F2';
                                border = '#FCA5A5';
                                color = '#991B1B';
                                dotColor = '#EF4444';
                                icon = <AlertCircle size={11} color="#DC2626" />;
                                text = isInheritedAgreement ? 'HEREDADO VENCIDO' : 'VENCIDO';
                            }

                            return (
                                <span 
                                    title={agreementValidUntil ? `Acuerdo vence el ${formatBogotaDate(agreementValidUntil)}${agreementDaysRemaining !== null ? ` (quedan ${agreementDaysRemaining} días)` : ''}` : undefined}
                                    style={{
                                        fontSize: '0.68rem',
                                        padding: '3px 8px',
                                        borderRadius: '6px',
                                        fontWeight: '900',
                                        backgroundColor: bg,
                                        color: color,
                                        border: agreementStatus === 'warning' ? `1.5px solid ${border}` : `1px solid ${border}`,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        whiteSpace: 'nowrap',
                                        boxShadow: agreementStatus === 'warning' ? '0 2px 6px rgba(245, 158, 11, 0.25)' : '0 1px 2px rgba(0,0,0,0.03)'
                                    }}
                                >
                                    {icon || <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: dotColor, boxShadow: `0 0 4px ${dotColor}aa` }} />}
                                    {text}
                                </span>
                            );
                        })()}

                        {(client.latitude && client.longitude) ? (
                            <span style={{
                                fontSize: '0.65rem',
                                padding: '2px 7px',
                                borderRadius: '6px',
                                fontWeight: '800',
                                backgroundColor: '#F0FDF4',
                                color: '#15803D',
                                border: '1px solid #BBF7D0',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                whiteSpace: 'nowrap'
                            }}>
                                <MapPin size={10} strokeWidth={2} style={{ color: '#16A34A' }} /> GPS OK
                            </span>
                        ) : !client.is_corporate_parent ? (
                            <span style={{
                                fontSize: '0.65rem',
                                padding: '2px 7px',
                                borderRadius: '6px',
                                fontWeight: '800',
                                backgroundColor: '#FEF2F2',
                                color: '#B91C1C',
                                border: '1px solid #FECACA',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                whiteSpace: 'nowrap'
                            }}>
                                <MapPin size={10} strokeWidth={2} style={{ color: '#DC2626' }} /> SIN GPS
                            </span>
                        ) : null}
                    </div>
                )}
            </td>
            <td style={{ padding: '0.65rem 0.75rem 0.65rem 0.25rem', textAlign: 'right', whiteSpace: 'nowrap', width: '80px' }}>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center', justifyContent: 'flex-end' }} onClick={(e) => e.stopPropagation()}>
                    {!isLead && onEdit && (
                        <button 
                            onClick={onEdit} 
                            style={{ background: '#F1F5F9', border: 'none', padding: '6px', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                            title="Editar"
                        >
                            <Edit2 size={14} strokeWidth={1.5} style={{ color: '#475569' }} />
                        </button>
                    )}
                    <button 
                        onClick={handleWhatsApp} 
                        style={{ background: '#DCFCE7', border: 'none', padding: '6px', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                        title="WhatsApp"
                    >
                        <Phone size={14} strokeWidth={1.5} style={{ color: '#166534' }} />
                    </button>
                    {onRegisterContact && (
                        <button 
                            onClick={onRegisterContact} 
                            style={{ background: '#F3E8FF', border: 'none', padding: '6px', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}
                            title="Registrar Contacto"
                        >
                            <Check size={14} strokeWidth={1.5} style={{ color: '#6B21A8' }} />
                        </button>
                    )}
                </div>
            </td>
        </tr>
    );
}

function InfoRow({ icon, label, value }: { icon: string, label: string, value: string | number | undefined | null }) {
    return (
        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
            {icon && <span style={{ fontSize: '1rem' }}>{icon}</span>}
            <div style={{ fontSize: '0.78rem' }}>
                <span style={{ color: THEME.colors.textSecondary, fontWeight: '600' }}>{label}: </span>
                <span style={{ color: THEME.colors.textMain, fontWeight: '800' }}>{value || 'N/A'}</span>
            </div>
        </div>
    );
}

function EmptyState({ text }: { text: string }) {
    return (
        <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: '5rem', backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px dashed ${THEME.colors.border}`, display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
            <Search size={32} strokeWidth={1.5} style={{ color: THEME.colors.textSecondary, marginBottom: '1rem' }} />
            <p style={{ color: THEME.colors.textSecondary, fontWeight: '700' }}>{text}</p>
        </div>
    );
}



function AgreementDetailsModal({ agreement, onClose, clientName }: { agreement: any, onClose: () => void, clientName?: string }) {
    const [items, setItems] = useState<any[]>([]);
    const [loading, setLoading] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');

    useEffect(() => {
        const fetchItems = async () => {
            setLoading(true);
            try {
                const { data } = await supabase
                    .from('quote_items')
                    .select('*, products:product_id (name, accounting_id, unit_of_measure)')
                    .eq('quote_id', agreement.id)
                    .order('created_at');
                if (data) setItems(data);
            } catch (err) {
                console.error(err);
            } finally {
                setLoading(false);
            }
        };
        fetchItems();
    }, [agreement.id]);

    const formatAgreementNumber = (seq: number, dateStr?: string) => {
        const date = dateStr ? new Date(dateStr) : new Date();
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const paddedSeq = String(seq).padStart(4, '0');
        return `ACI ${day}${month} ${paddedSeq}`;
    };

    const agreementId = formatAgreementNumber(agreement.quote_number, agreement.created_at);

    const agreementDisplayName = (() => {
        if (agreement.model_snapshot_name && agreement.model_snapshot_name.trim()) {
            return agreement.model_snapshot_name.trim();
        }
        const date = agreement.created_at ? new Date(agreement.created_at) : new Date();
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const year = String(date.getFullYear()).slice(-2);
        return `${clientName || 'Acuerdo Comercial'} - ${day}-${month}-${year}`;
    })();

    // Filtrar productos por nombre o por código contable
    const filteredItems = useMemo(() => {
        if (!searchQuery.trim()) return items;
        const q = searchQuery.toLowerCase().trim();
        return items.filter(item => {
            const name = (item.products?.name || item.product_name || '').toLowerCase();
            const accountingId = (item.products?.accounting_id || '').toString().toLowerCase();
            return name.includes(q) || accountingId.includes(q);
        });
    }, [items, searchQuery]);

    return (
        <div style={{ position: 'fixed', inset: 0, zIndex: 9999, display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(15, 23, 42, 0.4)', backdropFilter: 'blur(8px)' }}>
            <div style={{ backgroundColor: 'white', borderRadius: '24px', width: '90%', maxWidth: '900px', height: '85vh', maxHeight: '850px', overflow: 'hidden', display: 'flex', flexDirection: 'column', border: '1px solid #E2E8F0', boxShadow: '0 25px 50px -12px rgba(0,0,0,0.25)' }}>
                {/* Header con Ícono Lucide */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '1.2rem 2rem', borderBottom: '1px solid #F1F5F9', background: 'linear-gradient(135deg, #F8FAFC 0%, #F1F5F9 100%)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{ width: '42px', height: '42px', borderRadius: '12px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            <FileText size={22} color="#0D7A57" strokeWidth={2.2} />
                        </div>
                        <div>
                            <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '900', color: '#1E293B', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                <span>{agreementDisplayName}</span>
                            </h3>
                            <span style={{ fontSize: '0.74rem', color: '#64748B', display: 'flex', alignItems: 'center', gap: '6px', marginTop: '3px' }}>
                                <span style={{ fontFamily: 'monospace', fontWeight: '800', backgroundColor: '#E2E8F0', padding: '1px 6px', borderRadius: '4px', color: '#1E293B' }}>{agreementId}</span>
                                <span>•</span>
                                <CheckCircle2 size={13} color="#0D7A57" /> Precios Congelados / Acuerdo Institucional Activo
                            </span>
                        </div>
                    </div>
                    <button onClick={onClose} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '32px', height: '32px', borderRadius: '50%', backgroundColor: 'white', border: '1px solid #E2E8F0', cursor: 'pointer', color: '#64748B', transition: 'all 0.2s' }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F1F5F9'} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'white'}>
                        <X size={16} />
                    </button>
                </div>

                {/* Content */}
                <div style={{ padding: '1.25rem 2rem', flex: 1, minHeight: 0, display: 'flex', flexDirection: 'column', gap: '1rem', overflow: 'hidden' }}>
                    {/* Vigencia & Metadatos */}
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', backgroundColor: '#F8FAFC', padding: '0.85rem 1.2rem', borderRadius: '16px', border: '1px solid #E2E8F0', fontSize: '0.8rem', color: '#475569' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <Calendar size={15} color="#0D7A57" />
                            <span><strong>Vigencia:</strong> {agreement.start_date ? formatBogotaDate(agreement.start_date) : '---'} al {agreement.valid_until ? formatBogotaDate(agreement.valid_until) : 'Indefinida'}</span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <FileText size={15} color="#0D7A57" />
                            <span><strong>Nombre del Acuerdo:</strong> {agreementDisplayName}</span>
                        </div>
                    </div>

                    {/* BUSCADOR DE PRODUCTOS (POR NOMBRE O CÓDIGO CONTABLE) */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', justifyContent: 'space-between' }}>
                        <div style={{ position: 'relative', flex: 1 }}>
                            <Search size={16} color="#94A3B8" style={{ position: 'absolute', left: '14px', top: '50%', transform: 'translateY(-50%)' }} />
                            <input
                                type="text"
                                placeholder="Buscar producto por nombre o código contable (ej: 1263, aguacate...)"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                style={{
                                    width: '100%',
                                    padding: '0.65rem 2.2rem 0.65rem 2.4rem',
                                    borderRadius: '12px',
                                    border: '1.5px solid #E2E8F0',
                                    fontSize: '0.82rem',
                                    fontWeight: '600',
                                    outline: 'none',
                                    transition: 'all 0.2s',
                                    backgroundColor: '#FFFFFF'
                                }}
                                onFocus={(e) => {
                                    e.currentTarget.style.borderColor = '#0D7A57';
                                    e.currentTarget.style.boxShadow = '0 0 0 3px rgba(13, 122, 87, 0.1)';
                                }}
                                onBlur={(e) => {
                                    e.currentTarget.style.borderColor = '#E2E8F0';
                                    e.currentTarget.style.boxShadow = 'none';
                                }}
                            />
                            {searchQuery && (
                                <button
                                    onClick={() => setSearchQuery('')}
                                    style={{
                                        position: 'absolute',
                                        right: '10px',
                                        top: '50%',
                                        transform: 'translateY(-50%)',
                                        background: 'none',
                                        border: 'none',
                                        cursor: 'pointer',
                                        color: '#94A3B8',
                                        display: 'flex',
                                        alignItems: 'center',
                                        padding: '4px'
                                    }}
                                    title="Limpiar búsqueda"
                                >
                                    <X size={14} />
                                </button>
                            )}
                        </div>
                        <span style={{ fontSize: '0.75rem', color: '#64748B', fontWeight: '700', whiteSpace: 'nowrap' }}>
                            {filteredItems.length} {filteredItems.length === 1 ? 'producto' : 'productos'} {items.length !== filteredItems.length && `(de ${items.length})`}
                        </span>
                    </div>

                    {loading ? (
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '10px', padding: '3rem 0' }}>
                            <Loader2 size={24} className="animate-spin" style={{ color: '#0D7A57' }} />
                            <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: '600' }}>Cargando catálogo congelado...</span>
                        </div>
                    ) : items.length === 0 ? (
                        <p style={{ textAlign: 'center', color: '#64748B', fontSize: '0.85rem', fontStyle: 'italic', padding: '2rem 0' }}>Este acuerdo no tiene productos vinculados.</p>
                    ) : filteredItems.length === 0 ? (
                        <div style={{ textAlign: 'center', padding: '2.5rem 1rem', backgroundColor: '#F8FAFC', borderRadius: '16px', border: '1px dashed #CBD5E1' }}>
                            <Search size={28} color="#94A3B8" style={{ margin: '0 auto 8px', display: 'block' }} />
                            <p style={{ margin: '0 0 4px 0', fontSize: '0.85rem', fontWeight: '800', color: '#334155' }}>No se encontraron coincidencias</p>
                            <p style={{ margin: 0, fontSize: '0.75rem', color: '#64748B' }}>No hay ningún producto con el nombre o código "{searchQuery}".</p>
                        </div>
                    ) : (
                        <div style={{ border: '1px solid #E2E8F0', borderRadius: '16px', overflowY: 'auto', flex: 1, minHeight: 0, position: 'relative', scrollbarWidth: 'thin' }}>
                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem', textAlign: 'left' }}>
                                <thead style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F8FAFC' }}>
                                    <tr style={{ borderBottom: '2px solid #E2E8F0', color: '#475569', fontWeight: '800' }}>
                                        <th style={{ padding: '0.75rem 1rem' }}>Producto</th>
                                        <th style={{ padding: '0.75rem 1rem' }}>UoM</th>
                                        <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Precio Base</th>
                                        <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>IVA</th>
                                        <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Precio con IVA</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredItems.map(item => {
                                        const ivaPercent = item.iva_rate || 0;
                                        const basePrice = item.unit_price || 0;
                                        const ivaAmount = basePrice * (ivaPercent / 100);
                                        const totalPrice = basePrice + ivaAmount;

                                        return (
                                            <tr key={item.id} style={{ borderBottom: '1px solid #F1F5F9', color: '#334155', transition: 'background-color 0.15s' }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}>
                                                <td style={{ padding: '0.75rem 1rem', fontWeight: '700' }}>
                                                    {item.products?.name || 'Producto Desconocido'}
                                                    {item.products?.accounting_id && (
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.62rem', color: '#0369A1', backgroundColor: '#E0F2FE', padding: '1px 6px', borderRadius: '4px', fontWeight: '700', marginTop: '3px', width: 'fit-content' }}>
                                                            Cód: {item.products.accounting_id}
                                                        </span>
                                                    )}
                                                </td>
                                                <td style={{ padding: '0.75rem 1rem', color: '#64748B' }}>{item.products?.unit_of_measure || 'un'}</td>
                                                <td style={{ padding: '0.75rem 1rem', textAlign: 'right', fontWeight: '600' }}>${basePrice.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                <td style={{ padding: '0.75rem 1rem', textAlign: 'right', color: '#64748B' }}>{ivaPercent}%</td>
                                                <td style={{ padding: '0.75rem 1rem', textAlign: 'right', fontWeight: '800', color: '#0D7A57' }}>${totalPrice.toLocaleString('es-CO', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    )}
                </div>

                {/* Footer */}
                <div style={{ padding: '1rem 2rem', borderTop: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#F8FAFC' }}>
                    <span style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: '600' }}>
                        Total en catálogo: {items.length} productos
                    </span>
                    <button onClick={onClose} style={{ padding: '0.6rem 1.5rem', borderRadius: '12px', border: '1px solid #E2E8F0', background: 'white', color: '#475569', fontWeight: '700', fontSize: '0.78rem', cursor: 'pointer', transition: 'all 0.2s', boxShadow: '0 1px 2px rgba(0,0,0,0.05)' }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F1F5F9'} onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'white'}>
                        Cerrar
                    </button>
                </div>
            </div>
        </div>
    );
}

function ClientFormModal({ onClose, onRefresh, pricingModels, editData, setNicknameClientId, setIsNicknameModalOpen, isReadOnly = false, allowSundayDeliveries = false, allowHolidayDeliveries = false, onSwitchClient, onUpdateDevVerified }: { onClose: () => void, onRefresh: () => void, pricingModels: PricingModel[], editData?: Partial<Profile> | null, setNicknameClientId?: (id: string | null) => void, setIsNicknameModalOpen?: (open: boolean) => void, isReadOnly?: boolean, allowSundayDeliveries?: boolean, allowHolidayDeliveries?: boolean, onSwitchClient?: (client: Profile) => void, onUpdateDevVerified?: (id: string, verified: boolean) => void }) {
    const isEdit = !!editData && !!editData.id;
    const isLead = !!editData && ('status' in editData);
    const role = (editData as any)?.role || 'b2b_client';
    const isB2C = role === 'b2c_client';
    const isB2B = role === 'b2b_client';

    const [b2bStructureType, setB2bStructureType] = useState<'matriz' | 'sucursal' | 'individual'>(() => {
        if (isB2C) return 'individual';
        if (editData?.is_corporate_parent) return 'matriz';
        if (editData?.parent_id) return 'sucursal';
        if (isEdit) return 'individual';
        return 'matriz'; // Por defecto al crear un nuevo B2B, arranca como Casa Matriz
    });

    const initialContact = splitContactName(editData?.contact_name || '');
    const [contactFirstName, setContactFirstName] = useState(initialContact.firstName);
    const [contactLastName, setContactLastName] = useState(initialContact.lastName);

    const [suggestedBranchId, setSuggestedBranchId] = useState<string>('');
    const [loadingBranchId, setLoadingBranchId] = useState(false);

    const fetchNextBranchId = async () => {
        setLoadingBranchId(true);
        try {
            const { data } = await supabase
                .from('profiles')
                .select('branch_id')
                .not('branch_id', 'is', null);

            let maxNum = 0;
            if (data) {
                for (const row of data) {
                    const raw = (row.branch_id || '').trim();
                    const num = parseInt(raw, 10);
                    if (!isNaN(num) && num > maxNum) {
                        maxNum = num;
                    }
                }
            }
            const nextId = String(maxNum > 0 ? maxNum + 1 : 1001);
            setSuggestedBranchId(nextId);
            return nextId;
        } catch (err) {
            console.error('Error fetching next branch_id:', err);
            return '';
        } finally {
            setLoadingBranchId(false);
        }
    };

    const [formData, setFormData] = useState({
        company_name: editData?.company_name || '',
        razon_social: editData?.razon_social || '',
        nit: editData?.nit || '',
        contact_name: editData?.contact_name || '',
        phone: editData?.phone || '',
        email: editData?.email || '',
        contact_email: (editData as any)?.contact_email || '',
        address: editData?.address || '',
        address_complement: (editData as any)?.address_complement || '',
        city: editData?.city || 'Bogotá',
        municipality: editData?.municipality || 'Bogotá',
        department: editData?.department || 'Cundinamarca',
        pricing_model_id: editData?.pricing_model_id || '',
        credit_limit: editData?.credit_limit || 0,
        payment_terms: editData?.payment_terms || 'Contado',
        delivery_restrictions: editData?.delivery_restrictions || '',
        logistics_data: editData?.logistics_data || null,
        latitude: editData?.latitude || '',
        longitude: editData?.longitude || '',
        geocoding_status: editData?.geocoding_status || 'manual',
        needs_crates: editData?.needs_crates || false,
        preferred_payment_method: (editData as any)?.preferred_payment_method || (editData as any)?.logistics_data?.preferred_payment_method || 'wompi',
        allow_off_agreement_purchases: (editData as any)?.allow_off_agreement_purchases !== undefined ? (editData as any).allow_off_agreement_purchases : true,
        override_parent_off_agreement: (editData as any)?.override_parent_off_agreement || false,
        document_type: editData?.document_type || (isB2C ? 'remission' : 'invoice'),
        remission_with_prices: editData?.remission_with_prices !== undefined ? editData.remission_with_prices : true,
        print_invoice: (editData as any)?.print_invoice || false,
        is_corporate_parent: isB2C ? false : (editData?.is_corporate_parent !== undefined ? editData.is_corporate_parent : (!isEdit ? true : false)),
        parent_id: editData?.parent_id || '',
        branch_id: editData?.branch_id || '',
        billing_nit: (editData as any)?.billing_nit || '',
        billing_razon_social: (editData as any)?.billing_razon_social || (editData as any)?.logistics_data?.world_office_branch || '',
        corporate_role: editData?.corporate_role || '',
        additional_billing_emails: (editData as any)?.additional_billing_emails || '',
        rut_url: (editData as any)?.rut_url || '',
        mercantile_registry_url: (editData as any)?.mercantile_registry_url || '',
        iva_responsible: (editData as any)?.iva_responsible || false,
        is_gran_contribuyente: (editData as any)?.is_gran_contribuyente || false,
        is_autorretenedor: (editData as any)?.is_autorretenedor || false,
        is_regimen_simple: (editData as any)?.is_regimen_simple || false,
        economic_activity_code: (editData as any)?.economic_activity_code || '',
        collection_responsible_name: (editData as any)?.collection_responsible_name || '',
        collection_responsible_email: (editData as any)?.collection_responsible_email || '',
        collection_responsible_phone: (editData as any)?.collection_responsible_phone || '',
        legal_rep_id_url: (editData as any)?.legal_rep_id_url || '',
        comm_ref_1_name: (editData as any)?.comm_ref_1_name || '',
        comm_ref_1_nit: (editData as any)?.comm_ref_1_nit || '',
        comm_ref_1_phone: (editData as any)?.comm_ref_1_phone || '',
        comm_ref_1_email: (editData as any)?.comm_ref_1_email || '',
        comm_ref_2_name: (editData as any)?.comm_ref_2_name || '',
        comm_ref_2_nit: (editData as any)?.comm_ref_2_nit || '',
        comm_ref_2_phone: (editData as any)?.comm_ref_2_phone || '',
        comm_ref_2_email: (editData as any)?.comm_ref_2_email || '',
        remission_copies: (editData as any)?.remission_copies || 2,
        id_zr: (editData as any)?.id_zr || '',
        id_lp: (editData as any)?.id_lp || '',
        payment_days: (editData as any)?.payment_days || 0,
        email_2: (editData as any)?.email_2 || '',
        email_3: (editData as any)?.email_3 || '',
        is_active: editData?.is_active !== undefined ? editData.is_active : true,
        notify_email_1: (editData as any)?.notify_email_1 !== undefined ? (editData as any).notify_email_1 : true,
        notify_email_2: (editData as any)?.notify_email_2 || false,
        notify_email_3: (editData as any)?.notify_email_3 || false,
        commercial_references_urls: (editData as any)?.commercial_references_urls || []
    });
    const [saving, setSaving] = useState(false);

    const [geocoding, setGeocoding] = useState(false);
    const mapRef = useRef<HTMLDivElement>(null);
    const mapInstance = useRef<google.maps.Map | null>(null);
    const markerInstance = useRef<google.maps.Marker | null>(null);
    const [potentialParents, setPotentialParents] = useState<Profile[]>([]);
    const [parentSearch, setParentSearch] = useState('');
    const [isParentDropdownOpen, setIsParentDropdownOpen] = useState(false);
    const parentDropdownRef = useRef<HTMLDivElement>(null);
    const parentInputRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        const handleOutsideClick = (e: MouseEvent) => {
            if (parentDropdownRef.current && !parentDropdownRef.current.contains(e.target as Node)) {
                setIsParentDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', handleOutsideClick);
        return () => document.removeEventListener('mousedown', handleOutsideClick);
    }, []);
    const [isExceptionsModalOpen, setIsExceptionsModalOpen] = useState(false);
    const [exceptionCount, setExceptionCount] = useState(0);
    const [applyConfigToBranches, setApplyConfigToBranches] = useState(true);
    const [syncingBranches, setSyncingBranches] = useState(false);
    const [isTransferModalOpen, setIsTransferModalOpen] = useState(false);
    const [transferModalMode, setTransferModalMode] = useState<'from_matrix' | 'from_branch'>('from_matrix');

    const fetchExceptionCount = async () => {
        if (!editData?.id) return;
        const { data: excData } = await supabase
            .from('product_nicknames')
            .select('product_id, nickname, picking_note, delivery_note, substitution_product_id, preferred_options')
            .eq('customer_id', editData.id);
        
        if (!excData) {
            setExceptionCount(0);
            return;
        }

        const realExceptions = excData.filter((exc: any) => {
            const hasPickingNote = Boolean(exc.picking_note && exc.picking_note.trim());
            const hasRealDeliveryNote = Boolean(exc.delivery_note && exc.delivery_note.trim() && !exc.delivery_note.toLowerCase().includes('pareto demanda:'));
            const hasSub = Boolean(exc.substitution_product_id);
            const hasPreferredOptions = Boolean(exc.preferred_options && Object.keys(exc.preferred_options).length > 0);
            return hasPickingNote || hasRealDeliveryNote || hasSub || hasPreferredOptions;
        });
        setExceptionCount(realExceptions.length);
    };

    useEffect(() => {
        if (editData?.id) {
            fetchExceptionCount();
        }
        const split = splitContactName(editData?.contact_name || '');
        setContactFirstName(split.firstName);
        setContactLastName(split.lastName);
    }, [editData?.id, editData?.contact_name]);
    const [stableClientId] = useState(editData?.id || crypto.randomUUID());

    // Beneficiarios de Regalo (B2C Hogar)
    const [beneficiariesList, setBeneficiariesList] = useState<any[]>(() => {
        const raw = (editData as any)?.beneficiaries || (editData as any)?.logistics_data?.beneficiaries || [];
        return Array.isArray(raw) ? raw : [];
    });

    useEffect(() => {
        const raw = (editData as any)?.beneficiaries || (editData as any)?.logistics_data?.beneficiaries || [];
        if (Array.isArray(raw) && raw.length > 0) {
            setBeneficiariesList(raw);
        }
    }, [editData?.id, editData?.logistics_data]);

    useEffect(() => {
        async function loadPastBeneficiaries() {
            if (!isB2C || !editData?.id) return;
            try {
                const { data } = await supabase
                    .from('orders')
                    .select('shipping_address, latitude, longitude, special_notes, created_at')
                    .eq('profile_id', editData.id)
                    .ilike('special_notes', '%DESTINATARIO / RECIBE EN PUERTA%')
                    .order('created_at', { ascending: false });

                if (data && data.length > 0) {
                    const map = new Map<string, any>();
                    beneficiariesList.forEach(b => {
                        if (b && b.name) {
                            const k = `${b.name.toLowerCase().trim()}_${(b.phone || '').replace(/\D/g, '')}`;
                            map.set(k, b);
                        }
                    });

                    for (const ord of data) {
                        const notes = ord.special_notes || '';
                        const recNameMatch = notes.match(/\[DESTINATARIO\s*\/\s*RECIBE\s*EN\s*PUERTA:\s*([^|]+)\|/i);
                        const recPhoneMatch = notes.match(/\[DESTINATARIO[^\]]*?Tel:\s*([^\]\n|]+)/i);
                        if (recNameMatch) {
                            const rName = recNameMatch[1].trim();
                            const rPhone = recPhoneMatch ? recPhoneMatch[1].trim() : '';
                            const k = `${rName.toLowerCase().trim()}_${rPhone.replace(/\D/g, '')}`;
                            if (!map.has(k)) {
                                map.set(k, {
                                    name: rName,
                                    phone: rPhone,
                                    address: ord.shipping_address || '',
                                    latitude: ord.latitude ? parseFloat(ord.latitude) : null,
                                    longitude: ord.longitude ? parseFloat(ord.longitude) : null,
                                    last_order_date: ord.created_at
                                });
                            }
                        }
                    }
                    const compiled = Array.from(map.values());
                    if (compiled.length > beneficiariesList.length) {
                        setBeneficiariesList(compiled);
                    }
                }
            } catch (e) {
                console.warn('Error loading order beneficiaries for client:', e);
            }
        }
        loadPastBeneficiaries();
    }, [isB2C, editData?.id]);

    // Historial y Medios de Pago (B2C Hogar)
    const [clientPayments, setClientPayments] = useState<any[]>([]);
    const [loadingPayments, setLoadingPayments] = useState(false);
    const [paymentFilter, setPaymentFilter] = useState<'all' | 'wompi' | 'contra_entrega'>('all');

    useEffect(() => {
        async function loadPaymentHistory() {
            if (!isB2C || !editData?.id) return;
            setLoadingPayments(true);
            try {
                // 1. Obtener órdenes del cliente con montos y métodos de pago
                const { data: orders } = await supabase
                    .from('orders')
                    .select('id, sequence_id, total, payment_method, payment_status, status, created_at, delivery_date, admin_notes')
                    .eq('profile_id', editData.id)
                    .neq('status', 'cancelled')
                    .order('created_at', { ascending: false });

                // 2. Obtener pagos directos si la tabla client_payments existe
                let directPayments: any[] = [];
                try {
                    const { data: directData } = await supabase
                        .from('client_payments')
                        .select('*')
                        .eq('profile_id', editData.id)
                        .order('created_at', { ascending: false });
                    if (directData) directPayments = directData;
                } catch {
                    // Fallback si la tabla no está creada aún
                }

                const unified: any[] = [];
                const seenOrderIds = new Set<string>();

                if (directPayments && directPayments.length > 0) {
                    directPayments.forEach(p => {
                        if (p.order_id) seenOrderIds.add(p.order_id);
                        unified.push({
                            id: p.id,
                            order_id: p.order_id,
                            sequence_id: p.order_id ? (orders?.find(o => o.id === p.order_id)?.sequence_id || null) : null,
                            amount: Number(p.amount) || 0,
                            payment_method: p.payment_method || 'wompi',
                            payment_status: p.payment_status || 'approved',
                            transaction_id: p.transaction_id || '',
                            payment_channel: p.payment_channel || '',
                            created_at: p.created_at,
                            notes: p.notes || ''
                        });
                    });
                }

                if (orders && orders.length > 0) {
                    orders.forEach(o => {
                        if (!seenOrderIds.has(o.id)) {
                            const rawMethod = (o.payment_method || '').toLowerCase();
                            const isWompi = rawMethod.includes('wompi') || (o.admin_notes || '').includes('Wompi');
                            const isContraEntrega = rawMethod.includes('contra') || rawMethod.includes('entrega');
                            const method = isWompi ? 'wompi' : (isContraEntrega ? 'contra_entrega' : (rawMethod || 'contra_entrega'));

                            const rawStatus = (o.payment_status || '').toLowerCase();
                            const isPaid = rawStatus.includes('paga') || rawStatus.includes('app') || rawStatus.includes('aprob') || o.status === 'completed';
                            const status = isPaid ? 'approved' : 'pending';

                            const wompiIdMatch = (o.admin_notes || '').match(/ID:\s*([^\s\]|]+)/i);

                            unified.push({
                                id: `order_${o.id}`,
                                order_id: o.id,
                                sequence_id: o.sequence_id,
                                amount: Number(o.total) || 0,
                                payment_method: method,
                                payment_status: status,
                                transaction_id: wompiIdMatch ? wompiIdMatch[1] : '',
                                payment_channel: isWompi ? 'Pasarela Wompi' : 'Pago Contra Entrega',
                                created_at: o.created_at,
                                notes: o.admin_notes || ''
                            });
                        }
                    });
                }

                unified.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
                setClientPayments(unified);
            } catch (e) {
                console.warn('Error loading payment history for client:', e);
            } finally {
                setLoadingPayments(false);
            }
        }
        loadPaymentHistory();
    }, [isB2C, editData?.id]);

    // B2B access credentials states
    const [b2bAccess, setB2bAccess] = useState<{ hasAccess: boolean, email?: string, createdAt?: string } | null>(null);
    const [loadingAccess, setLoadingAccess] = useState(false);
    const [showCredentialModal, setShowCredentialModal] = useState(false);
    const [tempPassword, setTempPassword] = useState('');
    const [tempEmail, setTempEmail] = useState('');
    const [generatingAccess, setGeneratingAccess] = useState(false);
    const [generatedCreds, setGeneratedCreds] = useState<{ email: string, pass: string } | null>(null);

    const checkB2bAccess = async () => {
        if (!isEdit || !isB2B) return;
        setLoadingAccess(true);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            const token = session?.access_token;
            if (!token) return;

            const res = await fetch(`/api/b2b/create-account?profileId=${editData.id}`, {
                headers: {
                    'Authorization': `Bearer ${token}`
                }
            });
            if (res.ok) {
                const data = await res.json();
                setB2bAccess(data);
            }
        } catch (e) {
            console.error('Error checking B2B access:', e);
        } finally {
            setLoadingAccess(false);
        }
    };

    useEffect(() => {
        checkB2bAccess();
    }, [isEdit, isB2B, editData?.id]);

    // Pareto Consumption Analysis State (Ley 80/20)
    const [paretoTimeRange, setParetoTimeRange] = useState<'all' | '30days' | '3months' | '1year'>('all');
    const [paretoData, setParetoData] = useState<{
        paretoProducts: any[];
        kpis: any;
        loading: boolean;
        error: string | null;
    }>({
        paretoProducts: [],
        kpis: { totalCop: 0, totalKg: 0, totalOrders: 0, totalSkus: 0, classACount: 0, classBCount: 0, classCCount: 0, avgTicket: 0, avgPrice: 0 },
        loading: false,
        error: null
    });
    const [paretoSearch, setParetoSearch] = useState('');
    const [isExportingPareto, setIsExportingPareto] = useState(false);

    const fetchPareto = useCallback(async () => {
        if (!editData?.id || isLead) return;
        setParetoData(prev => ({ ...prev, loading: true, error: null }));
        try {
            const res = await fetch(`/api/b2b/consumption?clientId=${editData.id}&timeRange=${paretoTimeRange}&includeBranches=true`);
            const json = await res.json();
            if (res.ok) {
                setParetoData({
                    paretoProducts: json.paretoProducts || json.topProducts || [],
                    kpis: json.kpis || { totalCop: 0, totalKg: 0, totalOrders: 0, totalSkus: 0, classACount: 0, classBCount: 0, classCCount: 0, avgTicket: 0, avgPrice: 0 },
                    loading: false,
                    error: null
                });
            } else {
                setParetoData(prev => ({ ...prev, loading: false, error: json.error || 'Error al cargar consumo' }));
            }
        } catch (err: any) {
            console.error('Error loading client Pareto:', err);
            setParetoData(prev => ({ ...prev, loading: false, error: err.message }));
        }
    }, [editData?.id, paretoTimeRange, isLead]);

    useEffect(() => {
        if (editData?.id && !isLead) {
            fetchPareto();
        }
    }, [fetchPareto, editData?.id, isLead]);

    const handleDownloadParetoExcel = async () => {
        const XLSX = await import('xlsx');
        if (!paretoData.paretoProducts || paretoData.paretoProducts.length === 0) {
            window.showToast?.('No hay productos de consumo registrados para este cliente.', 'info');
            return;
        }

        setIsExportingPareto(true);
        try {
            const clientName = formData.company_name || formData.razon_social || editData?.company_name || 'Cliente';
            const clientNit = formData.nit || editData?.nit || 'S_N';

            const formattedRows = paretoData.paretoProducts.map((p, idx) => ({
                'Ranking': idx + 1,
                'Clasificación Pareto': p.paretoClass === 'A' ? 'A (80% Crítico)' : p.paretoClass === 'B' ? 'B (15% Medio)' : 'C (5% Ocasional)',
                'ID Contable': p.accounting_id !== null && p.accounting_id !== undefined ? `#${p.accounting_id}` : '---',
                'Producto': p.name || p.product?.name || 'Insumo',
                'Categoría': p.category || p.product?.category || 'General',
                'Unidad': p.unit || 'Kg',
                'Cantidad Total Consumida': p.totalQuantity || 0,
                'Facturación Total ($ COP)': Math.round(p.totalRevenue || 0),
                'Precio Promedio ($ COP)': Math.round(p.avgUnitPrice || 0),
                '% Participación Facturación': `${(p.shareRevenuePct || 0).toFixed(2)}%`,
                '% Acumulado Facturación': `${(p.cumulativeRevenuePct || 0).toFixed(2)}%`,
                '% Participación Volumen': `${(p.shareKgPct ?? p.shareQtyPct ?? 0).toFixed(2)}%`,
                '% Acumulado Volumen': `${(p.cumulativeKgPct ?? p.cumulativeQtyPct ?? 0).toFixed(2)}%`,
                'N° Pedidos Presente': p.ordersCount || 0
            }));

            const ws = XLSX.utils.json_to_sheet(formattedRows);

            ws['!cols'] = [
                { wch: 8 },
                { wch: 18 },
                { wch: 14 },
                { wch: 35 },
                { wch: 16 },
                { wch: 10 },
                { wch: 22 },
                { wch: 24 },
                { wch: 20 },
                { wch: 24 },
                { wch: 24 },
                { wch: 22 },
                { wch: 22 },
                { wch: 18 }
            ];

            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Pareto 80-20');

            const safeClientName = clientName.replace(/[^a-zA-Z0-9_\-]/g, '_').substring(0, 30);
            const dateStr = getBogotaDateString();
            const fileName = `Pareto_Consumo_${safeClientName}_NIT_${clientNit}_${dateStr}.xlsx`;

            XLSX.writeFile(wb, fileName);
            window.showToast?.(`Planilla Pareto descargada con éxito: ${fileName}`, 'success');
        } catch (err: any) {
            console.error('Error exporting Pareto Excel:', err);
            window.showToast?.(`Error al exportar Pareto: ${err.message}`, 'error');
        } finally {
            setIsExportingPareto(false);
        }
    };

    const [branches, setBranches] = useState<Profile[]>([]);

    const fetchBranches = async () => {
        if (!editData?.id || !formData.is_corporate_parent) return;
        const { data } = await supabase
            .from('profiles')
            .select('*')
            .eq('parent_id', editData.id);
        if (data) setBranches(data as Profile[]);
    };

    const handleSwitchToBranch = async (branch: Profile) => {
        let target = branch;
        if (!branch.role || !branch.city) {
            const { data } = await supabase.from('profiles').select('*').eq('id', branch.id).single();
            if (data) target = data as Profile;
        }
        if (onSwitchClient) {
            onSwitchClient(target);
        }
    };

    const handleSyncBranchesConfig = async () => {
        if (!editData?.id || !formData.is_corporate_parent) return;
        setSyncingBranches(true);
        try {
            const { error } = await supabase
                .from('profiles')
                .update({
                    needs_crates: formData.needs_crates,
                    allow_off_agreement_purchases: formData.allow_off_agreement_purchases,
                    document_type: formData.document_type,
                    remission_with_prices: formData.remission_with_prices,
                    print_invoice: formData.print_invoice,
                    logistics_data: formData.logistics_data
                })
                .eq('parent_id', editData.id);
                
            if (error) throw error;
            window.showToast?.(`Configuración de documento replicada a ${branches.length} sucursales`, 'success');
            fetchBranches();
        } catch (err: any) {
            console.error('Error al replicar configuración a sucursales:', err);
            window.showToast?.('Error al replicar a sucursales', 'error');
        } finally {
            setSyncingBranches(false);
        }
    };

    useEffect(() => {
        fetchBranches();
    }, [editData?.id, formData.is_corporate_parent]);

    const [agreement, setAgreement] = useState<any>(null);
    const [isAgreementModalOpen, setIsAgreementModalOpen] = useState(false);
    const [loadingAgreement, setLoadingAgreement] = useState(false);
    const [inheritedFromParent, setInheritedFromParent] = useState(false);

    const fetchAgreement = async () => {
        const targetParentId = formData.parent_id;
        const targetClientId = editData?.id;

        if (!targetParentId && !targetClientId) {
            setAgreement(null);
            setInheritedFromParent(false);
            return;
        }

        setLoadingAgreement(true);
        try {
            const fetchDirectQuote = async (clientId: string) => {
                const { data } = await supabase
                    .from('quotes')
                    .select('id, quote_number, status, start_date, valid_until, client_id, model_snapshot_name, created_at')
                    .eq('client_id', clientId)
                    .eq('status', 'agreement')
                    .order('created_at', { ascending: false })
                    .limit(1)
                    .maybeSingle();
                return data || null;
            };

            const fetchQuoteById = async (quoteId: string) => {
                const { data } = await supabase
                    .from('quotes')
                    .select('id, quote_number, status, start_date, valid_until, client_id, model_snapshot_name, created_at')
                    .eq('id', quoteId)
                    .eq('status', 'agreement')
                    .maybeSingle();
                return data || null;
            };

            const lookupClientIds = [targetClientId, targetParentId].filter((id): id is string => Boolean(id));
            const [samRes, samClientsRes, sharedSettingsRes] = await Promise.all([
                supabase.from('special_agreement_models').select('id, master_quote_id'),
                lookupClientIds.length > 0
                    ? supabase.from('special_agreement_model_clients').select('model_id, client_id').in('client_id', lookupClientIds)
                    : Promise.resolve({ data: [] }),
                supabase.from('app_settings').select('key, value').ilike('key', 'agreement_clients:%')
            ]);

            const { linksByQuoteId, authoritativeQuoteIds } = buildUnifiedMasterClientLinks({
                models: samRes.data || [],
                modelClients: samClientsRes.data || [],
                appSettingsRows: sharedSettingsRes.data || []
            });

            const findMasterQuoteForClient = async (cid: string, authoritativeOnly: boolean) => {
                for (const [quoteId, linkedIds] of Object.entries(linksByQuoteId)) {
                    const isAuth = authoritativeQuoteIds.has(quoteId);
                    if (authoritativeOnly ? !isAuth : isAuth) continue;
                    if (linkedIds.includes(cid)) {
                        const q = await fetchQuoteById(quoteId);
                        if (q) return q;
                    }
                }
                return null;
            };

            let resolvedAgreement: Awaited<ReturnType<typeof fetchDirectQuote>> = null;
            let isInherited = false;

            // F4 (1): targetClientId C3
            if (targetClientId) {
                resolvedAgreement = await fetchDirectQuote(targetClientId);
            }
            // F4 (2): targetClientId C2 (autoritativo)
            if (!resolvedAgreement && targetClientId) {
                resolvedAgreement = await findMasterQuoteForClient(targetClientId, true);
            }
            // F4 (3): targetParentId C3
            if (!resolvedAgreement && targetParentId) {
                resolvedAgreement = await fetchDirectQuote(targetParentId);
                if (resolvedAgreement) isInherited = true;
            }
            // F4 (4): targetParentId C2 (autoritativo)
            if (!resolvedAgreement && targetParentId) {
                resolvedAgreement = await findMasterQuoteForClient(targetParentId, true);
                if (resolvedAgreement) isInherited = true;
            }
            // F4 (5): Fallback app_settings targetClientId
            if (!resolvedAgreement && targetClientId) {
                resolvedAgreement = await findMasterQuoteForClient(targetClientId, false);
            }
            // F4 (6): Fallback app_settings targetParentId
            if (!resolvedAgreement && targetParentId) {
                resolvedAgreement = await findMasterQuoteForClient(targetParentId, false);
                if (resolvedAgreement) isInherited = true;
            }

            setAgreement(resolvedAgreement);
            setInheritedFromParent(Boolean(resolvedAgreement && isInherited));
        } catch (err) {
            console.error('Error fetching customer agreement:', err);
        } finally {
            setLoadingAgreement(false);
        }
    };

    useEffect(() => {
        fetchAgreement();
    }, [editData?.id, formData.parent_id]);

    useEffect(() => {
        if (b2bStructureType === 'sucursal' && !isEdit && !formData.branch_id) {
            fetchNextBranchId().then(nextId => {
                if (nextId) {
                    setFormData(prev => {
                        if (!prev.branch_id) {
                            return { ...prev, branch_id: nextId };
                        }
                        return prev;
                    });
                }
            });
        }
    }, [b2bStructureType, isEdit]);

    useEffect(() => {
        const fetchParents = async () => {
            const { data } = await supabase
                .from('profiles')
                .select('id, company_name, nit, razon_social, email, pricing_model_id, document_type, phone, rut_url, mercantile_registry_url, legal_rep_id_url, commercial_references_urls')
                .eq('role', 'b2b_client')
                .eq('is_corporate_parent', true);
            if (data) setPotentialParents(data);
        };
        if (!isB2C) fetchParents();
    }, [isB2C]);

    const handleParentSelection = async (parentId: string) => {
        if (!parentId) {
            setFormData(prev => ({ ...prev, parent_id: '', nit: '', billing_nit: '', razon_social: '' }));
            return;
        }

        const parent = potentialParents.find(p => p.id === parentId);
        if (parent) {
            // Auto-fill shared fields from parent (Inheritance with potential override)
            setFormData(prev => ({
                ...prev,
                parent_id: parentId,
                nit: parent.nit || prev.nit,
                billing_nit: (parent as any).billing_nit || parent.nit || prev.billing_nit,
                razon_social: parent.razon_social || prev.razon_social,
                email: parent.email || prev.email,
                pricing_model_id: parent.pricing_model_id || prev.pricing_model_id,
                document_type: parent.document_type || prev.document_type,
                needs_crates: parent.needs_crates !== undefined ? parent.needs_crates : prev.needs_crates,
                allow_off_agreement_purchases: (parent as any).allow_off_agreement_purchases !== undefined ? (parent as any).allow_off_agreement_purchases : prev.allow_off_agreement_purchases,
                is_corporate_parent: false,
                notify_email_1: true
            }));
        }
    };

    // Initialización / Actualización del Mapa Interactivo
    useEffect(() => {
        if (!mapRef.current || !window.google) return;

        let latVal = 4.6097;
        let lngVal = -74.0817;
        let draggable = !isReadOnly;

        if (isLead) {
            draggable = false;
            if (editData?.latitude && editData?.longitude) {
                latVal = parseFloat(String(editData.latitude));
                lngVal = parseFloat(String(editData.longitude));
            } else {
                return;
            }
        } else {
            const latF = parseFloat(String(formData.latitude));
            const lngF = parseFloat(String(formData.longitude));
            latVal = !isNaN(latF) ? latF : 4.6097;
            lngVal = !isNaN(lngF) ? lngF : -74.0817;
        }

        const lat = latVal;
        const lng = lngVal;

        if (!mapInstance.current) {
            mapInstance.current = new window.google.maps.Map(mapRef.current, {
                center: { lat, lng },
                zoom: 16,
                mapTypeControl: false,
                streetViewControl: false,
                fullscreenControl: false
            });

            markerInstance.current = new window.google.maps.Marker({
                position: { lat, lng },
                map: mapInstance.current,
                draggable: draggable,
                animation: window.google.maps.Animation.DROP
            });

            if (!isLead) {
                markerInstance.current.addListener('dragend', () => {
                    if (!markerInstance.current) return;
                    const pos = markerInstance.current.getPosition();
                    if (!pos) return;
                    setFormData(prev => ({
                        ...prev,
                        latitude: pos.lat().toFixed(7),
                        longitude: pos.lng().toFixed(7),
                        geocoding_status: 'manual'
                    }));
                });

                mapInstance.current.addListener('click', (e: google.maps.MapMouseEvent) => {
                    if (isReadOnly) return;
                    const pos = e.latLng;
                    if (!pos || !markerInstance.current) return;
                    markerInstance.current.setPosition(pos);
                    setFormData(prev => ({
                        ...prev,
                        latitude: pos.lat().toFixed(7),
                        longitude: pos.lng().toFixed(7),
                        geocoding_status: 'manual'
                    }));
                });
            }
        } else {
            const newPos = { lat, lng };
            mapInstance.current.setCenter(newPos);
            markerInstance.current?.setPosition(newPos);
        }
    }, [formData.latitude, formData.longitude, formData.geocoding_status, editData?.latitude, editData?.longitude, isReadOnly, isLead]);

    const normalizeColombianAddress = (address: string, municipality: string = 'Bogotá'): string => {
        let clean = (address || '').trim();
        if (!clean) return '';

        // Estandarización de vías principales colombianas
        clean = clean.replace(/\b(CRA|CRRA|KRA|KR|CR)\b\.?/gi, 'Carrera');
        clean = clean.replace(/\b(CLL|CL)\b\.?/gi, 'Calle');
        clean = clean.replace(/\b(DG|DIAG)\b\.?/gi, 'Diagonal');
        clean = clean.replace(/\b(TV|TRANS|TRV)\b\.?/gi, 'Transversal');
        clean = clean.replace(/\b(AV|AVENIDA)\b\.?/gi, 'Avenida');
        clean = clean.replace(/\b(AUTO|AUTOPISTA)\b\.?/gi, 'Autopista');

        // Si no tiene '#' y tiene números separados por espacios (ej: "Carrera 12D 32 44 Sur")
        if (!clean.includes('#')) {
            const match = clean.match(/^([A-Za-z]+(?:\s+[A-Za-z0-9]+)?)\s+(\d+[A-Za-z]?)\s+(\d+)\s*(.*)$/i);
            if (match) {
                const via = match[1].trim();
                const num1 = match[2].trim();
                const num2 = match[3].trim();
                const suffix = match[4].trim();
                clean = `${via} # ${num1}-${num2}${suffix ? ' ' + suffix : ''}`;
            }
        }

        return `${clean}, ${municipality || 'Bogotá'}, Colombia`;
    };

    const handleGeocode = async (overrideAddress?: string): Promise<boolean> => {
        const rawAddr = (overrideAddress !== undefined ? overrideAddress : formData.address || '').trim();
        if (!rawAddr) {
            window.showToast?.('Ingresa una dirección primero', 'info');
            return false;
        }
        
        setGeocoding(true);
        try {
            const normalizedQuery = normalizeColombianAddress(rawAddr, formData.municipality || 'Bogotá');

            console.log('--- INICIANDO GEOCODING NORMALIZADO VÍA PROXY ---');
            console.log('Query original:', rawAddr);
            console.log('Query normalizada:', normalizedQuery);

            let response = await fetch(`/api/geocode?address=${encodeURIComponent(normalizedQuery)}`);
            let data = await response.json();

            // Si falla normalizada, reintentar con query literal
            if (data.status !== 'OK' || !data.results || !data.results[0]) {
                const rawQuery = `${rawAddr}, ${formData.municipality || 'Bogotá'}, Colombia`;
                response = await fetch(`/api/geocode?address=${encodeURIComponent(rawQuery)}`);
                data = await response.json();
            }

            if (data.status === 'OK' && data.results && data.results[0]) {
                const { lat, lng } = data.results[0].geometry.location;
                const needsManualReview = Boolean(data.is_generic_centroid || data.is_approximate);
                setFormData(prev => ({
                    ...prev,
                    latitude: lat.toFixed(7),
                    longitude: lng.toFixed(7),
                    geocoding_status: needsManualReview ? 'pending' : 'verified'
                }));
                window.showToast?.(
                    needsManualReview
                        ? (data.precision_warning || 'Ubicación aproximada o centroide genérico. Mueve el pin manualmente para confirmar.')
                        : '¡Ubicación detectada con éxito en mapa!',
                    needsManualReview ? 'info' : 'success'
                );
                return true;
            } else if (data.status === 'ZERO_RESULTS') {
                const simplerAddress = `${rawAddr.split('#')[0].trim()}, ${formData.municipality || 'Bogotá'}, Colombia`;
                const r2 = await fetch(`/api/geocode?address=${encodeURIComponent(simplerAddress)}`);
                const d2 = await r2.json();

                if (d2.status === 'OK' && d2.results && d2.results[0]) {
                    const { lat, lng } = d2.results[0].geometry.location;
                    const needsManualReview2 = Boolean(d2.is_generic_centroid || d2.is_approximate);
                    setFormData(prev => ({
                        ...prev,
                        latitude: lat.toFixed(7),
                        longitude: lng.toFixed(7),
                        geocoding_status: needsManualReview2 ? 'pending' : 'verified'
                    }));
                    window.showToast?.(
                        needsManualReview2
                            ? (d2.precision_warning || 'Ubicación aproximada/genérica. Verifica y ajusta el pin manualmente en el mapa.')
                            : 'Ubicación aproximada detectada en mapa',
                        'info'
                    );
                    return true;
                } else {
                    window.showToast?.('No se encontró la dirección exacta. Puedes mover el pin rojo en el mapa manualmente.', 'info');
                    return false;
                }
            } else {
                console.error('Error Proxy status:', data.status, data.error_message);
                return false;
            }
        } catch (err) {
            console.error('Error crítico en Geocoding Proxy:', err);
            return false;
        } finally {
            setGeocoding(false);
        }
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        try {
            // Restauramos la extracción completa para asegurar que la data se guarde cuando las columnas existan
            const { 
                credit_limit: _cl, 
                payment_terms: _pt, 
                geocoding_status: _gs, 
                ...coreData 
            } = formData;
            
            const finalContactName = `${contactFirstName.trim()} ${contactLastName.trim()}`.trim() || formData.contact_name;
            const rawWoBranch = (formData.billing_razon_social && formData.billing_razon_social.trim().length > 0)
                ? formData.billing_razon_social
                : (
                    (formData.logistics_data?.world_office_branch && String(formData.logistics_data.world_office_branch).trim().length > 0)
                        ? String(formData.logistics_data.world_office_branch)
                        : (b2bStructureType === 'sucursal'
                            ? (formData.company_name || '').trim()
                            : (formData.razon_social || formData.company_name || finalContactName || '').trim())
                );
            const rawWoNit = (formData.billing_nit || '').trim()
                || String(formData.nit || '').trim().split('-')[0].replace(/\D/g, '');
            const updatedLogistics = { 
                ...(formData.logistics_data || {}), 
                beneficiaries: beneficiariesList,
                preferred_payment_method: formData.preferred_payment_method,
                world_office_branch: rawWoBranch,
                ...(rawWoNit ? { world_office_nit: rawWoNit } : {})
            };
            const payload: any = {
                ...coreData,
                billing_razon_social: rawWoBranch || null,
                billing_nit: rawWoNit || null,
                contact_name: finalContactName,
                contact_phone: formData.phone,
                latitude: formData.latitude ? parseFloat(String(formData.latitude)) : null,
                longitude: formData.longitude ? parseFloat(String(formData.longitude)) : null,
                preferred_payment_method: formData.preferred_payment_method,
                logistics_data: updatedLogistics,
                geocoding_status: formData.geocoding_status,
                address_complement: formData.address_complement,
                // Sanitización estricta de UUIDs: Si están vacíos, deben ser null, nunca ""
                pricing_model_id: !formData.pricing_model_id || formData.pricing_model_id === '' ? null : formData.pricing_model_id,
                parent_id: !formData.parent_id || formData.parent_id === '' ? null : formData.parent_id
            };

            if (isB2C) {
                payload.is_corporate_parent = false;
                payload.parent_id = null;
            } else {
                if (b2bStructureType === 'matriz') {
                    payload.is_corporate_parent = true;
                    payload.parent_id = null;
                    payload.branch_id = null;
                    if (!payload.company_name && payload.razon_social) {
                        payload.company_name = payload.razon_social;
                    }
                    if (!payload.razon_social && payload.company_name) {
                        payload.razon_social = payload.company_name;
                    }
                } else if (b2bStructureType === 'sucursal') {
                    if (!formData.parent_id) {
                        setSaving(false);
                        window.showToast?.('Por favor selecciona una Casa Matriz para vincular la sucursal, o elige Cuenta Individual.', 'info');
                        return;
                    }
                    if (!formData.address || formData.address.trim().length < 5) {
                        setSaving(false);
                        window.showToast?.('La dirección de entrega es obligatoria para registrar la sucursal.', 'error');
                        return;
                    }
                    if (!agreement && !formData.pricing_model_id) {
                        const proceed = window.confirm('Atención: La Casa Matriz seleccionada no cuenta con un Acuerdo Institucional vigente. ¿Deseas crear la sucursal de todas formas sin precios negociados asignados?');
                        if (!proceed) {
                            setSaving(false);
                            return;
                        }
                    }
                    payload.is_corporate_parent = false;
                    payload.parent_id = formData.parent_id;
                } else {
                    // 'individual'
                    payload.is_corporate_parent = false;
                    payload.parent_id = null;
                    payload.branch_id = null;
                    if (!payload.company_name && payload.razon_social) {
                        payload.company_name = payload.razon_social;
                    }
                    if (!payload.razon_social && payload.company_name) {
                        payload.razon_social = payload.company_name;
                    }
                }
            }

            console.log('--- INTENTO DE GUARDADO (Payload Sanitized) ---');
            console.log('Payload:', JSON.stringify(payload, null, 2));

            if (isEdit) {
                let error: any = null;
                try {
                    const res = await supabase
                        .from('profiles')
                        .update({ ...payload, beneficiaries: beneficiariesList })
                        .eq('id', (editData as Profile).id);
                    error = res.error;
                } catch {
                    // Fallback without beneficiaries column
                }

                if (error) {
                    const fallbackPayload = { ...payload };
                    delete fallbackPayload.preferred_payment_method;
                    const resFb = await supabase
                        .from('profiles')
                        .update(fallbackPayload)
                        .eq('id', (editData as Profile).id);
                    error = resFb.error;
                }
                
                if (error) {
                    const fullError = JSON.stringify({ error }, null, 2);
                    console.error('DETALLES SUPABASE:', fullError);
                    throw new Error(`DB Error [${error.code}]: ${error.message} (${fullError})`);
                }

                if (formData.is_corporate_parent && applyConfigToBranches && (editData as Profile).id) {
                    await supabase
                        .from('profiles')
                        .update({
                            needs_crates: formData.needs_crates,
                            allow_off_agreement_purchases: formData.allow_off_agreement_purchases,
                            document_type: formData.document_type,
                            remission_with_prices: formData.remission_with_prices,
                            print_invoice: formData.print_invoice
                        })
                        .eq('parent_id', (editData as Profile).id);
                }

                const clientTypeLabel = isB2C ? 'Cliente Hogar' : (b2bStructureType === 'matriz' ? 'Casa Matriz' : b2bStructureType === 'sucursal' ? 'Sucursal' : 'Cuenta Individual');
                window.showToast?.(`${clientTypeLabel} actualizada con éxito`, 'success');
            } else {
                const targetRole = role;
                // Usamos el ID estable generado al inicio para asegurar consistencia con las excepciones
                const newId = stableClientId;
                
                const { error, status, statusText } = await supabase
                    .from('profiles')
                    .insert([{ ...payload, id: newId, role: targetRole }]);
                
                if (error) {
                    const fullError = JSON.stringify({ error, status, statusText }, null, 2);
                    console.error('DETALLES SUPABASE:', fullError);
                    throw new Error(`DB Error [${error.code}]: ${error.message} (${fullError})`);
                }
                const clientTypeLabel = isB2C ? 'Cliente Hogar' : (b2bStructureType === 'matriz' ? 'Casa Matriz' : b2bStructureType === 'sucursal' ? 'Sucursal' : 'Cuenta Individual');
                window.showToast?.(`${clientTypeLabel} creada con éxito`, 'success');
            }
            onRefresh();
            onClose();
        } catch (err: any) {
            console.error('ERROR COMPLETO:', err);
            window.showToast?.(err.message || 'Error desconocido', 'error');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.7)', backdropFilter: 'blur(12px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1100, padding: '1.5rem' }}>
            <div style={{ 
                backgroundColor: 'white', 
                borderRadius: '32px', 
                width: '100%', 
                maxWidth: '1200px', 
                maxHeight: '92vh', 
                overflowY: 'auto', 
                boxShadow: '0 30px 60px -12px rgba(0,0,0,0.4)',
                border: '1px solid rgba(255,255,255,0.2)',
                position: 'relative',
                display: 'flex',
                flexDirection: 'column'
            }}>
                {isExceptionsModalOpen && (
                    <ClientExceptionsModal 
                        clientId={stableClientId} 
                        readOnly={isReadOnly}
                        onClose={() => {
                            setIsExceptionsModalOpen(false);
                            fetchExceptionCount();
                        }} 
                    />
                )}
                {isAgreementModalOpen && agreement && (
                    <AgreementDetailsModal
                        agreement={agreement}
                        clientName={formData.company_name || formData.razon_social || formData.contact_name}
                        onClose={() => setIsAgreementModalOpen(false)}
                    />
                )}
                {/* HEADER PREMIUM */}
                <header style={{ 
                    padding: '1.2rem 2.5rem', 
                    background: 'linear-gradient(135deg, #F8FAFC 0%, #F1F5F9 100%)', 
                    borderBottom: '1px solid #E2E8F0',
                    display: 'flex', 
                    justifyContent: 'space-between', 
                    alignItems: 'center',
                    position: 'sticky',
                    top: 0,
                    zIndex: 10
                }}>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '4px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '36px', height: '36px', borderRadius: '10px', backgroundColor: THEME.colors.primaryLight, color: THEME.colors.primary }}>
                                {isLead ? <FileText size={20} /> : isReadOnly ? <ClipboardList size={20} /> : (isB2C ? <User size={20} /> : (b2bStructureType === 'matriz' ? <Building2 size={20} /> : b2bStructureType === 'sucursal' ? <MapPin size={20} /> : <UserCheck size={20} />))}
                            </div>
                            <h2 style={{ fontSize: '1.8rem', fontWeight: '900', color: '#0F172A', margin: 0, letterSpacing: '-0.03rem' }}>
                                {isLead ? 'Ficha de Prospecto (Lead)' : isReadOnly ? 'Consulta de Cliente' : (isEdit ? `Editar ${isB2C ? 'Cliente Hogar' : (b2bStructureType === 'matriz' ? 'Casa Matriz B2B' : b2bStructureType === 'sucursal' ? 'Sucursal Institucional' : 'Cuenta B2B Individual')}` : `Nueva ${isB2C ? 'Cuenta Hogar' : (b2bStructureType === 'matriz' ? 'Casa Matriz B2B' : b2bStructureType === 'sucursal' ? 'Sucursal Institucional' : 'Cuenta B2B Individual')}`)}
                            </h2>
                        </div>
                        <p style={{ color: '#64748B', margin: 0, fontSize: '0.9rem', fontWeight: '500' }}>
                            {isLead ? `Detalles del lead capturado por el chatbot` : isReadOnly ? `Visualizando perfil de: ${formData.company_name || 'Sin nombre'}` : (isEdit ? `Modificando: ${formData.company_name || 'Sin nombre'}` : (b2bStructureType === 'matriz' ? 'Registra la entidad jurídica matriz (holding) que centraliza facturación, NIT y acuerdos.' : b2bStructureType === 'sucursal' ? 'Registra una sede operativa o punto de entrega subordinado a una Casa Matriz.' : 'Registra una cuenta comercial independiente de sede única.'))}
                        </p>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '1.2rem', marginLeft: 'auto', marginRight: '1.5rem' }}>
                        {!isLead && (
                            <>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem', backgroundColor: formData.is_active ? '#F0FDF4' : '#FEF2F2', padding: '0.4rem 0.8rem', borderRadius: '16px', border: '1px solid', borderColor: formData.is_active ? '#BBF7D0' : '#FCA5A5' }}>
                                    <div style={{ textAlign: 'right' }}>
                                        <span style={{ fontSize: '0.6rem', fontWeight: '900', color: formData.is_active ? '#166534' : '#991B1B', textTransform: 'uppercase', letterSpacing: '0.02rem', display: 'block' }}>
                                            Estado de la Cuenta
                                        </span>
                                        <span style={{ fontSize: '0.7rem', color: formData.is_active ? '#15803D' : '#B91C1C', fontWeight: '600' }}>
                                            {formData.is_active ? 'Ventas Habilitadas' : 'Ventas Bloqueadas'}
                                        </span>
                                    </div>
                                    <select
                                        value={formData.is_active ? 'active' : 'inactive'}
                                        onChange={(e) => setFormData({ ...formData, is_active: e.target.value === 'active' })}
                                        disabled={isReadOnly}
                                        style={{
                                            padding: '0.45rem 0.9rem',
                                            borderRadius: '12px',
                                            border: '1px solid',
                                            borderColor: formData.is_active ? '#16A34A' : '#DC2626',
                                            fontWeight: '900',
                                            fontSize: '0.82rem',
                                            color: formData.is_active ? '#15803D' : '#B91C1C',
                                            backgroundColor: 'white',
                                            cursor: isReadOnly ? 'default' : 'pointer',
                                            boxShadow: '0 2px 4px rgba(0,0,0,0.05)',
                                            outline: 'none'
                                        }}
                                    >
                                        <option value="active">ACTIVO</option>
                                        <option value="inactive">INACTIVO / ARCHIVADO</option>
                                    </select>
                                </div>
                            </>
                        )}
                    </div>
                    <button 
                        onClick={onClose} 
                        style={{ 
                            border: 'none', 
                            background: 'white', 
                            width: '44px', 
                            height: '44px', 
                            borderRadius: '14px', 
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            boxShadow: '0 4px 6px rgba(0,0,0,0.05)',
                            color: '#94A3B8',
                            transition: 'all 0.2s'
                        }}
                    >
                        <X size={20} />
                    </button>
                </header>

                {isLead ? (
                    <div style={{ padding: '2.5rem' }}>
                        <div style={{ display: 'grid', gridTemplateColumns: '1.5fr 1fr', gap: '2.5rem' }}>
                            {/* Left Side: General Info and chatbot conversation notes */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                                <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: '24px', border: '1px solid #E2E8F0' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.2rem' }}>
                                        <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Building2 size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                        <h4 style={{ fontSize: '0.9rem', fontWeight: '900', color: '#1E293B', margin: 0 }}>DATOS DEL NEGOCIO</h4>
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.2rem' }}>
                                        <div>
                                            <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>Empresa / Establecimiento</span>
                                            <div style={{ fontSize: '1.1rem', fontWeight: '900', color: '#1E293B', marginTop: '0.2rem' }}>{editData?.company_name || 'Sin especificar'}</div>
                                        </div>
                                        <div>
                                            <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>Contacto Directo</span>
                                            <div style={{ fontSize: '1.1rem', fontWeight: '900', color: '#1E293B', marginTop: '0.2rem' }}>{editData?.contact_name || 'Sin especificar'}</div>
                                        </div>
                                        <div>
                                            <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>Tipo de Negocio</span>
                                            <div style={{ fontSize: '0.95rem', fontWeight: '700', color: '#334155', marginTop: '0.2rem' }}>{(editData as any)?.business_type || 'No especificado'}</div>
                                        </div>
                                        <div>
                                            <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>Tamaño de Negocio</span>
                                            <div style={{ fontSize: '0.95rem', fontWeight: '700', color: '#334155', marginTop: '0.2rem' }}>{(editData as any)?.business_size || 'No especificado'}</div>
                                        </div>
                                        <div>
                                            <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>NIT</span>
                                            <div style={{ fontSize: '0.95rem', fontWeight: '700', color: '#334155', marginTop: '0.2rem' }}>{editData?.nit || 'No registrado'}</div>
                                        </div>
                                    </div>
                                </section>

                                <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: '24px', border: '1px solid #E2E8F0' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.2rem' }}>
                                        <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Phone size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                        <h4 style={{ fontSize: '0.9rem', fontWeight: '900', color: '#1E293B', margin: 0 }}>INFORMACIÓN DE CONTACTO</h4>
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.2rem' }}>
                                        <div>
                                            <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>Teléfono</span>
                                            <div style={{ fontSize: '1rem', fontWeight: '700', color: '#1E293B', marginTop: '0.2rem', display: 'flex', alignItems: 'center', gap: '6px' }}><Phone size={15} style={{ color: '#059669' }} /> {editData?.phone || 'Sin número'}</div>
                                        </div>
                                        <div>
                                            <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>Email</span>
                                            <div style={{ fontSize: '1rem', fontWeight: '700', color: '#0891B2', marginTop: '0.2rem', display: 'flex', alignItems: 'center', gap: '6px' }}><Mail size={15} style={{ color: '#0891B2' }} /> {editData?.email || 'Sin correo'}</div>
                                        </div>
                                        <div style={{ gridColumn: 'span 2' }}>
                                            <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>Dirección Declarada</span>
                                            <div style={{ fontSize: '0.95rem', fontWeight: '700', color: '#1E293B', marginTop: '0.2rem', display: 'flex', alignItems: 'center', gap: '6px' }}><MapPin size={15} style={{ color: '#64748B' }} /> {(editData as any)?.address || 'No declarada'} - {(editData as any)?.municipality || ''}</div>
                                        </div>
                                    </div>
                                </section>

                                {(editData as any)?.notes && (
                                    <section style={{ backgroundColor: '#F8FAFC', padding: '1.5rem', borderRadius: '24px', border: '1px solid #E2E8F0' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1rem' }}>
                                            <MessageSquare size={18} strokeWidth={1.5} style={{ color: THEME.colors.primary }} />
                                            <h4 style={{ fontSize: '0.9rem', fontWeight: '900', color: '#475569', margin: 0 }}>HISTORIAL / CONVERSACIÓN DEL CHATBOT</h4>
                                        </div>
                                        <div style={{ 
                                            whiteSpace: 'pre-line', 
                                            fontSize: '0.85rem', 
                                            color: '#334155', 
                                            lineHeight: '1.6', 
                                            backgroundColor: 'white', 
                                            padding: '1.2rem', 
                                            borderRadius: '16px', 
                                            border: '1px solid #E2E8F0',
                                            maxHeight: '300px',
                                            overflowY: 'auto'
                                        }}>
                                            {(editData as any).notes}
                                        </div>
                                    </section>
                                )}
                            </div>

                            {/* Right Side: Map location & status log */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '2rem' }}>
                                <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: '24px', border: '1px solid #E2E8F0' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.2rem' }}>
                                        <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><MapPin size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                        <h4 style={{ fontSize: '0.9rem', fontWeight: '900', color: '#1E293B', margin: 0 }}>UBICACIÓN EN MAPA</h4>
                                    </div>
                                    {editData?.latitude && editData?.longitude ? (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                            <div style={{ height: '240px', width: '100%', borderRadius: '16px', overflow: 'hidden', border: '1px solid #E2E8F0', position: 'relative' }}>
                                                <div ref={mapRef} style={{ width: '100%', height: '100%' }}></div>
                                            </div>
                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                <span style={{ fontSize: '0.75rem', fontWeight: '700', color: '#059669' }}>Ubicación exacta detectada</span>
                                                <a 
                                                    href={`https://www.google.com/maps?q=${editData.latitude},${editData.longitude}`} 
                                                    target="_blank" 
                                                    rel="noopener noreferrer"
                                                    style={{ color: '#0891B2', textDecoration: 'none', fontSize: '0.8rem', fontWeight: '800' }}
                                                >
                                                    Abrir Google Maps ↗
                                                </a>
                                            </div>
                                        </div>
                                    ) : (
                                        <div style={{ padding: '2rem 1rem', textAlign: 'center', backgroundColor: '#FFFBEB', borderRadius: '16px', border: '1px solid #FEF3C7', color: '#B45309' }}>
                                            <div style={{ marginBottom: "0.5rem", display: "flex", justifyContent: "center" }}><AlertTriangle size={32} color="#D97706" /></div>
                                            <div style={{ fontSize: '0.85rem', fontWeight: '800' }}>Sin Coordenadas GPS</div>
                                            <div style={{ fontSize: '0.75rem', marginTop: '0.2rem' }}>El prospecto no proporcionó o no se pudo georeferenciar la ubicación automáticamente.</div>
                                        </div>
                                    )}
                                </section>

                                <section style={{ backgroundColor: '#F8FAFC', padding: '1.5rem', borderRadius: '24px', border: '1px solid #E2E8F0' }}>
                                    <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#64748B', marginBottom: '0.8rem', textTransform: 'uppercase' }}>Estado del Lead</div>
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr', gap: '0.8rem' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.6rem' }}>
                                            <span style={{ fontSize: '0.78rem', color: '#64748B', fontWeight: '600' }}>Fecha Registro:</span>
                                            <span style={{ fontSize: '0.78rem', color: '#1E293B', fontWeight: '800' }}>{editData?.created_at ? formatBogotaDate(editData.created_at) : 'Desconocida'}</span>
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.6rem' }}>
                                            <span style={{ fontSize: '0.78rem', color: '#64748B', fontWeight: '600' }}>Número de Contactos:</span>
                                            <span style={{ fontSize: '0.78rem', color: '#1E293B', fontWeight: '800' }}>{(editData as any)?.contact_count || 0} veces</span>
                                        </div>
                                        { (editData as any)?.last_contact_date && (
                                            <div style={{ display: 'flex', justifyContent: 'space-between', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.6rem' }}>
                                                <span style={{ fontSize: '0.78rem', color: '#64748B', fontWeight: '600' }}>Último Contacto:</span>
                                                <span style={{ fontSize: '0.78rem', color: '#1E293B', fontWeight: '800' }}>{formatBogotaDate((editData as any).last_contact_date)}</span>
                                            </div>
                                        )}
                                        { (editData as any)?.next_contact_date && (
                                            <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                                <span style={{ fontSize: '0.78rem', color: '#64748B', fontWeight: '600' }}>Siguiente Tarea:</span>
                                                <span style={{ fontSize: '0.78rem', color: '#D97706', fontWeight: '800' }}>{formatBogotaDate((editData as any).next_contact_date)}</span>
                                            </div>
                                        )}
                                    </div>
                                </section>
                            </div>
                        </div>
                    </div>
                ) : (
                <form onSubmit={handleSubmit} style={{ padding: '1.5rem 2.5rem' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '2.5rem' }}>
                        
                        {/* BANNER NAVEGACIÓN DESDE SUCURSAL HACIA CASA MATRIZ + EXCEPCIÓN DE CONVENIO */}
                        {formData.parent_id && (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem', backgroundColor: '#EFF6FF', border: '1px solid #BFDBFE', padding: '1rem 1.25rem', borderRadius: '16px', boxShadow: THEME.shadow.sm }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.82rem', fontWeight: '800', color: '#1E40AF' }}>
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Building2 size={15} style={{ color: '#1D4ED8' }} /> Sucursal vinculada a Casa Matriz</span>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        {!isReadOnly && isEdit && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setTransferModalMode('from_branch');
                                                    setIsTransferModalOpen(true);
                                                }}
                                                style={{
                                                    padding: '0.4rem 0.9rem',
                                                    backgroundColor: '#FEF3C7',
                                                    color: '#92400E',
                                                    border: '1px solid #FCD34D',
                                                    borderRadius: '8px',
                                                    fontSize: '0.75rem',
                                                    fontWeight: '800',
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '6px',
                                                    boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                                                    transition: 'all 0.2s'
                                                }}
                                                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#FDE68A'}
                                                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#FEF3C7'}
                                                title="Traspasar esta sede física a una nueva Casa Matriz (crea un nuevo ID fiscal y archiva esta ficha histórica)"
                                            >
                                                <ArrowRightLeft size={14} /> Traspasar a Nueva Matriz
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={async () => {
                                                const { data } = await supabase.from('profiles').select('*').eq('id', formData.parent_id).single();
                                                if (data && onSwitchClient) onSwitchClient(data as Profile);
                                            }}
                                            style={{
                                                padding: '0.4rem 0.9rem',
                                                backgroundColor: '#1D4ED8',
                                                color: 'white',
                                                border: 'none',
                                                borderRadius: '8px',
                                                fontSize: '0.75rem',
                                                fontWeight: '800',
                                                cursor: 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                boxShadow: '0 2px 4px rgba(29,78,216,0.25)',
                                                transition: 'all 0.2s'
                                            }}
                                        >
                                            <ArrowLeft size={14} /> Volver a Casa Matriz
                                        </button>
                                    </div>
                                </div>

                                {/* Override Toggle para la Sucursal */}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '0.5rem', borderTop: '1px solid #DBEAFE' }}>
                                    <div style={{ fontSize: '0.78rem', color: '#1E3A8A', fontWeight: '600' }}>
                                        Regla Compras Fuera de Convenio: <strong style={{ color: formData.override_parent_off_agreement ? '#D97706' : '#1D4ED8' }}>
                                            {formData.override_parent_off_agreement ? 'Excepción Autorizada para esta Sucursal' : 'Heredado de Casa Matriz'}
                                        </strong>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                        <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.75rem', fontWeight: '800', color: '#1E40AF', cursor: 'pointer' }}>
                                            <input 
                                                type="checkbox"
                                                checked={formData.override_parent_off_agreement}
                                                onChange={(e) => setFormData({
                                                    ...formData, 
                                                    override_parent_off_agreement: e.target.checked
                                                })}
                                                disabled={isReadOnly}
                                                style={{ accentColor: '#D97706', cursor: 'pointer' }}
                                            />
                                            Autorizar Excepción para esta Sucursal
                                        </label>
                                        {formData.override_parent_off_agreement && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (isReadOnly) return;
                                                    setFormData({
                                                        ...formData, 
                                                        allow_off_agreement_purchases: !formData.allow_off_agreement_purchases
                                                    });
                                                }}
                                                style={{
                                                    padding: '4px 10px',
                                                    borderRadius: '6px',
                                                    border: `1.5px solid ${formData.allow_off_agreement_purchases !== false ? '#10B981' : '#EF4444'}`,
                                                    backgroundColor: formData.allow_off_agreement_purchases !== false ? '#ECFDF5' : '#FEF2F2',
                                                    color: formData.allow_off_agreement_purchases !== false ? '#065F46' : '#991B1B',
                                                    fontSize: '0.72rem',
                                                    fontWeight: '800',
                                                    cursor: isReadOnly ? 'default' : 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '5px'
                                                }}
                                            >
                                                {formData.allow_off_agreement_purchases !== false ? (
                                                    <>
                                                        <Unlock size={12} style={{ color: '#059669' }} />
                                                        <span>Permitido Fuera de Convenio</span>
                                                    </>
                                                ) : (
                                                    <>
                                                        <Lock size={12} style={{ color: '#DC2626' }} />
                                                        <span>Bloqueado (Solo Convenio)</span>
                                                    </>
                                                )}
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>
                        )}

                        {/* BLOQUE: CONFIGURACIÓN DE DOCUMENTO MAESTRA (SOLO CASA MATRIZ) */}
                        {isB2B && formData.is_corporate_parent && (
                            <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: THEME.radius.xl, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm }}>
                                {formData.is_corporate_parent && (
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.2rem', paddingBottom: '0.8rem', borderBottom: `1px solid ${THEME.colors.border}` }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <Settings size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} />
                                            <h4 style={{ fontSize: '0.82rem', fontWeight: '800', color: THEME.colors.textMain, margin: 0, textTransform: 'uppercase' }}>
                                                CONFIGURACIÓN DE DOCUMENTO MAESTRA (CASA MATRIZ)
                                            </h4>
                                        </div>
                                        {branches.length > 0 && (
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.75rem', fontWeight: '700', color: '#1D4ED8', backgroundColor: '#EFF6FF', padding: '4px 10px', borderRadius: '8px', border: '1px solid #BFDBFE', cursor: 'pointer' }}>
                                                    <input 
                                                        type="checkbox" 
                                                        checked={applyConfigToBranches} 
                                                        onChange={(e) => setApplyConfigToBranches(e.target.checked)} 
                                                        disabled={isReadOnly}
                                                        style={{ accentColor: '#1D4ED8', cursor: 'pointer' }}
                                                    />
                                                    Heredar automáticamente a sucursales ({branches.length})
                                                </label>
                                                {!isReadOnly && editData?.id && (
                                                    <button
                                                        type="button"
                                                        onClick={handleSyncBranchesConfig}
                                                        disabled={syncingBranches}
                                                        title="Replicar esta configuración de documento a todas las sucursales inmediatamente"
                                                        style={{
                                                            padding: '4px 10px',
                                                            borderRadius: '8px',
                                                            backgroundColor: '#1D4ED8',
                                                            color: 'white',
                                                            border: 'none',
                                                            fontSize: '0.72rem',
                                                            fontWeight: '800',
                                                            cursor: syncingBranches ? 'wait' : 'pointer',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '5px'
                                                        }}
                                                    >
                                                        {syncingBranches ? <Loader2 size={12} className="animate-spin" /> : <RefreshCw size={12} />}
                                                        Replicar a Sucursales
                                                    </button>
                                                )}
                                            </div>
                                        )}
                                    </div>
                                )}

                                <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                                    {/* Row 1: Operations Toggles */}
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1rem' }}>
                                        {/* Canastillas */}
                                        <div 
                                            onClick={() => {
                                                if (isReadOnly) return;
                                                setFormData({...formData, needs_crates: !formData.needs_crates});
                                            }}
                                            style={{ 
                                                padding: '0.65rem 1rem', borderRadius: THEME.radius.md, border: `1.5px solid ${formData.needs_crates ? THEME.colors.primary : THEME.colors.border}`, 
                                                backgroundColor: formData.needs_crates ? THEME.colors.primaryLight : 'white', cursor: isReadOnly ? 'default' : 'pointer', display: 'flex', alignItems: 'center', gap: '8px', transition: 'all 0.2s',
                                                boxShadow: formData.needs_crates ? '0 2px 6px rgba(13, 122, 87, 0.1)' : 'none',
                                                opacity: isReadOnly ? 0.9 : 1
                                            }}
                                        >
                                            <div style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: formData.needs_crates ? THEME.colors.primary : '#CBD5E1' }}></div>
                                            <span style={{ fontSize: '0.75rem', fontWeight: '800', color: formData.needs_crates ? THEME.colors.textMain : THEME.colors.textSecondary, fontFamily: THEME.typography.fontFamilySecondary }}>
                                                REQUIERE CANASTILLAS DE LOGÍSTICA
                                            </span>
                                        </div>

                                        {/* Permite Compras Fuera de Convenio */}
                                        <div 
                                            onClick={() => {
                                                if (isReadOnly) return;
                                                setFormData({...formData, allow_off_agreement_purchases: !formData.allow_off_agreement_purchases});
                                            }}
                                            style={{ 
                                                padding: '0.65rem 1rem', 
                                                borderRadius: THEME.radius.md, 
                                                border: `1.5px solid ${formData.allow_off_agreement_purchases !== false ? '#10B981' : '#EF4444'}`, 
                                                backgroundColor: formData.allow_off_agreement_purchases !== false ? '#ECFDF5' : '#FEF2F2', 
                                                cursor: isReadOnly ? 'default' : 'pointer', 
                                                display: 'flex', 
                                                alignItems: 'center', 
                                                justifyContent: 'space-between',
                                                gap: '8px', 
                                                transition: 'all 0.2s ease',
                                                boxShadow: formData.allow_off_agreement_purchases !== false ? '0 2px 8px rgba(16, 185, 129, 0.12)' : '0 2px 8px rgba(239, 68, 68, 0.12)',
                                                opacity: isReadOnly ? 0.9 : 1
                                            }}
                                            title="Haz clic para alternar: Permite o restringe que la casa matriz y sus sucursales compren productos fuera de su convenio comercial"
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                {formData.allow_off_agreement_purchases !== false ? (
                                                     <Unlock size={16} style={{ color: '#059669', flexShrink: 0 }} />
                                                ) : (
                                                    <Lock size={16} style={{ color: '#DC2626', flexShrink: 0 }} />
                                                )}
                                                <span style={{ 
                                                    fontSize: '0.75rem', 
                                                    fontWeight: '800', 
                                                    color: formData.allow_off_agreement_purchases !== false ? '#065F46' : '#991B1B', 
                                                    fontFamily: THEME.typography.fontFamilySecondary 
                                                }}>
                                                    {formData.allow_off_agreement_purchases !== false 
                                                        ? 'PERMITE COMPRAS FUERA DE CONVENIO' 
                                                        : 'NO PERMITE COMPRAS FUERA DE CONVENIO'}
                                                </span>
                                            </div>
                                            <span style={{
                                                fontSize: '0.65rem',
                                                fontWeight: '800',
                                                padding: '2px 8px',
                                                borderRadius: '9999px',
                                                backgroundColor: formData.allow_off_agreement_purchases !== false ? '#D1FAE5' : '#FEE2E2',
                                                color: formData.allow_off_agreement_purchases !== false ? '#047857' : '#B91C1C',
                                                border: `1px solid ${formData.allow_off_agreement_purchases !== false ? '#A7F3D0' : '#FECACA'}`,
                                                textTransform: 'uppercase',
                                                letterSpacing: '0.04em'
                                            }}>
                                                {formData.allow_off_agreement_purchases !== false ? 'Abierto' : 'Solo Convenio'}
                                            </span>
                                        </div>

                                        {/* Unidad de Facturación: Kilos (Kg) vs Libras (Lb) - Escenario 254 */}
                                        <div 
                                            onClick={() => {
                                                if (isReadOnly) return;
                                                const currentUnit = formData.logistics_data?.billing_weight_unit || 'kg';
                                                const nextUnit = currentUnit === 'lb' ? 'kg' : 'lb';
                                                setFormData({
                                                    ...formData,
                                                    logistics_data: {
                                                        ...(formData.logistics_data || {}),
                                                        billing_weight_unit: nextUnit
                                                    }
                                                });
                                            }}
                                            style={{ 
                                                padding: '0.65rem 1rem', 
                                                borderRadius: THEME.radius.md, 
                                                border: `1.5px solid ${formData.logistics_data?.billing_weight_unit === 'lb' ? '#8B5CF6' : THEME.colors.border}`, 
                                                backgroundColor: formData.logistics_data?.billing_weight_unit === 'lb' ? '#F5F3FF' : 'white', 
                                                cursor: isReadOnly ? 'default' : 'pointer', 
                                                display: 'flex', 
                                                alignItems: 'center', 
                                                justifyContent: 'space-between',
                                                gap: '8px', 
                                                transition: 'all 0.2s ease',
                                                boxShadow: formData.logistics_data?.billing_weight_unit === 'lb' ? '0 2px 8px rgba(139, 92, 246, 0.15)' : 'none',
                                                opacity: isReadOnly ? 0.9 : 1
                                            }}
                                            title="Haz clic para alternar: Unidad de facturación por defecto Kilos (KG) o Libras (LB) para este cliente y sus sucursales"
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                <Scale size={16} style={{ color: formData.logistics_data?.billing_weight_unit === 'lb' ? '#7C3AED' : '#64748B', flexShrink: 0 }} />
                                                <span style={{ 
                                                    fontSize: '0.75rem', 
                                                    fontWeight: '800', 
                                                    color: formData.logistics_data?.billing_weight_unit === 'lb' ? '#5B21B6' : THEME.colors.textMain, 
                                                    fontFamily: THEME.typography.fontFamilySecondary 
                                                }}>
                                                    UNIDAD FACTURACIÓN
                                                </span>
                                            </div>
                                            <span style={{
                                                fontSize: '0.65rem',
                                                fontWeight: '800',
                                                padding: '2px 8px',
                                                borderRadius: '9999px',
                                                backgroundColor: formData.logistics_data?.billing_weight_unit === 'lb' ? '#DDD6FE' : '#F1F5F9',
                                                color: formData.logistics_data?.billing_weight_unit === 'lb' ? '#5B21B6' : '#475569',
                                                border: `1px solid ${formData.logistics_data?.billing_weight_unit === 'lb' ? '#C4B5FD' : '#CBD5E1'}`,
                                                textTransform: 'uppercase',
                                                letterSpacing: '0.04em'
                                            }}>
                                                {formData.logistics_data?.billing_weight_unit === 'lb' ? 'LIBRAS (LB)' : 'KILOS (KG)'}
                                            </span>
                                        </div>
                                    </div>

                                    {/* Row 2: 5 Base Document Selector Cards */}
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem' }}>
                                        <label style={{ fontSize: '0.65rem', fontWeight: '800', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.03rem', fontFamily: THEME.typography.fontFamilySecondary }}>
                                            CONFIGURACIÓN DE DOCUMENTO BASE PARA SUCURSALES (5 OPCIONES)
                                        </label>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '0.5rem' }}>
                                            {[
                                                { id: 'batch_remission', label: 'Facturación por Lotes', icon: Layers, doc: 'batch_remission', withPrices: true, print: true },
                                                { id: 'invoice_printed', label: 'Factura Impresa', icon: Printer, doc: 'invoice', withPrices: true, print: true },
                                                { id: 'remission_prices', label: 'Remisión con Precios', icon: FileText, doc: 'remission', withPrices: true, print: true },
                                                { id: 'remission_no_prices', label: 'Remisión sin Precios', icon: FileText, doc: 'remission', withPrices: false, print: true },
                                                { id: 'remission_gift', label: 'Remisión Obsequio', icon: Gift, doc: 'gift_remission', withPrices: false, print: true }
                                            ].map((opt) => {
                                                const isActive = opt.doc === 'gift_remission'
                                                    ? formData.document_type === 'gift_remission'
                                                    : opt.doc === 'batch_remission'
                                                        ? formData.document_type === 'batch_remission'
                                                        : (formData.document_type === opt.doc && (opt.doc === 'invoice' ? formData.print_invoice === opt.print : (formData.document_type !== 'gift_remission' && formData.remission_with_prices === opt.withPrices)));
                                                const IconComponent = opt.icon;
                                                
                                                return (
                                                    <div 
                                                        key={opt.id}
                                                        onClick={() => {
                                                            if (isReadOnly) return;
                                                            if (opt.doc === 'gift_remission') {
                                                                setFormData({
                                                                    ...formData,
                                                                    document_type: 'gift_remission',
                                                                    remission_with_prices: false,
                                                                    print_invoice: true
                                                                });
                                                            } else if (opt.doc === 'batch_remission') {
                                                                setFormData({
                                                                    ...formData,
                                                                    document_type: 'batch_remission',
                                                                    remission_with_prices: true,
                                                                    print_invoice: true,
                                                                    logistics_data: {
                                                                        ...(formData.logistics_data || {}),
                                                                        is_batch_accumulated: true
                                                                    }
                                                                });
                                                            } else {
                                                                setFormData({
                                                                    ...formData,
                                                                    document_type: opt.doc,
                                                                    remission_with_prices: opt.withPrices,
                                                                    print_invoice: opt.print
                                                                });
                                                            }
                                                        }}
                                                        style={{
                                                            padding: '0.65rem 0.4rem',
                                                            borderRadius: THEME.radius.md,
                                                            border: `1.5px solid ${isActive ? THEME.colors.primary : THEME.colors.border}`,
                                                            backgroundColor: isActive ? THEME.colors.primaryLight : 'white',
                                                            cursor: isReadOnly ? 'default' : 'pointer',
                                                            display: 'flex',
                                                            flexDirection: 'column',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            gap: '5px',
                                                            textAlign: 'center',
                                                            transition: 'all 0.2s',
                                                            boxShadow: isActive ? '0 2px 6px rgba(13, 122, 87, 0.1)' : 'none',
                                                            opacity: isReadOnly ? 0.8 : 1,
                                                            minHeight: '68px'
                                                        }}
                                                    >
                                                        <IconComponent size={18} strokeWidth={1.5} style={{ color: isActive ? THEME.colors.primary : THEME.colors.textSecondary }} />
                                                        <span style={{ fontSize: '0.72rem', fontWeight: isActive ? '800' : '600', color: isActive ? '#065F46' : THEME.colors.textMain, lineHeight: '1.1' }}>
                                                            {opt.label}
                                                        </span>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                </div>

                                {/* ATENCIÓN ESPECIAL LOGÍSTICA & SENSIBILIDAD OPERATIVA (CALIDAD & WMS) */}
                                <div style={{ marginTop: '1.5rem', backgroundColor: '#F8FAFC', border: '1.5px solid #E2E8F0', borderRadius: '16px', padding: '1.2rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1rem', flexWrap: 'wrap', gap: '8px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: '#FEF2F2', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                <ShieldAlert size={18} strokeWidth={2.2} style={{ color: '#EF4444' }} />
                                            </div>
                                            <div>
                                                <h4 style={{ margin: 0, fontSize: '0.88rem', fontWeight: '900', color: '#0F172A' }}>
                                                    ATENCIÓN ESPECIAL LOGÍSTICA (CALIDAD & WMS)
                                                </h4>
                                                <p style={{ margin: 0, fontSize: '0.72rem', color: '#64748B' }}>
                                                    Directivas operativas de empaque, peso y canastillas limpias visibles para bodega
                                                </p>
                                            </div>
                                        </div>
                                        {/* Active Badge Preview */}
                                        {(() => {
                                            const previewState = evaluateSpecialClientAttention({
                                                profile: { ...formData, logistics_data: formData.logistics_data },
                                                profileId: editData?.id
                                            });
                                            return previewState?.active ? <SpecialClientBadge state={previewState} /> : null;
                                        })()}
                                    </div>

                                    {/* Modo de Atención: Píldoras */}
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(130px, 1fr))', gap: '6px', marginBottom: '1rem' }}>
                                        {[
                                            { id: 'auto', label: 'Automático', icon: Cpu, desc: 'Por pedidos y PQRs' },
                                            { id: 'new_client', label: 'Cliente Nuevo', icon: Sparkles, desc: 'Primeras 3 entregas' },
                                            { id: 'recurring_pqr', label: 'Crítico PQR', icon: ShieldAlert, desc: 'Alerta máxima calidad' },
                                            { id: 'low_consumption', label: 'Bajo Consumo', icon: TrendingUp, desc: 'Seguimiento retención' },
                                            { id: 'custom', label: 'Manual / Especial', icon: Sliders, desc: 'Instrucción a medida' },
                                            { id: 'disabled', label: 'Desactivado', icon: Ban, desc: 'Estándar ordinario' }
                                        ].map(opt => {
                                            const currentAtt = formData.logistics_data?.special_attention;
                                            const currentMode = currentAtt?.mode || (currentAtt?.active === false ? 'disabled' : (currentAtt?.active ? (currentAtt.reason || 'custom') : 'auto'));
                                            const isSelected = currentMode === opt.id || (opt.id === 'recurring_pqr' && currentAtt?.reason === 'recurring_pqr' && currentAtt?.mode === 'manual') || (opt.id === 'new_client' && currentAtt?.reason === 'new_client' && currentAtt?.mode === 'manual') || (opt.id === 'low_consumption' && currentAtt?.reason === 'low_consumption' && currentAtt?.mode === 'manual');

                                            return (
                                                <button
                                                    key={opt.id}
                                                    type="button"
                                                    onClick={() => {
                                                        let newAtt: any = null;
                                                        if (opt.id === 'disabled') {
                                                            newAtt = { active: false, mode: 'disabled' };
                                                        } else if (opt.id === 'auto') {
                                                            newAtt = null;
                                                        } else {
                                                            newAtt = {
                                                                active: true,
                                                                mode: 'manual',
                                                                reason: opt.id === 'custom' ? 'custom' : opt.id,
                                                                directives: {
                                                                    selection: true,
                                                                    weight: true,
                                                                    specs: true,
                                                                    crates: true
                                                                },
                                                                custom_notes: currentAtt?.custom_notes || ''
                                                            };
                                                        }
                                                        setFormData({
                                                            ...formData,
                                                            logistics_data: {
                                                                ...(formData.logistics_data || {}),
                                                                special_attention: newAtt
                                                            }
                                                        });
                                                    }}
                                                    style={{
                                                        padding: '8px 6px',
                                                        borderRadius: '8px',
                                                        border: `1.5px solid ${isSelected ? '#EF4444' : '#E2E8F0'}`,
                                                        backgroundColor: isSelected ? '#FEF2F2' : '#FFFFFF',
                                                        cursor: 'pointer',
                                                        textAlign: 'center',
                                                        display: 'flex',
                                                        flexDirection: 'column',
                                                        alignItems: 'center',
                                                        gap: '2px',
                                                        transition: 'all 0.15s ease'
                                                    }}
                                                >
                                                    <span style={{ fontSize: '0.74rem', fontWeight: isSelected ? '900' : '700', color: isSelected ? '#991B1B' : '#334155', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                        {(() => { const OptIcon = (opt as any).icon; return OptIcon ? <OptIcon size={12} strokeWidth={2.2} /> : null; })()}
                                                        <span>{opt.label}</span>
                                                    </span>
                                                    <span style={{ fontSize: '0.62rem', color: isSelected ? '#B91C1C' : '#94A3B8' }}>
                                                        {opt.desc}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </div>

                                    {/* Si está en modo manual o personalizado, mostrar las 4 directivas y notas */}
                                    {formData.logistics_data?.special_attention?.mode === 'manual' && (
                                        <div style={{ backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #CBD5E1', padding: '10px 14px', marginTop: '10px' }}>
                                            <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#475569', display: 'block', marginBottom: '6px', textTransform: 'uppercase' }}>
                                                Directivas Obligatorias para Alistamiento y Bodega:
                                            </span>
                                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '8px', marginBottom: '8px' }}>
                                                {[
                                                    { key: 'crates', label: 'Canastillas Limpias / Higienizadas' },
                                                    { key: 'selection', label: 'Selección 1A (Sin Magulladuras)' },
                                                    { key: 'weight', label: 'Peso Exacto en Báscula' },
                                                    { key: 'specs', label: 'Calibre y Madurez Exacta' }
                                                ].map(dir => {
                                                    const currentDirs = formData.logistics_data?.special_attention?.directives || { selection: true, weight: true, specs: true, crates: true };
                                                    const isChecked = currentDirs[dir.key] !== false;

                                                    return (
                                                        <label key={dir.key} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.72rem', fontWeight: '700', color: '#1E293B', cursor: 'pointer' }}>
                                                            <input
                                                                type="checkbox"
                                                                checked={isChecked}
                                                                onChange={(e) => {
                                                                    setFormData({
                                                                        ...formData,
                                                                        logistics_data: {
                                                                            ...(formData.logistics_data || {}),
                                                                            special_attention: {
                                                                                ...(formData.logistics_data?.special_attention || {}),
                                                                                directives: {
                                                                                    ...currentDirs,
                                                                                    [dir.key]: e.target.checked
                                                                                }
                                                                            }
                                                                        }
                                                                    });
                                                                }}
                                                            />
                                                            <span>{dir.label}</span>
                                                        </label>
                                                    );
                                                })}
                                            </div>
                                            <div>
                                                <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#475569', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>
                                                    Nota Operativa para el Bodeguero / Alistador:
                                                </span>
                                                <input
                                                    type="text"
                                                    value={formData.logistics_data?.special_attention?.custom_notes || ''}
                                                    onChange={(e) => {
                                                        setFormData({
                                                            ...formData,
                                                            logistics_data: {
                                                                ...(formData.logistics_data || {}),
                                                                special_attention: {
                                                                    ...(formData.logistics_data?.special_attention || {}),
                                                                    custom_notes: e.target.value
                                                                }
                                                            }
                                                        });
                                                    }}
                                                    placeholder="Ej: Lavar canastillas con desinfectante y verificar piñas medianas..."
                                                    style={{
                                                        width: '100%',
                                                        padding: '6px 10px',
                                                        borderRadius: '6px',
                                                        border: '1px solid #CBD5E1',
                                                        fontSize: '0.75rem',
                                                        color: '#0F172A'
                                                    }}
                                                />
                                            </div>
                                        </div>
                                    )}
                                </div>

                                {/* BOTÓN DE EXCEPCIONES LOGÍSTICAS (SOLO SUCURSAL) */}
                                {!formData.is_corporate_parent && (
                                    <div style={{ marginTop: '1.2rem', paddingTop: '1.2rem', borderTop: `1px dashed ${THEME.colors.border}` }}>
                                        <button 
                                            type="button"
                                            onClick={() => setIsExceptionsModalOpen(true)}
                                            style={{ 
                                                width: '100%',
                                                backgroundColor: 'white', 
                                                color: THEME.colors.textMain, 
                                                border: `1px solid ${THEME.colors.border}`, 
                                                padding: '0.8rem 1.2rem', 
                                                borderRadius: THEME.radius.md, 
                                                fontSize: '0.75rem', 
                                                fontWeight: '600', 
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                gap: '8px',
                                                fontFamily: THEME.typography.fontFamilySecondary,
                                                transition: 'all 0.2s'
                                            }}
                                            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = THEME.colors.primaryLight; e.currentTarget.style.borderColor = THEME.colors.primary; }}
                                            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'white'; e.currentTarget.style.borderColor = THEME.colors.border; }}
                                        >
                                            <Sliders size={14} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /> CONFIGURAR EXCEPCIONES Y NOTAS (PICKING)
                                            {exceptionCount > 0 && (
                                                <span style={{ backgroundColor: THEME.colors.primary, color: 'white', padding: '2px 8px', borderRadius: '20px', fontSize: '0.7rem', marginLeft: '4px', fontWeight: '600' }}>
                                                    {exceptionCount}
                                                </span>
                                            )}
                                        </button>
                                    </div>
                                )}
                            </section>
                        )}
                        {/* BLOQUE: IDENTIFICACIÓN (DINÁMICO) */}
                        <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: '24px', border: '1px solid #E2E8F0' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.2rem', flexWrap: 'wrap', gap: '0.75rem' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                    <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><UserCheck size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                    <h4 style={{ fontSize: '0.9rem', fontWeight: '900', color: '#1E293B', margin: 0 }}>
                                        {isB2C ? 'IDENTIFICACIÓN Y DATOS BÁSICOS' : 'IDENTIFICACIÓN Y ESTRUCTURA CORPORATIVA'}
                                    </h4>
                                </div>

                                {/* SELECTOR SEGMENTADO DE ESTRUCTURA B2B (SOLO B2B) */}
                                {!isB2C && !isLead && (
                                    <div style={{ display: 'inline-flex', backgroundColor: '#F1F5F9', padding: '3px', borderRadius: '12px', border: '1px solid #E2E8F0', gap: '3px' }}>
                                        <button
                                            type="button"
                                            disabled={isReadOnly || (isEdit && branches.length > 0 && b2bStructureType === 'matriz')}
                                            title={isEdit && branches.length > 0 && b2bStructureType === 'matriz' ? 'Esta Casa Matriz tiene sucursales vinculadas activas' : 'Entidad jurídica central que agrupa sedes y factura'}
                                            onClick={() => {
                                                setB2bStructureType('matriz');
                                                setFormData(prev => ({ 
                                                    ...prev, 
                                                    is_corporate_parent: true, 
                                                    parent_id: '', 
                                                    branch_id: '',
                                                    razon_social: prev.razon_social || prev.company_name,
                                                    company_name: prev.company_name || prev.razon_social 
                                                }));
                                            }}
                                            style={{
                                                padding: '0.4rem 0.85rem',
                                                borderRadius: '9px',
                                                border: 'none',
                                                fontSize: '0.75rem',
                                                fontWeight: '800',
                                                cursor: (isReadOnly || (isEdit && branches.length > 0 && b2bStructureType === 'matriz')) ? 'default' : 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                backgroundColor: b2bStructureType === 'matriz' ? '#1E3A8A' : 'transparent',
                                                color: b2bStructureType === 'matriz' ? 'white' : '#64748B',
                                                boxShadow: b2bStructureType === 'matriz' ? '0 2px 4px rgba(30, 58, 138, 0.25)' : 'none',
                                                transition: 'all 0.15s ease'
                                            }}
                                        >
                                            <Crown size={14} /> Casa Matriz
                                        </button>
                                        <button
                                            type="button"
                                            disabled={isReadOnly || (isEdit && branches.length > 0)}
                                            title={isEdit && branches.length > 0 ? 'No se puede cambiar una matriz con sucursales a sucursal' : 'Punto de entrega o sede física subordinada a una matriz'}
                                            onClick={async () => {
                                                setB2bStructureType('sucursal');
                                                setFormData(prev => ({ ...prev, is_corporate_parent: false }));
                                                if (!isEdit && !formData.branch_id) {
                                                    const nextId = await fetchNextBranchId();
                                                    if (nextId) {
                                                        setFormData(prev => ({ ...prev, branch_id: nextId }));
                                                    }
                                                }
                                            }}
                                            style={{
                                                padding: '0.4rem 0.85rem',
                                                borderRadius: '9px',
                                                border: 'none',
                                                fontSize: '0.75rem',
                                                fontWeight: '800',
                                                cursor: (isReadOnly || (isEdit && branches.length > 0)) ? 'default' : 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                backgroundColor: b2bStructureType === 'sucursal' ? '#EA580C' : 'transparent',
                                                color: b2bStructureType === 'sucursal' ? 'white' : '#64748B',
                                                boxShadow: b2bStructureType === 'sucursal' ? '0 2px 4px rgba(234, 88, 12, 0.25)' : 'none',
                                                transition: 'all 0.15s ease'
                                            }}
                                        >
                                            <Building2 size={14} /> Sucursal de Matriz
                                        </button>
                                        <button
                                            type="button"
                                            disabled={isReadOnly || (isEdit && branches.length > 0)}
                                            title={isEdit && branches.length > 0 ? 'No se puede cambiar una matriz con sucursales a cuenta individual' : 'Negocio independiente autónomo sin estructura multi-sede'}
                                            onClick={() => {
                                                setB2bStructureType('individual');
                                                setFormData(prev => ({ 
                                                    ...prev, 
                                                    is_corporate_parent: false, 
                                                    parent_id: '', 
                                                    branch_id: '',
                                                    razon_social: prev.razon_social || prev.company_name,
                                                    company_name: prev.company_name || prev.razon_social 
                                                }));
                                            }}
                                            style={{
                                                padding: '0.4rem 0.85rem',
                                                borderRadius: '9px',
                                                border: 'none',
                                                fontSize: '0.75rem',
                                                fontWeight: '800',
                                                cursor: (isReadOnly || (isEdit && branches.length > 0)) ? 'default' : 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                backgroundColor: b2bStructureType === 'individual' ? '#0D7A57' : 'transparent',
                                                color: b2bStructureType === 'individual' ? 'white' : '#64748B',
                                                boxShadow: b2bStructureType === 'individual' ? '0 2px 4px rgba(13, 122, 87, 0.25)' : 'none',
                                                transition: 'all 0.15s ease'
                                            }}
                                        >
                                            <User size={14} /> Cuenta Individual
                                        </button>
                                    </div>
                                )}
                            </div>

                            {isB2C ? (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '1.2rem' }}>
                                    <FormField label="Nombre Completo" value={formData.company_name} onChange={(v) => setFormData({...formData, company_name: v, razon_social: v, contact_name: v})} required readOnly={isReadOnly} />
                                    <FormField label="Cédula / Identificación" value={formData.nit} onChange={(v) => setFormData({...formData, nit: v})} required readOnly={isEdit || isReadOnly} />
                                    <FormField label="WhatsApp / Celular" value={formData.phone} onChange={(v) => setFormData({...formData, phone: v})} required readOnly={isReadOnly} />
                                    <FormField label="Email Principal" value={formData.email} onChange={(v) => setFormData({...formData, email: v, contact_email: v})} required readOnly={isReadOnly} />
                                </div>
                            ) : b2bStructureType === 'matriz' ? (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.2rem' }}>
                                    <FormField label="Razón Social Legal (Casa Matriz)" value={formData.razon_social} onChange={(v) => setFormData({...formData, razon_social: v, company_name: v})} required readOnly={isEdit || isReadOnly} placeholder="Ej: ALIMENTOS Y BEBIDAS S.A.S." />
                                    <FormField label="NIT" value={formData.nit} onChange={(v) => setFormData({...formData, nit: v})} required readOnly={isEdit || isReadOnly} placeholder="Ej: 900123456-1" />
                                    <FormField label="Email Principal (Facturación)" value={formData.email} onChange={(v) => setFormData({...formData, email: v})} required readOnly={isReadOnly} placeholder="facturacion@empresa.com" />
                                </div>
                            ) : b2bStructureType === 'sucursal' ? (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.2rem' }}>
                                    <div ref={parentDropdownRef} style={{ position: 'relative' }}>
                                        <label style={{ fontSize: '0.65rem', fontWeight: '900', color: '#64748B', marginBottom: '0.4rem', display: 'block', textTransform: 'uppercase' }}>VINCULAR A CASA MATRIZ *</label>
                                        <div style={{ position: 'relative' }}>
                                            {formData.parent_id ? (
                                                (() => {
                                                    const parent = potentialParents.find(p => p.id === formData.parent_id);
                                                    return (
                                                        <div style={{
                                                            height: '34px',
                                                            padding: '0 0.5rem 0 0.75rem',
                                                            borderRadius: '8px',
                                                            border: '1px solid #BFDBFE',
                                                            backgroundColor: '#EFF6FF',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'space-between',
                                                            gap: '6px'
                                                        }}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden', whiteSpace: 'nowrap' }}>
                                                                <Crown size={14} color="#D97706" />
                                                                <span style={{ fontWeight: '800', fontSize: '0.8rem', color: '#1E40AF', overflow: 'hidden', textOverflow: 'ellipsis' }} title={parent?.company_name || 'Casa Matriz'}>
                                                                    {parent?.company_name || 'Casa Matriz Seleccionada'}
                                                                </span>
                                                                {parent?.nit && (
                                                                    <span style={{ fontSize: '0.68rem', color: '#3B82F6', fontWeight: '600', flexShrink: 0 }}>
                                                                        • NIT: {parent.nit}
                                                                    </span>
                                                                )}
                                                            </div>
                                                            {!isReadOnly && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        handleParentSelection('');
                                                                        setParentSearch('');
                                                                        setIsParentDropdownOpen(true);
                                                                        setTimeout(() => parentInputRef.current?.focus(), 50);
                                                                    }}
                                                                    style={{
                                                                        border: 'none',
                                                                        background: '#DBEAFE',
                                                                        color: '#1E40AF',
                                                                        borderRadius: '6px',
                                                                        padding: '3px 8px',
                                                                        fontSize: '0.7rem',
                                                                        fontWeight: '800',
                                                                        cursor: 'pointer',
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: '3px',
                                                                        flexShrink: 0,
                                                                        transition: 'all 0.15s ease'
                                                                    }}
                                                                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#BFDBFE'}
                                                                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#DBEAFE'}
                                                                    title="Cambiar o desvincular de esta Casa Matriz"
                                                                >
                                                                    <X size={12} /> Cambiar
                                                                </button>
                                                            )}
                                                        </div>
                                                    );
                                                })()
                                            ) : (
                                                <>
                                                    <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                                        <input 
                                                            ref={parentInputRef}
                                                            type="text"
                                                            placeholder="Buscar Matriz por NIT o Nombre..."
                                                            value={parentSearch}
                                                            onFocus={() => !isReadOnly && setIsParentDropdownOpen(true)}
                                                            onChange={(e) => {
                                                                if (isReadOnly) return;
                                                                setParentSearch(e.target.value);
                                                                setIsParentDropdownOpen(true);
                                                            }}
                                                            readOnly={isReadOnly}
                                                            style={{
                                                                height: '34px',
                                                                padding: '0 2rem 0 0.8rem',
                                                                borderRadius: '8px',
                                                                border: '1px solid #E2E8F0',
                                                                fontWeight: '700',
                                                                width: '100%',
                                                                outline: 'none',
                                                                backgroundColor: isReadOnly ? '#F8FAFC' : 'white',
                                                                fontSize: '0.8rem',
                                                                cursor: isReadOnly ? 'default' : 'text'
                                                            }}
                                                        />
                                                        {parentSearch && !isReadOnly ? (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    setParentSearch('');
                                                                    setIsParentDropdownOpen(true);
                                                                    parentInputRef.current?.focus();
                                                                }}
                                                                style={{
                                                                    position: 'absolute',
                                                                    right: '8px',
                                                                    background: 'none',
                                                                    border: 'none',
                                                                    cursor: 'pointer',
                                                                    color: '#94A3B8',
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    padding: 0
                                                                }}
                                                                title="Limpiar búsqueda"
                                                            >
                                                                <X size={14} />
                                                            </button>
                                                        ) : (
                                                            <Search size={14} style={{ position: 'absolute', right: '10px', color: '#94A3B8', pointerEvents: 'none' }} />
                                                        )}
                                                    </div>
                                                    {isParentDropdownOpen && (
                                                        <div style={{
                                                            position: 'absolute',
                                                            top: '100%',
                                                            left: 0,
                                                            right: 0,
                                                            zIndex: 100,
                                                            backgroundColor: 'white',
                                                            borderRadius: '12px',
                                                            boxShadow: '0 10px 30px rgba(0,0,0,0.12)',
                                                            border: '1px solid #E2E8F0',
                                                            marginTop: '6px',
                                                            maxHeight: '220px',
                                                            overflowY: 'auto'
                                                        }}>
                                                            {(() => {
                                                                const filtered = potentialParents
                                                                    .filter(p => p.id !== editData?.id)
                                                                    .filter(p => 
                                                                        searchIncludes(p.company_name, parentSearch) || 
                                                                        searchIncludes(p.nit, parentSearch) ||
                                                                        searchIncludes(p.razon_social, parentSearch)
                                                                    );
                                                                if (filtered.length === 0) {
                                                                    return (
                                                                        <div style={{ padding: '0.9rem', fontSize: '0.75rem', color: '#94A3B8', textAlign: 'center', fontStyle: 'italic' }}>
                                                                            {parentSearch ? `No se encontraron matrices para "${parentSearch}"` : 'No hay matrices disponibles'}
                                                                        </div>
                                                                    );
                                                                }
                                                                return filtered.map(p => (
                                                                    <div 
                                                                        key={p.id} 
                                                                        onClick={() => {
                                                                            handleParentSelection(p.id);
                                                                            setIsParentDropdownOpen(false);
                                                                            setParentSearch('');
                                                                        }}
                                                                        style={{
                                                                            padding: '0.75rem 0.9rem',
                                                                            cursor: 'pointer',
                                                                            borderBottom: '1px solid #F1F5F9',
                                                                            transition: 'background-color 0.15s'
                                                                        }}
                                                                        onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                                        onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                                                                    >
                                                                        <div style={{ fontWeight: '800', fontSize: '0.8rem', color: '#1E3A8A' }}>
                                                                            {p.company_name}
                                                                        </div>
                                                                        <div style={{ fontSize: '0.65rem', color: '#64748B', display: 'flex', gap: '8px', marginTop: '2px' }}>
                                                                            <span>NIT: {p.nit}</span>
                                                                            {p.razon_social && p.razon_social !== p.company_name && (
                                                                                <>
                                                                                    <span>•</span>
                                                                                    <span style={{ fontStyle: 'italic' }}>{p.razon_social}</span>
                                                                                </>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                ));
                                                            })()}
                                                        </div>
                                                    )}
                                                </>
                                            )}
                                        </div>
                                    </div>
                                    <FormField label="Nombre Comercial Sucursal" value={formData.company_name} onChange={(v) => setFormData({...formData, company_name: v})} required readOnly={isReadOnly} placeholder="Ej: Sede Chicó Calle 93" />
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.35rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                            <label style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.03rem', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                ID SUCURSAL
                                            </label>
                                            {suggestedBranchId && !isReadOnly && (
                                                <button
                                                    type="button"
                                                    onClick={() => setFormData(prev => ({ ...prev, branch_id: suggestedBranchId }))}
                                                    style={{
                                                        background: 'none',
                                                        border: 'none',
                                                        color: THEME.colors.primary,
                                                        fontSize: '0.65rem',
                                                        fontWeight: '700',
                                                        cursor: 'pointer',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        padding: 0
                                                    }}
                                                    title="Restablecer al consecutivo contable sugerido"
                                                >
                                                    <RefreshCw size={10} className={loadingBranchId ? 'animate-spin' : ''} /> Sugerir: {suggestedBranchId}
                                                </button>
                                            )}
                                        </div>
                                        <div style={{ position: 'relative' }}>
                                            <input
                                                type="text"
                                                value={formData.branch_id || ''}
                                                onChange={(e) => setFormData(prev => ({ ...prev, branch_id: e.target.value }))}
                                                placeholder={loadingBranchId ? 'Calculando...' : `Ej: ${suggestedBranchId || '1257'}`}
                                                readOnly={isReadOnly}
                                                style={{
                                                    width: '100%',
                                                    padding: '0.65rem 0.85rem',
                                                    borderRadius: THEME.radius.md,
                                                    border: `1.5px solid ${formData.branch_id ? THEME.colors.primary : '#E2E8F0'}`,
                                                    backgroundColor: isReadOnly ? '#F8FAFC' : 'white',
                                                    fontSize: '0.85rem',
                                                    fontWeight: '700',
                                                    color: THEME.colors.textMain,
                                                    outline: 'none',
                                                    fontFamily: 'monospace'
                                                }}
                                            />
                                            {loadingBranchId && (
                                                <div style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', display: 'inline-flex', alignItems: 'center' }}>
                                                    <AntigravityDotsSpinner size="xs" color="muted" label="Sugiriendo consecutivo" />
                                                </div>
                                            )}
                                        </div>
                                        <div style={{ fontSize: '0.62rem', color: '#64748B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                            <Info size={11} color="#3B82F6" style={{ flexShrink: 0 }} />
                                            <span>Consecutivo sugerido para sincronización contable (World Office)</span>
                                        </div>
                                    </div>
                                </div>
                            ) : (
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.2rem' }}>
                                    <FormField label="Razón Social / Nombre Comercial" value={formData.company_name} onChange={(v) => setFormData({...formData, company_name: v, razon_social: v})} required readOnly={isReadOnly} placeholder="Ej: Panadería & Café El Roble" />
                                    <FormField label="NIT / Cédula" value={formData.nit} onChange={(v) => setFormData({...formData, nit: v})} required readOnly={isEdit || isReadOnly} placeholder="Ej: 900987654-3" />
                                    <FormField label="Email Principal" value={formData.email} onChange={(v) => setFormData({...formData, email: v, contact_email: v})} required readOnly={isReadOnly} placeholder="administracion@negocio.com" />
                                </div>
                            )}

                            {/* HOMOLOGACIÓN CANÓNICA WORLD OFFICE (COLUMNA AD Y NIT) */}
                            <div style={{ marginTop: '1.25rem', padding: '1rem 1.25rem', borderRadius: '16px', backgroundColor: '#F0F9FF', border: '1px solid #BAE6FD' }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.75rem', flexWrap: 'wrap', gap: '8px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <FileText size={15} strokeWidth={1.75} style={{ color: '#0284C7' }} />
                                        <span style={{ fontSize: '0.72rem', fontWeight: '900', color: '#0369A1', textTransform: 'uppercase', letterSpacing: '0.03rem' }}>
                                            Homologación World Office Desktop (Plano 57 Columnas)
                                        </span>
                                    </div>
                                    <span style={{
                                        fontSize: '0.65rem',
                                        fontWeight: '800',
                                        padding: '2px 10px',
                                        borderRadius: '999px',
                                        backgroundColor: formData.logistics_data?.world_office_verified ? '#DCFCE7' : '#FEF3C7',
                                        color: formData.logistics_data?.world_office_verified ? '#166534' : '#92400E',
                                        border: `1px solid ${formData.logistics_data?.world_office_verified ? '#86EFAC' : '#FDE68A'}`
                                    }}>
                                        {formData.logistics_data?.world_office_verified ? 'Certificado Maestro WO' : 'Pendiente validar en WO'}
                                    </span>
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: '1rem' }}>
                                    <FormField
                                        label="Sucursal / Nombre Exacto en World Office (Columna AD)"
                                        value={formData.billing_razon_social}
                                        onChange={(v) => setFormData(prev => ({
                                            ...prev,
                                            billing_razon_social: v,
                                            logistics_data: { ...(prev.logistics_data || {}), world_office_branch: v }
                                        }))}
                                        readOnly={isReadOnly}
                                        placeholder={b2bStructureType === 'sucursal' ? 'Nombre literal exacto de la sucursal en WO (ej: EL CUBO)' : 'Nombre literal del Tercero o Sucursal en WO'}
                                    />
                                    <FormField
                                        label="NIT / Cédula World Office (Columna G)"
                                        value={formData.billing_nit}
                                        onChange={(v) => setFormData(prev => ({ ...prev, billing_nit: v.replace(/\D/g, '') }))}
                                        readOnly={isReadOnly}
                                        placeholder="Solo dígitos sin DV"
                                    />
                                </div>
                                <div style={{ fontSize: '0.66rem', color: '#0369A1', marginTop: '0.45rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    <Info size={12} style={{ flexShrink: 0 }} />
                                    <span>Este valor viaja de forma literal sin recortes automáticos al archivo plano de World Office. Respeta mayúsculas, minúsculas y guiones exactos de WO.</span>
                                </div>
                            </div>

                            {!isB2C && (
                                <div style={{ backgroundColor: '#F8FAFC', padding: '1.5rem', borderRadius: '24px', border: '1px solid #E2E8F0', marginTop: '1.5rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '1rem' }}>
                                        <Mail size={15} strokeWidth={1.5} style={{ color: '#475569' }} />
                                        <span style={{ fontSize: '0.7rem', fontWeight: '900', color: '#475569', textTransform: 'uppercase' }}>Configuración de Notificación de Factura</span>
                                    </div>
                                    
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '1rem' }}>
                                        {/* Email 1 */}
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', backgroundColor: 'white', padding: '0.6rem', borderRadius: '12px', border: '1px solid #F1F5F9' }}>
                                            <input type="checkbox" checked={formData.notify_email_1} onChange={(e) => setFormData({...formData, notify_email_1: e.target.checked})} style={{ width: '18px', height: '18px', cursor: isReadOnly ? 'default' : 'pointer' }} disabled={isReadOnly} />
                                            <div style={{ flex: 1 }}>
                                                <FormField label="Email Principal" value={formData.email} onChange={(v) => setFormData({...formData, email: v})} placeholder="correo@ejemplo.com" readOnly={isReadOnly} />
                                            </div>
                                        </div>

                                        {/* Email 2 */}
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', backgroundColor: 'white', padding: '0.6rem', borderRadius: '12px', border: '1px solid #F1F5F9' }}>
                                            <input type="checkbox" checked={formData.notify_email_2} onChange={(e) => setFormData({...formData, notify_email_2: e.target.checked})} style={{ width: '18px', height: '18px', cursor: isReadOnly ? 'default' : 'pointer' }} disabled={isReadOnly} />
                                            <div style={{ flex: 1 }}>
                                                <FormField label="Email Secundario" value={formData.email_2} onChange={(v) => setFormData({...formData, email_2: v})} placeholder="correo2@ejemplo.com" readOnly={isReadOnly} />
                                            </div>
                                        </div>

                                        {/* Email 3 */}
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', backgroundColor: 'white', padding: '0.6rem', borderRadius: '12px', border: '1px solid #F1F5F9' }}>
                                            <input type="checkbox" checked={formData.notify_email_3} onChange={(e) => setFormData({...formData, notify_email_3: e.target.checked})} style={{ width: '18px', height: '18px', cursor: isReadOnly ? 'default' : 'pointer' }} disabled={isReadOnly} />
                                            <div style={{ flex: 1 }}>
                                                <FormField label="Email Terciario" value={formData.email_3} onChange={(v) => setFormData({...formData, email_3: v})} placeholder="correo3@ejemplo.com" readOnly={isReadOnly} />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            )}
                        </section>


                        {/* BLOQUE: SUCURSALES VINCULADAS (UBICADO DE PRIMERAS EN LA PARTE SUPERIOR PARA MATRICES) */}
                        {isB2B && formData.is_corporate_parent && editData?.id && (
                            <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: THEME.radius.xl, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm }}>
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.2rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                        <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Building2 size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                        <h4 style={{ fontSize: '0.9rem', fontWeight: '800', color: THEME.colors.textMain, margin: 0, fontFamily: THEME.typography.fontFamilyMain }}>SUCURSALES VINCULADAS ({branches.length})</h4>
                                    </div>
                                    {!isReadOnly && (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setTransferModalMode('from_matrix');
                                                    setIsTransferModalOpen(true);
                                                }}
                                                style={{
                                                    padding: '0.45rem 0.9rem',
                                                    borderRadius: '8px',
                                                    backgroundColor: '#F8FAFC',
                                                    color: '#0F172A',
                                                    border: '1px solid #CBD5E1',
                                                    fontSize: '0.75rem',
                                                    fontWeight: '800',
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '6px',
                                                    boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                                                    transition: 'all 0.2s'
                                                }}
                                                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#EFF6FF'; e.currentTarget.style.borderColor = '#93C5FD'; e.currentTarget.style.color = '#1D4ED8'; }}
                                                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#F8FAFC'; e.currentTarget.style.borderColor = '#CBD5E1'; e.currentTarget.style.color = '#0F172A'; }}
                                                title="Traspasar sedes físicas (dirección, GPS, cocina) desde matrices extintas bajo un nuevo ID fiscal"
                                            >
                                                <CopyPlus size={14} /> Traspasar Sede Existente
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (onSwitchClient) {
                                                        onSwitchClient({
                                                            role: 'b2b_client',
                                                            parent_id: (editData as Profile).id,
                                                            nit: formData.nit,
                                                            razon_social: formData.razon_social || formData.company_name,
                                                            email: formData.email,
                                                            pricing_model_id: formData.pricing_model_id,
                                                            is_corporate_parent: false
                                                        } as any);
                                                    }
                                                }}
                                                style={{
                                                    padding: '0.45rem 0.9rem',
                                                    borderRadius: '8px',
                                                    backgroundColor: '#1E3A8A',
                                                    color: 'white',
                                                    border: 'none',
                                                    fontSize: '0.75rem',
                                                    fontWeight: '800',
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '6px',
                                                    boxShadow: '0 2px 4px rgba(30, 58, 138, 0.25)',
                                                    transition: 'all 0.2s'
                                                }}
                                                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#1D4ED8'}
                                                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#1E3A8A'}
                                            >
                                                <Plus size={14} /> Nueva Sucursal Vinculada
                                            </button>
                                        </div>
                                    )}
                                </div>
                                {branches.length === 0 ? (
                                    <p style={{ margin: 0, fontSize: '0.8rem', color: '#64748B', fontStyle: 'italic', fontFamily: THEME.typography.fontFamilySecondary }}>No hay sucursales asociadas a esta Casa Matriz.</p>
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem', maxHeight: '320px', overflowY: 'auto', marginTop: '0.5rem' }}>
                                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem', textAlign: 'left', fontFamily: THEME.typography.fontFamilySecondary }}>
                                            <thead>
                                                <tr style={{ borderBottom: '2px solid #E2E8F0', color: '#64748B', fontWeight: '800' }}>
                                                    <th style={{ padding: '0.6rem 0.4rem' }}>Sucursal</th>
                                                    <th style={{ padding: '0.6rem 0.4rem' }}>Contacto</th>
                                                    <th style={{ padding: '0.6rem 0.4rem' }}>ID Sucursal</th>
                                                    <th style={{ padding: '0.6rem 0.4rem' }}>Dirección</th>
                                                    <th style={{ padding: '0.6rem 0.4rem' }}>Modelo Precios</th>
                                                    <th style={{ padding: '0.6rem 0.4rem', textAlign: 'center' }}>Acción</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {branches.map(branch => {
                                                    const modelName = pricingModels?.find(m => m.id === branch.pricing_model_id)?.name || 'Heredado';
                                                    return (
                                                        <tr key={branch.id} style={{ borderBottom: '1px solid #F1F5F9', color: '#334155' }}>
                                                            <td style={{ padding: '0.6rem 0.4rem', fontWeight: '700' }}>
                                                                <span 
                                                                    onClick={() => handleSwitchToBranch(branch)} 
                                                                    title="Abrir ficha detallada de esta sucursal"
                                                                    style={{ color: '#0369A1', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px', textDecoration: 'none' }}
                                                                    onMouseEnter={(e) => e.currentTarget.style.textDecoration = 'underline'}
                                                                    onMouseLeave={(e) => e.currentTarget.style.textDecoration = 'none'}
                                                                >
                                                                    <ExternalLink size={12} /> {branch.company_name}
                                                                </span>
                                                            </td>
                                                            <td style={{ padding: '0.6rem 0.4rem' }}>{branch.contact_name} {branch.phone && `(${branch.phone})`}</td>
                                                            <td style={{ padding: '0.6rem 0.4rem', fontWeight: '600' }}>{branch.branch_id || '---'}</td>
                                                            <td style={{ padding: '0.6rem 0.4rem' }}>{branch.address}</td>
                                                            <td style={{ padding: '0.6rem 0.4rem' }}>
                                                                <span style={{ padding: '2px 8px', borderRadius: '6px', backgroundColor: branch.pricing_model_id ? '#EFF6FF' : '#F1F5F9', color: branch.pricing_model_id ? '#1D4ED8' : '#475569', fontSize: '0.65rem', fontWeight: '700' }}>
                                                                    {modelName}
                                                                </span>
                                                            </td>
                                                            <td style={{ padding: '0.6rem 0.4rem', textAlign: 'center' }}>
                                                                <button 
                                                                    type="button"
                                                                    onClick={() => handleSwitchToBranch(branch)} 
                                                                    title="Abrir tarjeta de esta sucursal"
                                                                    style={{ padding: '4px 10px', borderRadius: '6px', backgroundColor: '#EFF6FF', color: '#1D4ED8', border: '1px solid #BFDBFE', fontSize: '0.68rem', fontWeight: '800', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px', transition: 'all 0.2s' }}
                                                                    onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#1D4ED8'; e.currentTarget.style.color = 'white'; }}
                                                                    onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#EFF6FF'; e.currentTarget.style.color = '#1D4ED8'; }}
                                                                >
                                                                    <ExternalLink size={11} /> Ver Ficha
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </section>
                        )}

                        {/* BLOQUE: SEGURIDAD Y ACCESO B2B */}
                        {isB2B && isReadOnly && isEdit && (
                            <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: '24px', border: `1px solid ${THEME.colors.border}` }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.2rem' }}>
                                    <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Lock size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                    <h4 style={{ fontSize: '0.9rem', fontWeight: '900', color: THEME.colors.textMain, margin: 0, fontFamily: THEME.typography.fontFamilyMain }}>SEGURIDAD Y ACCESO AL PORTAL</h4>
                                </div>

                                {loadingAccess ? (
                                    <div style={{ padding: '1rem', color: THEME.colors.textSecondary, fontStyle: 'italic', fontSize: '0.85rem' }}>
                                        Comprobando estado de acceso...
                                    </div>
                                ) : b2bAccess?.hasAccess ? (
                                    <div style={{ backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', padding: '1.2rem', borderRadius: '16px', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#047857', fontWeight: '900', fontSize: '0.85rem' }}>
                                            <CheckCircle2 size={16} /> ACCESO INSTITUCIONAL ACTIVO
                                        </div>
                                        <p style={{ margin: 0, fontSize: '0.8rem', color: '#065F46', fontWeight: '500' }}>
                                            El cliente tiene una cuenta activa vinculada en el sistema.
                                        </p>
                                        <div style={{ display: 'flex', gap: '1.5rem', marginTop: '0.4rem', borderTop: '1px dashed #A7F3D0', paddingTop: '0.6rem', fontSize: '0.8rem' }}>
                                            <div>
                                                <span style={{ color: '#065F46', fontWeight: '800', display: 'block', textTransform: 'uppercase', fontSize: '0.65rem' }}>Usuario (Email)</span>
                                                <span style={{ color: '#064E3B', fontWeight: '700' }}>{b2bAccess.email}</span>
                                            </div>
                                            <div>
                                                <span style={{ color: '#065F46', fontWeight: '800', display: 'block', textTransform: 'uppercase', fontSize: '0.65rem' }}>Creado el</span>
                                                <span style={{ color: '#064E3B', fontWeight: '700' }}>{formatBogotaDate(b2bAccess.createdAt || '')}</span>
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', padding: '1.2rem', borderRadius: '16px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                                        <div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#64748B', fontWeight: '900', fontSize: '0.85rem' }}>
                                                <AlertCircle size={16} /> SIN ACCESO AL PORTAL B2B
                                            </div>
                                            <p style={{ margin: '0.3rem 0 0', fontSize: '0.8rem', color: '#64748B', fontWeight: '500' }}>
                                                Este cliente no tiene una cuenta de usuario en Supabase Auth y no puede ingresar al Portal Institucional.
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setTempEmail(formData.email || formData.contact_email || '');
                                                setTempPassword(Math.random().toString(36).substring(2, 10) + 'A1*');
                                                setGeneratedCreds(null);
                                                setShowCredentialModal(true);
                                            }}
                                            style={{
                                                padding: '0.6rem 1.2rem',
                                                backgroundColor: THEME.colors.primary,
                                                color: 'white',
                                                border: 'none',
                                                borderRadius: '12px',
                                                fontSize: '0.8rem',
                                                fontWeight: '800',
                                                cursor: 'pointer',
                                                boxShadow: '0 4px 10px rgba(13, 122, 87, 0.15)',
                                                fontFamily: THEME.typography.fontFamilyMain,
                                                transition: 'all 0.2s'
                                            }}
                                        >
                                            Generar Acceso B2B
                                        </button>
                                    </div>
                                )}
                            </section>
                        )}

                        {/* BLOQUE: PARETO DE CONSUMO & PRODUCTOS MÁS PEDIDOS (LEY 80/20) */}
                        {editData?.id && !isLead && (
                            <section style={{ backgroundColor: 'white', padding: '1.75rem', borderRadius: '24px', border: `1px solid ${THEME.colors.border}`, boxShadow: '0 4px 15px rgba(0,0,0,0.03)' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '1rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                        <div style={{ width: '36px', height: '36px', backgroundColor: '#ECFDF5', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#059669' }}>
                                            <TrendingUp size={20} strokeWidth={2} />
                                        </div>
                                        <div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                <h4 style={{ fontSize: '0.95rem', fontWeight: '900', color: THEME.colors.textMain, margin: 0, fontFamily: THEME.typography.fontFamilyMain }}>
                                                    PARETO DE CONSUMO & PRODUCTOS FRECUENTES (LEY 80/20)
                                                </h4>
                                                <span style={{ fontSize: '0.65rem', fontWeight: '800', padding: '2px 8px', borderRadius: '6px', backgroundColor: '#DCFCE7', color: '#166534', border: '1px solid #BBF7D0' }}>
                                                    {paretoData.kpis.totalSkus || 0} Productos
                                                </span>
                                            </div>
                                            <p style={{ margin: '2px 0 0', fontSize: '0.75rem', color: THEME.colors.textSecondary }}>
                                                Identificación de la canasta básica de compra y concentración de volumen/facturación.
                                            </p>
                                        </div>
                                    </div>

                                    {/* Controles: Selector de Rango + Botón Exportar */}
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                        <div style={{ display: 'flex', backgroundColor: '#F1F5F9', padding: '3px', borderRadius: '10px', gap: '2px' }}>
                                            {(['all', '1year', '3months', '30days'] as const).map(rangeKey => {
                                                const label = rangeKey === 'all' ? 'Histórico' : rangeKey === '1year' ? '1 Año' : rangeKey === '3months' ? '3 Meses' : '30 Días';
                                                const isSel = paretoTimeRange === rangeKey;
                                                return (
                                                    <button
                                                        key={rangeKey}
                                                        type="button"
                                                        onClick={() => setParetoTimeRange(rangeKey)}
                                                        style={{
                                                            padding: '4px 10px',
                                                            borderRadius: '7px',
                                                            border: 'none',
                                                            fontSize: '0.7rem',
                                                            fontWeight: '800',
                                                            cursor: 'pointer',
                                                            backgroundColor: isSel ? 'white' : 'transparent',
                                                            color: isSel ? '#0F172A' : '#64748B',
                                                            boxShadow: isSel ? '0 1px 3px rgba(0,0,0,0.08)' : 'none',
                                                            transition: 'all 0.15s ease'
                                                        }}
                                                    >
                                                        {label}
                                                    </button>
                                                );
                                            })}
                                        </div>

                                        <button
                                            type="button"
                                            onClick={handleDownloadParetoExcel}
                                            disabled={isExportingPareto || paretoData.paretoProducts.length === 0}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                padding: '0.5rem 1rem',
                                                backgroundColor: '#10B981',
                                                color: 'white',
                                                border: 'none',
                                                borderRadius: '10px',
                                                fontSize: '0.75rem',
                                                fontWeight: '800',
                                                cursor: paretoData.paretoProducts.length === 0 ? 'not-allowed' : 'pointer',
                                                opacity: paretoData.paretoProducts.length === 0 ? 0.6 : 1,
                                                boxShadow: '0 2px 6px rgba(16, 185, 129, 0.25)',
                                                transition: 'all 0.2s'
                                            }}
                                            title="Descargar reporte completo en formato Excel (.xlsx)"
                                        >
                                            <Download size={14} />
                                            {isExportingPareto ? 'Exportando...' : 'Descargar Pareto Excel (.xlsx)'}
                                        </button>
                                    </div>
                                </div>

                                {/* KPI Banner */}
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '0.8rem', marginBottom: '1.2rem' }}>
                                    <div style={{ backgroundColor: '#F8FAFC', padding: '0.9rem 1.1rem', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
                                        <span style={{ fontSize: '0.65rem', fontWeight: '800', color: '#64748B', display: 'block', textTransform: 'uppercase' }}>Consumo Remisionado</span>
                                        <div style={{ fontSize: '1.15rem', fontWeight: '900', color: '#0F172A', marginTop: '2px' }}>
                                            {formatMoney(paretoData.kpis.totalCop || 0)}
                                        </div>
                                        <span style={{ fontSize: '0.65rem', color: '#64748B' }}>
                                            {paretoData.kpis.totalOrders || 0} órdenes despachadas
                                            {(paretoData.kpis.excludedBulkCount || 0) > 0 ? ` · Excl. ${paretoData.kpis.excludedBulkCount} fact. masiva(s)` : ''}
                                        </span>
                                    </div>

                                    <div style={{ backgroundColor: '#F8FAFC', padding: '0.9rem 1.1rem', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
                                        <span style={{ fontSize: '0.65rem', fontWeight: '800', color: '#64748B', display: 'block', textTransform: 'uppercase' }}>Volumen Consumido</span>
                                        <div style={{ fontSize: '1.15rem', fontWeight: '900', color: '#059669', marginTop: '2px' }}>
                                            {formatNumber(paretoData.kpis.totalKg || 0)} <span style={{ fontSize: '0.75rem', fontWeight: '700' }}>Kg/Und</span>
                                        </div>
                                        <span style={{ fontSize: '0.65rem', color: '#64748B' }}>Prom. {formatMoney(paretoData.kpis.avgPrice || 0)} / unidad</span>
                                    </div>

                                    <div style={{ backgroundColor: '#ECFDF5', padding: '0.9rem 1.1rem', borderRadius: '16px', border: '1px solid #A7F3D0' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                            <span style={{ fontSize: '0.65rem', fontWeight: '800', color: '#065F46', textTransform: 'uppercase' }}>Zona A (80% Crítico)</span>
                                            <span style={{ backgroundColor: '#059669', color: 'white', fontSize: '0.6rem', fontWeight: '900', padding: '1px 6px', borderRadius: '4px' }}>PARETO</span>
                                        </div>
                                        <div style={{ fontSize: '1.15rem', fontWeight: '900', color: '#064E3B', marginTop: '2px' }}>
                                            {paretoData.kpis.classACount || 0} <span style={{ fontSize: '0.75rem', fontWeight: '700' }}>Productos</span>
                                        </div>
                                        <span style={{ fontSize: '0.65rem', color: '#047857' }}>Representan el 80% del valor</span>
                                    </div>

                                    <div style={{ backgroundColor: '#F8FAFC', padding: '0.9rem 1.1rem', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
                                        <span style={{ fontSize: '0.65rem', fontWeight: '800', color: '#64748B', display: 'block', textTransform: 'uppercase' }}>Ticket Promedio</span>
                                        <div style={{ fontSize: '1.15rem', fontWeight: '900', color: '#0F172A', marginTop: '2px' }}>
                                            {formatMoney(paretoData.kpis.avgTicket || 0)}
                                        </div>
                                        <span style={{ fontSize: '0.65rem', color: '#64748B' }}>Por pedido despachado</span>
                                    </div>
                                </div>

                                {/* Buscador dentro del Pareto */}
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '0.8rem' }}>
                                    <div style={{ position: 'relative', flex: 1 }}>
                                        <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                                        <input
                                            type="text"
                                            placeholder="Filtrar por ID contable o nombre de producto..."
                                            value={paretoSearch}
                                            onChange={(e) => setParetoSearch(e.target.value)}
                                            style={{
                                                width: '100%',
                                                height: '32px',
                                                paddingLeft: '32px',
                                                paddingRight: '12px',
                                                fontSize: '0.75rem',
                                                borderRadius: '8px',
                                                border: '1px solid #E2E8F0',
                                                outline: 'none',
                                                backgroundColor: '#FAFAFA'
                                            }}
                                        />
                                    </div>
                                    {paretoSearch && (
                                        <button
                                            type="button"
                                            onClick={() => setParetoSearch('')}
                                            style={{ fontSize: '0.7rem', color: '#64748B', background: 'none', border: 'none', cursor: 'pointer', fontWeight: '700' }}
                                        >
                                            Limpiar
                                        </button>
                                    )}
                                </div>

                                {/* Tabla Pareto */}
                                {paretoData.loading ? (
                                    <div style={{ textAlign: 'center', padding: '2rem', color: '#64748B', fontSize: '0.8rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                        <Loader2 size={16} className="animate-spin" /> Cargando análisis Pareto del cliente...
                                    </div>
                                ) : paretoData.paretoProducts.length === 0 ? (
                                    <div style={{ textAlign: 'center', padding: '2.5rem', backgroundColor: '#F8FAFC', borderRadius: '16px', border: '1px dashed #CBD5E1' }}>
                                        <Package size={28} style={{ color: '#94A3B8', margin: '0 auto 8px' }} />
                                        <p style={{ margin: 0, fontWeight: '700', fontSize: '0.85rem', color: '#475569' }}>
                                            No se registran órdenes despachadas para este cliente en el rango seleccionado.
                                        </p>
                                        <span style={{ fontSize: '0.7rem', color: '#94A3B8' }}>
                                            El análisis Pareto se genera automáticamente a medida que el cliente realiza compras.
                                        </span>
                                    </div>
                                ) : (
                                    <div style={{ maxHeight: '360px', overflowY: 'auto', border: '1px solid #F1F5F9', borderRadius: '12px' }}>
                                        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.75rem', textAlign: 'left' }}>
                                            <thead>
                                                <tr style={{ position: 'sticky', top: 0, backgroundColor: '#F8FAFC', borderBottom: '2px solid #E2E8F0', color: '#475569', fontWeight: '800', zIndex: 1 }}>
                                                    <th style={{ padding: '8px 10px', width: '40px', textAlign: 'center' }}>#</th>
                                                    <th style={{ padding: '8px 10px', width: '90px' }}>Clase</th>
                                                    <th style={{ padding: '8px 10px' }}>Producto / Insumo</th>
                                                    <th style={{ padding: '8px 10px', textAlign: 'right' }}>Cant. Total</th>
                                                    <th style={{ padding: '8px 10px', textAlign: 'right' }}>Facturación ($ COP)</th>
                                                    <th style={{ padding: '8px 10px', textAlign: 'right' }}>% Part.</th>
                                                    <th style={{ padding: '8px 10px', textAlign: 'right' }}>% Acum.</th>
                                                    <th style={{ padding: '8px 10px', textAlign: 'center' }}>Pedidos</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {paretoData.paretoProducts
                                                    .filter(p => {
                                                        if (!paretoSearch.trim()) return true;
                                                        const q = paretoSearch.toLowerCase().trim();
                                                        return (p.name || '').toLowerCase().includes(q) || String(p.accounting_id ?? p.product?.accounting_id ?? '').toLowerCase().includes(q.replace(/^#/, ''));
                                                    })
                                                    .map((prod, idx) => {
                                                        const isA = prod.paretoClass === 'A';
                                                        const isB = prod.paretoClass === 'B';
                                                        const accId = prod.accounting_id ?? prod.product?.accounting_id;
                                                        return (
                                                            <tr 
                                                                key={prod.id || idx}
                                                                style={{ 
                                                                    borderBottom: '1px solid #F1F5F9',
                                                                    backgroundColor: isA ? '#F0FDF4' : idx % 2 === 0 ? 'white' : '#FAFAFA',
                                                                    transition: 'background 0.15s'
                                                                }}
                                                            >
                                                                <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: '800', color: '#64748B' }}>
                                                                    {idx + 1}
                                                                </td>
                                                                <td style={{ padding: '8px 10px' }}>
                                                                    <span style={{
                                                                        padding: '2px 8px',
                                                                        borderRadius: '6px',
                                                                        fontSize: '0.65rem',
                                                                        fontWeight: '900',
                                                                        textTransform: 'uppercase',
                                                                        backgroundColor: isA ? '#DCFCE7' : isB ? '#FEF3C7' : '#F1F5F9',
                                                                        color: isA ? '#15803D' : isB ? '#B45309' : '#64748B',
                                                                        border: `1px solid ${isA ? '#86EFAC' : isB ? '#FDE68A' : '#E2E8F0'}`
                                                                    }}>
                                                                        {isA ? 'A (80%)' : isB ? 'B (15%)' : 'C (5%)'}
                                                                    </span>
                                                                </td>
                                                                <td style={{ padding: '8px 10px', fontWeight: '750', color: '#1E293B' }}>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                                        {prod.image && (
                                                                            <img src={prod.image} alt="" style={{ width: '24px', height: '24px', borderRadius: '5px', objectFit: 'cover', flexShrink: 0 }} onError={(e) => { (e.target as any).style.display = 'none'; }} />
                                                                        )}
                                                                        <div style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.2 }}>
                                                                            <span>{prod.name}</span>
                                                                            {accId !== null && accId !== undefined && accId !== '' && (
                                                                                <span style={{ fontSize: '0.64rem', fontWeight: '600', color: '#94A3B8', fontFamily: 'monospace', marginTop: '2px' }}>
                                                                                    ID: {accId}
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                    </div>
                                                                </td>
                                                                <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: '700', color: '#0F172A' }}>
                                                                    {formatNumber(prod.totalQuantity)} <span style={{ fontSize: '0.65rem', color: '#64748B' }}>{prod.unit}</span>
                                                                </td>
                                                                <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: '800', color: '#0F172A' }}>
                                                                    {formatMoney(prod.totalRevenue)}
                                                                </td>
                                                                <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: '700', color: isA ? '#15803D' : '#64748B' }}>
                                                                    {(prod.shareRevenuePct || 0).toFixed(1)}%
                                                                </td>
                                                                <td style={{ padding: '8px 10px', textAlign: 'right', fontWeight: '800', color: isA ? '#15803D' : '#334155' }}>
                                                                    {(prod.cumulativeRevenuePct || 0).toFixed(1)}%
                                                                </td>
                                                                <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: '700', color: '#64748B' }}>
                                                                    {prod.ordersCount || 0}
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                            </tbody>
                                        </table>
                                    </div>
                                )}
                            </section>
                        )}

                        {/* BLOQUE: CARTERA Y LEGAL (SOLO MATRIZ INSTITUCIONAL - NO APLICA A HOGAR) */}
                        {isB2B && formData.is_corporate_parent && (
                            <section style={{ backgroundColor: '#F0F9FF', padding: '1.5rem', borderRadius: '24px', border: '1px solid #BAE6FD' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.2rem' }}>
                                    <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Scale size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                    <h4 style={{ fontSize: '0.9rem', fontWeight: '900', color: '#0369A1', margin: 0 }}>CARTERA, DOCUMENTACIÓN Y REFERENCIAS</h4>
                                </div>
                                
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '1.2rem' }}>
                                    <FormField label="Responsable Pagos" value={formData.collection_responsible_name} onChange={(v) => setFormData({...formData, collection_responsible_name: v})} readOnly={isReadOnly} />
                                    <FormField label="Teléfono Tesorería" value={formData.collection_responsible_phone} onChange={(v) => setFormData({...formData, collection_responsible_phone: v})} readOnly={isReadOnly} />
                                    <FormField label="Email Pagos" value={formData.collection_responsible_email} onChange={(v) => setFormData({...formData, collection_responsible_email: v})} readOnly={isReadOnly} />
                                </div>
                                
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.2rem', marginTop: '1.2rem' }}>
                                    <div style={{ backgroundColor: 'white', padding: '1rem', borderRadius: '16px', border: '1px solid #E0F2FE' }}>
                                        <div style={{ fontSize: '0.6rem', fontWeight: '900', color: '#64748B', marginBottom: '0.8rem', textTransform: 'uppercase' }}>Referencia Comercial 01</div>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '0.8rem' }}>
                                            <FormField label="Razón Social" value={formData.comm_ref_1_name} onChange={(v) => setFormData({...formData, comm_ref_1_name: v})} readOnly={isReadOnly} />
                                            <FormField label="NIT" value={formData.comm_ref_1_nit} onChange={(v) => setFormData({...formData, comm_ref_1_nit: v})} readOnly={isReadOnly} />
                                        </div>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                                            <FormField label="Teléfono" value={formData.comm_ref_1_phone} onChange={(v) => setFormData({...formData, comm_ref_1_phone: v})} readOnly={isReadOnly} />
                                            <FormField label="Email" value={formData.comm_ref_1_email} onChange={(v) => setFormData({...formData, comm_ref_1_email: v})} readOnly={isReadOnly} />
                                        </div>
                                    </div>
                                    <div style={{ backgroundColor: 'white', padding: '1rem', borderRadius: '16px', border: '1px solid #E0F2FE' }}>
                                        <div style={{ fontSize: '0.6rem', fontWeight: '900', color: '#64748B', marginBottom: '0.8rem', textTransform: 'uppercase' }}>Referencia Comercial 02</div>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '0.8rem' }}>
                                            <FormField label="Razón Social" value={formData.comm_ref_2_name} onChange={(v) => setFormData({...formData, comm_ref_2_name: v})} readOnly={isReadOnly} />
                                            <FormField label="NIT" value={formData.comm_ref_2_nit} onChange={(v) => setFormData({...formData, comm_ref_2_nit: v})} readOnly={isReadOnly} />
                                        </div>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                                            <FormField label="Teléfono" value={formData.comm_ref_2_phone} onChange={(v) => setFormData({...formData, comm_ref_2_phone: v})} readOnly={isReadOnly} />
                                            <FormField label="Email" value={formData.comm_ref_2_email} onChange={(v) => setFormData({...formData, comm_ref_2_email: v})} readOnly={isReadOnly} />
                                        </div>
                                    </div>
                                </div>
                            </section>
                        )}

                        {/* BLOQUE: CONFIGURACIÓN COMERCIAL O DESTINATARIOS */}
                        <section style={{ backgroundColor: 'white', padding: '2rem', borderRadius: '32px', border: '1px solid #E2E8F0' }}>
                            {!isB2C && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.5rem' }}>
                                    <div style={{ width: '36px', height: '36px', backgroundColor: THEME.colors.primaryLight, borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><CreditCard size={18} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                    <h4 style={{ fontSize: '1rem', fontWeight: '900', color: '#1E293B', margin: 0 }}>ESTRUCTURA COMERCIAL</h4>
                                </div>
                            )}

                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                                {isB2C ? (
                                    <div>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.2rem' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                <div style={{ width: '34px', height: '34px', backgroundColor: '#ECFDF5', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                    <Gift size={18} style={{ color: '#059669' }} />
                                                </div>
                                                <div>
                                                    <div style={{ fontSize: '0.92rem', fontWeight: '900', color: '#1E293B' }}>DESTINATARIOS DE REGALO (BENEFICIARIOS)</div>
                                                    <div style={{ fontSize: '0.74rem', color: '#64748B' }}>Histórico de personas a las que este cliente les envía pedidos</div>
                                                </div>
                                            </div>
                                            {!isReadOnly && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        const name = prompt('Nombre completo del destinatario:');
                                                        if (!name || !name.trim()) return;
                                                        const phone = prompt('Número de teléfono/celular:') || '';
                                                        const address = prompt('Dirección de entrega (opcional):') || '';
                                                        setBeneficiariesList(prev => [
                                                            ...prev,
                                                            {
                                                                name: name.trim(),
                                                                phone: phone.trim(),
                                                                address: address.trim(),
                                                                last_order_date: new Date().toISOString()
                                                            }
                                                        ]);
                                                    }}
                                                    style={{
                                                        padding: '6px 12px',
                                                        borderRadius: '8px',
                                                        border: '1px solid #A7F3D0',
                                                        backgroundColor: '#ECFDF5',
                                                        color: '#047857',
                                                        fontSize: '0.76rem',
                                                        fontWeight: '800',
                                                        cursor: 'pointer',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px'
                                                    }}
                                                >
                                                    <Plus size={13} style={{ strokeWidth: 2.5 }} /> Agregar Destinatario
                                                </button>
                                            )}
                                        </div>

                                        {beneficiariesList.length === 0 ? (
                                            <div style={{ padding: '1.5rem', backgroundColor: '#F8FAFC', borderRadius: '16px', border: '1px dashed #CBD5E1', textAlign: 'center', color: '#94A3B8', fontSize: '0.8rem' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                                    <Gift size={18} style={{ color: '#94A3B8' }} />
                                                    <span>Este cliente aún no tiene destinatarios de regalo registrados en su histórico.</span>
                                                </div>
                                            </div>
                                        ) : (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                                {beneficiariesList.map((b, idx) => (
                                                    <div 
                                                        key={idx} 
                                                        style={{ 
                                                            display: 'flex', 
                                                            alignItems: 'center', 
                                                            justifyContent: 'space-between', 
                                                            gap: '1.25rem', 
                                                            padding: '1rem 1.25rem', 
                                                            backgroundColor: '#FFFFFF', 
                                                            border: '1px solid #E2E8F0', 
                                                            borderRadius: '16px',
                                                            boxShadow: '0 1px 3px rgba(0,0,0,0.02)',
                                                            transition: 'all 0.15s ease'
                                                        }}
                                                    >
                                                        {/* Destinatario Info Principal */}
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', minWidth: '200px', flex: '1.2' }}>
                                                            <div style={{ width: '38px', height: '38px', backgroundColor: '#ECFDF5', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                                                <User size={18} style={{ color: '#059669' }} />
                                                            </div>
                                                            <div>
                                                                <div style={{ fontWeight: '800', fontSize: '0.88rem', color: '#1E293B', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                                    <span>{b.name}</span>
                                                                </div>
                                                                {b.last_order_date && (
                                                                    <div style={{ fontSize: '0.7rem', color: '#94A3B8', display: 'flex', alignItems: 'center', gap: '4px', marginTop: '2px' }}>
                                                                        <Calendar size={11} style={{ color: '#94A3B8' }} />
                                                                        <span>Último pedido: {formatBogotaDate(b.last_order_date)}</span>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>

                                                        {/* Teléfono */}
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: '#334155', flex: '1', minWidth: '130px' }}>
                                                            <div style={{ width: '26px', height: '26px', backgroundColor: '#F1F5F9', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                                                <Phone size={13} style={{ color: '#059669' }} />
                                                            </div>
                                                            <span style={{ fontWeight: '600' }}>{b.phone || 'Sin número'}</span>
                                                        </div>

                                                        {/* Dirección */}
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.8rem', color: '#334155', flex: '1.5', minWidth: '180px' }}>
                                                            <div style={{ width: '26px', height: '26px', backgroundColor: '#F1F5F9', borderRadius: '6px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                                                <MapPin size={13} style={{ color: '#64748B' }} />
                                                            </div>
                                                            <span style={{ color: '#475569', fontWeight: '500' }}>{b.address || 'Sin dirección'}</span>
                                                        </div>

                                                        {/* Botón Eliminar */}
                                                        {!isReadOnly && (
                                                            <button
                                                                type="button"
                                                                onClick={() => {
                                                                    if (confirm(`¿Eliminar a ${b.name} de los destinatarios guardados?`)) {
                                                                        setBeneficiariesList(prev => prev.filter((_, i) => i !== idx));
                                                                    }
                                                                }}
                                                                style={{ 
                                                                    width: '32px', 
                                                                    height: '32px', 
                                                                    borderRadius: '8px', 
                                                                    border: '1px solid #FEE2E2', 
                                                                    backgroundColor: '#FEF2F2', 
                                                                    color: '#EF4444', 
                                                                    cursor: 'pointer', 
                                                                    display: 'flex', 
                                                                    alignItems: 'center', 
                                                                    justifyContent: 'center',
                                                                    flexShrink: 0,
                                                                    transition: 'all 0.15s ease'
                                                                }}
                                                                title="Eliminar destinatario"
                                                            >
                                                                <Trash2 size={15} />
                                                            </button>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <>
                                         <div style={{ display: 'grid', gridTemplateColumns: !formData.is_corporate_parent ? '2fr 1fr 1fr' : '1fr 1fr', gap: '1.2rem' }}>
                                             <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                                                 <label style={{ fontSize: '0.65rem', fontWeight: '900', color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.02rem' }}>Modelo de Precios</label>
                                                 {agreement ? (() => {
                                                     const expiry = agreement.valid_until;
                                                     const status = (() => {
                                                         if (!expiry) return { label: 'Vigente', color: '#0D7A57', bgColor: '#EAEFEA', type: 'active' };
                                                         const diff = diffBogotaDays(getBogotaDateString(), getBogotaDateString(expiry));
                                                         if (diff < 0) return { label: 'Vencido', color: '#DC2626', bgColor: '#FEF2F2', type: 'expired' };
                                                         if (diff <= 5) {
                                                             const label = diff === 0 ? 'Vence hoy' : diff === 1 ? 'Por vencer (1 día)' : `Por vencer (${diff} días)`;
                                                             return { label, color: '#92400E', bgColor: '#FEF3C7', type: 'warning' };
                                                         }
                                                         return { label: 'Vigente', color: '#0D7A57', bgColor: '#EAEFEA', type: 'active' };
                                                     })();
                                                     
                                                     const agreementId = (() => {
                                                        const date = agreement.created_at ? new Date(agreement.created_at) : new Date();
                                                        const day = String(date.getDate()).padStart(2, '0');
                                                        const month = String(date.getMonth() + 1).padStart(2, '0');
                                                        const paddedSeq = String(agreement.quote_number).padStart(4, '0');
                                                        return `ACI ${day}${month} ${paddedSeq}`;
                                                    })();

                                                    const agreementDisplayName = (() => {
                                                        if (agreement.model_snapshot_name && agreement.model_snapshot_name.trim()) {
                                                            return agreement.model_snapshot_name.trim();
                                                        }
                                                        const date = agreement.created_at ? new Date(agreement.created_at) : new Date();
                                                        const day = String(date.getDate()).padStart(2, '0');
                                                        const month = String(date.getMonth() + 1).padStart(2, '0');
                                                        const year = String(date.getFullYear()).slice(-2);
                                                        const clientName = formData.company_name || formData.razon_social || formData.contact_name || 'Acuerdo';
                                                        return `${clientName} - ${day}-${month}-${year}`;
                                                    })();

                                                    return (
                                                        <div 
                                                            onClick={() => setIsAgreementModalOpen(true)}
                                                            title="Haga clic para ver los precios congelados del acuerdo"
                                                            style={{ 
                                                                padding: '0.75rem 1rem', 
                                                                borderRadius: THEME.radius.md, 
                                                                backgroundColor: status.bgColor, 
                                                                border: `1.5px solid ${status.type === 'expired' ? '#FCA5A5' : status.type === 'warning' ? '#FDE68A' : '#A7F3D0'}`, 
                                                                color: status.color, 
                                                                display: 'flex',
                                                                flexDirection: 'column',
                                                                gap: '0.35rem',
                                                                cursor: 'pointer',
                                                                transition: 'all 0.2s',
                                                                position: 'relative'
                                                            }}
                                                            onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 4px 12px rgba(0,0,0,0.05)'; }}
                                                            onMouseLeave={(e) => { e.currentTarget.style.transform = 'none'; e.currentTarget.style.boxShadow = 'none'; }}
                                                        >
                                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', minWidth: 0, overflow: 'hidden' }}>
                                                                    <FileText size={16} strokeWidth={2} style={{ color: THEME.colors.primary, flexShrink: 0 }} />
                                                                    <span style={{ fontWeight: '800', fontSize: '0.82rem', color: '#1E293B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={agreementDisplayName}>
                                                                        {agreementDisplayName}
                                                                    </span>
                                                                </div>
                                                                <span style={{ fontSize: '0.55rem', fontWeight: '900', padding: '2px 6px', borderRadius: '10px', backgroundColor: status.type === 'expired' ? '#FEE2E2' : status.type === 'warning' ? '#FEF3C7' : '#D1FAE5', color: status.color, textTransform: 'uppercase', flexShrink: 0 }}>
                                                                    {status.label}
                                                                </span>
                                                            </div>
                                                            <div style={{ fontSize: '0.67rem', color: '#64748B', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', marginTop: '2px' }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                                    <span style={{ fontFamily: 'monospace', fontWeight: '700', backgroundColor: '#FFFFFF', border: '1px solid #CBD5E1', padding: '1px 5px', borderRadius: '4px', fontSize: '0.62rem', color: '#334155' }}>
                                                                        {agreementId}
                                                                    </span>
                                                                    {inheritedFromParent && (
                                                                        <span style={{ fontSize: '0.6rem', color: '#0369A1', backgroundColor: '#E0F2FE', padding: '1px 5px', borderRadius: '4px', fontWeight: 'bold' }}>
                                                                            Matriz
                                                                        </span>
                                                                    )}
                                                                    <span>• Vence: {expiry ? formatBogotaDate(expiry) : 'Indefinida'}</span>
                                                                </div>
                                                                <span style={{ fontSize: '0.62rem', color: '#0D7A57', fontWeight: '800', textDecoration: 'underline', flexShrink: 0 }}>Ver Precios →</span>
                                                            </div>
                                                        </div>
                                                    );
                                                })() : (
                                                    <select 
                                                        value={formData.pricing_model_id} 
                                                        onChange={(e) => setFormData({...formData, pricing_model_id: e.target.value})} 
                                                        disabled={isReadOnly || !!formData.parent_id}
                                                        style={{ height: '34px', padding: '0 0.8rem', borderRadius: '8px', border: '1px solid #E2E8F0', fontWeight: '700', fontSize: '0.8rem', backgroundColor: (isReadOnly || !!formData.parent_id) ? '#F8FAFC' : 'white', outline: 'none', width: '100%', cursor: (isReadOnly || !!formData.parent_id) ? 'default' : 'pointer' }}
                                                    >
                                                        {formData.parent_id ? (() => {
                                                             const parent = potentialParents.find(p => p.id === formData.parent_id);
                                                             const parentModel = parent && pricingModels ? pricingModels.find(m => m.id === parent.pricing_model_id) : null;
                                                             return (
                                                                 <option value="">
                                                                     {parentModel ? `Heredado de Matriz: ${parentModel.name}` : 'Heredado de Matriz: Modelo B2C'}
                                                                 </option>
                                                             );
                                                        })() : (
                                                             <option value="">Seleccionar...</option>
                                                        )}
                                                        {!formData.parent_id && pricingModels.map(pm => <option key={pm.id} value={pm.id}>{pm.name}</option>)}
                                                    </select>
                                                )}
                                            </div>
                                            <FormField label="Días de Pago" value={formData.payment_days} onChange={(v) => setFormData({...formData, payment_days: parseInt(v) || 0})} type="number" readOnly={isReadOnly} />
                                            {!formData.is_corporate_parent && (
                                                <FormField label="Copias Rem." value={formData.remission_copies} onChange={(v) => setFormData({...formData, remission_copies: Math.max(2, parseInt(v) || 2)})} type="number" readOnly={isReadOnly} />
                                            )}
                                        </div>

                                        {/* WARNING DE ACUERDO VENCIDO O INEXISTENTE */}
                                        {loadingAgreement ? (
                                            <div style={{ padding: '0.8rem', borderRadius: '12px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', marginTop: '1rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                <Loader2 size={14} className="animate-spin" />
                                                <span style={{ fontSize: '0.75rem', color: '#64748B' }}>Buscando Acuerdo Institucional...</span>
                                            </div>
                                        ) : !agreement ? (
                                            <div style={{ 
                                                padding: '1rem', 
                                                borderRadius: THEME.radius.lg, 
                                                backgroundColor: '#FEF2F2', 
                                                border: '1.5px solid #FCA5A5', 
                                                color: '#B91C1C', 
                                                marginTop: '0.8rem',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '10px',
                                                fontFamily: THEME.typography.fontFamilySecondary
                                            }}>
                                                <AlertTriangle size={18} color="#D97706" />
                                                <span style={{ fontSize: '0.75rem', fontWeight: '700' }}>
                                                    {formData.parent_id ? 'La Casa Matriz no cuenta con un Acuerdo Institucional vigente.' : 'El cliente no cuenta con un Acuerdo Institucional vigente.'}
                                                </span>
                                            </div>
                                        ) : null}

                                        {/* CONFIGURACIÓN DE OPERACIONES Y DOCUMENTO PARA SUCURSAL */}
                                        {!formData.is_corporate_parent && (
                                            <div style={{ marginTop: '0.8rem', paddingTop: '1.2rem', borderTop: `1px dashed ${THEME.colors.border}`, display: 'grid', gridTemplateColumns: '280px 1fr', gap: '1.5rem', alignItems: 'start' }}>
                                                {/* Columna Izquierda: Canastillas + Excepciones */}
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                                                    <label style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.03rem', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                        Logística de Entrega
                                                    </label>
                                                    <div 
                                                        onClick={() => {
                                                            if (isReadOnly) return;
                                                            setFormData({...formData, needs_crates: !formData.needs_crates});
                                                        }}
                                                        style={{ 
                                                            height: '42px', padding: '0 1rem', borderRadius: THEME.radius.md, border: `1.5px solid ${formData.needs_crates ? THEME.colors.primary : THEME.colors.border}`, 
                                                            backgroundColor: formData.needs_crates ? THEME.colors.primaryLight : 'white', cursor: isReadOnly ? 'default' : 'pointer', display: 'flex', alignItems: 'center', gap: '10px', transition: 'all 0.2s',
                                                            boxShadow: formData.needs_crates ? '0 2px 6px rgba(13, 122, 87, 0.1)' : 'none',
                                                            opacity: isReadOnly ? 0.9 : 1
                                                        }}
                                                    >
                                                        <div style={{ width: '10px', height: '10px', borderRadius: '50%', backgroundColor: formData.needs_crates ? THEME.colors.primary : '#CBD5E1' }}></div>
                                                        <span style={{ fontSize: '0.72rem', fontWeight: '700', color: formData.needs_crates ? THEME.colors.textMain : THEME.colors.textSecondary, fontFamily: THEME.typography.fontFamilySecondary }}>
                                                            REQUIERE CANASTILLAS
                                                        </span>
                                                    </div>

                                                    {/* Unidad de Facturación: Kilos (Kg) vs Libras (Lb) - Escenario 254 */}
                                                    <div 
                                                        onClick={() => {
                                                            if (isReadOnly) return;
                                                            const currentUnit = formData.logistics_data?.billing_weight_unit || 'kg';
                                                            const nextUnit = currentUnit === 'lb' ? 'kg' : 'lb';
                                                            setFormData({
                                                                ...formData,
                                                                logistics_data: {
                                                                    ...(formData.logistics_data || {}),
                                                                    billing_weight_unit: nextUnit
                                                                }
                                                            });
                                                        }}
                                                        style={{ 
                                                            height: '42px', 
                                                            padding: '0 1rem', 
                                                            borderRadius: THEME.radius.md, 
                                                            border: `1.5px solid ${formData.logistics_data?.billing_weight_unit === 'lb' ? '#8B5CF6' : THEME.colors.border}`, 
                                                            backgroundColor: formData.logistics_data?.billing_weight_unit === 'lb' ? '#F5F3FF' : 'white', 
                                                            cursor: isReadOnly ? 'default' : 'pointer', 
                                                            display: 'flex', 
                                                            alignItems: 'center', 
                                                            justifyContent: 'space-between',
                                                            gap: '8px', 
                                                            transition: 'all 0.2s ease',
                                                            boxShadow: formData.logistics_data?.billing_weight_unit === 'lb' ? '0 2px 6px rgba(139, 92, 246, 0.15)' : 'none',
                                                            opacity: isReadOnly ? 0.9 : 1
                                                        }}
                                                        title="Haz clic para alternar: Unidad de facturación por defecto Kilos (KG) o Libras (LB) para este cliente"
                                                    >
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                            <Scale size={16} style={{ color: formData.logistics_data?.billing_weight_unit === 'lb' ? '#7C3AED' : '#64748B', flexShrink: 0 }} />
                                                            <span style={{ 
                                                                fontSize: '0.72rem', 
                                                                fontWeight: '700', 
                                                                color: formData.logistics_data?.billing_weight_unit === 'lb' ? '#5B21B6' : THEME.colors.textMain, 
                                                                fontFamily: THEME.typography.fontFamilySecondary 
                                                            }}>
                                                                UNIDAD FACTURACIÓN
                                                            </span>
                                                        </div>
                                                        <span style={{
                                                            fontSize: '0.62rem',
                                                            fontWeight: '800',
                                                            padding: '2px 8px',
                                                            borderRadius: '9999px',
                                                            backgroundColor: formData.logistics_data?.billing_weight_unit === 'lb' ? '#DDD6FE' : '#F1F5F9',
                                                            color: formData.logistics_data?.billing_weight_unit === 'lb' ? '#5B21B6' : '#475569',
                                                            border: `1px solid ${formData.logistics_data?.billing_weight_unit === 'lb' ? '#C4B5FD' : '#CBD5E1'}`,
                                                            textTransform: 'uppercase',
                                                            letterSpacing: '0.04em'
                                                        }}>
                                                            {formData.logistics_data?.billing_weight_unit === 'lb' ? 'LIBRAS (LB)' : 'KILOS (KG)'}
                                                        </span>
                                                    </div>

                                                    <button 
                                                        type="button"
                                                        onClick={() => setIsExceptionsModalOpen(true)}
                                                        style={{ 
                                                            width: '100%',
                                                            backgroundColor: 'white', 
                                                            color: THEME.colors.textMain, 
                                                            border: `1px solid ${THEME.colors.border}`, 
                                                            padding: '0.65rem 1rem', 
                                                            borderRadius: THEME.radius.md, 
                                                            fontSize: '0.72rem', 
                                                            fontWeight: '700', 
                                                            cursor: 'pointer',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            gap: '6px',
                                                            fontFamily: THEME.typography.fontFamilySecondary,
                                                            transition: 'all 0.2s'
                                                        }}
                                                        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = THEME.colors.primaryLight; e.currentTarget.style.borderColor = THEME.colors.primary; }}
                                                        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'white'; e.currentTarget.style.borderColor = THEME.colors.border; }}
                                                    >
                                                        <Sliders size={14} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /> EXCEPCIONES Y NOTAS (PICKING)
                                                        {exceptionCount > 0 && (
                                                            <span style={{ backgroundColor: THEME.colors.primary, color: 'white', padding: '2px 7px', borderRadius: '20px', fontSize: '0.68rem', marginLeft: '4px', fontWeight: '800' }}>
                                                                {exceptionCount}
                                                            </span>
                                                        )}
                                                    </button>
                                                </div>

                                                {/* Columna Derecha: Tarjetas Tipo de Documento */}
                                                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                                                       <div style={{ gridColumn: 'span 2', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                                         <label style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.03rem', fontFamily: THEME.typography.fontFamilySecondary }}>
                                             {formData.is_corporate_parent ? 'Configuración de Documento Base para Sucursales' : 'Configuración de Documento (Excluyente)'}
                                         </label>
                                         <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: '0.5rem' }}>
                                             {[
                                                 { id: 'batch_remission', label: 'Facturación por Lotes', icon: Layers, doc: 'batch_remission', withPrices: true, print: true },
                                                 { id: 'invoice_printed', label: 'Factura Impresa', icon: Printer, doc: 'invoice', withPrices: true, print: true },
                                                 { id: 'remission_prices', label: 'Remisión con Precios', icon: FileText, doc: 'remission', withPrices: true, print: true },
                                                 { id: 'remission_no_prices', label: 'Remisión sin Precios', icon: FileText, doc: 'remission', withPrices: false, print: true },
                                                 { id: 'remission_gift', label: 'Remisión Obsequio', icon: Gift, doc: 'gift_remission', withPrices: false, print: true }
                                             ].map((opt) => {
                                                 const isActive = opt.doc === 'gift_remission'
                                                     ? formData.document_type === 'gift_remission'
                                                     : opt.doc === 'batch_remission'
                                                         ? formData.document_type === 'batch_remission'
                                                         : (formData.document_type === opt.doc && (opt.doc === 'invoice' ? formData.print_invoice === opt.print : (formData.document_type !== 'gift_remission' && formData.remission_with_prices === opt.withPrices)));
                                                 const IconComponent = opt.icon;
                                                 
                                                 return (
                                                     <div 
                                                         key={opt.id}
                                                         onClick={() => {
                                                             if (isReadOnly) return;
                                                             if (opt.doc === 'gift_remission') {
                                                                 setFormData({
                                                                     ...formData,
                                                                     document_type: 'gift_remission',
                                                                     remission_with_prices: false,
                                                                     print_invoice: true
                                                                 });
                                                             } else if (opt.doc === 'batch_remission') {
                                                                 setFormData({
                                                                     ...formData,
                                                                     document_type: 'batch_remission',
                                                                     remission_with_prices: true,
                                                                     print_invoice: true,
                                                                     logistics_data: {
                                                                         ...(formData.logistics_data || {}),
                                                                         is_batch_accumulated: true
                                                                     }
                                                                 });
                                                             } else {
                                                                 setFormData({
                                                                     ...formData,
                                                                     document_type: opt.doc,
                                                                     remission_with_prices: opt.withPrices,
                                                                     print_invoice: opt.print
                                                                 });
                                                             }
                                                         }}
                                                         style={{
                                                             padding: '0.6rem 0.4rem',
                                                             borderRadius: THEME.radius.md,
                                                             border: `1.5px solid ${isActive ? THEME.colors.primary : THEME.colors.border}`,
                                                             backgroundColor: isActive ? THEME.colors.primaryLight : 'white',
                                                             cursor: isReadOnly ? 'default' : 'pointer',
                                                             display: 'flex',
                                                             flexDirection: 'column',
                                                             alignItems: 'center',
                                                             justifyContent: 'center',
                                                             gap: '6px',
                                                             transition: 'all 0.2s',
                                                             boxShadow: isActive ? '0 2px 6px rgba(13, 122, 87, 0.1)' : 'none',
                                                             opacity: isReadOnly ? 0.8 : 1,
                                                             minHeight: '75px',
                                                             fontFamily: THEME.typography.fontFamilySecondary
                                                         }}
                                                     >
                                                         <IconComponent size={18} strokeWidth={1.5} style={{ color: isActive ? THEME.colors.primary : THEME.colors.textSecondary }} />
                                                         <div style={{ fontSize: '0.62rem', fontWeight: '700', color: isActive ? THEME.colors.textMain : THEME.colors.textSecondary, textAlign: 'center', lineHeight: '1.1' }}>{opt.label}</div>
                                                     </div>
                                                 );
                                             })}
                                         </div>
                                     </div>
                                                </div>
                                            </div>
                                        )}
                                    </>
                                )}
                            </div>
                        </section>

                        {/* BLOQUE: HISTORIAL Y MEDIOS DE PAGO (EXCLUSIVO CLIENTE HOGAR / B2C) */}
                        {isB2C && (
                            <section style={{ backgroundColor: 'white', padding: '1.75rem', borderRadius: '24px', border: '1px solid #E2E8F0', boxShadow: '0 2px 8px rgba(0,0,0,0.02)' }}>
                                {/* Header con Icono y Título */}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.5rem', flexWrap: 'wrap', gap: '10px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                        <div style={{ width: '38px', height: '38px', backgroundColor: '#EDE9FE', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                            <CreditCard size={20} style={{ color: '#7C3AED' }} />
                                        </div>
                                        <div>
                                            <h4 style={{ fontSize: '0.98rem', fontWeight: '900', color: '#1E293B', margin: 0 }}>HISTORIAL Y MEDIOS DE PAGO (HOGAR)</h4>
                                            <p style={{ fontSize: '0.74rem', color: '#64748B', margin: 0 }}>Registro de transacciones pasarela Wompi, pagos contra entrega y método habitual</p>
                                        </div>
                                    </div>

                                    {/* Filtro Rápido */}
                                    <div style={{ display: 'flex', gap: '6px' }}>
                                        <button
                                            type="button"
                                            onClick={() => setPaymentFilter('all')}
                                            style={{
                                                padding: '4px 10px',
                                                borderRadius: '8px',
                                                border: `1px solid ${paymentFilter === 'all' ? '#7C3AED' : '#E2E8F0'}`,
                                                backgroundColor: paymentFilter === 'all' ? '#EDE9FE' : 'white',
                                                color: paymentFilter === 'all' ? '#6D28D9' : '#64748B',
                                                fontSize: '0.72rem',
                                                fontWeight: '700',
                                                cursor: 'pointer'
                                            }}
                                        >
                                            Todos ({clientPayments.length})
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setPaymentFilter('wompi')}
                                            style={{
                                                padding: '4px 10px',
                                                borderRadius: '8px',
                                                border: `1px solid ${paymentFilter === 'wompi' ? '#7C3AED' : '#E2E8F0'}`,
                                                backgroundColor: paymentFilter === 'wompi' ? '#EDE9FE' : 'white',
                                                color: paymentFilter === 'wompi' ? '#6D28D9' : '#64748B',
                                                fontSize: '0.72rem',
                                                fontWeight: '700',
                                                cursor: 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '4px'
                                            }}
                                        >
                                            <ShieldCheck size={12} /> Wompi ({clientPayments.filter(p => p.payment_method === 'wompi').length})
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setPaymentFilter('contra_entrega')}
                                            style={{
                                                padding: '4px 10px',
                                                borderRadius: '8px',
                                                border: `1px solid ${paymentFilter === 'contra_entrega' ? '#0D7A57' : '#E2E8F0'}`,
                                                backgroundColor: paymentFilter === 'contra_entrega' ? '#EAEFEA' : 'white',
                                                color: paymentFilter === 'contra_entrega' ? '#0D7A57' : '#64748B',
                                                fontSize: '0.72rem',
                                                fontWeight: '700',
                                                cursor: 'pointer',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '4px'
                                            }}
                                        >
                                            <Truck size={12} /> Contra Entrega ({clientPayments.filter(p => p.payment_method === 'contra_entrega').length})
                                        </button>
                                    </div>
                                </div>

                                {/* 1. Selector de Medio de Pago Habitual / Preferido */}
                                <div style={{ backgroundColor: '#F8FAFC', padding: '1.2rem', borderRadius: '16px', border: '1px solid #E2E8F0', marginBottom: '1.5rem' }}>
                                    <span style={{ fontSize: '0.72rem', fontWeight: '800', color: '#475569', display: 'block', textTransform: 'uppercase', letterSpacing: '0.03rem', marginBottom: '0.8rem' }}>
                                        Medio de Pago Habitual / Preferido para este Cliente
                                    </span>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '1rem' }}>
                                        {/* Wompi Card */}
                                        <div 
                                            onClick={() => !isReadOnly && setFormData({ ...formData, preferred_payment_method: 'wompi' })}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '12px',
                                                padding: '1rem',
                                                borderRadius: '12px',
                                                border: `2px solid ${formData.preferred_payment_method === 'wompi' ? '#7C3AED' : '#E2E8F0'}`,
                                                backgroundColor: formData.preferred_payment_method === 'wompi' ? '#F5F3FF' : 'white',
                                                cursor: isReadOnly ? 'default' : 'pointer',
                                                transition: 'all 0.2s',
                                                boxShadow: formData.preferred_payment_method === 'wompi' ? '0 2px 8px rgba(124, 58, 237, 0.12)' : 'none'
                                            }}
                                        >
                                            <div style={{ width: '34px', height: '34px', borderRadius: '8px', backgroundColor: formData.preferred_payment_method === 'wompi' ? '#7C3AED' : '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                <ShieldCheck size={18} style={{ color: formData.preferred_payment_method === 'wompi' ? 'white' : '#64748B' }} />
                                            </div>
                                            <div>
                                                <div style={{ fontWeight: '800', fontSize: '0.84rem', color: formData.preferred_payment_method === 'wompi' ? '#5B21B6' : '#1E293B' }}>
                                                    Pasarela Wompi
                                                </div>
                                                <div style={{ fontSize: '0.7rem', color: '#64748B' }}>
                                                    PSE, Tarjetas de Crédito/Débito, Nequi, Bancolombia
                                                </div>
                                            </div>
                                        </div>

                                        {/* Contra Entrega Card */}
                                        <div 
                                            onClick={() => !isReadOnly && setFormData({ ...formData, preferred_payment_method: 'contra_entrega' })}
                                            style={{
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '12px',
                                                padding: '1rem',
                                                borderRadius: '12px',
                                                border: `2px solid ${formData.preferred_payment_method === 'contra_entrega' ? '#0D7A57' : '#E2E8F0'}`,
                                                backgroundColor: formData.preferred_payment_method === 'contra_entrega' ? '#EAEFEA' : 'white',
                                                cursor: isReadOnly ? 'default' : 'pointer',
                                                transition: 'all 0.2s',
                                                boxShadow: formData.preferred_payment_method === 'contra_entrega' ? '0 2px 8px rgba(13, 122, 87, 0.12)' : 'none'
                                            }}
                                        >
                                            <div style={{ width: '34px', height: '34px', borderRadius: '8px', backgroundColor: formData.preferred_payment_method === 'contra_entrega' ? '#0D7A57' : '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                <Truck size={18} style={{ color: formData.preferred_payment_method === 'contra_entrega' ? 'white' : '#64748B' }} />
                                            </div>
                                            <div>
                                                <div style={{ fontWeight: '800', fontSize: '0.84rem', color: formData.preferred_payment_method === 'contra_entrega' ? '#065F46' : '#1E293B' }}>
                                                    Pago Contra Entrega
                                                </div>
                                                <div style={{ fontSize: '0.7rem', color: '#64748B' }}>
                                                    Efectivo o Datáfono físico al momento de la entrega en puerta
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* 2. Tarjetas KPI de Resumen */}
                                {(() => {
                                    const totalPaid = clientPayments
                                        .filter(p => p.payment_status === 'approved' || p.payment_status === 'Pagado')
                                        .reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
                                    const wompiCount = clientPayments.filter(p => p.payment_method === 'wompi').length;
                                    const contraEntregaCount = clientPayments.filter(p => p.payment_method === 'contra_entrega').length;
                                    const totalCount = clientPayments.length;
                                    const pctWompi = totalCount > 0 ? Math.round((wompiCount / totalCount) * 100) : 0;
                                    const pctContra = totalCount > 0 ? Math.round((contraEntregaCount / totalCount) * 100) : 0;

                                    return (
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '1rem', marginBottom: '1.5rem' }}>
                                            <div style={{ backgroundColor: '#F8FAFC', padding: '1rem 1.25rem', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
                                                <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase' }}>Total Pagado Histórico</span>
                                                <div style={{ fontSize: '1.35rem', fontWeight: '900', color: '#0F172A', marginTop: '0.2rem' }}>
                                                    {formatMoney(totalPaid)}
                                                </div>
                                                <span style={{ fontSize: '0.68rem', color: '#10B981', fontWeight: '700' }}>
                                                    {clientPayments.filter(p => p.payment_status === 'approved' || p.payment_status === 'Pagado').length} pagos confirmados
                                                </span>
                                            </div>

                                            <div style={{ backgroundColor: '#F8FAFC', padding: '1rem 1.25rem', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
                                                <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase' }}>Distribución de Medios</span>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '0.4rem' }}>
                                                    <span style={{ padding: '2px 8px', borderRadius: '6px', backgroundColor: '#EDE9FE', color: '#6D28D9', fontSize: '0.75rem', fontWeight: '800' }}>
                                                        Wompi: {pctWompi}%
                                                    </span>
                                                    <span style={{ padding: '2px 8px', borderRadius: '6px', backgroundColor: '#EAEFEA', color: '#0D7A57', fontSize: '0.75rem', fontWeight: '800' }}>
                                                        Contra Entrega: {pctContra}%
                                                    </span>
                                                </div>
                                                <span style={{ fontSize: '0.68rem', color: '#64748B', marginTop: '4px', display: 'block' }}>
                                                    {totalCount} transacciones en total
                                                </span>
                                            </div>

                                            <div style={{ backgroundColor: '#F8FAFC', padding: '1rem 1.25rem', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
                                                <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase' }}>Estado de Pagos</span>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '0.4rem' }}>
                                                    <span style={{ padding: '2px 8px', borderRadius: '6px', backgroundColor: '#DCFCE7', color: '#15803D', fontSize: '0.75rem', fontWeight: '800' }}>
                                                        {clientPayments.filter(p => p.payment_status === 'approved' || p.payment_status === 'Pagado').length} Pagados
                                                    </span>
                                                    <span style={{ padding: '2px 8px', borderRadius: '6px', backgroundColor: '#FEF3C7', color: '#92400E', fontSize: '0.75rem', fontWeight: '800' }}>
                                                        {clientPayments.filter(p => p.payment_status === 'pending' || p.payment_status === 'Pendiente').length} Pendientes
                                                    </span>
                                                </div>
                                                <span style={{ fontSize: '0.68rem', color: '#64748B', marginTop: '4px', display: 'block' }}>
                                                    Monitoreo en tiempo real
                                                </span>
                                            </div>
                                        </div>
                                    );
                                })()}

                                {/* 3. Tabla de Transacciones */}
                                {loadingPayments ? (
                                    <div style={{ padding: '2rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>
                                        <Loader2 size={20} className="animate-spin" style={{ margin: '0 auto 8px' }} />
                                        Cargando historial de pagos...
                                    </div>
                                ) : (() => {
                                    const filtered = clientPayments.filter(p => {
                                        if (paymentFilter === 'all') return true;
                                        return p.payment_method === paymentFilter;
                                    });

                                    if (filtered.length === 0) {
                                        return (
                                            <div style={{ padding: '2rem', backgroundColor: '#F8FAFC', borderRadius: '16px', border: '1px dashed #CBD5E1', textAlign: 'center', color: '#94A3B8', fontSize: '0.8rem' }}>
                                                <CreditCard size={24} style={{ color: '#94A3B8', margin: '0 auto 6px', display: 'block' }} />
                                                <span>No hay transacciones registradas con el filtro seleccionado.</span>
                                            </div>
                                        );
                                    }

                                    return (
                                        <div style={{ overflowX: 'auto', border: '1px solid #E2E8F0', borderRadius: '16px' }}>
                                            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.78rem', textAlign: 'left', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                <thead>
                                                    <tr style={{ backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', color: '#64748B', fontWeight: '800' }}>
                                                        <th style={{ padding: '0.75rem 1rem' }}>Fecha / Hora</th>
                                                        <th style={{ padding: '0.75rem 1rem' }}>Pedido</th>
                                                        <th style={{ padding: '0.75rem 1rem' }}>Medio de Pago</th>
                                                        <th style={{ padding: '0.75rem 1rem', textAlign: 'right' }}>Monto</th>
                                                        <th style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>Estado</th>
                                                        <th style={{ padding: '0.75rem 1rem' }}>Comprobante / Detalle</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {filtered.map((item, idx) => {
                                                        const isWompi = item.payment_method === 'wompi';
                                                        const isApproved = item.payment_status === 'approved' || item.payment_status === 'Pagado';
                                                        
                                                        return (
                                                            <tr key={idx} style={{ borderBottom: '1px solid #F1F5F9', backgroundColor: idx % 2 === 0 ? 'white' : '#FAFAFA' }}>
                                                                {/* Fecha */}
                                                                <td style={{ padding: '0.75rem 1rem', color: '#334155', fontWeight: '600', whiteSpace: 'nowrap' }}>
                                                                    {item.created_at ? new Date(item.created_at).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' }) : '---'}
                                                                </td>

                                                                {/* Pedido */}
                                                                <td style={{ padding: '0.75rem 1rem' }}>
                                                                    {item.sequence_id ? (
                                                                        <span style={{ padding: '3px 8px', borderRadius: '6px', backgroundColor: '#F1F5F9', color: '#0F172A', fontWeight: '800', fontSize: '0.74rem' }}>
                                                                            #{item.sequence_id}
                                                                        </span>
                                                                    ) : (
                                                                        <span style={{ color: '#94A3B8', fontStyle: 'italic' }}>Directo</span>
                                                                    )}
                                                                </td>

                                                                {/* Medio de Pago */}
                                                                <td style={{ padding: '0.75rem 1rem' }}>
                                                                    {isWompi ? (
                                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '3px 9px', borderRadius: '6px', backgroundColor: '#EDE9FE', color: '#6D28D9', fontWeight: '800', fontSize: '0.72rem' }}>
                                                                            <ShieldCheck size={13} /> Wompi (Pasarela)
                                                                        </span>
                                                                    ) : (
                                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '3px 9px', borderRadius: '6px', backgroundColor: '#EAEFEA', color: '#0D7A57', fontWeight: '800', fontSize: '0.72rem' }}>
                                                                            <Truck size={13} /> Contra Entrega
                                                                        </span>
                                                                    )}
                                                                </td>

                                                                {/* Monto */}
                                                                <td style={{ padding: '0.75rem 1rem', textAlign: 'right', fontWeight: '900', color: '#0F172A', fontSize: '0.84rem', whiteSpace: 'nowrap' }}>
                                                                    {formatMoney(item.amount)}
                                                                </td>

                                                                {/* Estado */}
                                                                <td style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>
                                                                    {isApproved ? (
                                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '2px 8px', borderRadius: '6px', backgroundColor: '#DCFCE7', color: '#15803D', fontWeight: '800', fontSize: '0.7rem' }}>
                                                                            <CheckCircle2 size={12} /> Aprobado
                                                                        </span>
                                                                    ) : (
                                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '2px 8px', borderRadius: '6px', backgroundColor: '#FEF3C7', color: '#92400E', fontWeight: '800', fontSize: '0.7rem' }}>
                                                                            <Clock size={12} /> Pendiente
                                                                        </span>
                                                                    )}
                                                                </td>

                                                                {/* Comprobante / Detalle */}
                                                                <td style={{ padding: '0.75rem 1rem', color: '#64748B', fontSize: '0.72rem' }}>
                                                                    {item.transaction_id ? (
                                                                        <span style={{ fontFamily: 'monospace', fontWeight: '700', color: '#475569' }}>
                                                                            ID: {item.transaction_id}
                                                                        </span>
                                                                    ) : item.notes ? (
                                                                        <span title={item.notes} style={{ maxWidth: '220px', display: 'inline-block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                            {item.notes.replace(/\[PEDIDO CORREO\][\s\S]*/, 'Pedido cargado por correo')}
                                                                        </span>
                                                                    ) : (
                                                                        <span>Pago en entrega en domicilio</span>
                                                                    )}
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        </div>
                                    );
                                })()}
                            </section>
                        )}

                        {/* BLOQUE: CONTACTO OPERATIVO (COMMON) */}
                        {!isB2C && (
                            <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: THEME.radius.xl, border: `1px solid ${THEME.colors.border}` }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.2rem' }}>
                                    <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Phone size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                    <h4 style={{ fontSize: '0.9rem', fontWeight: '600', color: THEME.colors.textMain, margin: 0, fontFamily: THEME.typography.fontFamilyMain }}>CONTACTO OPERATIVO (ÁREA DE COMPRAS)</h4>
                                </div>
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: '1.2rem' }}>
                                    <FormField 
                                        label="Nombre(s) del Contacto" 
                                        placeholder="Ej: Carlos Andrés"
                                        value={contactFirstName} 
                                        onChange={(v) => {
                                            setContactFirstName(v);
                                            const combined = `${v.trim()} ${contactLastName.trim()}`.trim();
                                            setFormData(prev => ({ ...prev, contact_name: combined }));
                                        }} 
                                        required 
                                        readOnly={isReadOnly} 
                                    />
                                    <FormField 
                                        label="Apellido(s) del Contacto" 
                                        placeholder="Ej: Gómez Rodríguez"
                                        value={contactLastName} 
                                        onChange={(v) => {
                                            setContactLastName(v);
                                            const combined = `${contactFirstName.trim()} ${v.trim()}`.trim();
                                            setFormData(prev => ({ ...prev, contact_name: combined }));
                                        }} 
                                        required 
                                        readOnly={isReadOnly} 
                                    />
                                    <FormField 
                                        label="WhatsApp" 
                                        placeholder="Ej: 321 459 7664"
                                        value={formData.phone} 
                                        onChange={(v) => setFormData(prev => ({ ...prev, phone: v }))} 
                                        required 
                                        readOnly={isReadOnly} 
                                    />
                                    <FormField 
                                        label="Email Contacto" 
                                        placeholder="compras@cliente.com"
                                        value={formData.contact_email} 
                                        onChange={(v) => setFormData(prev => ({ ...prev, contact_email: v }))} 
                                        readOnly={isReadOnly} 
                                    />
                                </div>
                            </section>
                        )}

                            {/* BLOQUE: UBICACIÓN Y LOGÍSTICA (SOLO SUCURSAL) */}
                            {!formData.is_corporate_parent && (
                                <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: THEME.radius.xl, border: `1px solid ${THEME.colors.border}` }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.2rem', borderBottom: `1px solid ${THEME.colors.border}`, paddingBottom: '0.8rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                            <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><MapPin size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                            <h4 style={{ fontSize: '0.9rem', fontWeight: '600', color: THEME.colors.textMain, margin: 0, fontFamily: THEME.typography.fontFamilyMain }}>LOCALIZACIÓN OPERATIVA</h4>
                                        </div>
                                        {!isReadOnly && (
                                            <button 
                                                type="button" 
                                                onClick={() => handleGeocode()} 
                                                disabled={geocoding} 
                                                style={{ 
                                                    backgroundColor: THEME.colors.primary, 
                                                    color: 'white', 
                                                    border: 'none', 
                                                    padding: '0.5rem 1.2rem', 
                                                    borderRadius: THEME.radius.md, 
                                                    fontSize: '0.75rem', 
                                                    fontWeight: '600', 
                                                    cursor: 'pointer',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    gap: '6px',
                                                    fontFamily: THEME.typography.fontFamilySecondary,
                                                    transition: 'all 0.2s'
                                                }}
                                                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = THEME.colors.primaryHover}
                                                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = THEME.colors.primary}
                                                title="Hacer clic para georreferenciar en Google Maps"
                                            >
                                                {geocoding ? (
                                                    <>
                                                        <Loader2 size={14} className="animate-spin" /> Localizando en mapa...
                                                    </>
                                                ) : (
                                                    <>
                                                        <MapPin size={14} /> Ubicar en Mapa (Google Maps)
                                                    </>
                                                )}
                                            </button>
                                        )}
                                    </div>

                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.5fr', gap: '2rem' }}>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr', gap: '1rem' }}>
                                                <div>
                                                    <label style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, marginBottom: '0.4rem', display: 'block', textTransform: 'uppercase', fontFamily: THEME.typography.fontFamilySecondary }}>DIRECCIÓN PRINCIPAL (Calle/Cra/Num)</label>
                                                    <input 
                                                        type="text" 
                                                        value={formData.address} 
                                                        onChange={(e) => setFormData({...formData, address: e.target.value})}
                                                        onBlur={(e) => {
                                                            const val = e.target.value.trim();
                                                            if (
                                                                val.length >= 6 &&
                                                                formData.geocoding_status !== 'manual' &&
                                                                (!formData.latitude || formData.geocoding_status !== 'verified')
                                                            ) {
                                                                handleGeocode(val);
                                                            }
                                                        }}
                                                        onKeyDown={(e) => {
                                                            if (e.key === 'Enter') {
                                                                e.preventDefault();
                                                                handleGeocode();
                                                            }
                                                        }}
                                                        placeholder="Ej: AV CRA 68 # 90-88 o CRA 12D 32 44 Sur"
                                                        readOnly={isReadOnly}
                                                        style={{ width: '100%', height: '34px', padding: '0 0.6rem', borderRadius: '8px', border: `1px solid ${THEME.colors.border}`, fontWeight: '600', fontSize: '0.8rem', backgroundColor: isReadOnly ? '#F8FAFC' : 'white', cursor: isReadOnly ? 'default' : 'text', fontFamily: THEME.typography.fontFamilySecondary, outline: 'none' }}
                                                    />
                                                </div>
                                                <div>
                                                    <label style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, marginBottom: '0.4rem', display: 'block', textTransform: 'uppercase', fontFamily: THEME.typography.fontFamilySecondary }}>COMPLEMENTO (Local/Of/Torre)</label>
                                                    <input 
                                                        type="text" 
                                                        value={formData.address_complement} 
                                                        onChange={(e) => setFormData({...formData, address_complement: e.target.value})}
                                                        placeholder="Ej: Local 1-006"
                                                        readOnly={isReadOnly}
                                                        style={{ width: '100%', height: '34px', padding: '0 0.6rem', borderRadius: '8px', border: `1px solid ${THEME.colors.border}`, fontWeight: '600', fontSize: '0.8rem', backgroundColor: isReadOnly ? '#F8FAFC' : 'white', cursor: isReadOnly ? 'default' : 'text', fontFamily: THEME.typography.fontFamilySecondary, outline: 'none' }}
                                                    />
                                                </div>
                                            </div>

                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                                                <FormField label="Ciudad/Mnpio" value={formData.municipality} onChange={(v: string) => setFormData({...formData, municipality: v, city: v})} readOnly={isReadOnly} />
                                                <FormField label="Departamento" value={formData.department} onChange={(v: string) => setFormData({...formData, department: v})} readOnly={isReadOnly} />
                                            </div>

                                            {/* PANEL DE GEOCERCAS MANUAL */}
                                            <div style={{ backgroundColor: '#F8FAFC', padding: '1rem', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}` }}>
                                                <div style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, marginBottom: '0.8rem', letterSpacing: '0.05rem', fontFamily: THEME.typography.fontFamilySecondary }}>GEOCERCAS (LAT/LNG)</div>
                                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.2rem' }}>
                                                    <FormField label="LAT" value={formData.latitude} onChange={(v) => setFormData({...formData, latitude: v, geocoding_status: 'manual'})} readOnly={isReadOnly} />
                                                    <FormField label="LNG" value={formData.longitude} onChange={(v) => setFormData({...formData, longitude: v, geocoding_status: 'manual'})} readOnly={isReadOnly} />
                                                </div>
                                                {!isReadOnly && (
                                                    <div style={{ marginTop: '0.6rem', fontSize: '0.65rem', fontWeight: '600', color: '#D97706', display: 'flex', alignItems: 'center', gap: '4px', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                        <AlertTriangle size={12} /> AJUSTE MANUAL (VERIFICA EN MAPA)
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                            <div style={{ height: '300px', width: '100%', borderRadius: THEME.radius.lg, overflow: 'hidden', border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.md, position: 'relative' }}>
                                                <div ref={mapRef} style={{ width: '100%', height: '100%' }}></div>
                                                {!formData.latitude && (
                                                    <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(255,255,255,0.7)', backdropFilter: 'blur(4px)', zIndex: 10 }}>
                                                        <div style={{ fontSize: '1rem', fontWeight: '600', color: THEME.colors.textMain, marginBottom: '4px', fontFamily: THEME.typography.fontFamilyMain }}>Esperando dirección...</div>
                                                        <div style={{ fontSize: '0.75rem', color: THEME.colors.textSecondary, fontWeight: '500', fontFamily: THEME.typography.fontFamilySecondary }}>Escribe la dirección para ubicarla en el mapa o haz clic en "Ubicar en Mapa"</div>
                                                    </div>
                                                )}
                                            </div>
                                            {formData.latitude && formData.longitude && (
                                                <div style={{ backgroundColor: '#ECFDF5', padding: '0.65rem 0.85rem', borderRadius: THEME.radius.md, fontSize: '0.72rem', color: '#047857', fontWeight: '700', border: '1px solid #A7F3D0', display: 'flex', alignItems: 'center', gap: '6px', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                    <CheckCircle2 size={14} style={{ color: '#059669', flexShrink: 0 }} />
                                                    <span>Geocerca confirmada para despacho y TMS (Lat: {formData.latitude}, Lng: {formData.longitude})</span>
                                                </div>
                                            )}
                                            {!isReadOnly && (
                                                <div style={{ backgroundColor: THEME.colors.primaryLight, padding: '0.8rem', borderRadius: THEME.radius.md, fontSize: '0.7rem', color: THEME.colors.primary, fontWeight: '600', border: `1px solid ${THEME.colors.primary}33`, display: 'flex', alignItems: 'center', gap: '6px', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                    <Sparkles size={12} /> Tip: Puedes arrastrar el marcador rojo en el mapa para ajustar el punto de entrega exacto si la dirección es ambigua.
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                </section>
                            )}

                            {/* BLOQUE: RESTRICCIONES Y OPERACIÓN LOGÍSTICA (SOLO SUCURSAL) */}
                            {!formData.is_corporate_parent && (
                                <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: THEME.radius.xl, border: `1px solid ${THEME.colors.border}` }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.2rem' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                            <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Sliders size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                            <div>
                                                <h4 style={{ fontSize: '0.9rem', fontWeight: '600', color: THEME.colors.textMain, margin: 0, fontFamily: THEME.typography.fontFamilyMain }}>RESTRICCIONES Y OPERACIÓN LOGÍSTICA</h4>
                                                <p style={{ fontSize: '0.75rem', color: THEME.colors.textSecondary, margin: 0, fontWeight: '400', fontFamily: THEME.typography.fontFamilySecondary }}>Configura las franjas horarias para el optimizador de rutas.</p>
                                            </div>
                                        </div>
                                        {!isReadOnly && (
                                            <button 
                                                type="button" 
                                                onClick={() => {
                                                    if (!formData.delivery_restrictions) return window.showToast?.('Escribe algo primero', 'info');
                                                    const parsed = parseLogisticsText(formData.delivery_restrictions);
                                                    if (!allowSundayDeliveries) {
                                                        parsed.days = parsed.days.filter((d: number) => d !== 0 && d !== 7);
                                                        parsed.allowed_days = parsed.allowed_days.filter((d: number) => d !== 7);
                                                    }
                                                    setFormData({ ...formData, logistics_data: parsed });
                                                    window.showToast?.('IA: Franja actualizada según el texto', 'info');
                                                }}
                                                style={{ 
                                                    backgroundColor: 'white', 
                                                    color: THEME.colors.textMain, 
                                                    border: `1px solid ${THEME.colors.border}`, 
                                                    padding: '0.5rem 1rem', 
                                                    borderRadius: THEME.radius.md, 
                                                    fontSize: '0.75rem', 
                                                    fontWeight: '600', 
                                                    cursor: 'pointer', 
                                                    display: 'flex', 
                                                    alignItems: 'center', 
                                                    gap: '6px',
                                                    fontFamily: THEME.typography.fontFamilySecondary,
                                                    transition: 'all 0.2s'
                                                }}
                                                onMouseEnter={(e) => {
                                                    e.currentTarget.style.borderColor = THEME.colors.borderActive;
                                                    e.currentTarget.style.backgroundColor = THEME.colors.primaryLight;
                                                }}
                                                onMouseLeave={(e) => {
                                                    e.currentTarget.style.borderColor = THEME.colors.border;
                                                    e.currentTarget.style.backgroundColor = 'white';
                                                }}
                                            >
                                                <Sparkles size={14} style={{ color: THEME.colors.primary }} /> Autodiagnóstico IA
                                            </button>
                                        )}
                                    </div>

                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr', gap: '2rem' }}>
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                                            <div>
                                                <label style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, textTransform: 'uppercase', marginBottom: '0.4rem', display: 'block', fontFamily: THEME.typography.fontFamilySecondary }}>Instrucciones Naturales (Voz o Texto)</label>
                                                <textarea 
                                                    value={formData.delivery_restrictions} 
                                                    onChange={(e) => setFormData({...formData, delivery_restrictions: e.target.value})} 
                                                    placeholder="Ej: 'Entregar todos los días antes de las 9:30 AM, menos los jueves'..."
                                                    readOnly={isReadOnly}
                                                    style={{ width: '100%', padding: '0.8rem', borderRadius: '8px', border: `1px solid ${THEME.colors.border}`, minHeight: '120px', outline: 'none', fontWeight: '400', fontSize: '0.85rem', resize: 'none', backgroundColor: isReadOnly ? '#F8FAFC' : 'white', lineHeight: '1.5', cursor: isReadOnly ? 'default' : 'text', fontFamily: THEME.typography.fontFamilySecondary }} 
                                                />
                                                {!isReadOnly && (
                                                    <div style={{ marginTop: '0.6rem', padding: '0.6rem 0.8rem', backgroundColor: THEME.colors.primaryLight, borderRadius: THEME.radius.md, fontSize: '0.7rem', color: THEME.colors.primary, fontWeight: '600', border: `1px solid ${THEME.colors.primary}33`, display: 'flex', alignItems: 'center', gap: '6px', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                        <Sparkles size={12} /> Tip: Describe las condiciones de entrega y usa el Autodiagnóstico para generar el JSON técnico automáticamente.
                                                    </div>
                                                )}
                                            </div>

                                            {formData.logistics_data?.allowed_days?.length > 0 && (
                                                <div style={{ backgroundColor: THEME.colors.primaryLight, padding: '1rem 1.2rem', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, display: 'flex', alignItems: 'center', gap: '12px' }}>
                                                    <div style={{ width: '36px', height: '36px', backgroundColor: 'white', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm }}><Cpu size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                                    <div>
                                                        <div style={{ fontSize: '0.6rem', fontWeight: '600', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05rem', marginBottom: '2px', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                            FRANJA IA GENERADA (JSON ACTIVO)
                                                        </div>
                                                        <div style={{ fontSize: '0.85rem', fontWeight: '600', color: THEME.colors.textMain, fontFamily: THEME.typography.fontFamilyMain }}>
                                                            {formatTimeWindow(formData.logistics_data)}
                                                        </div>
                                                    </div>
                                                </div>
                                            )}
                                        </div>

                                        <div style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm }}>
                                            <div style={{ marginBottom: '1.2rem' }}>
                                                <label style={{ fontSize: '0.7rem', fontWeight: '600', color: THEME.colors.textSecondary, display: 'block', marginBottom: '0.8rem', textTransform: 'uppercase', fontFamily: THEME.typography.fontFamilySecondary }}>DÍAS PERMITIDOS</label>
                                                <div style={{ display: 'flex', gap: '8px' }}>
                                                    {['L', 'M', 'X', 'J', 'V', 'S', 'D'].map((day, idx) => {
                                                        const isSunday = idx + 1 === 7;
                                                        const isSundayBlocked = isSunday && !allowSundayDeliveries;

                                                        let days = formData.logistics_data?.allowed_days || [];
                                                        if (isSundayBlocked && days.includes(7)) {
                                                            days = days.filter((d: number) => d !== 7);
                                                        }
                                                        const isActive = days.includes(idx + 1);

                                                        return (
                                                            <div 
                                                                key={day}
                                                                onClick={() => {
                                                                    if (isReadOnly) return;
                                                                    if (isSundayBlocked) {
                                                                        return window.showToast?.('Entregas en domingo desactivadas globalmente en Configuración General (/admin/settings)', 'info');
                                                                    }
                                                                    const newDays = isActive ? days.filter((d: number) => d !== idx + 1) : [...days, idx + 1];
                                                                    setFormData({ ...formData, logistics_data: { 
                                                                        ...formData.logistics_data, 
                                                                        allowed_days: newDays,
                                                                        days: newDays.map((d: number) => d === 7 ? 0 : d) 
                                                                    } });
                                                                }}
                                                                title={isSundayBlocked ? "Entregas en Domingo DESACTIVADAS en Configuración General (/admin/settings)" : `Día ${day}`}
                                                                style={{ 
                                                                    width: '36px', height: '36px', borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '0.8rem', fontWeight: '600',
                                                                    cursor: isReadOnly ? 'default' : (isSundayBlocked ? 'not-allowed' : 'pointer'),
                                                                    backgroundColor: isActive ? THEME.colors.primary : (isSundayBlocked ? '#F1F5F9' : '#F8FAFC'),
                                                                    color: isActive ? 'white' : (isSundayBlocked ? '#94A3B8' : THEME.colors.textSecondary),
                                                                    border: isSundayBlocked ? '1px dashed #CBD5E1' : `1px solid ${isActive ? THEME.colors.primary : THEME.colors.border}`,
                                                                    transition: 'all 0.2s',
                                                                    boxShadow: isActive ? '0 2px 6px rgba(13, 122, 87, 0.2)' : 'none',
                                                                    pointerEvents: isReadOnly ? 'none' : 'auto',
                                                                    fontFamily: THEME.typography.fontFamilyMain,
                                                                    position: 'relative'
                                                                }}
                                                            >
                                                                {day}
                                                                {isSundayBlocked && (
                                                                    <span style={{ position: "absolute", top: "-4px", right: "-4px" }}><Lock size={11} color="#DC2626" /></span>
                                                                )}
                                                            </div>
                                                        );
                                                    })}
                                                </div>

                                                <div style={{ marginTop: '0.6rem', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                                    {!allowSundayDeliveries && (
                                                        <div style={{ fontSize: '0.68rem', color: '#D97706', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: '600', backgroundColor: '#FEF3C7', padding: '0.3rem 0.6rem', borderRadius: '6px', border: '1px solid #FCD34D' }}>
                                                            <Lock size={12} /> Entregas en Domingo desactivadas por Configuración General
                                                        </div>
                                                    )}
                                                    {!allowHolidayDeliveries && (
                                                        <div style={{ fontSize: '0.68rem', color: '#B45309', display: 'flex', alignItems: 'center', gap: '4px', fontWeight: '600', backgroundColor: '#FFFBEB', padding: '0.3rem 0.6rem', borderRadius: '6px', border: '1px solid #FDE68A' }}>
                                                            <Calendar size={12} /> Entregas en Festivos (19 Días Colombia) desactivadas por Configuración General
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1.5rem', marginBottom: '1.5rem' }}>
                                                <div>
                                                    <label style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, display: 'block', marginBottom: '0.4rem', textTransform: 'uppercase', fontFamily: THEME.typography.fontFamilySecondary }}>INICIO (MIN 04:30)</label>
                                                    <input 
                                                        type="time" 
                                                        value={formData.logistics_data?.start_time || '04:30'} 
                                                        onChange={(e) => {
                                                            if (isReadOnly) return;
                                                            setFormData({ ...formData, logistics_data: { 
                                                                ...formData.logistics_data, 
                                                                start_time: e.target.value,
                                                                windows: [{ startTime: e.target.value, endTime: formData.logistics_data?.end_time || '12:00' }]
                                                            } });
                                                        }}
                                                        readOnly={isReadOnly}
                                                        style={{ width: '100%', height: '34px', padding: '0 0.6rem', borderRadius: '8px', border: `1px solid ${THEME.colors.border}`, fontWeight: '600', fontSize: '0.8rem', outline: 'none', backgroundColor: isReadOnly ? '#F8FAFC' : 'white', cursor: isReadOnly ? 'default' : 'pointer', fontFamily: THEME.typography.fontFamilySecondary }} 
                                                    />
                                                </div>
                                                <div>
                                                    <label style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, display: 'block', marginBottom: '0.4rem', textTransform: 'uppercase', fontFamily: THEME.typography.fontFamilySecondary }}>FIN (MAX 19:00)</label>
                                                    <input 
                                                        type="time" 
                                                        value={formData.logistics_data?.end_time || '12:00'} 
                                                        onChange={(e) => {
                                                            if (isReadOnly) return;
                                                            setFormData({ ...formData, logistics_data: { 
                                                                ...formData.logistics_data, 
                                                                end_time: e.target.value,
                                                                windows: [{ startTime: formData.logistics_data?.start_time || '04:30', endTime: e.target.value }]
                                                            } });
                                                        }}
                                                        readOnly={isReadOnly}
                                                        style={{ width: '100%', height: '34px', padding: '0 0.6rem', borderRadius: '8px', border: `1px solid ${THEME.colors.border}`, fontWeight: '600', fontSize: '0.8rem', outline: 'none', backgroundColor: isReadOnly ? '#F8FAFC' : 'white', cursor: isReadOnly ? 'default' : 'pointer', fontFamily: THEME.typography.fontFamilySecondary }} 
                                                    />
                                                </div>
                                            </div>

                                            <div style={{ 
                                                backgroundColor: formData.logistics_data?.allowed_days?.length > 0 ? THEME.colors.primaryLight : '#F1F5F9', 
                                                padding: '1rem', 
                                                borderRadius: THEME.radius.lg, 
                                                display: 'flex', 
                                                alignItems: 'center', 
                                                gap: '12px',
                                                border: `1px solid ${formData.logistics_data?.allowed_days?.length > 0 ? THEME.colors.primary + '33' : THEME.colors.border}`,
                                                transition: 'all 0.3s'
                                            }}>
                                                <div style={{ 
                                                    width: '28px', height: '28px', 
                                                    backgroundColor: 'white', 
                                                    borderRadius: '50%', 
                                                    display: 'flex', 
                                                    alignItems: 'center', 
                                                    justifyContent: 'center', 
                                                    boxShadow: THEME.shadow.sm 
                                                }}>
                                                    {formData.logistics_data?.allowed_days?.length > 0 ? (
                                                        <Check size={14} strokeWidth={2.5} style={{ color: THEME.colors.primary }} />
                                                    ) : (
                                                        <AlertTriangle size={14} strokeWidth={1.5} style={{ color: THEME.colors.textSecondary }} />
                                                    )}
                                                </div>
                                                <div>
                                                    <div style={{ fontSize: '0.75rem', fontWeight: '600', color: formData.logistics_data?.allowed_days?.length > 0 ? THEME.colors.textMain : THEME.colors.textSecondary, fontFamily: THEME.typography.fontFamilyMain }}>
                                                        {formData.logistics_data?.allowed_days?.length > 0 ? 'RESTRICCIÓN LISTA' : 'ESPERANDO DATOS'}
                                                    </div>
                                                    <div style={{ fontSize: '0.65rem', color: THEME.colors.textSecondary, fontWeight: '400', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                        {formData.logistics_data?.allowed_days?.length > 0 ? 'Estructura JSON generada para el planeador.' : 'Completa la info para generar el JSON.'}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    </div>
                                </section>
                            )}

                            {/* BLOQUE: INFORMACIÓN FISCAL (SOLO MATRIZ INSTITUCIONAL - NO APLICA A HOGAR) */}
                            {isB2B && formData.is_corporate_parent && (
                                <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: THEME.radius.xl, border: `1px solid ${THEME.colors.border}` }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.2rem' }}>
                                        <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><FileText size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                        <h4 style={{ fontSize: '0.9rem', fontWeight: '600', color: THEME.colors.textMain, margin: 0, fontFamily: THEME.typography.fontFamilyMain }}>RÉGIMEN FISCAL</h4>
                                    </div>
                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.8rem', alignItems: 'center' }}>
                                        {[
                                            { label: 'Resp. IVA', key: 'iva_responsible' },
                                            { label: 'G. Contribuyente', key: 'is_gran_contribuyente' },
                                            { label: 'Autorretenedor', key: 'is_autorretenedor' },
                                            { label: 'Reg. Simple', key: 'is_regimen_simple' }
                                        ].map(tax => (
                                            <div 
                                                key={tax.key} 
                                                onClick={() => {
                                                    if (isReadOnly) return;
                                                    setFormData({...formData, [tax.key]: !formData[tax.key as keyof typeof formData]});
                                                }} 
                                                style={{ 
                                                    padding: '0.6rem 1.2rem', 
                                                    borderRadius: THEME.radius.md, 
                                                    border: `1.5px solid ${formData[tax.key as keyof typeof formData] ? THEME.colors.primary : THEME.colors.border}`, 
                                                    backgroundColor: formData[tax.key as keyof typeof formData] ? THEME.colors.primaryLight : 'white', 
                                                    cursor: isReadOnly ? 'default' : 'pointer', 
                                                    display: 'flex', 
                                                    alignItems: 'center', 
                                                    gap: '10px',
                                                    transition: 'all 0.2s',
                                                    boxShadow: formData[tax.key as keyof typeof formData] ? '0 2px 6px rgba(13, 122, 87, 0.1)' : 'none',
                                                    opacity: isReadOnly ? 0.9 : 1,
                                                    pointerEvents: isReadOnly ? 'none' : 'auto'
                                                }}
                                            >
                                                <div style={{ width: '12px', height: '12px', borderRadius: '4px', backgroundColor: formData[tax.key as keyof typeof formData] ? THEME.colors.primary : '#CBD5E1', border: `2px solid ${formData[tax.key as keyof typeof formData] ? 'white' : 'transparent'}` }}></div>
                                                <div style={{ fontSize: '0.75rem', fontWeight: '600', color: formData[tax.key as keyof typeof formData] ? THEME.colors.textMain : THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.02rem', fontFamily: THEME.typography.fontFamilySecondary }}>{tax.label}</div>
                                            </div>
                                        ))}
                                        <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: '12px', backgroundColor: THEME.colors.textMain, padding: '0.5rem 1rem', borderRadius: THEME.radius.md, boxShadow: THEME.shadow.sm }}>
                                            <label style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.05rem', fontFamily: THEME.typography.fontFamilySecondary }}>CIIU</label>
                                            <input 
                                                type="text" 
                                                maxLength={4}
                                                value={formData.economic_activity_code} 
                                                onChange={(e) => {
                                                    if (isReadOnly) return;
                                                    setFormData({...formData, economic_activity_code: e.target.value.replace(/\D/g, '')});
                                                }} 
                                                readOnly={isReadOnly}
                                                placeholder="0000"
                                                style={{ width: '50px', height: '24px', border: 'none', borderBottom: `2px solid ${THEME.colors.border}`, textAlign: 'center', fontWeight: '600', fontSize: '1rem', color: 'white', outline: 'none', backgroundColor: 'transparent', cursor: isReadOnly ? 'default' : 'text', fontFamily: THEME.typography.fontFamilySecondary }}
                                            />
                                        </div>
                                    </div>
                                </section>
                            )}

                            {/* BLOQUE: EXPEDIENTE DIGITAL (SOLO MATRIZ INSTITUCIONAL - NO APLICA A HOGAR) */}
                            {isB2B && formData.is_corporate_parent && (
                                <section style={{ backgroundColor: 'white', padding: '1.5rem', borderRadius: THEME.radius.xl, border: `1px solid ${THEME.colors.border}` }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '1.2rem' }}>
                                        <div style={{ width: '32px', height: '32px', backgroundColor: THEME.colors.primaryLight, borderRadius: '8px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Folder size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /></div>
                                        <h4 style={{ fontSize: '0.9rem', fontWeight: '600', color: THEME.colors.textMain, margin: 0, fontFamily: THEME.typography.fontFamilyMain }}>EXPEDIENTE DIGITAL</h4>
                                    </div>
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                        <DocumentUploadField label="Registro RUT (PDF)" url={formData.rut_url} onUpload={(url) => setFormData({...formData, rut_url: url})} readOnly={isReadOnly} />
                                        <DocumentUploadField label="Cámara de Comercio" url={formData.mercantile_registry_url} onUpload={(url) => setFormData({...formData, mercantile_registry_url: url})} readOnly={isReadOnly} />
                                        <DocumentUploadField label="Cédula Representante Legal" url={formData.legal_rep_id_url} onUpload={(url) => setFormData({...formData, legal_rep_id_url: url})} readOnly={isReadOnly} />
                                        <DocumentUploadField 
                                            label="Referencias Comerciales" 
                                            urls={formData.commercial_references_urls} 
                                            onUploadMultiple={(urls) => setFormData({...formData, commercial_references_urls: urls})} 
                                            readOnly={isReadOnly} 
                                        />
                                    </div>
                                </section>
                            )}

                    </div>
                    <div style={{ display: 'flex', gap: '1.5rem', marginTop: '3rem' }}>
                        <button type="button" onClick={onClose} style={{ flex: 1, padding: '1.2rem', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, background: 'white', color: THEME.colors.textSecondary, fontWeight: '600', cursor: 'pointer', transition: 'all 0.2s', fontFamily: THEME.typography.fontFamilySecondary }}>{isReadOnly ? 'CERRAR' : 'CANCELAR'}</button>
                        {!isReadOnly && (
                            <button type="submit" disabled={saving} style={{ flex: 2, padding: '1.2rem', borderRadius: THEME.radius.lg, border: 'none', background: THEME.colors.primary, color: 'white', fontWeight: '600', cursor: 'pointer', transition: 'all 0.2s', fontFamily: THEME.typography.fontFamilyMain }}>
                                {saving ? (
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                        <Loader2 size={16} className="animate-spin" /> GUARDANDO...
                                    </div>
                                ) : isB2C ? 'GUARDAR CLIENTE HOGAR' : `GUARDAR ${formData.is_corporate_parent ? 'CASA MATRIZ' : (b2bStructureType === 'sucursal' ? 'SUCURSAL' : 'CUENTA INDIVIDUAL')}`}
                            </button>
                        )}
                    </div>
                </form>
                )}
            </div>

            {/* MODAL PARA GENERAR CREDENCIALES B2B */}
            {showCredentialModal && (
                <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.6)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1200, padding: '1rem' }}>
                    <div style={{ backgroundColor: 'white', borderRadius: '24px', padding: '2rem', width: '100%', maxWidth: '460px', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.1)' }}>
                        <h3 style={{ fontSize: '1.25rem', fontWeight: '900', color: THEME.colors.textMain, margin: '0 0 1rem', fontFamily: THEME.typography.fontFamilyMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <Lock size={20} color={THEME.colors.primary} /> Otorgar Acceso B2B
                        </h3>
                        
                        {!generatedCreds ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                                <p style={{ fontSize: '0.8rem', color: '#64748B', margin: 0, lineHeight: '1.4' }}>
                                    Esto creará un usuario de inicio de sesión en Supabase Auth y lo vinculará automáticamente al perfil comercial actual.
                                </p>
                                
                                <FormField 
                                    label="Confirmar Correo de Acceso" 
                                    value={tempEmail} 
                                    onChange={setTempEmail} 
                                    required 
                                />
                                
                                <FormField 
                                    label="Contraseña Temporal" 
                                    value={tempPassword} 
                                    onChange={setTempPassword} 
                                    required 
                                />

                                <div style={{ display: 'flex', gap: '0.8rem', marginTop: '0.5rem' }}>
                                    <button 
                                        type="button"
                                        onClick={() => setShowCredentialModal(false)}
                                        style={{ flex: 1, padding: '0.6rem', border: '1px solid #D1D5DB', borderRadius: '10px', background: 'white', color: '#475569', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer' }}
                                    >
                                        Cancelar
                                    </button>
                                    <button 
                                        type="button"
                                        disabled={generatingAccess}
                                        onClick={async () => {
                                            if (!tempEmail || !tempPassword) return alert('Email y contraseña son obligatorios');
                                            setGeneratingAccess(true);
                                            try {
                                                const { data: { session } } = await supabase.auth.getSession();
                                                const token = session?.access_token;
                                                if (!token) return alert('Sesión de administrador no válida');

                                                const res = await fetch('/api/b2b/create-account', {
                                                    method: 'POST',
                                                    headers: {
                                                        'Content-Type': 'application/json',
                                                        'Authorization': `Bearer ${token}`
                                                    },
                                                    body: JSON.stringify({
                                                        profileId: editData.id,
                                                        email: tempEmail,
                                                        password: tempPassword
                                                    })
                                                });
                                                const data = await res.json();
                                                if (res.ok && data.success) {
                                                    setGeneratedCreds({ email: tempEmail, pass: tempPassword });
                                                    checkB2bAccess();
                                                } else {
                                                    alert(data.error || 'Error al generar credenciales');
                                                }
                                            } catch (err: any) {
                                                alert('Error de red: ' + err.message);
                                            } finally {
                                                setGeneratingAccess(false);
                                            }
                                        }}
                                        style={{ flex: 1, padding: '0.6rem', border: 'none', borderRadius: '10px', background: THEME.colors.primary, color: 'white', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer' }}
                                    >
                                        {generatingAccess ? 'Generando...' : 'Confirmar Acceso'}
                                    </button>
                                </div>
                            </div>
                        ) : (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                                <div style={{ backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', padding: '1rem', borderRadius: '16px', color: '#047857', fontSize: '0.8rem', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    ACCESO CREADO CON ÉXITO
                                </div>
                                <p style={{ fontSize: '0.8rem', color: '#475569', margin: 0, lineHeight: '1.4' }}>
                                    Por favor copia estas credenciales temporales y compártelas de forma segura con el cliente institucional. Se le solicitará cambiar la contraseña en su primer ingreso.
                                </p>
                                
                                <div style={{ backgroundColor: '#F8FAFC', padding: '1rem', borderRadius: '12px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                                    <div>
                                        <span style={{ fontSize: '0.6rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>Usuario / Email</span>
                                        <span style={{ fontSize: '0.85rem', fontWeight: '800', color: '#1E293B' }}>{generatedCreds.email}</span>
                                    </div>
                                    <div>
                                        <span style={{ fontSize: '0.6rem', fontWeight: '800', color: '#94A3B8', display: 'block', textTransform: 'uppercase' }}>Contraseña Temporal</span>
                                        <span style={{ fontSize: '0.85rem', fontWeight: '800', color: '#1E293B', fontFamily: 'monospace' }}>{generatedCreds.pass}</span>
                                    </div>
                                </div>

                                <div style={{ display: 'flex', gap: '0.8rem', marginTop: '0.5rem' }}>
                                    <button 
                                        type="button"
                                        onClick={async () => {
                                            try {
                                                await navigator.clipboard.writeText(`Credenciales FruFresco B2B:\nUsuario: ${generatedCreds.email}\nContraseña: ${generatedCreds.pass}\nIngresar en: ${window.location.origin}/login`);
                                                alert('¡Credenciales copiadas al portapapeles!');
                                            } catch (e) {
                                                alert('No se pudo copiar automáticamente. Por favor cópialas manualmente.');
                                            }
                                        }}
                                        style={{ flex: 1, padding: '0.6rem', border: `1px solid ${THEME.colors.primary}`, borderRadius: '10px', background: 'white', color: THEME.colors.primary, fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer' }}
                                    >
                                        Copiar Datos
                                    </button>
                                    <button 
                                        type="button"
                                        onClick={() => setShowCredentialModal(false)}
                                        style={{ flex: 1, padding: '0.6rem', border: 'none', borderRadius: '10px', background: THEME.colors.primary, color: 'white', fontWeight: '700', fontSize: '0.8rem', cursor: 'pointer' }}
                                    >
                                        Entendido
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}

            {/* MODAL DE TRASPASO DE SUCURSAL A NUEVA MATRIZ */}
            {isTransferModalOpen && (
                <BranchTransferModal
                    mode={transferModalMode}
                    currentMatrix={transferModalMode === 'from_matrix' ? (editData as Profile) : null}
                    sourceBranch={transferModalMode === 'from_branch' ? (editData as Profile) : null}
                    potentialParents={potentialParents}
                    pricingModels={pricingModels}
                    onClose={() => setIsTransferModalOpen(false)}
                    onSuccess={async (newBranch) => {
                        setIsTransferModalOpen(false);
                        if (transferModalMode === 'from_matrix') {
                            await fetchBranches();
                        } else {
                            if (onSwitchClient && newBranch) {
                                onSwitchClient(newBranch);
                            } else {
                                onRefresh();
                                onClose();
                            }
                        }
                    }}
                />
            )}
        </div>
    );
}



function FormField({ label, value, onChange, type = 'text', required = false, step = undefined, readOnly = false, placeholder = '' }: { label: string, value: string | number | undefined, onChange: (v: string) => void, type?: string, required?: boolean, step?: string, readOnly?: boolean, placeholder?: string }) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
            <label style={{ fontSize: '0.65rem', fontWeight: '900', color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.02rem' }}>
                {label} {required && <span style={{ color: '#EF4444' }}>*</span>}
            </label>
            <input 
                type={type}
                step={step}
                value={value || ''}
                onChange={(e) => onChange(e.target.value)}
                required={required}
                readOnly={readOnly}
                placeholder={placeholder}
                style={{ 
                    width: '100%', 
                    height: '34px',
                    padding: '0 0.6rem', 
                    borderRadius: '8px', 
                    border: '1px solid #E2E8F0', 
                    outline: 'none', 
                    fontWeight: '600',
                    fontSize: '0.8rem',
                    backgroundColor: readOnly ? '#F8FAFC' : 'white'
                }}
            />
        </div>
    );
}

function DocumentUploadField({ 
    label, 
    url, 
    urls, 
    onUpload, 
    onUploadMultiple, 
    readOnly = false 
}: { 
    label: string, 
    url?: string, 
    urls?: string[], 
    onUpload?: (url: string) => void, 
    onUploadMultiple?: (urls: string[]) => void, 
    readOnly?: boolean 
}) {
    const [uploading, setUploading] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const isMultiple = !!onUploadMultiple || !!urls;
    const count = isMultiple ? (urls?.length || 0) : (url ? 1 : 0);

    const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        setUploading(true);
        try {
            const fileExt = file.name.split('.').pop();
            const fileName = `${Math.random()}.${fileExt}`;
            const filePath = `documents/${Date.now()}_${fileName}`;

            const { error: uploadError } = await supabase.storage
                .from('client-documents')
                .upload(filePath, file);

            if (uploadError) throw uploadError;

            const { data: { publicUrl } } = supabase.storage
                .from('client-documents')
                .getPublicUrl(filePath);
            
            if (isMultiple) {
                const currentUrls = urls || [];
                onUploadMultiple?.([...currentUrls, publicUrl]);
            } else {
                onUpload?.(publicUrl);
            }
            window.showToast?.(`Archivo subido correctamente`, 'success');
        } catch (err: any) {
            console.error('Error uploading document:', err);
            window.showToast?.(`Error: ${err.message}`, 'error');
        } finally {
            setUploading(false);
            if (fileInputRef.current) fileInputRef.current.value = '';
        }
    };

    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', padding: '0.8rem', backgroundColor: '#F8FAFC', borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.border}` }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '1rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                    <div style={{ width: '28px', height: '28px', backgroundColor: 'white', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm }}>
                        {count > 0 ? (
                            <Check size={14} strokeWidth={2.5} style={{ color: THEME.colors.primary }} />
                        ) : (
                            <FileText size={14} strokeWidth={1.5} style={{ color: THEME.colors.textSecondary }} />
                        )}
                    </div>
                    <div style={{ fontSize: '0.75rem', fontWeight: '600', color: THEME.colors.textMain, textTransform: 'uppercase', fontFamily: THEME.typography.fontFamilySecondary }}>{label}</div>
                </div>
                
                {/* Count Badge / Status */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    {count === 0 ? (
                        <span style={{ 
                            fontSize: '0.65rem', 
                            color: '#EF4444', 
                            backgroundColor: '#FEF2F2', 
                            padding: '0.2rem 0.5rem', 
                            borderRadius: '6px', 
                            fontWeight: '700', 
                            fontFamily: THEME.typography.fontFamilySecondary 
                        }}>
                            PENDIENTE
                        </span>
                    ) : (
                        <span style={{ 
                            fontSize: '0.65rem', 
                            color: '#047857', 
                            backgroundColor: '#ECFDF5', 
                            padding: '0.2rem 0.5rem', 
                            borderRadius: '6px', 
                            fontWeight: '700', 
                            fontFamily: THEME.typography.fontFamilySecondary 
                        }}>
                            {count} {count === 1 ? 'DOCUMENTO' : 'DOCUMENTOS'}
                        </span>
                    )}

                    <input type="file" ref={fileInputRef} onChange={handleFileChange} style={{ display: 'none' }} accept="application/pdf,image/*" />
                    
                    {!readOnly && (!isMultiple ? !url : true) && (
                        <button 
                            type="button" 
                            onClick={() => fileInputRef.current?.click()} 
                            disabled={uploading}
                            style={{ 
                                padding: '0.4rem 0.8rem', 
                                borderRadius: THEME.radius.sm, 
                                backgroundColor: uploading ? '#E2E8F0' : THEME.colors.primary, 
                                color: 'white', 
                                fontSize: '0.65rem', 
                                fontWeight: '600', 
                                border: 'none', 
                                cursor: 'pointer', 
                                fontFamily: THEME.typography.fontFamilySecondary 
                            }}
                        >
                            {uploading ? '...' : 'SUBIR'}
                        </button>
                    )}
                </div>
            </div>

            {/* Documents List details section */}
            {count > 0 && (
                <div style={{ 
                    borderTop: `1px solid ${THEME.colors.border}`, 
                    paddingTop: '0.5rem', 
                    marginTop: '0.25rem',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.4rem'
                }}>
                    {!isMultiple ? (
                        // Single document view row
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                            <span style={{ fontSize: '0.7rem', color: THEME.colors.textSecondary, fontFamily: THEME.typography.fontFamilySecondary }}>Archivo principal cargado</span>
                            <div style={{ display: 'flex', gap: '8px' }}>
                                <a href={url} target="_blank" rel="noreferrer" style={{ padding: '0.3rem 0.6rem', borderRadius: THEME.radius.sm, backgroundColor: 'white', color: THEME.colors.primary, fontSize: '0.65rem', fontWeight: '600', textDecoration: 'none', border: `1px solid ${THEME.colors.border}`, display: 'flex', alignItems: 'center', fontFamily: THEME.typography.fontFamilySecondary }}>VER</a>
                                {!readOnly && (
                                    <button 
                                        type="button" 
                                        onClick={() => fileInputRef.current?.click()}
                                        style={{ padding: '0.3rem 0.6rem', borderRadius: THEME.radius.sm, backgroundColor: 'white', color: THEME.colors.textSecondary, fontSize: '0.65rem', fontWeight: '600', border: `1px solid ${THEME.colors.border}`, cursor: 'pointer', fontFamily: THEME.typography.fontFamilySecondary }}
                                    >
                                        CAMBIAR
                                    </button>
                                )}
                            </div>
                        </div>
                    ) : (
                        // Multiple documents view list
                        urls && urls.map((u, idx) => {
                            const cleanName = `Documento #${idx + 1}`;
                            return (
                                <div key={idx} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', backgroundColor: 'white', padding: '0.4rem 0.6rem', borderRadius: '4px', border: '1px solid #E2E8F0' }}>
                                    <span style={{ fontSize: '0.7rem', color: THEME.colors.textMain, fontWeight: '500', fontFamily: THEME.typography.fontFamilySecondary }}>{cleanName}</span>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <a href={u} target="_blank" rel="noreferrer" style={{ padding: '0.2rem 0.5rem', borderRadius: '4px', backgroundColor: 'white', color: THEME.colors.primary, fontSize: '0.65rem', fontWeight: '600', textDecoration: 'none', border: `1px solid ${THEME.colors.border}`, display: 'flex', alignItems: 'center', fontFamily: THEME.typography.fontFamilySecondary }}>VER</a>
                                        {!readOnly && (
                                            <button 
                                                type="button" 
                                                onClick={() => {
                                                    const updated = urls.filter((_, i) => i !== idx);
                                                    onUploadMultiple?.(updated);
                                                }}
                                                style={{ background: 'none', border: 'none', color: '#EF4444', cursor: 'pointer', padding: '4px', display: 'flex', alignItems: 'center' }}
                                                title="Eliminar referencia"
                                            >
                                                <Trash2 size={14} />
                                            </button>
                                        )}
                                    </div>
                                </div>
                            );
                        })
                    )}
                </div>
            )}
        </div>
    );
}

function ClientExceptionsModal({ clientId, onClose, readOnly = false }: { clientId: string, onClose: () => void, readOnly?: boolean }) {
    const [exceptions, setExceptions] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [products, setProducts] = useState<any[]>([]);
    const [isAdding, setIsAdding] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const scrollableRef = useRef<HTMLDivElement>(null);
    
    const [newException, setNewException] = useState<any>({
        product_id: '',
        nickname: '',
        picking_note: '',
        substitution_product_id: '',
        delivery_note: '',
        preferred_options: {}
    });
    const [searchTerm, setSearchTerm] = useState('');
    const [showResults, setShowResults] = useState(false);

    // Substitution Search states
    const [subSearchTerm, setSubSearchTerm] = useState('');
    const [showSubResults, setShowSubResults] = useState(false);
    const [showGuide, setShowGuide] = useState(false);
    const [focusedProdIndex, setFocusedProdIndex] = useState(-1);
    const [focusedSubIndex, setFocusedSubIndex] = useState(-1);
    const [searchQuery, setSearchQuery] = useState('');

    const fetchData = async () => {
        setLoading(true);
        const { data: excData } = await supabase
            .from('product_nicknames')
            .select('*')
            .eq('customer_id', clientId);
        
        const { data: prodData } = await supabase
            .from('products')
            .select('id, name, sku, options_config, accounting_id')
            .eq('is_active', true);

        if (excData) setExceptions(excData);
        if (prodData) setProducts(prodData);
        setLoading(false);
    };

    useEffect(() => { fetchData(); }, [clientId]);

    useEffect(() => {
        if (focusedProdIndex >= 0) {
            const container = document.getElementById('original-prod-dropdown');
            const element = document.getElementById(`orig-item-${focusedProdIndex}`);
            if (container && element) {
                const containerTop = container.scrollTop;
                const containerBottom = containerTop + container.clientHeight;
                const elemTop = element.offsetTop;
                const elemBottom = elemTop + element.offsetHeight;
                
                if (elemTop < containerTop) {
                    container.scrollTop = elemTop;
                } else if (elemBottom > containerBottom) {
                    container.scrollTop = elemBottom - container.clientHeight;
                }
            }
        }
    }, [focusedProdIndex]);

    useEffect(() => {
        if (focusedSubIndex >= 0) {
            const container = document.getElementById('sub-prod-dropdown');
            const element = document.getElementById(`sub-item-${focusedSubIndex}`);
            if (container && element) {
                const containerTop = container.scrollTop;
                const containerBottom = containerTop + container.clientHeight;
                const elemTop = element.offsetTop;
                const elemBottom = elemTop + element.offsetHeight;
                
                if (elemTop < containerTop) {
                    container.scrollTop = elemTop;
                } else if (elemBottom > containerBottom) {
                    container.scrollTop = elemBottom - container.clientHeight;
                }
            }
        }
    }, [focusedSubIndex]);

    const handleSave = async () => {
        if (!newException.product_id) return;
        
        const cleanPrefs = { ...(newException.preferred_options || {}) };
        if (cleanPrefs['Maduración'] && /^madur[oa]$/i.test(cleanPrefs['Maduración'])) {
            delete cleanPrefs['Maduración'];
        }
        const rawPickingNote = (newException.picking_note || '').trim();
        const cleanPickingNote = (/^(madur[oa]s?)$/i.test(rawPickingNote) || (Object.keys(cleanPrefs).length > 0 && /^(pint[oó]n[ae]?s?|verdes?|muy\s*verde|grandes?|muy\s*grande|med|median[oa]s?|peq|peque[ñn][oa]s?|jumbo|bandeja|a\s*granel|unidad|(?:und(?:\.|idad)?\s*[x*]?\s*|de\s*|[x*]\s*)?\d{2,4}\s*(?:grs?\.?|gramos?|g)?|(?:mad\s*)?und\s*x\s*1\.8\s*kg)$/i.test(rawPickingNote))) ? '' : rawPickingNote;
        const payload = {
            customer_id: clientId,
            product_id: newException.product_id,
            nickname: newException.nickname || '',
            picking_note: cleanPickingNote,
            substitution_product_id: newException.substitution_product_id || null,
            delivery_note: newException.delivery_note || '',
            preferred_options: cleanPrefs
        };

        const { error } = editingId 
            ? await supabase.from('product_nicknames').update(payload).eq('id', editingId)
            : await supabase.from('product_nicknames').insert([payload]);
        
        if (error) {
            window.showToast?.(`Error [${error.code}]: ${error.message}`, 'error');
        } else {
            window.showToast?.(editingId ? 'Excepción actualizada' : 'Excepción guardada', 'success');
            setIsAdding(false);
            setEditingId(null);
            setNewException({ product_id: '', nickname: '', picking_note: '', substitution_product_id: '', delivery_note: '', preferred_options: {} });
            setSearchTerm('');
            setSubSearchTerm('');
            fetchData();
        }
    };

    const handleDelete = async (id: string) => {
        const { error } = await supabase
            .from('product_nicknames')
            .delete()
            .eq('id', id);
        if (!error) fetchData();
    };

    const handleExportExcel = async () => {
        const XLSX = await import('xlsx');
        try {
            const NA_PLACEHOLDER = '— N/A —';
            type ProductOptionDef = { name?: string; values?: string[] };
            type ProductItem = {
                id: string;
                name?: string;
                accounting_id?: string | number | null;
                options_config?: ProductOptionDef[];
            };
            const typedProducts = products as ProductItem[];
            const sortedProducts = [...typedProducts].sort((a, b) => (a.name || '').localeCompare(b.name || ''));
            const catalogRangeEnd = Math.max(2, sortedProducts.length + 1);

            const findProductOpt = (p: ProductItem, matchKey: string): ProductOptionDef | undefined =>
                (p.options_config || []).find((opt: ProductOptionDef) =>
                    (opt.name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(matchKey)
                );

            // Map of formula1 -> list of cell coordinates for native OpenXML <dataValidations>
            const dvBuckets = new Map<string, string[]>();
            const addDvRule = (cellRef: string, allowedValues: string[]) => {
                const sanitized = allowedValues
                    .map(v => String(v).replace(/"/g, '""').replace(/,/g, ';').trim())
                    .filter(Boolean);
                const tokens = sanitized.length > 0 ? sanitized : [NA_PLACEHOLDER];
                const fittedTokens: string[] = [];
                let currentLen = 0;
                for (const tok of tokens) {
                    const nextLen = fittedTokens.length === 0 ? tok.length : currentLen + 1 + tok.length;
                    if (nextLen <= 250) {
                        fittedTokens.push(tok);
                        currentLen = nextLen;
                    } else {
                        break;
                    }
                }
                const formulaStr = `"${fittedTokens.length > 0 ? fittedTokens.join(',') : NA_PLACEHOLDER}"`;
                const bucket = dvBuckets.get(formulaStr) || [];
                bucket.push(cellRef);
                dvBuckets.set(formulaStr, bucket);
            };

            const extraSuffixByRow: string[] = [];

            // 1. Prepare data for Sheet 1: Excepciones y Notas (A..M Poka-Yoke Matrix)
            const sheet1Data = sortedProducts.map((p, idx) => {
                const rowNum = idx + 2;
                const exc = exceptions.find(e => e.product_id === p.id);
                const subProduct = exc?.substitution_product_id ? typedProducts.find(prod => prod.id === exc.substitution_product_id) : null;

                const presOpt = findProductOpt(p, 'presentaci');
                const madOpt = findProductOpt(p, 'maduraci');
                const tamOpt = findProductOpt(p, 'tamano');
                const graOpt = findProductOpt(p, 'gramaje');

                const prefOpts: Record<string, string> = (exc?.preferred_options && typeof exc.preferred_options === 'object')
                    ? (exc.preferred_options as Record<string, string>)
                    : {};

                const valPres = presOpt?.name ? (prefOpts[presOpt.name] || '') : NA_PLACEHOLDER;
                const valMad = madOpt?.name ? (prefOpts[madOpt.name] || '') : NA_PLACEHOLDER;
                const valTam = tamOpt?.name ? (prefOpts[tamOpt.name] || '') : NA_PLACEHOLDER;
                const valGra = graOpt?.name ? (prefOpts[graOpt.name] || '') : NA_PLACEHOLDER;

                addDvRule(`E${rowNum}`, presOpt?.values || [NA_PLACEHOLDER]);
                addDvRule(`F${rowNum}`, madOpt?.values || [NA_PLACEHOLDER]);
                addDvRule(`G${rowNum}`, tamOpt?.values || [NA_PLACEHOLDER]);
                addDvRule(`H${rowNum}`, graOpt?.values || [NA_PLACEHOLDER]);

                const handledKeys = new Set<string>(
                    [presOpt?.name, madOpt?.name, tamOpt?.name, graOpt?.name].filter((k): k is string => Boolean(k))
                );
                const extraEntries = Object.entries(prefOpts)
                    .filter(([k, v]) => !handledKeys.has(k) && Boolean(String(v ?? '').trim()))
                    .map(([k, v]) => `${k}: ${v}`);
                extraSuffixByRow.push(extraEntries.join(' | '));

                let varString = '';
                if (Object.keys(prefOpts).length > 0) {
                    varString = Object.entries(prefOpts)
                        .map(([k, v]) => `${k}: ${v}`)
                        .join(' | ');
                }

                const hasAnyRule = Boolean(
                    subProduct ||
                    varString ||
                    (exc?.picking_note && String(exc.picking_note).trim()) ||
                    (exc?.nickname && String(exc.nickname).trim()) ||
                    (exc?.delivery_note && String(exc.delivery_note).trim())
                );

                return {
                    'CODIGO_CONTABLE': p.accounting_id || '',
                    'PRODUCTO': p.name || '',
                    'SUSTITUTO_CODIGO_CONTABLE': subProduct?.accounting_id || '',
                    'SUSTITUTO_NOMBRE_VALIDADO': subProduct ? (subProduct.name || '') : '',
                    'VAR_PRESENTACION': valPres,
                    'VAR_MADURACION': valMad,
                    'VAR_TAMANO': valTam,
                    'VAR_GRAMAJE': valGra,
                    'VARIACION_REQUERIDA': varString,
                    'NOTA_PICKING': exc?.picking_note || '',
                    'NOMBRE_FACTURA': exc?.nickname || '',
                    'NOTA_ENTREGA': exc?.delivery_note || '',
                    'ESTADO_FILA': hasAnyRule ? '✅ CON REGLA ACTIVA' : '⚪ SIN EXCEPCIÓN'
                };
            });

            // 2. Prepare data for Sheet 2: Variantes Estandarizadas (Diccionario de lectura)
            const sheet2Data: Array<{
                CODIGO_CONTABLE: string | number;
                PRODUCTO: string;
                ATRIBUTO: string;
                VALORES_PERMITIDOS: string;
            }> = [];
            sortedProducts.forEach(p => {
                if (p.options_config && p.options_config.length > 0) {
                    p.options_config.forEach((opt: ProductOptionDef) => {
                        sheet2Data.push({
                            'CODIGO_CONTABLE': p.accounting_id || '',
                            'PRODUCTO': p.name || '',
                            'ATRIBUTO': opt.name || '',
                            'VALORES_PERMITIDOS': opt.values ? opt.values.join(', ') : ''
                        });
                    });
                } else {
                    sheet2Data.push({
                        'CODIGO_CONTABLE': p.accounting_id || '',
                        'PRODUCTO': p.name || '',
                        'ATRIBUTO': 'Sin atributos',
                        'VALORES_PERMITIDOS': 'Producto base (Usar NOTA_PICKING para instrucciones)'
                    });
                }
            });

            // 3. Prepare data for Sheet 3: Catalogo_SKUs (Motor VLOOKUP para SUSTITUTO_NOMBRE_VALIDADO)
            const sheet3Data = sortedProducts.map(p => ({
                'CODIGO_CONTABLE': p.accounting_id || '',
                'PRODUCTO': p.name || ''
            }));

            const wb = XLSX.utils.book_new();
            const ws1 = XLSX.utils.json_to_sheet(sheet1Data);

            // Inject live Excel formulas into Columns D (SUSTITUTO_NOMBRE_VALIDADO), I (VARIACION_REQUERIDA), M (ESTADO_FILA)
            sortedProducts.forEach((_, idx) => {
                const r = idx + 2;
                const rowData = sheet1Data[idx];
                const extraSuffix = extraSuffixByRow[idx] || '';

                ws1[`D${r}`] = {
                    t: 's',
                    f: `IF(C${r}="","",IF(C${r}=A${r},"⚠️ ERROR: MISMO SKU",IFERROR(VLOOKUP(C${r},Catalogo_SKUs!$A$2:$B$${catalogRangeEnd},2,FALSE),"⚠️ ERROR: CÓDIGO NO EXISTE")))`,
                    v: rowData.SUSTITUTO_NOMBRE_VALIDADO
                };

                const hasPrevEFGH = `OR(AND(E${r}<>"",E${r}<>"${NA_PLACEHOLDER}"),AND(F${r}<>"",F${r}<>"${NA_PLACEHOLDER}"),AND(G${r}<>"",G${r}<>"${NA_PLACEHOLDER}"),AND(H${r}<>"",H${r}<>"${NA_PLACEHOLDER}"))`;
                const partE = `IF(AND(E${r}<>"",E${r}<>"${NA_PLACEHOLDER}"),"Presentación: "&E${r},"")`;
                const partF = `IF(AND(F${r}<>"",F${r}<>"${NA_PLACEHOLDER}"),IF(AND(E${r}<>"",E${r}<>"${NA_PLACEHOLDER}")," | ","")&"Maduración: "&F${r},"")`;
                const partG = `IF(AND(G${r}<>"",G${r}<>"${NA_PLACEHOLDER}"),IF(OR(AND(E${r}<>"",E${r}<>"${NA_PLACEHOLDER}"),AND(F${r}<>"",F${r}<>"${NA_PLACEHOLDER}"))," | ","")&"Tamaño: "&G${r},"")`;
                const partH = `IF(AND(H${r}<>"",H${r}<>"${NA_PLACEHOLDER}"),IF(OR(AND(E${r}<>"",E${r}<>"${NA_PLACEHOLDER}"),AND(F${r}<>"",F${r}<>"${NA_PLACEHOLDER}"),AND(G${r}<>"",G${r}<>"${NA_PLACEHOLDER}"))," | ","")&"Gramaje: "&H${r},"")`;
                const escapedExtra = extraSuffix.replace(/"/g, '""');
                const partExtra = escapedExtra
                    ? `&IF(${hasPrevEFGH}," | ${escapedExtra}","${escapedExtra}")`
                    : '';

                ws1[`I${r}`] = {
                    t: 's',
                    f: `${partE}&${partF}&${partG}&${partH}${partExtra}`,
                    v: rowData.VARIACION_REQUERIDA
                };

                ws1[`M${r}`] = {
                    t: 's',
                    f: `IF(LEFT(D${r},2)="⚠️","❌ ERROR EN SUSTITUTO",IF(OR(C${r}<>"",I${r}<>"",J${r}<>"",K${r}<>"",L${r}<>""),"✅ CON REGLA ACTIVA","⚪ SIN EXCEPCIÓN"))`,
                    v: rowData.ESTADO_FILA
                };
            });

            ws1['!cols'] = [
                { wch: 18 }, // A: CODIGO_CONTABLE
                { wch: 34 }, // B: PRODUCTO
                { wch: 26 }, // C: SUSTITUTO_CODIGO_CONTABLE
                { wch: 34 }, // D: SUSTITUTO_NOMBRE_VALIDADO
                { wch: 22 }, // E: VAR_PRESENTACION
                { wch: 18 }, // F: VAR_MADURACION
                { wch: 18 }, // G: VAR_TAMANO
                { wch: 18 }, // H: VAR_GRAMAJE
                { wch: 36 }, // I: VARIACION_REQUERIDA
                { wch: 28 }, // J: NOTA_PICKING
                { wch: 28 }, // K: NOMBRE_FACTURA
                { wch: 26 }, // L: NOTA_ENTREGA
                { wch: 24 }  // M: ESTADO_FILA
            ];

            XLSX.utils.book_append_sheet(wb, ws1, 'Excepciones y Notas');

            const ws2 = XLSX.utils.json_to_sheet(sheet2Data);
            ws2['!cols'] = [{ wch: 18 }, { wch: 34 }, { wch: 20 }, { wch: 50 }];
            XLSX.utils.book_append_sheet(wb, ws2, 'Variantes Estandarizadas');

            const ws3 = XLSX.utils.json_to_sheet(sheet3Data);
            ws3['!cols'] = [{ wch: 18 }, { wch: 36 }];
            XLSX.utils.book_append_sheet(wb, ws3, 'Catalogo_SKUs');

            // Inject OpenXML <dataValidations> into xl/worksheets/sheet1.xml via XLSX.CFB
            const rawBytes = new Uint8Array(XLSX.write(wb, { type: 'array', bookType: 'xlsx' }));
            const zip = XLSX.CFB.read(rawBytes, { type: 'array' });
            const sheet1Entry = XLSX.CFB.find(zip, 'Root Entry/xl/worksheets/sheet1.xml');

            if (sheet1Entry && sheet1Entry.content) {
                const rawContent = sheet1Entry.content;
                const byteArr = rawContent instanceof Uint8Array
                    ? rawContent
                    : new Uint8Array(Array.isArray(rawContent) ? rawContent : []);
                const xmlStr = new TextDecoder().decode(byteArr);
                const escapeXmlAttr = (s: string) =>
                    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

                const dvNodes: string[] = [];
                dvBuckets.forEach((refs, formulaStr) => {
                    for (let i = 0; i < refs.length; i += 60) {
                        const sqref = refs.slice(i, i + 60).join(' ');
                        const isNaOnly = formulaStr === `"${NA_PLACEHOLDER}"`;
                        const errTitle = isNaOnly ? 'Atributo no disponible' : 'Opción no válida para este SKU';
                        const errMsg = isNaOnly
                            ? 'Este producto no tiene configurada esta dimensión estructurada. Escribe cualquier instrucción especial en la columna NOTA_PICKING.'
                            : 'Selecciona un valor de la lista desplegable del SKU o escribe instrucciones libres en la columna NOTA_PICKING.';
                        dvNodes.push(
                            `<dataValidation type="list" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="${errTitle}" error="${errMsg}" sqref="${sqref}"><formula1>${escapeXmlAttr(formulaStr)}</formula1></dataValidation>`
                        );
                    }
                });

                if (dvNodes.length > 0) {
                    const dvBlock = `<dataValidations count="${dvNodes.length}">${dvNodes.join('')}</dataValidations>`;
                    const anchorRe = /(<ignoredErrors|<pageMargins|<pageSetup|<headerFooter|<drawing|<\/worksheet>)/;
                    const patchedXml = anchorRe.test(xmlStr)
                        ? xmlStr.replace(anchorRe, `${dvBlock}$1`)
                        : xmlStr.replace('</sheetData>', `</sheetData>${dvBlock}`);
                    const encoded = new TextEncoder().encode(patchedXml);
                    sheet1Entry.content = encoded;
                    sheet1Entry.size = encoded.byteLength;
                }
            }

            const finalZipBytes = new Uint8Array(XLSX.CFB.write(zip, { fileType: 'zip', type: 'array' }));
            const blob = new Blob([finalZipBytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `Excepciones_Logisticas_B2B_${clientId.slice(0, 8)}.xlsx`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);

            window.showToast?.('Planilla Poka-Yoke con listas condicionadas por SKU descargada con éxito', 'success');
        } catch (err: unknown) {
            console.error('Error exporting Excel:', err);
            const errMsg = err instanceof Error ? err.message : String(err);
            window.showToast?.('Error al descargar planilla: ' + errMsg, 'error');
        }
    };

    const handleImportExcel = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        
        setLoading(true);
        try {
            const reader = new FileReader();
            reader.onload = async (evt) => {
                try {
                    const XLSX = await import('xlsx');
                    const bstr = evt.target?.result;
                    const wb = XLSX.read(bstr, { type: 'binary' });
                    
                    const wsname = wb.SheetNames[0];
                    const ws = wb.Sheets[wsname];
                    const rawData = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws);
                    
                    if (rawData.length === 0) {
                        throw new Error('La planilla está vacía.');
                    }

                    const NA_PLACEHOLDER = '— N/A —';
                    const isMeaningfulCell = (val: unknown): string => {
                        const s = String(val ?? '').trim();
                        if (!s || s === NA_PLACEHOLDER || /^[-—]+\s*n\/a\s*[-—]+$/i.test(s) || s.toLowerCase() === 'n/a') {
                            return '';
                        }
                        return s;
                    };

                    type ProductOptionDef = { name?: string; values?: string[] };
                    type ProductItem = {
                        id: string;
                        name?: string;
                        accounting_id?: string | number | null;
                        options_config?: ProductOptionDef[];
                    };
                    const typedProducts = products as ProductItem[];

                    const upsertRows: Array<{
                        id?: string;
                        customer_id: string;
                        product_id: string;
                        nickname: string | null;
                        picking_note: string | null;
                        substitution_product_id: string | null;
                        delivery_note: string | null;
                        preferred_options: Record<string, string>;
                    }> = [];
                    let reclassifiedToPickingCount = 0;
                    
                    for (let i = 0; i < rawData.length; i++) {
                        const row = rawData[i];
                        const rowNum = i + 2;
                        
                        const accId = row.CODIGO_CONTABLE;
                        if (accId === undefined || accId === '') continue;

                        const product = typedProducts.find(p => String(p.accounting_id) === String(accId).trim());
                        if (!product) {
                            throw new Error(`Fila ${rowNum}: El Código Contable "${accId}" no corresponde a ningún producto activo.`);
                        }

                        const existingExc = exceptions.find(e => e.product_id === product.id);
                        const parsedPrefOptions: Record<string, string> = {};
                        const reclassifiedNotes: string[] = [];

                        const tryAssignStructuredOrReclassify = (attrHint: string, rawVal: unknown) => {
                            const cleanVal = isMeaningfulCell(rawVal);
                            if (!cleanVal) return;

                            const normHint = attrHint.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                            const configOpt = product.options_config?.find((opt: ProductOptionDef) => {
                                const optNorm = (opt.name || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                                return Boolean(normHint) && (optNorm === normHint || optNorm.includes(normHint) || normHint.includes(optNorm));
                            }) || (!normHint ? product.options_config?.find((opt: ProductOptionDef) =>
                                opt.values?.some((v: string) => {
                                    const cleanV = String(v).includes('|') ? String(v).split('|')[0].trim() : String(v).trim();
                                    return v.toLowerCase() === cleanVal.toLowerCase() || cleanV.toLowerCase() === cleanVal.toLowerCase();
                                })
                            ) : undefined);

                            if (configOpt && configOpt.name) {
                                const valAllowed = configOpt.values?.find((v: string) => {
                                    const cleanV = String(v).includes('|') ? String(v).split('|')[0].trim() : String(v).trim();
                                    return v.toLowerCase() === cleanVal.toLowerCase() || cleanV.toLowerCase() === cleanVal.toLowerCase();
                                });
                                if (valAllowed) {
                                    if (!(configOpt.name.toLowerCase().includes('madura') && /^madur[oa]$/i.test(valAllowed))) {
                                        parsedPrefOptions[configOpt.name] = valAllowed;
                                    }
                                    return;
                                }
                            }

                            // Regla SDD v1.9.350 (Escenario 367): Si no es una opción posible de este SKU en options_config, se trata automáticamente como Nota de Alistamiento (Tipo 3)
                            const fallbackNote = cleanVal;
                            if (fallbackNote && !/^madur[oa]s?$/i.test(fallbackNote) && !reclassifiedNotes.includes(fallbackNote)) {
                                reclassifiedNotes.push(fallbackNote);
                            }
                        };

                        // 1. Leer columnas dedicadas Poka-Yoke (E..H)
                        tryAssignStructuredOrReclassify('Presentación', row.VAR_PRESENTACION);
                        tryAssignStructuredOrReclassify('Maduración', row.VAR_MADURACION);
                        tryAssignStructuredOrReclassify('Tamaño', row.VAR_TAMANO);
                        tryAssignStructuredOrReclassify('Gramaje', row.VAR_GRAMAJE);

                        // 2. Leer columna consolidada VARIACION_REQUERIDA (retrocompatible con plantillas previas o edición directa)
                        const varReq = isMeaningfulCell(row.VARIACION_REQUERIDA);
                        if (varReq) {
                            const parts = varReq.split('|');
                            for (const part of parts) {
                                const trimmedPart = part.trim();
                                if (!trimmedPart) continue;
                                const kv = trimmedPart.split(':');
                                if (kv.length >= 2) {
                                    tryAssignStructuredOrReclassify(kv[0].trim(), kv.slice(1).join(':').trim());
                                } else {
                                    tryAssignStructuredOrReclassify('', trimmedPart);
                                }
                            }
                        }

                        // 3. Preservar en roundtrip cualquier dimensión extra previa en DB que no esté en las 4 columnas (Presentación, Maduración, Tamaño, Gramaje)
                        if (existingExc?.preferred_options && typeof existingExc.preferred_options === 'object') {
                            const existingPrefs = existingExc.preferred_options as Record<string, string>;
                            const isFourColKey = (k: string) => {
                                const nk = k.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
                                return nk.includes('presentaci') || nk.includes('maduraci') || nk.includes('tamano') || nk.includes('gramaje');
                            };
                            for (const [k, v] of Object.entries(existingPrefs)) {
                                if (!isFourColKey(k) && !(k in parsedPrefOptions)) {
                                    tryAssignStructuredOrReclassify(k, v);
                                }
                            }
                        }

                        let substitutionProductId: string | null = null;
                        const subAccId = isMeaningfulCell(row.SUSTITUTO_CODIGO_CONTABLE);
                        if (subAccId !== '') {
                            const subProduct = typedProducts.find(p => String(p.accounting_id) === String(subAccId));
                            if (!subProduct) {
                                throw new Error(`Fila ${rowNum}: El Código Contable del Sustituto "${subAccId}" no corresponde a ningún producto activo.`);
                            }
                            if (subProduct.id === product.id) {
                                throw new Error(`Fila ${rowNum}: El producto sustituto no puede ser el mismo producto original.`);
                            }
                            substitutionProductId = subProduct.id;
                        }

                        const nickname = isMeaningfulCell(row.NOMBRE_FACTURA);
                        const rawExplicitPicking = isMeaningfulCell(row.NOTA_PICKING);
                        const deliveryNote = isMeaningfulCell(row.NOTA_ENTREGA);

                        const allPickingParts = [rawExplicitPicking, ...reclassifiedNotes].filter(Boolean);
                        const combinedPickingRaw = Array.from(new Set(allPickingParts)).join(', ').trim();
                        const cleanPickingNote = (/^(madur[oa]s?)$/i.test(combinedPickingRaw) || (Object.keys(parsedPrefOptions).length > 0 && /^(pint[oó]n[ae]?s?|verdes?|muy\s*verde|grandes?|muy\s*grande|med|median[oa]s?|peq|peque[ñn][oa]s?|jumbo|bandeja|a\s*granel|unidad|(?:und(?:\.|idad)?\s*[x*]?\s*|de\s*|[x*]\s*)?\d{2,4}\s*(?:grs?\.?|gramos?|g)?|(?:mad\s*)?und\s*x\s*1\.8\s*kg)$/i.test(combinedPickingRaw)))
                            ? ''
                            : combinedPickingRaw;

                        if (cleanPickingNote && reclassifiedNotes.length > 0) {
                            const survivingReclassified = reclassifiedNotes.filter(note => cleanPickingNote.includes(note));
                            reclassifiedToPickingCount += survivingReclassified.length;
                        }

                        if (nickname || cleanPickingNote || deliveryNote || Object.keys(parsedPrefOptions).length > 0 || substitutionProductId) {
                            upsertRows.push({
                                id: existingExc?.id || undefined,
                                customer_id: clientId,
                                product_id: product.id,
                                nickname: nickname || null,
                                picking_note: cleanPickingNote || null,
                                substitution_product_id: substitutionProductId,
                                delivery_note: deliveryNote || null,
                                preferred_options: parsedPrefOptions
                            });
                        } else if (existingExc) {
                            await supabase.from('product_nicknames').delete().eq('id', existingExc.id);
                        }
                    }

                    if (upsertRows.length > 0) {
                        const { error: upsertErr } = await supabase
                            .from('product_nicknames')
                            .upsert(upsertRows);
                        
                        if (upsertErr) throw upsertErr;
                    }

                    const successMsg = reclassifiedToPickingCount > 0
                        ? `Planilla sincronizada con éxito (${reclassifiedToPickingCount} especificación(es) fuera del catálogo del SKU se guardaron como Nota de Alistamiento).`
                        : 'Planilla cargada y excepciones sincronizadas con éxito';
                    window.showToast?.(successMsg, 'success');
                    fetchData();
                } catch (err: unknown) {
                    console.error('Error parsing sheet:', err);
                    const errMsg = err instanceof Error ? err.message : 'Error al procesar planilla';
                    window.showToast?.(errMsg, 'error');
                } finally {
                    setLoading(false);
                    e.target.value = '';
                }
            };
            reader.readAsBinaryString(file);
        } catch (err: any) {
            console.error('Error reading file:', err);
            window.showToast?.('Error al leer el archivo', 'error');
            setLoading(false);
        }
    };

    // Find original product helper
    const getProductDetails = useCallback((id: string) => {
        return products.find(p => p.id === id);
    }, [products]);

    const normalizeSearch = (val: any) => {
        if (!val) return '';
        return String(val)
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .replace(/\s+/g, ' ')
            .trim();
    };

    const isRealLogisticalException = useCallback((exc: any) => {
        const origProd = getProductDetails(exc.product_id);
        const hasDiffNickname = Boolean(exc.nickname && origProd?.name && normalizeSearch(exc.nickname) !== normalizeSearch(origProd.name));
        const hasPickingNote = Boolean(exc.picking_note && exc.picking_note.trim());
        const hasRealDeliveryNote = Boolean(exc.delivery_note && exc.delivery_note.trim() && !exc.delivery_note.toLowerCase().includes('pareto demanda:'));
        const hasSub = Boolean(exc.substitution_product_id);
        const hasPreferredOptions = Boolean(exc.preferred_options && Object.keys(exc.preferred_options).length > 0);
        return hasDiffNickname || hasPickingNote || hasRealDeliveryNote || hasSub || hasPreferredOptions;
    }, [getProductDetails]);

    const [activeCategoryFilter, setActiveCategoryFilter] = useState<'all' | 'sub' | 'var' | 'note' | 'alias'>('all');

    const visibleExceptions = useMemo(() => {
        return exceptions.filter(isRealLogisticalException);
    }, [exceptions, isRealLogisticalException]);

    const categoryCounts = useMemo(() => {
        let sub = 0, varCount = 0, note = 0, alias = 0;
        visibleExceptions.forEach(exc => {
            const origProd = getProductDetails(exc.product_id);
            if (exc.substitution_product_id) sub++;
            if (exc.preferred_options && Object.keys(exc.preferred_options).length > 0) varCount++;
            if (exc.picking_note && exc.picking_note.trim()) note++;
            if (exc.nickname && origProd?.name && normalizeSearch(exc.nickname) !== normalizeSearch(origProd.name)) alias++;
        });
        return { all: visibleExceptions.length, sub, var: varCount, note, alias };
    }, [visibleExceptions, getProductDetails]);

    const filteredExceptions = useMemo(() => {
        let base = visibleExceptions;
        if (activeCategoryFilter === 'sub') {
            base = base.filter(e => Boolean(e.substitution_product_id));
        } else if (activeCategoryFilter === 'var') {
            base = base.filter(e => Boolean(e.preferred_options && Object.keys(e.preferred_options).length > 0));
        } else if (activeCategoryFilter === 'note') {
            base = base.filter(e => Boolean(e.picking_note && e.picking_note.trim()));
        } else if (activeCategoryFilter === 'alias') {
            base = base.filter(e => {
                const origProd = getProductDetails(e.product_id);
                return Boolean(e.nickname && origProd?.name && normalizeSearch(e.nickname) !== normalizeSearch(origProd.name));
            });
        }

        const cleanQuery = normalizeSearch(searchQuery);
        if (!cleanQuery) return base;

        const tokens = cleanQuery.split(/\s+/).filter(Boolean);

        return base.filter(exc => {
            const origProd = getProductDetails(exc.product_id);
            const subProd = exc.substitution_product_id ? getProductDetails(exc.substitution_product_id) : null;
            const optionsText = exc.preferred_options 
                ? Object.entries(exc.preferred_options).map(([k, v]) => `${k} ${v}`).join(' ')
                : '';

            const searchableBlob = normalizeSearch([
                origProd?.name,
                origProd?.accounting_id,
                origProd?.sku,
                exc.nickname,
                exc.picking_note,
                exc.delivery_note,
                subProd?.name,
                subProd?.accounting_id,
                subProd?.sku,
                optionsText
            ].filter(Boolean).join(' '));

            return tokens.every(tok => searchableBlob.includes(tok));
        });
    }, [visibleExceptions, activeCategoryFilter, searchQuery, getProductDetails]);

    const selectedOriginalProd = getProductDetails(newException.product_id);

    return (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.55)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1200, padding: '1.5rem' }}>
            <div style={{ backgroundColor: '#F8FAFC', borderRadius: '20px', width: '100%', maxWidth: '920px', maxHeight: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden', boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.28)', border: '1px solid #E2E8F0' }}>
                <header style={{ padding: '1.25rem 1.75rem', borderBottom: '1px solid #E2E8F0', background: 'linear-gradient(135deg, #FFFFFF 0%, #F8FAFC 100%)', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexShrink: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '14px' }}>
                        <div style={{ width: '42px', height: '42px', borderRadius: '12px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                            <Sliders size={20} strokeWidth={2} style={{ color: '#047857' }} />
                        </div>
                        <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                                <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '800', color: '#0F172A', fontFamily: THEME.typography.fontFamilyMain, letterSpacing: '-0.01em' }}>
                                    {readOnly ? 'Consulta de Excepciones Logísticas' : 'Excepciones y Reglas Logísticas'}
                                </h3>
                                <span style={{ fontSize: '0.7rem', fontWeight: '800', backgroundColor: '#ECFDF5', color: '#047857', border: '1px solid #A7F3D0', padding: '2px 9px', borderRadius: '999px', fontFamily: THEME.typography.fontFamilySecondary }}>
                                    {visibleExceptions.length} {visibleExceptions.length === 1 ? 'regla activa' : 'reglas activas'}
                                </span>
                            </div>
                            <p style={{ margin: '3px 0 0 0', fontSize: '0.78rem', color: '#64748B', fontFamily: THEME.typography.fontFamilySecondary }}>
                                {readOnly ? 'Sustituciones de SKU, variaciones estructuradas y notas operativas de alistamiento.' : 'Personaliza sustitutos de SKU, variaciones preferidas y notas de alistamiento para esta sede.'}
                            </p>
                        </div>
                    </div>
                    <button 
                        onClick={onClose} 
                        style={{ 
                            border: '1px solid #E2E8F0', 
                            background: '#FFFFFF', 
                            width: '34px', 
                            height: '34px', 
                            borderRadius: '10px', 
                            cursor: 'pointer',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            transition: 'all 0.2s',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.03)'
                        }}
                        onMouseEnter={(e) => e.currentTarget.style.background = '#F1F5F9'}
                        onMouseLeave={(e) => e.currentTarget.style.background = '#FFFFFF'}
                    >
                        <X size={16} style={{ color: '#475569' }} />
                    </button>
                </header>

                {/* BARRA DE CONTROL FIJA (FUERA DEL SCROLL PARA NO RECORTAR TARJETAS) */}
                <div style={{
                    backgroundColor: '#FFFFFF',
                    padding: '0.9rem 1.75rem',
                    borderBottom: '1px solid #E2E8F0',
                    boxShadow: '0 2px 8px -2px rgba(15, 23, 42, 0.04)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.7rem',
                    flexShrink: 0,
                    zIndex: 20
                }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                            {/* BUSCADOR UNIVERSAL */}
                            <div style={{ position: 'relative', flex: '1 1 280px' }}>
                                <span style={{ position: 'absolute', left: '0.85rem', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center', pointerEvents: 'none', color: '#94A3B8' }}>
                                    <Search size={15} />
                                </span>
                                <input 
                                    type="text"
                                    value={searchQuery}
                                    onChange={(e) => setSearchQuery(e.target.value)}
                                    placeholder="Buscar por cualquier criterio (producto, ID, alias, notas, variantes...)"
                                    style={{
                                        width: '100%',
                                        height: '38px',
                                        padding: '0 2.2rem 0 2.4rem',
                                        borderRadius: '8px',
                                        border: '1px solid #CBD5E1',
                                        backgroundColor: '#F8FAFC',
                                        fontSize: '0.8rem',
                                        fontWeight: '500',
                                        color: THEME.colors.textMain,
                                        outline: 'none',
                                        transition: 'all 0.2s',
                                        fontFamily: THEME.typography.fontFamilySecondary
                                    }}
                                    onFocus={(e) => {
                                        e.currentTarget.style.borderColor = THEME.colors.primary;
                                        e.currentTarget.style.backgroundColor = 'white';
                                        e.currentTarget.style.boxShadow = '0 0 0 3px rgba(5, 150, 105, 0.12)';
                                    }}
                                    onBlur={(e) => {
                                        e.currentTarget.style.borderColor = '#CBD5E1';
                                        e.currentTarget.style.backgroundColor = '#F8FAFC';
                                        e.currentTarget.style.boxShadow = 'none';
                                    }}
                                />
                                {searchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setSearchQuery('')}
                                        style={{
                                            position: 'absolute',
                                            right: '0.65rem',
                                            top: '50%',
                                            transform: 'translateY(-50%)',
                                            border: 'none',
                                            background: '#E2E8F0',
                                            color: '#64748B',
                                            width: '18px',
                                            height: '18px',
                                            borderRadius: '50%',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            cursor: 'pointer',
                                            padding: 0
                                        }}
                                        title="Limpiar búsqueda"
                                    >
                                        <X size={11} strokeWidth={2.5} />
                                    </button>
                                )}
                            </div>

                            {/* BOTONES DE ACCIÓN: INSTRUCTIVO & IMPORTACIÓN/EXPORTACIÓN */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                                <button
                                    onClick={() => setShowGuide(!showGuide)}
                                    type="button"
                                    style={{
                                        background: showGuide ? '#DBEAFE' : '#EFF6FF',
                                        border: '1px solid #BFDBFE',
                                        color: '#1D4ED8',
                                        padding: '8px 14px',
                                        borderRadius: '8px',
                                        fontSize: '0.75rem',
                                        fontWeight: '700',
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        transition: 'all 0.2s',
                                        fontFamily: THEME.typography.fontFamilySecondary
                                    }}
                                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#DBEAFE'}
                                    onMouseLeave={(e) => { if (!showGuide) e.currentTarget.style.backgroundColor = '#EFF6FF'; }}
                                >
                                    <BookOpen size={14} />
                                    <span>{showGuide ? 'Ocultar Instructivo' : 'Ver Instructivo (Guía Operativa)'}</span>
                                </button>

                                {!readOnly && (
                                    <>
                                        <button
                                            onClick={handleExportExcel}
                                            type="button"
                                            style={{
                                                background: '#ECFDF5',
                                                border: '1px solid #A7F3D0',
                                                color: '#047857',
                                                padding: '8px 14px',
                                                borderRadius: '8px',
                                                fontSize: '0.75rem',
                                                fontWeight: '700',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                transition: 'all 0.2s',
                                                fontFamily: THEME.typography.fontFamilySecondary
                                            }}
                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#D1FAE5'}
                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#ECFDF5'}
                                        >
                                            <Download size={14} />
                                            <span>Descargar Planilla</span>
                                        </button>

                                        <label
                                            style={{
                                                background: '#EEF2FF',
                                                border: '1px solid #C7D2FE',
                                                color: '#4F46E5',
                                                padding: '8px 14px',
                                                borderRadius: '8px',
                                                fontSize: '0.75rem',
                                                fontWeight: '700',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                transition: 'all 0.2s',
                                                fontFamily: THEME.typography.fontFamilySecondary
                                            }}
                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#E0E7FF'}
                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#EEF2FF'}
                                        >
                                            <Upload size={14} />
                                            <span>Cargar Planilla</span>
                                            <input 
                                                type="file" 
                                                accept=".xlsx, .xls" 
                                                onChange={handleImportExcel} 
                                                style={{ display: 'none' }} 
                                            />
                                        </label>
                                    </>
                                )}
                            </div>
                        </div>

                        {/* PÍLDORAS DE FILTRO POR ESCENARIO CON TELEMETRÍA REACTIVA */}
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', paddingTop: '2px' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                {[
                                    { key: 'all', label: 'Todas', count: categoryCounts.all, activeBg: '#0F172A', activeText: '#FFFFFF', activeBorder: '#0F172A', idleBg: '#F8FAFC', idleText: '#475569', idleBorder: '#E2E8F0', Icon: null },
                                    { key: 'sub', label: 'Sustituciones', count: categoryCounts.sub, activeBg: '#D97706', activeText: '#FFFFFF', activeBorder: '#D97706', idleBg: '#FFFBEB', idleText: '#B45309', idleBorder: '#FDE68A', Icon: RefreshCw },
                                    { key: 'var', label: 'Variaciones', count: categoryCounts.var, activeBg: '#4F46E5', activeText: '#FFFFFF', activeBorder: '#4F46E5', idleBg: '#EEF2FF', idleText: '#4338CA', idleBorder: '#C7D2FE', Icon: Palette },
                                    { key: 'note', label: 'Notas Alistamiento', count: categoryCounts.note, activeBg: '#047857', activeText: '#FFFFFF', activeBorder: '#047857', idleBg: '#ECFDF5', idleText: '#047857', idleBorder: '#A7F3D0', Icon: ClipboardList },
                                    ...(categoryCounts.alias > 0 ? [{ key: 'alias', label: 'Alias Factura', count: categoryCounts.alias, activeBg: '#7C3AED', activeText: '#FFFFFF', activeBorder: '#7C3AED', idleBg: '#F5F3FF', idleText: '#6D28D9', idleBorder: '#DDD6FE', Icon: Tag }] : [])
                                ].map((pill: any) => {
                                    const isActive = activeCategoryFilter === pill.key;
                                    const PillIcon = pill.Icon;
                                    return (
                                        <button
                                            key={pill.key}
                                            type="button"
                                            onClick={() => setActiveCategoryFilter(pill.key)}
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                                padding: '4px 10px',
                                                borderRadius: '999px',
                                                fontSize: '0.72rem',
                                                fontWeight: '800',
                                                cursor: 'pointer',
                                                transition: 'all 0.15s',
                                                fontFamily: THEME.typography.fontFamilySecondary,
                                                backgroundColor: isActive ? pill.activeBg : pill.idleBg,
                                                color: isActive ? pill.activeText : pill.idleText,
                                                border: `1px solid ${isActive ? pill.activeBorder : pill.idleBorder}`,
                                                boxShadow: isActive ? '0 2px 5px rgba(15, 23, 42, 0.12)' : 'none'
                                            }}
                                        >
                                            {PillIcon && <PillIcon size={12} strokeWidth={2.2} />}
                                            <span>{pill.label}</span>
                                            <span style={{
                                                fontSize: '0.66rem',
                                                padding: '0 5px',
                                                borderRadius: '999px',
                                                backgroundColor: isActive ? 'rgba(255,255,255,0.22)' : 'rgba(15,23,42,0.06)',
                                                color: isActive ? '#FFFFFF' : 'inherit',
                                                fontFamily: 'monospace'
                                            }}>
                                                {pill.count}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>

                            {(searchQuery || activeCategoryFilter !== 'all') && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.72rem', color: THEME.colors.textSecondary, fontFamily: THEME.typography.fontFamilySecondary }}>
                                    <span style={{
                                        backgroundColor: filteredExceptions.length > 0 ? '#ECFDF5' : '#FEF2F2',
                                        color: filteredExceptions.length > 0 ? '#047857' : '#B91C1C',
                                        border: `1px solid ${filteredExceptions.length > 0 ? '#A7F3D0' : '#FECACA'}`,
                                        padding: '2px 8px',
                                        borderRadius: '12px',
                                        fontWeight: '700'
                                    }}>
                                        Mostrando {filteredExceptions.length} de {visibleExceptions.length}
                                    </span>
                                </div>
                            )}
                        </div>
                    </div>

                <div ref={scrollableRef} style={{ padding: '1.25rem 1.75rem 1.75rem 1.75rem', flex: 1, overflowY: 'auto' }}>

                    {/* INSTRUCTIVO DE USO (DESPLEGABLE) */}
                    {showGuide && (
                        <div style={{
                            marginBottom: '1.5rem',
                            padding: '1.2rem',
                            backgroundColor: '#F0F9FF',
                            border: '1px solid #BAE6FD',
                            borderRadius: THEME.radius.lg,
                            fontFamily: THEME.typography.fontFamilySecondary,
                            fontSize: '0.8rem',
                            color: '#0369A1',
                            animation: 'fadeSlideDown 0.15s ease-out'
                        }}>
                            <h4 style={{ margin: '0 0 8px 0', fontSize: '0.85rem', fontWeight: '800', color: '#0284C7', textTransform: 'uppercase' }}>
                                Guía de Excepciones y Particularidades del Cliente
                            </h4>
                            <p style={{ margin: '0 0 12px 0', lineHeight: '1.4' }}>
                                Esta sección permite configurar cómo debe comportarse el catálogo de productos específicamente para este cliente institucional. Las reglas se dividen en las siguientes particularidades:
                            </p>
                            <ul style={{ margin: 0, paddingLeft: '1.2rem', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                <li>
                                    <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                        <RefreshCw size={14} style={{ color: '#D97706' }} />
                                        Productos de Reemplazo (Sustitución):
                                    </strong> 
                                    <div style={{ marginTop: '2px' }}>
                                        Define qué producto alternativo ofrecer si el original no está disponible. Al agregar el producto original, el sistema <em>propondrá y permitirá cambiarlo</em> de inmediato con un clic.
                                    </div>
                                </li>
                                <li>
                                    <strong style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                        <Package size={14} style={{ color: THEME.colors.primary }} />
                                        Notas Logísticas y Alias de Facturación:
                                    </strong>
                                    <ul style={{ margin: '4px 0 0 0', paddingLeft: '1rem', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                        <li><u>Alias (Nombre Factura):</u> Sobrescribe el nombre impreso en la factura o remisión.</li>
                                        <li><u>Nota del cliente:</u> Indicaciones de empaque y preparación solicitadas por el cliente (ej: <em>Bolsa microperforada, 130grs</em>).</li>
                                    </ul>
                                </li>
                            </ul>
                        </div>
                    )}

                    {!readOnly && !isAdding && (
                        <button 
                            onClick={() => {
                                setIsAdding(true);
                                scrollableRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                            style={{ 
                                width: '100%', 
                                padding: '1rem', 
                                borderRadius: THEME.radius.md, 
                                border: `2px dashed ${THEME.colors.border}`, 
                                background: '#F8FAFC', 
                                color: THEME.colors.textSecondary, 
                                fontWeight: '600', 
                                cursor: 'pointer', 
                                marginBottom: '2rem',
                                fontFamily: THEME.typography.fontFamilySecondary,
                                fontSize: '0.8rem',
                                transition: 'all 0.2s'
                            }}
                            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = THEME.colors.primaryLight; e.currentTarget.style.borderColor = THEME.colors.primary; }}
                            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#F8FAFC'; e.currentTarget.style.borderColor = THEME.colors.border; }}
                        >
                            + Agregar nueva regla personalizada
                        </button>
                    )}

                    {!readOnly && isAdding && (
                        <div style={{ backgroundColor: '#F8FAFC', padding: '1.5rem', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, marginBottom: '2rem' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                                
                                {/* A. PRODUCTO ORIGINAL */}
                                <div>
                                    <label style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, display: 'block', marginBottom: '6px', textTransform: 'uppercase', fontFamily: THEME.typography.fontFamilySecondary }}>Producto Original (Buscador)</label>
                                    <div style={{ position: 'relative' }}>
                                        <div style={{ position: 'relative' }}>
                                            <span style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center', pointerEvents: 'none' }}>
                                                <Search size={16} style={{ color: THEME.colors.textSecondary }} />
                                            </span>
                                            <input 
                                                type="text"
                                                placeholder="Buscar por nombre o SKU..."
                                                value={searchTerm}
                                                onChange={(e) => {
                                                    setSearchTerm(e.target.value);
                                                    setShowResults(true);
                                                    setFocusedProdIndex(-1);
                                                }}
                                                onKeyDown={(e) => {
                                                    if (!showResults || searchTerm.length === 0) return;
                                                    const filtered = products.filter(p => 
                                                        p.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
                                                        p.sku.toLowerCase().includes(searchTerm.toLowerCase())
                                                    ).slice(0, 10);
                                                    
                                                    if (e.key === 'ArrowDown') {
                                                        e.preventDefault();
                                                        setFocusedProdIndex(prev => (prev + 1) % filtered.length);
                                                    } else if (e.key === 'ArrowUp') {
                                                        e.preventDefault();
                                                        setFocusedProdIndex(prev => (prev - 1 + filtered.length) % filtered.length);
                                                    } else if (e.key === 'Enter') {
                                                        e.preventDefault();
                                                        const targetIndex = focusedProdIndex >= 0 && focusedProdIndex < filtered.length ? focusedProdIndex : 0;
                                                        const p = filtered[targetIndex];
                                                        if (p) {
                                                            setNewException(prev => ({...prev, product_id: p.id, preferred_options: {}}));
                                                            setSearchTerm(`[${p.accounting_id || p.sku}] ${p.name}`);
                                                            setShowResults(false);
                                                            setFocusedProdIndex(-1);
                                                        }
                                                    }
                                                }}
                                                onFocus={() => setShowResults(true)}
                                                style={{ 
                                                    width: '100%', 
                                                    height: '38px', 
                                                    padding: '0 1rem 0 2.8rem', 
                                                    borderRadius: '8px', 
                                                    border: `1px solid ${THEME.colors.border}`, 
                                                    fontWeight: '500',
                                                    fontSize: '0.85rem',
                                                    outline: 'none',
                                                    transition: 'all 0.2s',
                                                    backgroundColor: 'white',
                                                    fontFamily: THEME.typography.fontFamilySecondary
                                                }}
                                                onBlur={() => setTimeout(() => {
                                                    setShowResults(false);
                                                    setFocusedProdIndex(-1);
                                                }, 200)}
                                            />
                                            {newException.product_id && (
                                                <div style={{ position: 'absolute', right: '1rem', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center' }}>
                                                    <span style={{ backgroundColor: THEME.colors.primaryLight, color: THEME.colors.primary, padding: '4px 8px', borderRadius: '6px', fontSize: '0.65rem', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '4px', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                        <Check size={12} strokeWidth={2.5} /> SELECCIONADO
                                                    </span>
                                                </div>
                                            )}
                                        </div>

                                        {showResults && searchTerm.length > 0 && (
                                            <div 
                                                id="original-prod-dropdown"
                                                style={{ 
                                                    position: 'absolute', top: '100%', left: 0, right: 0, 
                                                    backgroundColor: 'white', borderRadius: '12px', border: `1px solid ${THEME.colors.border}`, 
                                                    boxShadow: THEME.shadow.lg, 
                                                    zIndex: 10, marginTop: '8px', maxHeight: '200px', overflowY: 'auto' 
                                                }}
                                            >
                                                {products
                                                    .filter(p => 
                                                        p.name.toLowerCase().includes(searchTerm.toLowerCase()) || 
                                                        p.sku.toLowerCase().includes(searchTerm.toLowerCase())
                                                    )
                                                    .slice(0, 10)
                                                    .map((p, idx) => (
                                                        <div 
                                                            key={p.id}
                                                            id={`orig-item-${idx}`}
                                                            onClick={() => {
                                                                setNewException(prev => ({...prev, product_id: p.id, preferred_options: {}}));
                                                                setSearchTerm(`[${p.accounting_id || p.sku}] ${p.name}`);
                                                                setShowResults(false);
                                                                setFocusedProdIndex(-1);
                                                            }}
                                                            style={{ 
                                                                padding: '0.8rem 1.2rem', cursor: 'pointer', borderBottom: `1px solid ${THEME.colors.border}`,
                                                                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                                                transition: 'background 0.2s',
                                                                backgroundColor: idx === focusedProdIndex ? '#F1F5F9' : 'white'
                                                            }}
                                                            onMouseEnter={() => setFocusedProdIndex(idx)}
                                                            onMouseLeave={() => setFocusedProdIndex(-1)}
                                                        >
                                                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                                                                <span style={{ fontSize: '0.85rem', fontWeight: '600', color: THEME.colors.textMain, fontFamily: THEME.typography.fontFamilySecondary }}>{p.name}</span>
                                                                <span style={{ fontSize: '0.65rem', fontWeight: '500', color: THEME.colors.textSecondary, fontFamily: THEME.typography.fontFamilySecondary }}>ID: {p.accounting_id || p.sku}</span>
                                                            </div>
                                                            <Plus size={15} style={{ color: THEME.colors.primary }} />
                                                        </div>
                                                    ))
                                                }
                                            </div>
                                        )}
                                    </div>
                                </div>


                                {/* C. PRODUCTO DE REEMPLAZO (SUSTITUCIÓN) */}
                                <div>
                                    <label style={{ fontSize: '0.65rem', fontWeight: '600', color: THEME.colors.textSecondary, display: 'block', marginBottom: '6px', textTransform: 'uppercase', fontFamily: THEME.typography.fontFamilySecondary }}>Producto de Reemplazo / Sustitución (Opcional)</label>
                                    <div style={{ position: 'relative' }}>
                                        <div style={{ position: 'relative' }}>
                                            <span style={{ position: 'absolute', left: '1rem', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center', pointerEvents: 'none' }}>
                                                <RefreshCw size={14} style={{ color: THEME.colors.textSecondary }} />
                                            </span>
                                            <input 
                                                type="text"
                                                placeholder="Buscar producto para sustituir..."
                                                value={subSearchTerm}
                                                onChange={(e) => {
                                                    setSubSearchTerm(e.target.value);
                                                    setShowSubResults(true);
                                                    setFocusedSubIndex(-1);
                                                }}
                                                onKeyDown={(e) => {
                                                    if (!showSubResults || subSearchTerm.length === 0) return;
                                                    const filtered = products.filter(p => 
                                                        p.id !== newException.product_id && (
                                                            p.name.toLowerCase().includes(subSearchTerm.toLowerCase()) || 
                                                            p.sku.toLowerCase().includes(subSearchTerm.toLowerCase())
                                                        )
                                                    ).slice(0, 10);
                                                    
                                                    if (e.key === 'ArrowDown') {
                                                        e.preventDefault();
                                                        setFocusedSubIndex(prev => (prev + 1) % filtered.length);
                                                    } else if (e.key === 'ArrowUp') {
                                                        e.preventDefault();
                                                        setFocusedSubIndex(prev => (prev - 1 + filtered.length) % filtered.length);
                                                    } else if (e.key === 'Enter') {
                                                        e.preventDefault();
                                                        const targetIndex = focusedSubIndex >= 0 && focusedSubIndex < filtered.length ? focusedSubIndex : 0;
                                                        const p = filtered[targetIndex];
                                                        if (p) {
                                                            setNewException(prev => ({...prev, substitution_product_id: p.id}));
                                                            setSubSearchTerm(`[${p.accounting_id || p.sku}] ${p.name}`);
                                                            setShowSubResults(false);
                                                            setFocusedSubIndex(-1);
                                                        }
                                                    }
                                                }}
                                                onFocus={() => setShowSubResults(true)}
                                                style={{ 
                                                    width: '100%', 
                                                    height: '38px', 
                                                    padding: '0 1rem 0 2.8rem', 
                                                    borderRadius: '8px', 
                                                    border: `1px solid ${THEME.colors.border}`, 
                                                    fontWeight: '500',
                                                    fontSize: '0.85rem',
                                                    outline: 'none',
                                                    transition: 'all 0.2s',
                                                    backgroundColor: 'white',
                                                    fontFamily: THEME.typography.fontFamilySecondary
                                                }}
                                                onBlur={() => setTimeout(() => {
                                                    setShowSubResults(false);
                                                    setFocusedSubIndex(-1);
                                                }, 200)}
                                            />
                                            {newException.substitution_product_id && (
                                                <div style={{ position: 'absolute', right: '1rem', top: '50%', transform: 'translateY(-50%)', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                    <span style={{ backgroundColor: '#FEF3C7', color: '#D97706', padding: '4px 8px', borderRadius: '6px', fontSize: '0.65rem', fontWeight: '600', display: 'flex', alignItems: 'center', gap: '4px', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                        SUSTITUTO ACTIVO
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => {
                                                            setNewException(prev => ({ ...prev, substitution_product_id: '' }));
                                                            setSubSearchTerm('');
                                                        }}
                                                        style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#EF4444', display: 'flex', alignItems: 'center', padding: '2px' }}
                                                    >
                                                        <X size={12} strokeWidth={2.5} />
                                                    </button>
                                                </div>
                                            )}
                                        </div>

                                        {showSubResults && subSearchTerm.length > 0 && (
                                            <div 
                                                id="sub-prod-dropdown"
                                                style={{ 
                                                    position: 'absolute', top: '100%', left: 0, right: 0, 
                                                    backgroundColor: 'white', borderRadius: '12px', border: `1px solid ${THEME.colors.border}`, 
                                                    boxShadow: THEME.shadow.lg, 
                                                    zIndex: 10, marginTop: '8px', maxHeight: '200px', overflowY: 'auto' 
                                                }}
                                            >
                                                {products
                                                    .filter(p => 
                                                        p.id !== newException.product_id && (
                                                            p.name.toLowerCase().includes(subSearchTerm.toLowerCase()) || 
                                                            p.sku.toLowerCase().includes(subSearchTerm.toLowerCase())
                                                        )
                                                    )
                                                    .slice(0, 10)
                                                    .map((p, idx) => (
                                                        <div 
                                                            key={p.id}
                                                            id={`sub-item-${idx}`}
                                                            onClick={() => {
                                                                setNewException(prev => ({...prev, substitution_product_id: p.id}));
                                                                setSubSearchTerm(`[${p.accounting_id || p.sku}] ${p.name}`);
                                                                setShowSubResults(false);
                                                                setFocusedSubIndex(-1);
                                                            }}
                                                            style={{ 
                                                                padding: '0.8rem 1.2rem', cursor: 'pointer', borderBottom: `1px solid ${THEME.colors.border}`,
                                                                display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                                                                transition: 'background 0.2s',
                                                                backgroundColor: idx === focusedSubIndex ? '#F1F5F9' : 'white'
                                                            }}
                                                            onMouseEnter={() => setFocusedSubIndex(idx)}
                                                            onMouseLeave={() => setFocusedSubIndex(-1)}
                                                        >
                                                            <div style={{ display: 'flex', flexDirection: 'column' }}>
                                                                <span style={{ fontSize: '0.85rem', fontWeight: '600', color: THEME.colors.textMain, fontFamily: THEME.typography.fontFamilySecondary }}>{p.name}</span>
                                                                <span style={{ fontSize: '0.65rem', fontWeight: '500', color: THEME.colors.textSecondary, fontFamily: THEME.typography.fontFamilySecondary }}>ID: {p.accounting_id || p.sku}</span>
                                                            </div>
                                                            <RefreshCw size={14} style={{ color: '#D97706' }} />
                                                        </div>
                                                    ))
                                                }
                                            </div>
                                        )}
                                    </div>
                                </div>

                                {/* B. VARIACIONES ESTANDARIZADAS */}
                                {selectedOriginalProd && selectedOriginalProd.options_config && selectedOriginalProd.options_config.length > 0 && (
                                    <div style={{ backgroundColor: '#F8FAFC', padding: '1.2rem', borderRadius: '12px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                                        <label style={{ fontSize: '0.65rem', fontWeight: '900', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.02em', display: 'block', fontFamily: THEME.typography.fontFamilySecondary }}>
                                            Variación Estandarizada Requerida
                                        </label>
                                        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '1rem' }}>
                                            {selectedOriginalProd.options_config.map((option: any) => {
                                                const selectedValue = newException.preferred_options?.[option.name] || '';
                                                return (
                                                    <div key={option.name} style={{ display: 'flex', flexDirection: 'column', gap: '0.3rem' }}>
                                                        <label style={{ fontSize: '0.7rem', fontWeight: '700', color: '#64748B', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                            {option.name}
                                                        </label>
                                                        <select
                                                            value={selectedValue}
                                                            onChange={(e) => {
                                                                const val = e.target.value;
                                                                const updatedOptions = { ...newException.preferred_options };
                                                                if (val) {
                                                                    updatedOptions[option.name] = val;
                                                                } else {
                                                                    delete updatedOptions[option.name];
                                                                }
                                                                setNewException({ ...newException, preferred_options: updatedOptions });
                                                            }}
                                                            style={{
                                                                height: '38px',
                                                                borderRadius: '8px',
                                                                border: '1px solid #E2E8F0',
                                                                padding: '0 0.5rem',
                                                                fontSize: '0.8rem',
                                                                backgroundColor: 'white',
                                                                fontFamily: THEME.typography.fontFamilySecondary,
                                                                color: THEME.colors.textMain,
                                                                outline: 'none'
                                                            }}
                                                        >
                                                            <option value="">-- Sin especificar --</option>
                                                            {option.values?.map((val: string) => (
                                                                <option key={val} value={val}>{val}</option>
                                                            ))}
                                                        </select>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

                                {/* D. NOTAS Y ALIAS */}
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.8rem' }}>
                                    <FormField 
                                        label="Nombre en Factura (Alias)" 
                                        value={newException.nickname} 
                                        onChange={(v) => setNewException({...newException, nickname: v})} 
                                        placeholder="Ej: Papa Amarilla (Sin costo)"
                                    />
                                    <FormField 
                                        label="Nota de Alistamiento / Picking" 
                                        value={newException.picking_note} 
                                        onChange={(v) => setNewException({...newException, picking_note: v})} 
                                        placeholder="Ej: Sin malla / En caja / Con etiqueta"
                                    />
                                    <FormField 
                                        label="Demanda / Despacho" 
                                        value={newException.delivery_note} 
                                        onChange={(v) => setNewException({...newException, delivery_note: v})} 
                                        placeholder="Ej: Pareto Demanda: 335 Kg"
                                    />
                                </div>

                                <div style={{ display: 'flex', gap: '1rem', marginTop: '0.5rem' }}>
                                    <button onClick={() => {
                                        setIsAdding(false);
                                        setEditingId(null);
                                        setNewException({ product_id: '', nickname: '', picking_note: '', substitution_product_id: '', delivery_note: '', preferred_options: {} });
                                        setSearchTerm('');
                                        setSubSearchTerm('');
                                    }} style={{ flex: 1, padding: '0.6rem', borderRadius: THEME.radius.sm, border: `1px solid ${THEME.colors.border}`, background: 'white', fontWeight: '600', cursor: 'pointer', fontFamily: THEME.typography.fontFamilySecondary, fontSize: '0.8rem' }}>Cancelar</button>
                                    <button onClick={handleSave} style={{ flex: 1, padding: '0.6rem', borderRadius: THEME.radius.sm, border: 'none', background: THEME.colors.primary, color: 'white', fontWeight: '600', cursor: 'pointer', fontFamily: THEME.typography.fontFamilyMain, fontSize: '0.8rem' }}>Guardar Regla</button>
                                </div>
                            </div>
                        </div>
                    )}

                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                        {loading ? (
                            <div style={{ textAlign: 'center', padding: '2.5rem', color: THEME.colors.textSecondary, fontFamily: THEME.typography.fontFamilySecondary, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                <Loader2 size={18} className="animate-spin" style={{ color: THEME.colors.primary }} />
                                <span>Cargando excepciones...</span>
                            </div>
                        ) : visibleExceptions.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '2.5rem', color: THEME.colors.textSecondary, border: `1px dashed ${THEME.colors.border}`, borderRadius: THEME.radius.lg, fontFamily: THEME.typography.fontFamilySecondary }}>
                                No hay excepciones logísticas configuradas para este cliente.
                            </div>
                        ) : filteredExceptions.length === 0 ? (
                            <div style={{ textAlign: 'center', padding: '3rem 1.5rem', color: THEME.colors.textSecondary, border: `1px dashed ${THEME.colors.border}`, borderRadius: THEME.radius.lg, fontFamily: THEME.typography.fontFamilySecondary, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                                <div style={{ width: '44px', height: '44px', borderRadius: '50%', backgroundColor: '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#64748B' }}>
                                    <Search size={20} />
                                </div>
                                <div>
                                    <div style={{ fontWeight: '600', color: THEME.colors.textMain, fontSize: '0.9rem' }}>
                                        No se encontraron excepciones para &quot;{searchQuery}&quot;
                                    </div>
                                    <div style={{ fontSize: '0.75rem', color: THEME.colors.textSecondary, marginTop: '4px' }}>
                                        Intenta buscar por nombre de producto, ID, SKU, alias de factura, nota o sustituto.
                                    </div>
                                </div>
                                <button 
                                    type="button"
                                    onClick={() => setSearchQuery('')}
                                    style={{
                                        marginTop: '6px',
                                        padding: '6px 14px',
                                        borderRadius: '6px',
                                        backgroundColor: '#F8FAFC',
                                        border: `1px solid ${THEME.colors.border}`,
                                        color: THEME.colors.textMain,
                                        fontSize: '0.75rem',
                                        fontWeight: '600',
                                        cursor: 'pointer'
                                    }}
                                >
                                    Limpiar búsqueda
                                </button>
                            </div>
                        ) : (
                            filteredExceptions.map(exc => {
                                const origProd = getProductDetails(exc.product_id);
                                const subProd = exc.substitution_product_id ? getProductDetails(exc.substitution_product_id) : null;
                                const hasDiffNickname = Boolean(exc.nickname && origProd?.name && normalizeSearch(exc.nickname) !== normalizeSearch(origProd.name));
                                const hasRealDeliveryNote = Boolean(exc.delivery_note && exc.delivery_note.trim() && !exc.delivery_note.toLowerCase().includes('pareto demanda:'));
                                const hasPrefOpts = Boolean(exc.preferred_options && Object.keys(exc.preferred_options).length > 0);
                                const cardAccent = subProd
                                    ? { bg: '#FFFBEB', border: '#FDE68A', color: '#D97706', tagText: '#B45309', tagLabel: 'Sustitución SKU', Icon: RefreshCw }
                                    : hasPrefOpts
                                    ? { bg: '#EEF2FF', border: '#C7D2FE', color: '#4F46E5', tagText: '#4338CA', tagLabel: 'Variación Estructurada', Icon: Palette }
                                    : exc.picking_note
                                    ? { bg: '#ECFDF5', border: '#A7F3D0', color: '#047857', tagText: '#065F46', tagLabel: 'Nota de Alistamiento', Icon: ClipboardList }
                                    : hasRealDeliveryNote
                                    ? { bg: '#F0F9FF', border: '#BAE6FD', color: '#0284C7', tagText: '#0369A1', tagLabel: 'Nota de Despacho', Icon: Truck }
                                    : { bg: '#F5F3FF', border: '#DDD6FE', color: '#7C3AED', tagText: '#6D28D9', tagLabel: 'Alias de Factura', Icon: Tag };
                                const CardIcon = cardAccent.Icon;

                                return (
                                    <div key={exc.id} style={{ display: 'flex', alignItems: 'center', gap: '1rem', padding: '1rem 1.25rem', backgroundColor: '#FFFFFF', borderRadius: '14px', border: '1px solid #E2E8F0', borderLeft: `4px solid ${cardAccent.color}`, boxShadow: '0 2px 6px -1px rgba(15, 23, 42, 0.04)', transition: 'all 0.15s' }}>
                                        <div style={{ width: '40px', height: '40px', backgroundColor: cardAccent.bg, border: `1px solid ${cardAccent.border}`, borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                            <CardIcon size={18} strokeWidth={2} style={{ color: cardAccent.color }} />
                                        </div>
                                        <div style={{ flex: 1, minWidth: 0 }}>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                    <span style={{ fontSize: '0.84rem', fontWeight: '800', color: '#0F172A', textTransform: 'uppercase', fontFamily: THEME.typography.fontFamilyMain, letterSpacing: '-0.01em' }}>
                                                        {origProd?.name || '---'}
                                                    </span>
                                                    <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#475569', backgroundColor: '#F1F5F9', border: '1px solid #E2E8F0', padding: '1px 7px', borderRadius: '6px', fontFamily: 'monospace' }}>
                                                        ID: {origProd?.accounting_id || '---'}
                                                    </span>
                                                </div>
                                                <span style={{ fontSize: '0.64rem', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.03em', backgroundColor: cardAccent.bg, color: cardAccent.tagText, border: `1px solid ${cardAccent.border}`, padding: '2px 8px', borderRadius: '999px', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                    {cardAccent.tagLabel}
                                                </span>
                                            </div>

                                            {/* RENDER DETAILED RULES */}
                                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '8px', alignItems: 'center' }}>
                                                
                                                {/* Nickname alias (Only when different) */}
                                                {hasDiffNickname && (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        <span style={{ fontSize: '0.7rem', color: '#7C3AED', fontWeight: '700', fontFamily: THEME.typography.fontFamilySecondary, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                            <Tag size={13} style={{ color: '#7C3AED' }} />
                                                            Nombre en Factura (Alias):
                                                        </span>
                                                        <span style={{ fontSize: '0.75rem', color: '#6D28D9', fontWeight: '800', backgroundColor: '#F5F3FF', padding: '2px 6px', borderRadius: '4px', border: '1px solid #DDD6FE' }}>
                                                            {exc.nickname}
                                                        </span>
                                                    </div>
                                                )}

                                                {/* Preferred options (Standardized variants) */}
                                                {hasPrefOpts && (
                                                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px', alignItems: 'center', marginTop: '2px' }}>
                                                        <span style={{ fontSize: '0.7rem', color: '#4F46E5', fontWeight: '700', fontFamily: THEME.typography.fontFamilySecondary, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                            <Palette size={13} style={{ color: '#4F46E5' }} />
                                                            Variación Requerida:
                                                        </span>
                                                        <div style={{ display: 'flex', gap: '4px', flexWrap: 'wrap' }}>
                                                            {Object.entries(exc.preferred_options).map(([key, val]) => (
                                                                <span key={key} style={{ fontSize: '0.72rem', backgroundColor: '#EEF2FF', color: '#4338CA', border: '1px solid #C7D2FE', padding: '2px 6px', borderRadius: '4px', fontWeight: '800', fontFamily: THEME.typography.fontFamilySecondary }}>
                                                                    {key}: {val as string}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    </div>
                                                )}

                                                {/* Picking notes */}
                                                {exc.picking_note && (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        <span style={{ fontSize: '0.7rem', color: '#047857', fontWeight: '700', fontFamily: THEME.typography.fontFamilySecondary, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                            <ClipboardList size={13} style={{ color: '#047857' }} />
                                                            Nota de Alistamiento:
                                                        </span>
                                                        <span style={{ fontSize: '0.75rem', color: '#065F46', fontWeight: '800', backgroundColor: '#ECFDF5', padding: '2px 6px', borderRadius: '4px', border: '1px solid #A7F3D0' }}>
                                                            {exc.picking_note}
                                                        </span>
                                                    </div>
                                                )}

                                                {/* Real Delivery note */}
                                                {hasRealDeliveryNote && (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        <span style={{ fontSize: '0.7rem', color: '#0369A1', fontWeight: '700', fontFamily: THEME.typography.fontFamilySecondary, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                            <Truck size={13} style={{ color: '#0284C7' }} />
                                                            Nota de Despacho:
                                                        </span>
                                                        <span style={{ fontSize: '0.75rem', color: '#0284C7', fontWeight: '700', backgroundColor: '#F0F9FF', padding: '2px 6px', borderRadius: '4px', border: '1px solid #BAE6FD' }}>
                                                            {exc.delivery_note}
                                                        </span>
                                                    </div>
                                                )}

                                                {/* Substitution product */}
                                                {subProd && (
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        <span style={{ fontSize: '0.7rem', color: '#D97706', fontWeight: '700', fontFamily: THEME.typography.fontFamilySecondary, display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                                            <RefreshCw size={13} style={{ color: '#D97706' }} />
                                                            Sustituir por:
                                                        </span>
                                                        <span style={{ fontSize: '0.75rem', color: '#B45309', fontWeight: '800', backgroundColor: '#FFFBEB', padding: '2px 6px', borderRadius: '4px', border: '1px solid #FDE68A' }}>
                                                            [{subProd.accounting_id || subProd.sku}] {subProd.name}
                                                        </span>
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                        {!readOnly && (
                                            <div style={{ display: 'flex', gap: '8px', alignSelf: 'center' }}>
                                                <button 
                                                    onClick={() => {
                                                        setEditingId(exc.id);
                                                        setNewException({
                                                            product_id: exc.product_id,
                                                            nickname: exc.nickname,
                                                            picking_note: exc.picking_note,
                                                            substitution_product_id: exc.substitution_product_id || '',
                                                            delivery_note: exc.delivery_note && !exc.delivery_note.toLowerCase().includes('pareto demanda:') ? exc.delivery_note : '',
                                                            preferred_options: exc.preferred_options || {}
                                                        });
                                                        setSearchTerm(origProd ? `[${origProd.accounting_id || origProd.sku}] ${origProd.name}` : '');
                                                        setSubSearchTerm(subProd ? `[${subProd.accounting_id || subProd.sku}] ${subProd.name}` : '');
                                                        setIsAdding(true);
                                                        scrollableRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                                                    }} 
                                                    style={{ border: `1px solid ${THEME.colors.border}`, background: 'white', color: THEME.colors.textSecondary, width: '32px', height: '32px', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s' }}
                                                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'white'}
                                                >
                                                    <Edit2 size={14} />
                                                </button>
                                                <button 
                                                    onClick={() => handleDelete(exc.id)} 
                                                    style={{ border: '1px solid #FCA5A5', background: '#FEF2F2', color: '#EF4444', width: '32px', height: '32px', borderRadius: '8px', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.2s' }}
                                                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#FEE2E2'}
                                                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#FEF2F2'}
                                                >
                                                    <Trash2 size={14} />
                                                </button>
                                            </div>
                                        )}
                                    </div>
                                );
                            })
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}

interface BranchTransferModalProps {
    mode: 'from_matrix' | 'from_branch';
    currentMatrix: Profile | null;
    sourceBranch: Profile | null;
    potentialParents: Profile[];
    pricingModels: PricingModel[];
    onClose: () => void;
    onSuccess: (newBranch: Profile) => void;
}

function BranchTransferModal({
    mode,
    currentMatrix,
    sourceBranch,
    potentialParents,
    pricingModels,
    onClose,
    onSuccess
}: BranchTransferModalProps) {
    const [selectedBranch, setSelectedBranch] = useState<Profile | null>(sourceBranch || null);
    const [selectedParent, setSelectedParent] = useState<Profile | null>(currentMatrix || null);
    const [searchBranchTerm, setSearchBranchTerm] = useState('');
    const [searchParentTerm, setSearchParentTerm] = useState('');
    const [branchSearchResults, setBranchSearchResults] = useState<Profile[]>([]);
    const [searchingBranches, setSearchingBranches] = useState(false);
    const [copyNicknames, setCopyNicknames] = useState(true);
    const [transferCrates, setTransferCrates] = useState(true);
    const [isExecuting, setIsExecuting] = useState(false);

    // Initial search for branches if mode === 'from_matrix'
    useEffect(() => {
        if (mode === 'from_matrix') {
            loadBranches('');
        }
    }, [mode]);

    const loadBranches = async (query: string) => {
        setSearchingBranches(true);
        try {
            let q = supabase
                .from('profiles')
                .select('*')
                .eq('role', 'b2b_client')
                .eq('is_corporate_parent', false);

            if (currentMatrix?.id) {
                q = q.neq('parent_id', currentMatrix.id);
            }

            if (query.trim()) {
                q = q.or(`company_name.ilike.%${query.trim()}%,address.ilike.%${query.trim()}%,nit.ilike.%${query.trim()}%`);
            } else {
                q = q.order('company_name', { ascending: true }).limit(25);
            }

            const { data, error } = await q;
            if (error) throw error;
            setBranchSearchResults((data as Profile[]) || []);
        } catch (err: any) {
            console.error('Error loading branches for transfer:', err);
        } finally {
            setSearchingBranches(false);
        }
    };

    // Filter potential parents if mode === 'from_branch'
    const filteredParents = useMemo(() => {
        const query = searchParentTerm.toLowerCase().trim();
        return potentialParents.filter(p => {
            if (sourceBranch?.parent_id && p.id === sourceBranch.parent_id) return false;
            if (!query) return true;
            return (
                (p.company_name && p.company_name.toLowerCase().includes(query)) ||
                (p.nit && p.nit.includes(query)) ||
                (p.razon_social && p.razon_social.toLowerCase().includes(query))
            );
        });
    }, [potentialParents, searchParentTerm, sourceBranch?.parent_id]);

    const targetPricingModel = pricingModels.find(m => m.id === selectedParent?.pricing_model_id);

    const handleExecuteTransfer = async () => {
        if (!selectedBranch || !selectedParent) {
            window.showToast?.('Selecciona tanto la sede a traspasar como la Casa Matriz destino.', 'info');
            return;
        }

        setIsExecuting(true);
        try {
            const newBranchId = crypto.randomUUID();
            const now = new Date();
            const dateStr = formatBogotaDate(new Date());

            // 1. Prepare cloned branch payload
            const newBranchPayload: any = {
                id: newBranchId,
                role: 'b2b_client',
                is_corporate_parent: false,
                parent_id: selectedParent.id,
                company_name: selectedBranch.company_name || 'Sucursal Traspasada',
                branch_id: selectedBranch.branch_id || selectedBranch.company_name || 'SEDE',
                razon_social: selectedParent.razon_social || selectedParent.company_name || '',
                nit: selectedParent.nit || '',
                document_type: selectedParent.document_type || selectedBranch.document_type || 'factura_electronica',
                pricing_model_id: selectedParent.pricing_model_id || selectedBranch.pricing_model_id || null,
                payment_days: selectedParent.payment_days !== undefined ? selectedParent.payment_days : (selectedBranch.payment_days || 0),
                address: selectedBranch.address || '',
                address_complement: selectedBranch.address_complement || '',
                city: selectedBranch.city || selectedBranch.municipality || 'Bogotá',
                municipality: selectedBranch.municipality || selectedBranch.city || 'Bogotá',
                department: selectedBranch.department || 'Cundinamarca',
                latitude: selectedBranch.latitude || null,
                longitude: selectedBranch.longitude || null,
                geocoding_status: selectedBranch.geocoding_status || 'verified',
                contact_name: selectedBranch.contact_name || '',
                phone: selectedBranch.phone || '',
                contact_phone: selectedBranch.contact_phone || selectedBranch.phone || '',
                email: selectedBranch.email || '',
                contact_email: selectedBranch.contact_email || selectedBranch.email || '',
                delivery_restrictions: selectedBranch.delivery_restrictions || '',
                logistics_data: selectedBranch.logistics_data || null,
                needs_crates: selectedBranch.needs_crates ?? true,
                remission_copies: selectedParent.remission_copies ?? selectedBranch.remission_copies ?? 2,
                remission_with_prices: selectedParent.remission_with_prices ?? selectedBranch.remission_with_prices ?? false,
                print_invoice: selectedParent.print_invoice ?? selectedBranch.print_invoice ?? false,
                crate_balance: transferCrates ? (Number((selectedBranch as any).crate_balance) || 0) : 0,
                is_active: true
            };

            // 2. Insert new branch
            const { error: insertErr } = await supabase.from('profiles').insert([newBranchPayload]);
            if (insertErr) throw insertErr;

            // 3. Clone product_nicknames (kitchen exceptions, picking notes, substitutions)
            if (copyNicknames) {
                const { data: sourceNicknames, error: nickErr } = await supabase
                    .from('product_nicknames')
                    .select('*')
                    .eq('customer_id', selectedBranch.id);

                if (!nickErr && sourceNicknames && sourceNicknames.length > 0) {
                    const clonedNicknames = sourceNicknames.map((n: any) => ({
                        customer_id: newBranchId,
                        product_id: n.product_id,
                        nickname: n.nickname,
                        picking_note: n.picking_note,
                        delivery_note: n.delivery_note,
                        substitution_product_id: n.substitution_product_id,
                        preferred_options: n.preferred_options
                    }));
                    await supabase.from('product_nicknames').insert(clonedNicknames);
                }
            }

            // 4. Archive/inactivate source branch to isolate past invoices and portfolio
            const auditTrailNote = `\n[TRASPASO CORPORATIVO ${dateStr}] INACTIVADA: Sede transferida a Casa Matriz ${selectedParent.company_name} (NIT: ${selectedParent.nit}) bajo nuevo ID: ${newBranchId}.`;
            const updatedRestrictions = `${selectedBranch.delivery_restrictions || ''}${auditTrailNote}`.trim();

            const updateSourcePayload: any = {
                is_active: false,
                delivery_restrictions: updatedRestrictions
            };
            if (transferCrates && Number((selectedBranch as any).crate_balance) > 0) {
                updateSourcePayload.crate_balance = 0;
            }

            const { error: updateErr } = await supabase
                .from('profiles')
                .update(updateSourcePayload)
                .eq('id', selectedBranch.id);

            if (updateErr) {
                console.warn('Advertencia al inactivar ficha fuente:', updateErr);
            }

            window.showToast?.(`Sede traspasada con éxito. Nuevo ID fiscal generado bajo ${selectedParent.company_name}`, 'success');
            onSuccess(newBranchPayload as Profile);
        } catch (err: any) {
            console.error('Error in handleExecuteTransfer:', err);
            window.showToast?.(`Error al traspasar sede: ${err.message || 'Error de red'}`, 'error');
        } finally {
            setIsExecuting(false);
        }
    };

    return (
        <div style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(15, 23, 42, 0.7)', backdropFilter: 'blur(8px)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1300, padding: '1rem' }}>
            <div style={{ backgroundColor: 'white', borderRadius: '24px', width: '100%', maxWidth: '820px', maxHeight: '90vh', overflowY: 'auto', boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column' }}>
                {/* Header */}
                <div style={{ padding: '1.5rem 1.8rem', borderBottom: '1px solid #E2E8F0', display: 'flex', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#F8FAFC', borderTopLeftRadius: '24px', borderTopRightRadius: '24px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                        <div style={{ width: '42px', height: '42px', backgroundColor: '#EFF6FF', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid #BFDBFE' }}>
                            <ArrowRightLeft size={22} style={{ color: '#1D4ED8' }} />
                        </div>
                        <div>
                            <h3 style={{ fontSize: '1.15rem', fontWeight: '900', color: '#0F172A', margin: 0, fontFamily: THEME.typography.fontFamilyMain }}>
                                Traspaso Corporativo de Sede Operativa
                            </h3>
                            <p style={{ margin: '2px 0 0', fontSize: '0.75rem', color: '#64748B', fontWeight: '500' }}>
                                Protocolo Zero-Downtime: Generación de Nuevo ID Fiscal y Archivo de Ficha Previa
                            </p>
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        style={{ width: '36px', height: '36px', borderRadius: '10px', border: '1px solid #E2E8F0', backgroundColor: 'white', color: '#64748B', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'all 0.15s ease' }}
                        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#FEE2E2'; e.currentTarget.style.color = '#EF4444'; }}
                        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = 'white'; e.currentTarget.style.color = '#64748B'; }}
                    >
                        <X size={18} />
                    </button>
                </div>

                <div style={{ padding: '1.8rem', display: 'flex', flexDirection: 'column', gap: '1.5rem' }}>
                    {/* Alerta de Blindaje Contable */}
                    <div style={{ backgroundColor: '#EFF6FF', border: '1px solid #BFDBFE', padding: '1rem 1.25rem', borderRadius: '16px', display: 'flex', gap: '12px', alignItems: 'flex-start' }}>
                        <ShieldCheck size={20} style={{ color: '#1D4ED8', flexShrink: 0, marginTop: '2px' }} />
                        <div style={{ fontSize: '0.78rem', color: '#1E3A8A', lineHeight: '1.45' }}>
                            <strong style={{ display: 'block', marginBottom: '2px', fontWeight: '800' }}>Blindaje Contable y Fiscal DIAN (Ficha Limpia):</strong>
                            Para resguardar la información exógena, cartera y facturas históricas, la sede en la matriz extinta queda <strong>archivada e inactiva</strong>. Se crea una nueva ficha con <strong>nuevo UUID fiscal</strong> bajo la nueva Casa Matriz, preservando automáticamente dirección, geocerca GPS, teléfonos y notas de cocina.
                        </div>
                    </div>

                    {/* Paso 1: Selección de Sede / Matriz */}
                    {mode === 'from_matrix' ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                <label style={{ fontSize: '0.75rem', fontWeight: '800', color: '#334155', textTransform: 'uppercase', letterSpacing: '0.03rem' }}>
                                    1. Buscar Sede Operativa a Traspasar
                                </label>
                                <span style={{ fontSize: '0.7rem', color: '#64748B' }}>
                                    Destino: <strong>{currentMatrix?.company_name}</strong> (NIT: {currentMatrix?.nit})
                                </span>
                            </div>

                            <div style={{ display: 'flex', gap: '8px' }}>
                                <div style={{ position: 'relative', flex: 1 }}>
                                    <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                                    <input
                                        type="text"
                                        placeholder="Buscar por nombre de sucursal, dirección o NIT actual..."
                                        value={searchBranchTerm}
                                        onChange={(e) => {
                                            setSearchBranchTerm(e.target.value);
                                            loadBranches(e.target.value);
                                        }}
                                        style={{ width: '100%', height: '40px', padding: '0 1rem 0 2.5rem', borderRadius: '12px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: '600', outline: 'none' }}
                                    />
                                </div>
                            </div>

                            {/* Resultados de Búsqueda de Sucursales */}
                            <div style={{ maxHeight: '180px', overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: '14px', backgroundColor: '#F8FAFC' }}>
                                {searchingBranches ? (
                                    <div style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B', fontSize: '0.8rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                        <Loader2 size={16} className="animate-spin" /> Buscando sucursales disponibles...
                                    </div>
                                ) : branchSearchResults.length === 0 ? (
                                    <div style={{ padding: '1.5rem', textAlign: 'center', color: '#94A3B8', fontSize: '0.8rem' }}>
                                        No se encontraron sucursales externas que coincidan con la búsqueda.
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                                        {branchSearchResults.map(b => {
                                            const isSelected = selectedBranch?.id === b.id;
                                            return (
                                                <div
                                                    key={b.id}
                                                    onClick={() => setSelectedBranch(b)}
                                                    style={{
                                                        padding: '0.75rem 1rem',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'space-between',
                                                        borderBottom: '1px solid #E2E8F0',
                                                        backgroundColor: isSelected ? '#EFF6FF' : 'white',
                                                        cursor: 'pointer',
                                                        transition: 'background-color 0.15s'
                                                    }}
                                                >
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                        <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: isSelected ? '#DBEAFE' : '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                            <Building2 size={16} style={{ color: isSelected ? '#1D4ED8' : '#64748B' }} />
                                                        </div>
                                                        <div>
                                                            <div style={{ fontWeight: '800', fontSize: '0.82rem', color: isSelected ? '#1E3A8A' : '#1E293B' }}>
                                                                {b.company_name}
                                                            </div>
                                                            <div style={{ fontSize: '0.7rem', color: '#64748B', display: 'flex', gap: '8px' }}>
                                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}><MapPin size={11} /> {b.address || 'Sin dirección'}</span>
                                                                {b.nit && <span>• NIT: {b.nit}</span>}
                                                            </div>
                                                        </div>
                                                    </div>
                                                    {isSelected ? (
                                                        <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#1D4ED8', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                            <CheckCircle2 size={14} /> Seleccionada
                                                        </span>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', backgroundColor: 'white', color: '#475569', fontSize: '0.7rem', fontWeight: '700', cursor: 'pointer' }}
                                                        >
                                                            Elegir
                                                        </button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                <label style={{ fontSize: '0.75rem', fontWeight: '800', color: '#334155', textTransform: 'uppercase', letterSpacing: '0.03rem' }}>
                                    1. Seleccionar Nueva Casa Matriz Receptora
                                </label>
                                <span style={{ fontSize: '0.7rem', color: '#64748B' }}>
                                    Sede a transferir: <strong>{sourceBranch?.company_name}</strong>
                                </span>
                            </div>

                            <div style={{ position: 'relative' }}>
                                <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                                <input
                                    type="text"
                                    placeholder="Buscar Casa Matriz por razón social, nombre o NIT..."
                                    value={searchParentTerm}
                                    onChange={(e) => setSearchParentTerm(e.target.value)}
                                    style={{ width: '100%', height: '40px', padding: '0 1rem 0 2.5rem', borderRadius: '12px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: '600', outline: 'none' }}
                                />
                            </div>

                            <div style={{ maxHeight: '180px', overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: '14px', backgroundColor: '#F8FAFC' }}>
                                {filteredParents.length === 0 ? (
                                    <div style={{ padding: '1.5rem', textAlign: 'center', color: '#94A3B8', fontSize: '0.8rem' }}>
                                        No se encontraron Casas Matrices disponibles.
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                                        {filteredParents.map(p => {
                                            const isSelected = selectedParent?.id === p.id;
                                            return (
                                                <div
                                                    key={p.id}
                                                    onClick={() => setSelectedParent(p)}
                                                    style={{
                                                        padding: '0.75rem 1rem',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'space-between',
                                                        borderBottom: '1px solid #E2E8F0',
                                                        backgroundColor: isSelected ? '#EFF6FF' : 'white',
                                                        cursor: 'pointer',
                                                        transition: 'background-color 0.15s'
                                                    }}
                                                >
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                        <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: isSelected ? '#DBEAFE' : '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                                            <Building2 size={16} style={{ color: isSelected ? '#1D4ED8' : '#64748B' }} />
                                                        </div>
                                                        <div>
                                                            <div style={{ fontWeight: '800', fontSize: '0.82rem', color: isSelected ? '#1E3A8A' : '#1E293B' }}>
                                                                {p.company_name}
                                                            </div>
                                                            <div style={{ fontSize: '0.7rem', color: '#64748B', display: 'flex', gap: '8px' }}>
                                                                <span>NIT: {p.nit}</span>
                                                                {p.razon_social && <span>• {p.razon_social}</span>}
                                                            </div>
                                                        </div>
                                                    </div>
                                                    {isSelected ? (
                                                        <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#1D4ED8', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                                            <CheckCircle2 size={14} /> Seleccionada
                                                        </span>
                                                    ) : (
                                                        <button
                                                            type="button"
                                                            style={{ padding: '4px 10px', borderRadius: '6px', border: '1px solid #CBD5E1', backgroundColor: 'white', color: '#475569', fontSize: '0.7rem', fontWeight: '700', cursor: 'pointer' }}
                                                        >
                                                            Elegir
                                                        </button>
                                                    )}
                                                </div>
                                            );
                                        })}
                                    </div>
                                )}
                            </div>
                        </div>
                    )}

                    {/* Paso 2: Resumen del Traspaso (Doble Columna) */}
                    {selectedBranch && selectedParent && (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                            <label style={{ fontSize: '0.75rem', fontWeight: '800', color: '#334155', textTransform: 'uppercase', letterSpacing: '0.03rem' }}>
                                2. Verificación de Ficha Operativa vs Nueva Matriz
                            </label>

                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                                {/* Tarjeta Sede Origen */}
                                <div style={{ backgroundColor: '#FFFBEB', border: '1px solid #FDE68A', padding: '1rem 1.25rem', borderRadius: '16px', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                        <span style={{ fontSize: '0.65rem', fontWeight: '900', color: '#92400E', textTransform: 'uppercase' }}>Sede Operativa Física</span>
                                        <span style={{ fontSize: '0.65rem', fontWeight: '800', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#FEF3C7', color: '#B45309' }}>SE CLONA CON NUEVO ID</span>
                                    </div>
                                    <div style={{ fontSize: '0.92rem', fontWeight: '900', color: '#78350F' }}>
                                        {selectedBranch.company_name}
                                    </div>
                                    <div style={{ fontSize: '0.75rem', color: '#92400E', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><MapPin size={13} /> {selectedBranch.address || 'Sin dirección declarada'}</span>
                                        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Phone size={13} /> {selectedBranch.contact_name || 'Contacto no definido'} ({selectedBranch.phone || 'S/N'})</span>
                                        {selectedBranch.latitude && selectedBranch.longitude && (
                                            <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Sliders size={13} /> GPS: {Number(selectedBranch.latitude).toFixed(4)}, {Number(selectedBranch.longitude).toFixed(4)} (Geocerca Activa)</span>
                                        )}
                                        <span style={{ display: 'flex', alignItems: 'center', gap: '6px' }}><Package size={13} /> Canastillas Físicas: <strong>{Number((selectedBranch as any).crate_balance) || 0} unds</strong></span>
                                    </div>
                                </div>

                                {/* Tarjeta Matriz Destino */}
                                <div style={{ backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0', padding: '1rem 1.25rem', borderRadius: '16px', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                        <span style={{ fontSize: '0.65rem', fontWeight: '900', color: '#166534', textTransform: 'uppercase' }}>Nueva Casa Matriz Receptora</span>
                                        <span style={{ fontSize: '0.65rem', fontWeight: '800', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#DCFCE7', color: '#15803D' }}>NUEVO ENLACE FISCAL</span>
                                    </div>
                                    <div style={{ fontSize: '0.92rem', fontWeight: '900', color: '#14532D' }}>
                                        {selectedParent.company_name}
                                    </div>
                                    <div style={{ fontSize: '0.75rem', color: '#166534', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                        <span>NIT: <strong>{selectedParent.nit}</strong></span>
                                        <span>Razón Social: {selectedParent.razon_social || selectedParent.company_name}</span>
                                        <span>Modelo Precios: <strong>{targetPricingModel?.name || 'Tarifa Estándar'}</strong></span>
                                        <span>Términos de Pago: <strong>{selectedParent.payment_days !== undefined ? `${selectedParent.payment_days} días` : 'Contado'}</strong></span>
                                    </div>
                                </div>
                            </div>

                            {/* Opciones Adicionales de Traspaso */}
                            <div style={{ backgroundColor: '#F8FAFC', padding: '1rem 1.25rem', borderRadius: '16px', border: '1px solid #E2E8F0', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                                <span style={{ fontSize: '0.7rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase' }}>Opciones del Traspaso:</span>
                                
                                <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.78rem', color: '#1E293B', fontWeight: '600', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={copyNicknames}
                                        onChange={(e) => setCopyNicknames(e.target.checked)}
                                        style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                                    />
                                    Clonar notas de cocina, instrucciones de empaque (picking) y sustitutos de producto (product_nicknames)
                                </label>

                                <label style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.78rem', color: '#1E293B', fontWeight: '600', cursor: 'pointer' }}>
                                    <input
                                        type="checkbox"
                                        checked={transferCrates}
                                        onChange={(e) => setTransferCrates(e.target.checked)}
                                        style={{ width: '16px', height: '16px', cursor: 'pointer' }}
                                    />
                                    Traspasar saldo de canastillas en poder de la sede ({Number((selectedBranch as any)?.crate_balance) || 0} canastillas) y limpiar saldo de la ficha previa
                                </label>
                            </div>
                        </div>
                    )}
                </div>

                {/* Footer Buttons */}
                <div style={{ padding: '1.25rem 1.8rem', borderTop: '1px solid #E2E8F0', backgroundColor: '#F8FAFC', display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '12px', borderBottomLeftRadius: '24px', borderBottomRightRadius: '24px' }}>
                    <button
                        type="button"
                        onClick={onClose}
                        disabled={isExecuting}
                        style={{ padding: '0.75rem 1.25rem', borderRadius: '12px', border: '1px solid #CBD5E1', backgroundColor: 'white', color: '#475569', fontSize: '0.8rem', fontWeight: '700', cursor: 'pointer' }}
                    >
                        Cancelar
                    </button>
                    <button
                        type="button"
                        disabled={isExecuting || !selectedBranch || !selectedParent}
                        onClick={handleExecuteTransfer}
                        style={{
                            padding: '0.75rem 1.5rem',
                            borderRadius: '12px',
                            border: 'none',
                            backgroundColor: (!selectedBranch || !selectedParent) ? '#94A3B8' : '#1D4ED8',
                            color: 'white',
                            fontSize: '0.8rem',
                            fontWeight: '800',
                            cursor: (!selectedBranch || !selectedParent || isExecuting) ? 'not-allowed' : 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '8px',
                            boxShadow: '0 4px 12px rgba(29, 78, 216, 0.25)',
                            transition: 'all 0.15s ease'
                        }}
                    >
                        {isExecuting ? (
                            <>
                                <Loader2 size={16} className="animate-spin" /> Traspasando Sede...
                            </>
                        ) : (
                            <>
                                <CopyPlus size={16} /> Confirmar Traspaso y Generar Nuevo ID Fiscal
                            </>
                        )}
                    </button>
                </div>
            </div>
        </div>
    );
}

interface LeadFormModalProps {
    onClose: () => void;
    onRefresh: () => void;
}

function LeadFormModal({ onClose, onRefresh }: LeadFormModalProps) {
    const [companyName, setCompanyName] = useState('');
    const [contactName, setContactName] = useState('');
    const [phone, setPhone] = useState('');
    const [email, setEmail] = useState('');
    const [nit, setNit] = useState('');
    const [address, setAddress] = useState('');
    const [municipality, setMunicipality] = useState('Bogotá');
    const [businessType, setBusinessType] = useState('Restaurante');
    const [businessSize, setBusinessSize] = useState('Standard');
    const [notes, setNotes] = useState('');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!contactName || !phone) {
            setError('Nombre de contacto y teléfono son requeridos.');
            return;
        }
        setError('');
        setLoading(true);
        try {
            const { error: insertErr } = await supabase
                .from('leads')
                .insert([{
                    company_name: companyName || null,
                    contact_name: contactName,
                    phone: phone,
                    email: email || null,
                    nit: nit ? parseInt(nit.replace(/[^0-9]/g, '')) : null,
                    address: address || null,
                    municipality: normalizeCityName(municipality) || null,
                    business_type: businessType,
                    business_size: businessSize,
                    notes: notes || null,
                    status: 'new'
                }]);

            if (insertErr) throw insertErr;
            onRefresh();
            onClose();
        } catch (err: any) {
            console.error('Error creating lead:', err);
            setError(err.message || 'Error al guardar el prospecto.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.6)',
            display: 'flex', justifyContent: 'center', alignItems: 'center',
            zIndex: 9999, backdropFilter: 'blur(4px)',
            fontFamily: 'system-ui, sans-serif'
        }}>
            <div style={{
                backgroundColor: 'white',
                borderRadius: '16px',
                padding: '2rem',
                width: '100%',
                maxWidth: '600px',
                maxHeight: '90vh',
                overflowY: 'auto',
                boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)'
            }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.5rem' }}>
                    <h3 style={{ margin: 0, fontSize: '1.25rem', fontWeight: '800', color: '#0F172A' }}>Crear Nuevo Prospecto (Lead)</h3>
                    <button onClick={onClose} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748B', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '4px' }}>
                        <X size={20} />
                    </button>
                </div>

                {error && (
                    <div style={{ backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', padding: '0.75rem 1rem', borderRadius: '8px', marginBottom: '1rem', fontSize: '0.875rem' }}>
                        {error}
                    </div>
                )}

                <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#475569', marginBottom: '0.25rem', textTransform: 'uppercase' }}>Razón Social / Empresa</label>
                            <input type="text" value={companyName} onChange={e => setCompanyName(e.target.value)} placeholder="Ej: FruFresco S.A.S" style={{ width: '100%', padding: '0.625rem 0.875rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.9rem', outline: 'none' }} />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#475569', marginBottom: '0.25rem', textTransform: 'uppercase' }}>Nombre de Contacto *</label>
                            <input type="text" value={contactName} onChange={e => setContactName(e.target.value)} required placeholder="Ej: Juan Pérez" style={{ width: '100%', padding: '0.625rem 0.875rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.9rem', outline: 'none' }} />
                        </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#475569', marginBottom: '0.25rem', textTransform: 'uppercase' }}>Teléfono *</label>
                            <input type="text" value={phone} onChange={e => setPhone(e.target.value)} required placeholder="Ej: 3001234567" style={{ width: '100%', padding: '0.625rem 0.875rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.9rem', outline: 'none' }} />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#475569', marginBottom: '0.25rem', textTransform: 'uppercase' }}>Correo Electrónico</label>
                            <input type="email" value={email} onChange={e => setEmail(e.target.value)} placeholder="Ej: contacto@empresa.com" style={{ width: '100%', padding: '0.625rem 0.875rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.9rem', outline: 'none' }} />
                        </div>
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#475569', marginBottom: '0.25rem', textTransform: 'uppercase' }}>NIT / Documento</label>
                            <input type="text" value={nit} onChange={e => setNit(e.target.value)} placeholder="Ej: 901393217" style={{ width: '100%', padding: '0.625rem 0.875rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.9rem', outline: 'none' }} />
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#475569', marginBottom: '0.25rem', textTransform: 'uppercase' }}>Municipio / Ciudad</label>
                            <input 
                                type="text" 
                                list="canonical-cities-list"
                                value={municipality} 
                                onChange={e => setMunicipality(e.target.value)} 
                                placeholder="Ej: Bogotá" 
                                style={{ width: '100%', padding: '0.625rem 0.875rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.9rem', outline: 'none' }} 
                            />
                            <datalist id="canonical-cities-list">
                                {CANONICAL_CITIES.map(c => (
                                    <option key={c} value={c} />
                                ))}
                            </datalist>
                        </div>
                    </div>

                    <div>
                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#475569', marginBottom: '0.25rem', textTransform: 'uppercase' }}>Dirección de Despacho</label>
                        <input type="text" value={address} onChange={e => setAddress(e.target.value)} placeholder="Ej: Calle 100 # 15-20" style={{ width: '100%', padding: '0.625rem 0.875rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.9rem', outline: 'none' }} />
                    </div>

                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#475569', marginBottom: '0.25rem', textTransform: 'uppercase' }}>Tipo de Negocio</label>
                            <select value={businessType} onChange={e => setBusinessType(e.target.value)} style={{ width: '100%', padding: '0.625rem 0.875rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.9rem', outline: 'none', backgroundColor: 'white' }}>
                                <option value="Restaurante">Restaurante</option>
                                <option value="Hotel">Hotel</option>
                                <option value="Colegio">Colegio</option>
                                <option value="Casino/Catering">Casino/Catering</option>
                                <option value="Otro">Otro</option>
                            </select>
                        </div>
                        <div>
                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#475569', marginBottom: '0.25rem', textTransform: 'uppercase' }}>Tamaño</label>
                            <select value={businessSize} onChange={e => setBusinessSize(e.target.value)} style={{ width: '100%', padding: '0.625rem 0.875rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.9rem', outline: 'none', backgroundColor: 'white' }}>
                                <option value="Small">Pequeño / Boutique</option>
                                <option value="Standard">Mediano / Standard</option>
                                <option value="Chain">Grande / Cadena</option>
                            </select>
                        </div>
                    </div>

                    <div>
                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '700', color: '#475569', marginBottom: '0.25rem', textTransform: 'uppercase' }}>Notas / Observaciones</label>
                        <textarea value={notes} onChange={e => setNotes(e.target.value)} placeholder="Ej: Requiere factura formal de inmediato..." rows={3} style={{ width: '100%', padding: '0.625rem 0.875rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.9rem', outline: 'none', resize: 'none' }} />
                    </div>

                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
                        <button type="button" onClick={onClose} style={{ padding: '0.625rem 1.25rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontSize: '0.9rem', cursor: 'pointer', backgroundColor: 'white', color: '#475569', fontWeight: 'bold' }}>
                            Cancelar
                        </button>
                        <button type="submit" disabled={loading} style={{ padding: '0.625rem 1.25rem', borderRadius: '8px', border: 'none', fontSize: '0.9rem', cursor: 'pointer', backgroundColor: '#8B5CF6', color: 'white', fontWeight: 'bold', boxShadow: '0 4px 12px rgba(139, 92, 246, 0.2)' }}>
                            {loading ? 'Guardando...' : 'Crear Prospecto'}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
}

