'use client';
import { useState, useEffect, useMemo, useRef, useCallback, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';
import { getFriendlyOrderId, resolvePhysicalInstruction, formatStructuredSpecification, buildDualUnitMetadata, getCoherentDualUnitMeta, getParsedWeight, cleanPhysicalInstruction, resolveProductCharacteristicsBadges, formatQuantity, getOrderReplacementInfo, getOrderProcurementReferences, isColsubsidioProfile } from '@/lib/orderUtils';
import { computeLineWeightKg, isKgUnitName } from '@/lib/orders/unitConversionEngine';
import { detectDuplicateOrders, DuplicateCollision, findSameDayProductCollisions } from '@/lib/orderDuplicates';
import { THEME, formatNumber, formatMoney } from '@/lib/adminTheme';
import { AntigravityDotsSpinner } from '@/components/ui/AntigravityDotsSpinner';
import { useAuth, checkUserPermission } from '@/lib/authContext';
import { ShieldAlert, Loader2, Link2, XCircle } from 'lucide-react';
import { getSplitParentOrderId } from '@/lib/orders/splitParentHelper';
import EmailDraftsModule from '@/components/EmailDraftsModule';
import EmailOutboxModule from '@/components/EmailOutboxModule';
import FrequencyRadarDrawer from '@/components/orders/FrequencyRadarDrawer';
import OrdersAiCopilot from '@/components/orders/OrdersAiCopilot';
import VariantModal from '@/components/VariantModal';
import ManualDispatchWizardModal from '@/components/ManualDispatchWizardModal';
import { buildSpecialAttentionByProfileMap, SpecialClientAttentionState } from '@/lib/specialClientAttention';
import SpecialClientBadge from '@/components/SpecialClientBadge';
import { getDocumentBadgeStyle } from '@/components/ClientsModule';
import { GalleryOmnibox, normalizeSearchText } from '@/components/common/GalleryOmnibox';
import { isValidDeliveryDate, getNextValidDeliveryDate, calculateStandardMinDeliveryDate, formatDateToYYYYMMDD, getBogotaNow, parseStoreVacationConfig, type StoreVacationConfig } from '@/lib/colombianHolidays';
import { addBogotaDays, diffBogotaDays, formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import { ensureUniversalStagingSpaces, formatSpaceLabel } from '@/lib/stagingSpaceAllocator';
import { evaluateInventoryGateStatus, isPartialClosingNote, type InventoryGateStatus } from '@/lib/inventory/resolveInitialInventory';
import { extractDispatchSnapshot, getLaunchCutoffSettingKey, isOrderLaunchedForEditGuard, isPendingReleaseStatus, OperationalLaunchCutoff, validateLaunchedOrderEditReason } from '@/lib/orders/dispatchSnapshot';
import {
    ORDER_CANCELLATION_REASONS,
    canCancelOrder,
    extractOrderCancellationInfo,
    validateOrderCancellationInput,
} from '@/lib/orders/orderCancellation';
import { resolveEffectiveSelectedOptions } from '@/lib/procurement/nicknameOptions';
import { isOrderMonetarilyLocked } from '@/lib/orders/prepaidLock';
import DeliveryDatePrintGuardModal, { type DeliveryDatePrintGuardOrder } from '@/components/orders/DeliveryDatePrintGuardModal';
import {
    applyDeliveryDateChangeSpaceReset,
    shouldPromptDeliveryDateRatificationOnPrint,
} from '@/lib/orders/deliveryDatePrintGuard';
import { 
    MessageSquare, 
    Phone, 
    Mail, 
    UploadCloud, 
    Home, 
    Building2, 
    Globe, 
    ShoppingCart, 
    Clock, 
    PackageOpen, 
    Package, 
    Coins, 
    Truck, 
    CheckCircle2, 
    AlertTriangle, 
    Calendar, 
    Search, 
    List, 
    Grid, 
    Plus, 
    Trash2, 
    RefreshCw, 
    Edit2, 
    Save, 
    Check, 
    Sparkles, 
    HelpCircle,
    FileText,
    Layers,
    Eye,
    MapPin,
    Scale,
    Send,
    Lock,
    Unlock,
    Info,
    Navigation,
    Edit3,
    ChevronDown,
    Inbox,
    ChevronUp,
    RotateCcw,
    Filter,
    SlidersHorizontal,
    X,
    Printer,
    Zap,
    Tag,
    UserCheck,
    User,
    ArrowRight,
    ArrowUp,
    ArrowDown,
    ArrowUpDown,
    ShieldCheck,
    Star,
    History,
    ExternalLink,
    Settings,
    Gift,
    FileSpreadsheet
} from 'lucide-react';
import { exportRelacionDocumentosWithPicker } from '@/lib/exportRelacionDocumentosExcel';



const getStatusLabel = (s: string) => {
    switch (s) {
        case 'pending_approval': 
        case 'pending': 
        case 'recibido': 
            return 'POR PROCESAR';
        case 'para_compra': return 'COMPRAS / QA';
        case 'approved': return 'APROBADO';
        case 'picking': return 'EN PREPARACIÓN';
        case 'shipped': return 'DESPACHADO';
        case 'delivered': return 'ENTREGADO';
        case 'cancelled': return 'CANCELADO';
        default: return s?.replace('_', ' ').toUpperCase() || '';
    }
};

const formatCreatedAt = (dateStr?: string) => {
    if (!dateStr) return null;
    const d = new Date(dateStr);
    if (isNaN(d.getTime())) return null;
    
    const day = String(d.getDate()).padStart(2, '0');
    const months = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
    const monthStr = months[d.getMonth()];
    const hours = String(d.getHours()).padStart(2, '0');
    const minutes = String(d.getMinutes()).padStart(2, '0');
    
    return `${day} ${monthStr} · ${hours}:${minutes}`;
};

interface OrderAuditInfo {
    label: string;
    full: string;
    type: 'edit' | 'reassign';
}

const getOrderLastAudit = (order: any): OrderAuditInfo | null => {
    if (!order || !order.admin_notes) return null;
    const notes = String(order.admin_notes);

    // Regex to match REASIGNACIÓN e.g. [REASIGNACIÓN 15/09/2026 18:20 por FruFresco Admin]: Motivo...
    const reassignRegex = /\[REASIGNACI[OÓ]N\s+(?:(\d{1,2}\/\d{1,2}\/\d{2,4})\s+)?(\d{1,2}:\d{2})\s+por\s+([^\]]+?)\](?::\s*([^\[\n]+))?/gi;
    // Regex to match Audit e.g. [Audit 16:56: Edición por FruFresco Admin]
    const auditRegex = /\[Audit\s+(?:(\d{1,2}\/\d{1,2}\/\d{2,4})\s+)?(\d{1,2}:\d{2})(?::\s*([^\]]+?))?\]/gi;

    let lastAudit: OrderAuditInfo | null = null;
    let match: RegExpExecArray | null;

    while ((match = reassignRegex.exec(notes)) !== null) {
        const time = match[2];
        const operator = match[3]?.trim() || 'Mesa de Control';
        const reason = match[4]?.trim() || '';
        lastAudit = {
            label: `Reasig. ${time}`,
            full: `Reasignado a las ${time} por ${operator}${reason ? `. ${reason}` : ''}`,
            type: 'reassign'
        };
    }

    while ((match = auditRegex.exec(notes)) !== null) {
        const time = match[2];
        const details = match[3]?.trim() || '';
        lastAudit = {
            label: `Ed. ${time}`,
            full: `Editado a las ${time}${details ? `: ${details}` : ''}`,
            type: 'edit'
        };
    }

    if (!lastAudit) {
        const fallbackMatch = notes.match(/\b(\d{1,2}:\d{2})\b/);
        if (fallbackMatch && (notes.includes('Audit') || notes.includes('Edición') || notes.includes('REASIGNACIÓN'))) {
            lastAudit = {
                label: `Ed. ${fallbackMatch[1]}`,
                full: `Modificado a las ${fallbackMatch[1]}`,
                type: 'edit'
            };
        }
    }

    return lastAudit;
};

const getChannelBadge = (source: string, isB2B?: boolean) => {
    let activeSource = source;
    if (isB2B && (source === 'web_b2c' || source === 'web' || !source)) {
        activeSource = 'web_b2b';
    }
    switch (activeSource) {
        case 'whatsapp': 
            return <span style={{ backgroundColor: '#DCFCE7', color: '#15803D', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><MessageSquare size={10} strokeWidth={1.5} /> WhatsApp</span>;
        case 'phone': 
            return <span style={{ backgroundColor: '#DBEAFE', color: '#1D4ED8', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Phone size={10} strokeWidth={1.5} /> Teléfono</span>;
        case 'email': 
            return <span style={{ backgroundColor: '#F3E8FF', color: '#6B21A8', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Mail size={10} strokeWidth={1.5} /> Correo</span>;
        case 'file_upload': 
            return <span style={{ backgroundColor: '#FEF3C7', color: '#B45309', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><UploadCloud size={10} strokeWidth={1.5} /> Carga</span>;
        case 'web_b2c': 
            return <span style={{ backgroundColor: '#FCE7F3', color: '#9D174D', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Home size={10} strokeWidth={1.5} /> Web Hogar</span>;
        case 'web_b2b': 
            return <span style={{ backgroundColor: '#E0F2FE', color: '#0369A1', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Building2 size={10} strokeWidth={1.5} /> Web Institucional</span>;
        case 'customer_service':
        case 'customer_service_shortage_d1':
            return <span style={{ backgroundColor: '#EEF2FF', color: '#4338CA', border: '1px solid #C7D2FE', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><RotateCcw size={10} strokeWidth={2} /> Garantía SAC</span>;
        default: 
            return <span style={{ backgroundColor: '#F3F4F6', color: '#4B5563', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Globe size={10} strokeWidth={1.5} /> {activeSource || 'Web'}</span>;
    }
};

/**
 * Descompone inteligentemente el nombre del cliente en:
 * - mainName: Razón Social o Matriz principal (ej. ALDIMARK, WOK, COLSUBSIDIO)
 * - branchName: Sede, Centro de Costos o Sucursal (ej. ALFAGRES, CDS CONDIMENTOS EL REY)
 */
const parseCustomerHierarchy = (rawName?: string) => {
    if (!rawName) return { mainName: 'Cliente Sin Nombre', branchName: null };
    const clean = rawName.trim();

    // Caso común ALDIMARK: "SERVICIOS ALIMENTICIOS ALDIMARK SAS - ALDIMARK - CDS CONDIMENTOS..."
    if (/ALDIMARK/i.test(clean)) {
        // Extraer sedes tras el último o penúltimo guion
        const parts = clean.split(/\s*-\s*/).map(p => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
            // Eliminar menciones redundantes de "ALDIMARK" o "SERVICIOS ALIMENTICIOS..." en la sede
            const lastPart = parts[parts.length - 1].replace(/^ALDIMARK\s*[-:]*\s*/i, '').trim();
            return {
                mainName: 'ALDIMARK',
                branchName: lastPart || null
            };
        }
        return { mainName: 'ALDIMARK', branchName: null };
    }

    // Caso con separador de sede explícito con guión " - "
    if (clean.includes(' - ')) {
        const parts = clean.split(/\s+-\s+/);
        if (parts.length >= 2) {
            let main = parts[0].trim();
            // Limpiar sufijos corporativos pesados en la visualización
            main = main.replace(/\s+(S\.A\.S\.|SAS|S\.A\.|LTDA|E\.U\.|BIC)\b/gi, '').trim();
            const branch = parts.slice(1).join(' - ').trim();
            return { mainName: main, branchName: branch };
        }
    }

    // Nombre plano o sin guiones
    return { mainName: clean, branchName: null };
};

function OrderLoadingContent() {
    const { profile, loading: authLoading } = useAuth();
    const [roles, setRoles] = useState<any[]>([]);
    const [rolesLoaded, setRolesLoaded] = useState(false);
    const [orders, setOrders] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [currentUser, setCurrentUser] = useState<any>(null);
    const [pendingEmailCount, setPendingEmailCount] = useState(0);
    const [sentEmailCount, setSentEmailCount] = useState(0);
    const [emailCountsLoaded, setEmailCountsLoaded] = useState(false);
    const [refreshTrigger, setRefreshTrigger] = useState(0);
    const [activeTab, setActiveTab] = useState<'orders' | 'emails' | 'outbox'>('orders');
    const [kpisCollapsed, setKpisCollapsed] = useState(false);
    const [radarUrgentCount, setRadarUrgentCount] = useState(0);
    const [radarLoaded, setRadarLoaded] = useState(false);
    const [radarOpenTrigger, setRadarOpenTrigger] = useState(0);

    const hasPermission = (permission: string) => {
        return checkUserPermission(profile, permission, roles);
    };

    const [inventoryGateStatus, setInventoryGateStatus] = useState<InventoryGateStatus | null>(null);
    const [todayClosingState, setTodayClosingState] = useState<'locked' | 'partial' | 'reopened' | 'none' | null>(null);
    const [inventoryToast, setInventoryToast] = useState<{ title: string; subtitle: string; tone: 'green' | 'amber' } | null>(null);
    const prevTodayClosingStateRef = useRef<'locked' | 'partial' | 'reopened' | 'none' | null>(null);
    const todayClosingAuthorRef = useRef<string | null>(null);
    const [showInventoryGateModal, setShowInventoryGateModal] = useState(false);

    const canView = hasPermission('admin.orders');

    useEffect(() => {
        supabase.auth.getUser().then(({ data: { user } }) => {
            setCurrentUser(user);
        });

        supabase.from('app_settings')
            .select('key, value')
            .eq('key', 'system_roles')
            .maybeSingle()
            .then(({ data, error }) => {
                if (!error && data?.value) {
                    try {
                        setRoles(JSON.parse(data.value));
                    } catch (e) {
                        console.error('Error parsing system_roles:', e);
                    }
                }
                setRolesLoaded(true);
            });

        supabase.from('product_conversions')
            .select('*')
            .then(({ data, error }) => {
                if (!error && data) {
                    setConversions(data);
                }
            });
    }, []);

    useEffect(() => {
        const fetchEmailCounts = async () => {
            const thirtyDaysAgo = new Date();
            thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
            const minDateIso = thirtyDaysAgo.toISOString();

            const { count: pendingCount } = await supabase
                .from('order_drafts')
                .select('*', { count: 'exact', head: true })
                .eq('status', 'pending')
                .gte('created_at', minDateIso);
            setPendingEmailCount(pendingCount || 0);

            const { count: sentCount } = await supabase
                .from('mail')
                .select('*', { count: 'exact', head: true });
            setSentEmailCount(sentCount || 0);
            setEmailCountsLoaded(true);
        };
        fetchEmailCounts();
    }, [refreshTrigger]);

    const getColombiaTime = () => {
        const now = new Date();
        const bogotaStr = now.toLocaleString('en-US', { timeZone: 'America/Bogota' });
        return new Date(bogotaStr);
    };

    const getTodayDateStr = () => {
        const bogota = getColombiaTime();
        const yyyy = bogota.getFullYear();
        const mm = String(bogota.getMonth() + 1).padStart(2, '0');
        const dd = String(bogota.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    };

    const getTomorrowDateStr = () => {
        const bogota = getColombiaTime();
        bogota.setDate(bogota.getDate() + 1);
        const yyyy = bogota.getFullYear();
        const mm = String(bogota.getMonth() + 1).padStart(2, '0');
        const dd = String(bogota.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    };

    const getYesterdayDateStr = () => {
        const bogota = getColombiaTime();
        bogota.setDate(bogota.getDate() - 1);
        const yyyy = bogota.getFullYear();
        const mm = String(bogota.getMonth() + 1).padStart(2, '0');
        const dd = String(bogota.getDate()).padStart(2, '0');
        return `${yyyy}-${mm}-${dd}`;
    };


    const searchParams = useSearchParams();
    const dateQueryParam = searchParams.get('date');

    const [selectedDate, setSelectedDate] = useState(() => {
        if (dateQueryParam) return dateQueryParam;
        try {
            return getTomorrowDateStr();
        } catch (e) {
            return addBogotaDays(getBogotaDateString(), 1);
        }
    }); 

    useEffect(() => {
        if (dateQueryParam && dateQueryParam !== selectedDate) {
            setSelectedDate(dateQueryParam);
        }
    }, [dateQueryParam]);

    const refreshInventoryClosingAndGate = useCallback(async (isCancelled?: () => boolean) => {
        const todayStr = getBogotaDateString();
        const gateTargetDate = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? selectedDate : todayStr;
        try {
            const [gateRes, closingRes] = await Promise.all([
                evaluateInventoryGateStatus({ supabase, targetDate: gateTargetDate }).catch((err) => {
                    console.warn('Inventory gate status fetch warning:', err);
                    return null;
                }),
                supabase
                    .from('daily_inventory_closings')
                    .select('is_locked, notes, closed_by_name')
                    .eq('closing_date', todayStr)
                    .maybeSingle(),
            ]);

            if (isCancelled?.()) return;
            if (gateRes) setInventoryGateStatus(gateRes);

            const closingData = closingRes.data as { is_locked?: boolean | null; notes?: string | null; closed_by_name?: string | null } | null;
            todayClosingAuthorRef.current = closingData?.closed_by_name || null;

            if (!closingData) setTodayClosingState('none');
            else if (closingData.is_locked) setTodayClosingState('locked');
            else if (isPartialClosingNote(closingData.notes)) setTodayClosingState('partial');
            else setTodayClosingState('reopened');
        } catch (err) {
            console.warn('Inventory closing refresh warning:', err);
        }
    }, [selectedDate]);

    useEffect(() => {
        let cancelled = false;
        refreshInventoryClosingAndGate(() => cancelled);
        return () => { cancelled = true; };
    }, [refreshInventoryClosingAndGate, refreshTrigger]);

    useEffect(() => {
        let active = true;
        const closingChannel = supabase
            .channel('daily-inventory-closings-live')
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'daily_inventory_closings' },
                (payload) => {
                    if (!active) return;
                    const changedDate =
                        (payload.new as { closing_date?: string } | null)?.closing_date ||
                        (payload.old as { closing_date?: string } | null)?.closing_date;
                    if (!changedDate || changedDate === getBogotaDateString()) {
                        refreshInventoryClosingAndGate(() => !active);
                    }
                }
            )
            .subscribe();

        const handleWakeRefresh = () => {
            if (typeof document !== 'undefined' && document.hidden) return;
            refreshInventoryClosingAndGate(() => !active);
        };

        if (typeof window !== 'undefined') {
            window.addEventListener('focus', handleWakeRefresh);
        }
        if (typeof document !== 'undefined') {
            document.addEventListener('visibilitychange', handleWakeRefresh);
        }

        return () => {
            active = false;
            supabase.removeChannel(closingChannel);
            if (typeof window !== 'undefined') {
                window.removeEventListener('focus', handleWakeRefresh);
            }
            if (typeof document !== 'undefined') {
                document.removeEventListener('visibilitychange', handleWakeRefresh);
            }
        };
    }, [refreshInventoryClosingAndGate]);

    useEffect(() => {
        const prev = prevTodayClosingStateRef.current;
        prevTodayClosingStateRef.current = todayClosingState;
        if (!prev || !todayClosingState || prev === todayClosingState) return;

        if (todayClosingState === 'locked' && (prev === 'none' || prev === 'reopened' || prev === 'partial')) {
            const authorPart = todayClosingAuthorRef.current ? ` por ${todayClosingAuthorRef.current}` : '';
            setInventoryToast({
                tone: 'green',
                title: 'Inventario de hoy cerrado oficialmente',
                subtitle: `Cerrado${authorPart}. Ya puedes aprobar y lanzar la operación de mañana.`,
            });
        } else if (todayClosingState === 'partial' && (prev === 'none' || prev === 'reopened')) {
            setInventoryToast({
                tone: 'amber',
                title: 'Cierre parcial de inventario avalado',
                subtitle: 'Conteo físico listo. Ya puedes aprobar y lanzar la operación de mañana.',
            });
        }
    }, [todayClosingState]);

    useEffect(() => {
        if (!inventoryToast) return;
        const timer = setTimeout(() => setInventoryToast(null), 8000);
        return () => clearTimeout(timer);
    }, [inventoryToast]);

    const [dateCounts, setDateCounts] = useState<{ yesterday: number; today: number; tomorrow: number }>({ yesterday: 0, today: 0, tomorrow: 0 });

    const fetchDateCounts = useCallback(async () => {
        try {
            const yesterdayStr = getYesterdayDateStr();
            const todayStr = getTodayDateStr();
            const tomorrowStr = getTomorrowDateStr();
            const { data } = await supabase
                .from('orders')
                .select('delivery_date')
                .in('delivery_date', [yesterdayStr, todayStr, tomorrowStr])
                .not('status', 'in', '(cancelled,billing_only)');
            if (data) {
                let y = 0, t = 0, tm = 0;
                data.forEach((o: any) => {
                    if (o.delivery_date === yesterdayStr) y++;
                    else if (o.delivery_date === todayStr) t++;
                    else if (o.delivery_date === tomorrowStr) tm++;
                });
                setDateCounts({ yesterday: y, today: t, tomorrow: tm });
                // Si no vino parámetro explícito en URL y mañana no tiene pedidos pero hoy sí tiene pedidos activos, auto-seleccionar hoy
                if (!dateQueryParam && tm === 0 && t > 0) {
                    setSelectedDate(todayStr);
                }
            }
        } catch (e) {
            // Ignore silently
        }
    }, [dateQueryParam]);

    useEffect(() => {
        fetchDateCounts();
    }, [fetchDateCounts, refreshTrigger]); 

    const [searchTerm, setSearchTerm] = useState('');
    const [showHelpTooltip, setShowHelpTooltip] = useState(false);
    const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');

    // Modal States
    const [selectedOrder, setSelectedOrder] = useState<any>(null);
    const [printGuardOrder, setPrintGuardOrder] = useState<DeliveryDatePrintGuardOrder | null>(null);

    const { splitChildrenByParentId, splitParentByOrderId } = useMemo(() => {
        const childrenMap = new Map<string, any[]>();
        const parentMap = new Map<string, any>();
        const byId = new Map<string, any>(orders.map((o: any) => [String(o.id), o]));
        orders.forEach((o: any) => {
            if (o?.status === 'cancelled') return;
            const parentId = getSplitParentOrderId(o?.logistics_data);
            if (!parentId) return;
            const list = childrenMap.get(parentId) || [];
            list.push(o);
            childrenMap.set(parentId, list);
            const pObj = byId.get(parentId);
            if (pObj) {
                parentMap.set(String(o.id), pObj);
            }
        });
        return { splitChildrenByParentId: childrenMap, splitParentByOrderId: parentMap };
    }, [orders]);

    const confirmMissingSplitSiblings = useCallback(
        (targetOrders: any[]): boolean => {
            if (!Array.isArray(targetOrders) || targetOrders.length === 0) return true;
            const targetIds = new Set(targetOrders.map((o: any) => String(o.id)));
            const missingPairs: string[] = [];
            targetOrders.forEach((parent: any) => {
                const children = splitChildrenByParentId.get(String(parent.id)) || [];
                const activeMissing = children.filter(
                    (c: any) =>
                        c.status !== 'cancelled' &&
                        !c.logistics_data?.off_agreement_priced &&
                        !targetIds.has(String(c.id))
                );
                if (activeMissing.length > 0) {
                    const pLabel = parent.sequence_id ? `#${parent.sequence_id}` : `#${String(parent.id).slice(0, 8)}`;
                    const cLabels = activeMissing
                        .map((c: any) => (c.sequence_id ? `#${c.sequence_id}` : `#${String(c.id).slice(0, 8)}`))
                        .join(', ');
                    missingPairs.push(`${pLabel} -> Remisión $0 (${cLabels})`);
                }
            });
            if (missingPairs.length === 0) return true;
            return window.confirm(
                `Atención: Hay Remisión(es) $0 hermana(s) pendiente(s) por incluir para la misma sede/fecha:\n\n• ${missingPairs.join('\n• ')}\n\n¿Deseas continuar sin incluirla(s)?`
            );
        },
        [splitChildrenByParentId]
    );

    const handlePrintSingleRemission = useCallback(
        (ord: {
            id?: string;
            sequence_id?: number | string | null;
            delivery_date?: string | null;
            status?: string | null;
            invoice_id?: string | null;
            billing_cut_id?: string | null;
            logistics_data?: any;
            profiles?: { company_name?: string | null; contact_name?: string | null } | null;
        } | null | undefined) => {
            if (!ord?.id) return;
            if (shouldPromptDeliveryDateRatificationOnPrint(ord.delivery_date, undefined, ord)) {
                setPrintGuardOrder({
                    id: ord.id,
                    sequence_id: ord.sequence_id,
                    delivery_date: ord.delivery_date,
                    clientName: ord.profiles?.company_name || ord.profiles?.contact_name || null,
                });
                return;
            }
            if (ord?.id && !confirmMissingSplitSiblings([ord])) {
                return;
            }
            const liveParam = ord?.logistics_data?.requires_remission_reprint ? '&useLiveNet=1' : '';
            window.open(`/admin/orders/contingency-print?mode=remissions&orderIds=${ord.id}${liveParam}`, '_blank', 'noopener,noreferrer');
        },
        [confirmMissingSplitSiblings]
    );
    const [orderItems, setOrderItems] = useState<any[]>([]);
    const [cancelledOrderItems, setCancelledOrderItems] = useState<any[]>([]);
    const [showCancelledSection, setShowCancelledSection] = useState(false);
    const [loadingItems, setLoadingItems] = useState(false);
    const [editMode, setEditMode] = useState(false);
    const [selectedOrderLaunchCutoffIso, setSelectedOrderLaunchCutoffIso] = useState<string | null>(null);
    const [updateLoading, setUpdateLoading] = useState(false);

    // Estado aislado para pedidos cancelados (Escenario 672 — cero contaminación de KPIs/Realtime)
    const [cancelledOrders, setCancelledOrders] = useState<any[]>([]);
    const [loadingCancelled, setLoadingCancelled] = useState(false);
    const [cancelledRefreshTick, setCancelledRefreshTick] = useState(0);
    const [showCancelOrderModal, setShowCancelOrderModal] = useState(false);
    const [cancelReasonCode, setCancelReasonCode] = useState<string>('');
    const [cancelNote, setCancelNote] = useState<string>('');
    const [cancelConfirmedCheck, setCancelConfirmedCheck] = useState<boolean>(false);
    const [isCancellingOrder, setIsCancellingOrder] = useState<boolean>(false);
    const [cancelOrderError, setCancelOrderError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        const dDate = typeof selectedOrder?.delivery_date === 'string' ? selectedOrder.delivery_date.trim() : '';
        if (!selectedOrder?.id || !dDate) {
            setSelectedOrderLaunchCutoffIso(null);
            return;
        }
        supabase
            .from('app_settings')
            .select('value')
            .eq('key', getLaunchCutoffSettingKey(dDate))
            .maybeSingle()
            .then(({ data }) => {
                if (!active) return;
                if (typeof data?.value === 'string' && data.value.trim()) {
                    try {
                        const parsed = JSON.parse(data.value) as Partial<OperationalLaunchCutoff>;
                        setSelectedOrderLaunchCutoffIso(
                            typeof parsed.launched_at === 'string' && parsed.launched_at.trim()
                                ? parsed.launched_at.trim()
                                : null
                        );
                        return;
                    } catch {
                        // Ignore malformed JSON
                    }
                }
                setSelectedOrderLaunchCutoffIso(null);
            });
        return () => {
            active = false;
        };
    }, [selectedOrder?.id, selectedOrder?.delivery_date]);

    // Formalización de Orden de Compra (OC) para Colsubsidio / Pedidos con SOLPED
    const [showFormalizeOcModal, setShowFormalizeOcModal] = useState(false);
    const [formalizeOcInput, setFormalizeOcInput] = useState('');
    const [isSavingFormalizeOc, setIsSavingFormalizeOc] = useState(false);
    
    const isOrderLocked = () => {
        if (!selectedOrder) return true;
        return ['picking', 'shipped', 'in_transit', 'delivered', 'cancelled'].includes(selectedOrder.status);
    };
    
    // Bulk Selection State
    const [selectedOrders, setSelectedOrders] = useState<Set<string>>(new Set());
    const [showConfirmModal, setShowConfirmModal] = useState(false);
    const [showManualWizard, setShowManualWizard] = useState(false);
    const [targetStatusToConfirm, setTargetStatusToConfirm] = useState('');
    const [dispatchMode, setDispatchMode] = useState<'digital' | 'contingency'>('digital');
    const [showLockWarningModal, setShowLockWarningModal] = useState(false);
    const [showPostLaunchModal, setShowPostLaunchModal] = useState(false);
    const [postLaunchStep, setPostLaunchStep] = useState<'documents' | 'confirmed'>('documents');
    const [digitalLaunchSummary, setDigitalLaunchSummary] = useState<{
        requestedCount: number;
        updatedCount: number;
        failedCount: number;
        totalKg: number;
        maxSpace: number;
        launchedAtCot: string;
        batchDate: string;
    } | null>(null);
    const [postLaunchPrintConfirmed, setPostLaunchPrintConfirmed] = useState(false);
    const [postLaunchOpenedRemissions, setPostLaunchOpenedRemissions] = useState(false);
    const [postLaunchOpenedLabels, setPostLaunchOpenedLabels] = useState(false);
    const [activeDigitalBatchBanner, setActiveDigitalBatchBanner] = useState<{ count: number; totalKg: number; maxSpace: number; date: string } | null>(null);
    const [lastLaunchedOrderIds, setLastLaunchedOrderIds] = useState<string[]>([]);
    const [isExportingRelacion, setIsExportingRelacion] = useState(false);

    const [variantQuantity, setVariantQuantity] = useState<string | number>('1');
    const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
    const [editingItemIndex, setEditingItemIndex] = useState<number | null>(null);
    const [scarcityLockedMap, setScarcityLockedMap] = useState<Record<string, any>>({});

    const dockRef = useRef<HTMLDivElement>(null);
    const [dockHeight, setDockHeight] = useState(125);
    const dockObserverRef = useRef<ResizeObserver | null>(null);

    const setDockNode = useCallback((node: HTMLDivElement | null) => {
        if (dockObserverRef.current) {
            dockObserverRef.current.disconnect();
            dockObserverRef.current = null;
        }
        (dockRef as any).current = node;
        if (node) {
            setDockHeight(Math.round(node.offsetHeight));
            if (typeof ResizeObserver !== 'undefined') {
                const observer = new ResizeObserver((entries) => {
                    for (const entry of entries) {
                        const h = entry.borderBoxSize?.[0]?.blockSize ?? node.offsetHeight;
                        setDockHeight(Math.round(h));
                    }
                });
                observer.observe(node);
                dockObserverRef.current = observer;
            }
        }
    }, []);



    useEffect(() => {
        const fetchSettings = async () => {
            try {
                const { data } = await supabase
                    .from('app_settings')
                    .select('key, value')
                    .in('key', ['scarcity_locked_skus', 'enable_cutoff_rules', 'cutoff_hour_admin', 'allow_sunday_deliveries', 'allow_holiday_deliveries', 'store_vacation_config']);

                if (data && data.length > 0) {
                    const scarcityItem = data.find(s => s.key === 'scarcity_locked_skus');
                    if (scarcityItem?.value) {
                        try { setScarcityLockedMap(JSON.parse(scarcityItem.value)); } catch {}
                    }

                    const cutoffEnabled = data.find(s => s.key === 'enable_cutoff_rules')?.value !== 'false';
                    const cutoffHourAdminSetting = data.find(s => s.key === 'cutoff_hour_admin')?.value;
                    const cutoffHour = cutoffHourAdminSetting ? parseInt(cutoffHourAdminSetting, 10) : 20;
                    const allowSundays = data.find(s => s.key === 'allow_sunday_deliveries')?.value === 'true';
                    const allowHolidays = data.find(s => s.key === 'allow_holiday_deliveries')?.value === 'true';
                    const parsedVac = parseStoreVacationConfig(data.find(s => s.key === 'store_vacation_config')?.value);

                    setAllowSundaysSetting(allowSundays);
                    setAllowHolidaysSetting(allowHolidays);
                    setStoreVacationConfig(parsedVac);
                    setCutoffRulesActive(cutoffEnabled);
                    setCutoffHourState(cutoffHour);
                    // SDD Escenario 219 & Gemba Ops: En Torre de Control la fecha mínima permitida para despachos y reposiciones es hoy mismo (no retroactiva)
                    setMinDeliveryDate(formatDateToYYYYMMDD(getBogotaNow()));
                }
            } catch (e) {
                console.error('Error fetching settings in loading page:', e);
            }
        };
        fetchSettings();
    }, []);

    const [selectedChannel, setSelectedChannel] = useState('');
    const [filterStatus, setFilterStatus] = useState('');
    const [filterGps, setFilterGps] = useState('');
    const [filterChannel, setFilterChannel] = useState('');
    const [filterClientType, setFilterClientType] = useState('');
    const [showFiltersPopover, setShowFiltersPopover] = useState(false);
    const [globalSearchOrders, setGlobalSearchOrders] = useState<any[] | null>(null);
    const [isGlobalSearching, setIsGlobalSearching] = useState(false);
    const [openHeaderDropdown, setOpenHeaderDropdown] = useState<string | null>(null);
    const [sortField, setSortField] = useState<string | null>(null);
    const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('asc');

    const handleSort = (field: string) => {
        if (sortField === field) {
            if (sortOrder === 'asc') {
                setSortOrder('desc');
            } else {
                setSortField(null);
                setSortOrder('asc');
            }
        } else {
            setSortField(field);
            setSortOrder('asc');
        }
    };

    const [aiHealth, setAiHealth] = useState<{ ok: boolean; status: string; message?: string; code?: string } | null>(null);
    const [aiBannerDismissed, setAiBannerDismissed] = useState(false);

    const checkAiHealth = async () => {
        try {
            const res = await fetch('/api/ai/health');
            const data = await res.json();
            if (!data.ok) {
                setAiHealth(data);
            } else {
                setAiHealth(null);
            }
        } catch (e) {
            // Non-blocking
        }
    };

    useEffect(() => {
        checkAiHealth();
        const interval = setInterval(checkAiHealth, 5 * 60 * 1000);
        return () => clearInterval(interval);
    }, []);

    const clearAllFilters = () => {
        setFilterStatus('');
        setFilterGps('');
        setFilterChannel('');
        setFilterClientType('');
        setSelectedChannel('');
        setSearchTerm('');
        setOpenHeaderDropdown(null);
    };

    const hasActiveFilters = !!(filterStatus || filterGps || filterChannel || selectedChannel || filterClientType || searchTerm);

    useEffect(() => {
        if (dockRef.current) {
            setDockHeight(Math.round(dockRef.current.offsetHeight));
        }
    }, [activeTab, hasActiveFilters, selectedDate]);


    // Edit Fields
    const [editStatus, setEditStatus] = useState('');
    const [editDeliveryDate, setEditDeliveryDate] = useState('');
    const [allowSundaysSetting, setAllowSundaysSetting] = useState(false);
    const [allowHolidaysSetting, setAllowHolidaysSetting] = useState(false);
    const [storeVacationConfig, setStoreVacationConfig] = useState<StoreVacationConfig | null>(null);
    const [cutoffRulesActive, setCutoffRulesActive] = useState(true);
    const [cutoffHourState, setCutoffHourState] = useState(20);
    const [currentTime, setCurrentTime] = useState(() => getColombiaTime());

    useEffect(() => {
        const timer = setInterval(() => {
            setCurrentTime(getColombiaTime());
        }, 1000);
        return () => clearInterval(timer);
    }, []);
    const [minDeliveryDate, setMinDeliveryDate] = useState(() => formatDateToYYYYMMDD(getBogotaNow()));
    const [editShippingAddress, setEditShippingAddress] = useState('');
    const [editLatitude, setEditLatitude] = useState<number | null>(null);
    const [editLongitude, setEditLongitude] = useState<number | null>(null);
    const [isGeocoding, setIsGeocoding] = useState(false);
    const [geocodedMessage, setGeocodedMessage] = useState<string | null>(null);
    const [showAddressInput, setShowAddressInput] = useState(false);
    const [editPurchaseOrder, setEditPurchaseOrder] = useState('');
    const [editSolped, setEditSolped] = useState('');

    const isSelectedOrderReplacement = useMemo(() => {
        if (!selectedOrder) return false;
        return getOrderReplacementInfo(selectedOrder).isReplacement;
    }, [selectedOrder]);

    const isSelectedOrderColsubsidio = useMemo(() => {
        if (!selectedOrder) return false;
        return Boolean(selectedOrder.logistics_data?.is_colsubsidio) || 
            isColsubsidioProfile(selectedOrder.profiles) || 
            isColsubsidioProfile({ company_name: selectedOrder.customer_name, nit: selectedOrder.customer_nit });
    }, [selectedOrder]);

    // GPS Interactive Map Modal States
    const [isMapPickerOpen, setIsMapPickerOpen] = useState(false);
    const [tempLat, setTempLat] = useState<number>(4.6097);
    const [tempLng, setTempLng] = useState<number>(-74.0817);
    const [tempAddress, setTempAddress] = useState<string>('');
    const [tempCity, setTempCity] = useState<string>('Bogotá');
    const [tempGeocodeMsg, setTempGeocodeMsg] = useState<string | null>(null);

    const evaluateDeliveryRestriction = (client: any, deliveryDateStr: string) => {
        if (!client || !deliveryDateStr) return { isValid: true, message: null, allowedDaysNames: '', isDayViolation: false, targetDayName: '', timeWindow: '' };

        const dateOnly = deliveryDateStr.split('T')[0];
        const parts = dateOnly.split('-');
        if (parts.length !== 3) return { isValid: true, message: null, allowedDaysNames: '', isDayViolation: false, targetDayName: '', timeWindow: '' };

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

        const targetDayName = DAY_NAMES[isoDay] || 'Día';
        const logisticsData = client.logistics_data;
        if (!logisticsData) return { isValid: true, message: null, allowedDaysNames: '', isDayViolation: false, targetDayName, timeWindow: '' };

        let allowedIsoDays: number[] = [];
        if (Array.isArray(logisticsData.allowed_days) && logisticsData.allowed_days.length > 0) {
            allowedIsoDays = logisticsData.allowed_days;
        } else if (Array.isArray(logisticsData.days) && logisticsData.days.length > 0) {
            allowedIsoDays = logisticsData.days.map((d: number) => d === 0 ? 7 : d);
        }

        if (allowedIsoDays.length > 0 && !allowedIsoDays.includes(isoDay)) {
            const allowedDaysNames = allowedIsoDays.sort().map(d => DAY_NAMES[d] || `Día ${d}`).join(', ');
            const timeWindow = (logisticsData.start_time && logisticsData.end_time) ? ` (${logisticsData.start_time} - ${logisticsData.end_time})` : '';
            return {
                isValid: false,
                isDayViolation: true,
                targetDayName,
                allowedDaysNames,
                timeWindow,
                message: `Esta sede solo recibe entregas los ${allowedDaysNames}${timeWindow}. La fecha seleccionada corresponde a un ${targetDayName}.`
            };
        }

        return { isValid: true, message: null, allowedDaysNames: '', isDayViolation: false, targetDayName, timeWindow: '' };
    };

    const editDeliveryRestrictionStatus = useMemo(() => {
        if (!selectedOrder?.profiles || !editDeliveryDate) {
            return { isValid: true, message: null, allowedDaysNames: '', isDayViolation: false, targetDayName: '', timeWindow: '' };
        }
        return evaluateDeliveryRestriction(selectedOrder.profiles, editDeliveryDate);
    }, [selectedOrder, editDeliveryDate]);

    const handleOpenMapPicker = async () => {
        if (!editShippingAddress || editShippingAddress.trim() === '') {
            alert('Por favor ingresa una dirección de entrega válida antes de abrir el mapa.');
            return;
        }

        const city = selectedOrder?.profiles?.city || 'Bogotá';
        setTempAddress(editShippingAddress);
        setTempCity(city);
        setTempGeocodeMsg(null);
        setIsGeocoding(true);

        if (editLatitude && editLongitude) {
            setTempLat(editLatitude);
            setTempLng(editLongitude);
            setIsGeocoding(false);
            setIsMapPickerOpen(true);
            return;
        }

        try {
            const res = await fetch(`/api/geocode?address=${encodeURIComponent(editShippingAddress)}&city=${encodeURIComponent(city)}`);
            const data = await res.json();

            if (data.results && data.results.length > 0) {
                const loc = data.results[0].geometry.location;
                setTempLat(loc.lat);
                setTempLng(loc.lng);
                setTempGeocodeMsg(`Ubicación detectada: ${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`);
            } else {
                const nomRes = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(editShippingAddress + ', ' + city + ', Colombia')}`);
                const nomData = await nomRes.json();
                if (nomData && nomData.length > 0) {
                    const lat = parseFloat(nomData[0].lat);
                    const lon = parseFloat(nomData[0].lon);
                    setTempLat(lat);
                    setTempLng(lon);
                    setTempGeocodeMsg(`Ubicación OSM: ${lat.toFixed(5)}, ${lon.toFixed(5)}`);
                } else {
                    setTempLat(4.6097);
                    setTempLng(-74.0817);
                    setTempGeocodeMsg('Ubicación genérica (Bogotá). Ajusta los valores de Lat y Lng o busca otra dirección.');
                }
            }
        } catch (err) {
            console.error('Error al inicializar mapa:', err);
            setTempLat(4.6097);
            setTempLng(-74.0817);
        } finally {
            setIsGeocoding(false);
            setIsMapPickerOpen(true);
        }
    };

    const handleConfirmMapCoordinates = () => {
        setEditLatitude(tempLat);
        setEditLongitude(tempLng);
        setEditShippingAddress(tempAddress);
        setGeocodedMessage(`Coordenadas GPS asignadas al pedido: ${tempLat.toFixed(5)}, ${tempLng.toFixed(5)}`);
        setIsMapPickerOpen(false);
        if (typeof window !== 'undefined' && (window as any).showToast) {
            (window as any).showToast(`Coordenadas GPS asignadas al pedido: ${tempLat.toFixed(5)}, ${tempLng.toFixed(5)}`, 'success');
        }
    };

    const handleSmartGeocodeInModal = async (addressToGeocode?: string) => {
        const queryAddr = addressToGeocode || tempAddress;
        if (!queryAddr || queryAddr.trim() === '') {
            alert('Por favor ingresa una dirección de entrega válida.');
            return;
        }

        setIsGeocoding(true);
        setTempGeocodeMsg(null);

        try {
            const res = await fetch(`/api/geocode?address=${encodeURIComponent(queryAddr)}&city=${encodeURIComponent(tempCity)}`);
            const data = await res.json();

            if (data.results && data.results.length > 0) {
                const loc = data.results[0].geometry.location;
                setTempLat(loc.lat);
                setTempLng(loc.lng);
                setTempGeocodeMsg(`Ubicación georreferenciada por IA: ${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`);
                if (typeof window !== 'undefined' && (window as any).showToast) {
                    (window as any).showToast(`Pin inteligente asignado: ${loc.lat.toFixed(5)}, ${loc.lng.toFixed(5)}`, 'success');
                }
            } else {
                const nomRes = await fetch(`https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(queryAddr + ', ' + tempCity + ', Colombia')}`);
                const nomData = await nomRes.json();
                if (nomData && nomData.length > 0) {
                    const lat = parseFloat(nomData[0].lat);
                    const lon = parseFloat(nomData[0].lon);
                    setTempLat(lat);
                    setTempLng(lon);
                    setTempGeocodeMsg(`Ubicación georreferenciada (OSM): ${lat.toFixed(5)}, ${lon.toFixed(5)}`);
                } else {
                    setTempGeocodeMsg('No se hallaron coordenadas automáticas para esta dirección.');
                }
            }
        } catch (err) {
            console.error('Error en Pin inteligente:', err);
        } finally {
            setIsGeocoding(false);
        }
    };

    const handleGeocodeAddress = async () => {
        await handleOpenMapPicker();
    };

    const mapPickerContainerRef = useRef<HTMLDivElement | null>(null);
    const mapPickerInstanceRef = useRef<any>(null);
    const markerPickerInstanceRef = useRef<any>(null);

    // Inicialización y actualización del Mapa Interactivo con Marcador Arrastrable (Google Maps o Leaflet)
    useEffect(() => {
        if (!isMapPickerOpen) {
            mapPickerInstanceRef.current = null;
            markerPickerInstanceRef.current = null;
            return;
        }

        const timer = setTimeout(() => {
            if (!mapPickerContainerRef.current) return;

            const mapDiv = mapPickerContainerRef.current;
            const centerLat = tempLat || 4.6097;
            const centerLng = tempLng || -74.0817;

            // 1. Si Google Maps JavaScript API está disponible
            if (typeof window !== 'undefined' && (window as any).google?.maps) {
                const google = (window as any).google;
                const center = { lat: centerLat, lng: centerLng };

                if (!mapPickerInstanceRef.current || typeof mapPickerInstanceRef.current.setView === 'function') {
                    mapDiv.innerHTML = '';
                    mapPickerInstanceRef.current = new google.maps.Map(mapDiv, {
                        center,
                        zoom: 16,
                        mapTypeControl: false,
                        streetViewControl: false,
                        fullscreenControl: false
                    });

                    markerPickerInstanceRef.current = new google.maps.Marker({
                        position: center,
                        map: mapPickerInstanceRef.current,
                        draggable: true,
                        animation: google.maps.Animation.DROP
                    });

                    markerPickerInstanceRef.current.addListener('dragend', () => {
                        if (!markerPickerInstanceRef.current) return;
                        const pos = markerPickerInstanceRef.current.getPosition();
                        if (!pos) return;
                        setTempLat(pos.lat());
                        setTempLng(pos.lng());
                        setTempGeocodeMsg(`Marcador ajustado a: ${pos.lat().toFixed(5)}, ${pos.lng().toFixed(5)}`);
                    });

                    mapPickerInstanceRef.current.addListener('click', (e: any) => {
                        const pos = e.latLng;
                        if (!pos || !markerPickerInstanceRef.current) return;
                        markerPickerInstanceRef.current.setPosition(pos);
                        setTempLat(pos.lat());
                        setTempLng(pos.lng());
                        setTempGeocodeMsg(`Marcador movido a: ${pos.lat().toFixed(5)}, ${pos.lng().toFixed(5)}`);
                    });
                } else {
                    mapPickerInstanceRef.current.setCenter(center);
                    markerPickerInstanceRef.current?.setPosition(center);
                }
                return;
            }

            // 2. Fallback: Leaflet (OpenStreetMap) Interactivo con Arrastre
            const loadLeafletAndInit = () => {
                const w = window as any;
                if (!w.L || !mapPickerContainerRef.current) return;

                if (!mapPickerInstanceRef.current || !mapPickerInstanceRef.current.setView) {
                    mapDiv.innerHTML = '';
                    const map = w.L.map(mapDiv).setView([centerLat, centerLng], 16);
                    w.L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
                        maxZoom: 19,
                        attribution: '© OpenStreetMap'
                    }).addTo(map);

                    const marker = w.L.marker([centerLat, centerLng], { draggable: true }).addTo(map);

                    marker.on('dragend', (event: any) => {
                        const position = event.target.getLatLng();
                        setTempLat(position.lat);
                        setTempLng(position.lng);
                        setTempGeocodeMsg(`Marcador arrastrado a: ${position.lat.toFixed(5)}, ${position.lng.toFixed(5)}`);
                    });

                    map.on('click', (e: any) => {
                        marker.setLatLng(e.latlng);
                        setTempLat(e.latlng.lat);
                        setTempLng(e.latlng.lng);
                        setTempGeocodeMsg(`Marcador movido a: ${e.latlng.lat.toFixed(5)}, ${e.latlng.lng.toFixed(5)}`);
                    });

                    mapPickerInstanceRef.current = map;
                    markerPickerInstanceRef.current = marker;
                } else {
                    mapPickerInstanceRef.current.setView([centerLat, centerLng], 16);
                    markerPickerInstanceRef.current?.setLatLng([centerLat, centerLng]);
                }
            };

            const w = window as any;
            if (w.L) {
                loadLeafletAndInit();
            } else {
                if (!document.getElementById('leaflet-css')) {
                    const link = document.createElement('link');
                    link.id = 'leaflet-css';
                    link.rel = 'stylesheet';
                    link.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
                    document.head.appendChild(link);
                }

                if (!document.getElementById('leaflet-js')) {
                    const script = document.createElement('script');
                    script.id = 'leaflet-js';
                    script.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
                    script.onload = () => loadLeafletAndInit();
                    document.head.appendChild(script);
                } else {
                    loadLeafletAndInit();
                }
            }
        }, 150);

        return () => clearTimeout(timer);
    }, [isMapPickerOpen, tempLat, tempLng]);
    
    // Product Search for adding new items
    const [productSearch, setProductSearch] = useState('');
    const [searchResults, setSearchResults] = useState<any[]>([]);
    const [searching, setSearching] = useState(false);

    // Variant Selection Modal States (For products with options)
    const [selectedProductForVariant, setSelectedProductForVariant] = useState<any | null>(null);
    const [variantConfigProduct, setVariantConfigProduct] = useState<any | null>(null);
    const [manageConversionsProduct, setManageConversionsProduct] = useState<any | null>(null);
    // Contract / pricing model states
    const [contractPrices, setContractPrices] = useState<Record<string, number>>({});
    const [customPriceIds, setCustomPriceIds] = useState<Set<string>>(new Set());
    const [activePricingModel, setActivePricingModel] = useState<any>(null);
    const [isB2CDefault, setIsB2CDefault] = useState(false);
    const [isContractExpired, setIsContractExpired] = useState(false);
    const [agreementPricesMap, setAgreementPricesMap] = useState<Record<string, number>>({});
    const [agreementProductIds, setAgreementProductIds] = useState<Set<string>>(new Set());
    const [allowOffAgreement, setAllowOffAgreement] = useState<boolean>(true);

    // Client Exceptions (Product Nicknames & Notes) State
    const [clientExceptions, setClientExceptions] = useState<any[]>([]);
    const [conversions, setConversions] = useState<any[]>([]);
    const [selectedUnit, setSelectedUnit] = useState<string>('');
    const [selectedConversionFactor, setSelectedConversionFactor] = useState<number>(1);
    const [focusedProductIndex, setFocusedProductIndex] = useState<number>(-1);

    // Reassignment modal states
    const [isReassignModalOpen, setIsReassignModalOpen] = useState(false);
    const [reassignStep, setReassignStep] = useState<'search' | 'confirm'>('search');
    const [reassignSearch, setReassignSearch] = useState('');
    const [reassignClientsList, setReassignClientsList] = useState<any[]>([]);
    const [reassignLoadingClients, setReassignLoadingClients] = useState(false);
    const [reassignSelectedClient, setReassignSelectedClient] = useState<any | null>(null);
    const [reassignReason, setReassignReason] = useState('');
    const [reassignConfirmedCheck, setReassignConfirmedCheck] = useState(false);
    const [isReassigning, setIsReassigning] = useState(false);
    const [reassignClientTypeTab, setReassignClientTypeTab] = useState<'all' | 'b2b' | 'b2c'>('all');

    // Replacement modal states (Doctrina de Garantía $0 COP §7.5.8)
    const [isReplacementModalOpen, setIsReplacementModalOpen] = useState(false);
    const [loadingPastOrders, setLoadingPastOrders] = useState(false);
    const [pastOrdersList, setPastOrdersList] = useState<any[]>([]);
    const [selectedParentOrder, setSelectedParentOrder] = useState<any | null>(null);
    const [noPriorOrderException, setNoPriorOrderException] = useState(false);
    const [replacementReason, setReplacementReason] = useState('');
    const [isSavingReplacement, setIsSavingReplacement] = useState(false);

    const handleOpenReassignModal = async () => {
        setIsReassignModalOpen(true);
        setReassignStep('search');
        setReassignSearch('');
        setReassignSelectedClient(null);
        setReassignReason('');
        setReassignConfirmedCheck(false);

        // Preselección inteligente: Si el pedido es B2C / Hogar, enfocar pestaña Hogar; si es B2B, enfocar Institucional
        const isCurrentOrderB2B = selectedOrder?.type?.startsWith('b2b') || selectedOrder?.profiles?.role === 'b2b_client';
        setReassignClientTypeTab(isCurrentOrderB2B ? 'b2b' : 'b2c');

        if (reassignClientsList.length === 0) {
            setReassignLoadingClients(true);
            try {
                const { data, error } = await supabase
                    .from('profiles')
                    .select('id, company_name, contact_name, nit, phone, contact_phone, email, address, latitude, longitude, role, parent_id, is_corporate_parent, is_active')
                    .in('role', ['b2b_client', 'b2c_client', 'client'])
                    .limit(2000);
                if (!error && data) {
                    setReassignClientsList(data);
                } else if (error) {
                    console.error('Error fetching clients for reassignment:', error);
                }
            } catch (err) {
                console.error('Error fetching clients for reassignment:', err);
            } finally {
                setReassignLoadingClients(false);
            }
        }
    };

    const reassignParentMatrixIds = useMemo(() => {
        const set = new Set<string>();
        reassignClientsList.forEach(c => {
            if (c.parent_id) {
                set.add(c.parent_id);
            }
        });
        return set;
    }, [reassignClientsList]);

    const reassignMatrixClientsMap = useMemo(() => {
        const map = new Map<string, any>();
        reassignClientsList.forEach(c => {
            map.set(c.id, c);
        });
        return map;
    }, [reassignClientsList]);

    const filteredReassignClients = useMemo(() => {
        const currentProfileId = selectedOrder?.profile_id || selectedOrder?.profiles?.id || selectedOrder?.user_id;

        const isClientB2B = (c: any) => c.role === 'b2b_client' || Boolean(c.is_corporate_parent) || Boolean(c.parent_id);
        const isClientB2C = (c: any) => c.role === 'b2c_client' || (c.role === 'client' && !c.is_corporate_parent && !c.parent_id);

        const matchesTab = (c: any) => {
            if (reassignClientTypeTab === 'b2c') return isClientB2C(c);
            if (reassignClientTypeTab === 'b2b') return isClientB2B(c);
            return true;
        };

        const query = (reassignSearch || '').toLowerCase().trim();

        if (!query || query.length < 2) {
            const candidates = reassignClientsList.filter(c => 
                !c.is_corporate_parent && 
                !reassignParentMatrixIds.has(c.id) && 
                c.id !== currentProfileId &&
                matchesTab(c)
            );

            candidates.sort((a, b) => {
                const nameA = (a.company_name || a.contact_name || '').trim();
                const nameB = (b.company_name || b.contact_name || '').trim();
                return nameA.localeCompare(nameB, 'es', { sensitivity: 'base' });
            });

            return candidates.slice(0, 25);
        }

        // 1. Matched parent matrices (relevant for B2B search)
        const matchedParentMatrixIds = new Set<string>();
        if (reassignClientTypeTab !== 'b2c') {
            reassignClientsList.forEach(c => {
                if (reassignParentMatrixIds.has(c.id) || c.is_corporate_parent) {
                    const nameMatch = (c.company_name?.toLowerCase() || '').includes(query);
                    const nitMatch = (c.nit?.toString() || '').includes(query);
                    if (nameMatch || nitMatch) {
                        matchedParentMatrixIds.add(c.id);
                    }
                }
            });
        }

        // 2. Deliverable clients (not a parent matrix, not current client, matches selected tab)
        const deliverableClients = reassignClientsList.filter(c => 
            !reassignParentMatrixIds.has(c.id) && 
            !c.is_corporate_parent &&
            c.id !== currentProfileId &&
            matchesTab(c)
        );

        const directSearchedBranches: any[] = [];
        const otherMatches: any[] = [];

        deliverableClients.forEach(c => {
            const isDirectBranch = Boolean(c.parent_id && matchedParentMatrixIds.has(c.parent_id));

            const nameMatch = (c.company_name?.toLowerCase() || '').includes(query);
            const nitMatch = (c.nit?.toString() || '').includes(query);
            const contactMatch = (c.contact_name?.toLowerCase() || '').includes(query);
            const addressMatch = (c.address?.toLowerCase() || '').includes(query);
            const phoneMatch = (c.contact_phone?.toString() || c.phone?.toString() || '').includes(query);

            if (isDirectBranch) {
                directSearchedBranches.push({ ...c, isDirectSearchedBranch: true });
            } else if (nameMatch || nitMatch || contactMatch || addressMatch || phoneMatch) {
                otherMatches.push({ ...c, isDirectSearchedBranch: false });
            }
        });

        directSearchedBranches.sort((a, b) => (a.company_name || '').localeCompare(b.company_name || '', 'es', { sensitivity: 'base' }));
        otherMatches.sort((a, b) => {
            const nameA = (a.company_name || a.contact_name || '').trim();
            const nameB = (b.company_name || b.contact_name || '').trim();
            return nameA.localeCompare(nameB, 'es', { sensitivity: 'base' });
        });

        return [...directSearchedBranches, ...otherMatches].slice(0, 30);
    }, [reassignClientsList, reassignSearch, reassignClientTypeTab, reassignParentMatrixIds, selectedOrder]);

    const handleExecuteReassignment = async () => {
        if (!selectedOrder || !reassignSelectedClient) return;
        if (reassignReason.trim().length < 4) {
            const msg = 'Por favor escribe el motivo o justificación de la reasignación (mínimo 4 caracteres).';
            if (typeof window !== 'undefined' && (window as unknown as { showToast?: (m: string, t: string) => void }).showToast) {
                (window as unknown as { showToast: (m: string, t: string) => void }).showToast(msg, 'error');
            } else {
                alert(msg);
            }
            return;
        }
        if (!reassignConfirmedCheck) {
            const msg = 'Debes marcar la casilla de confirmación inferior ("Confirmo bajo mi responsabilidad...") para proceder.';
            if (typeof window !== 'undefined' && (window as unknown as { showToast?: (m: string, t: string) => void }).showToast) {
                (window as unknown as { showToast: (m: string, t: string) => void }).showToast(msg, 'error');
            } else {
                alert(msg);
            }
            return;
        }

        setIsReassigning(true);
        try {
            const nowTimeStr = new Date().toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false });
            const nowDateStr = formatBogotaDate(new Date(), { day: '2-digit', month: '2-digit', year: 'numeric' });
            const operatorName = profile?.contact_name || (profile as unknown as { email?: string })?.email || currentUser?.email || 'Mesa de Control';

            const isNewClientB2C = reassignSelectedClient.role === 'b2c_client' || (reassignSelectedClient.role === 'client' && !reassignSelectedClient.is_corporate_parent && !reassignSelectedClient.parent_id);
            const newOrderType = isNewClientB2C ? 'b2c' : 'b2b';
            const destDisplayName = isNewClientB2C 
                ? (reassignSelectedClient.contact_name || reassignSelectedClient.company_name || 'Cliente Hogar')
                : (reassignSelectedClient.company_name || reassignSelectedClient.contact_name);

            const auditNote = `[REASIGNACIÓN ${nowDateStr} ${nowTimeStr} por ${operatorName}]: Transferido de "${selectedOrder.customer_name}" (${selectedOrder.customer_nit ? 'NIT: ' + selectedOrder.customer_nit : 'Hogar'}) a "${destDisplayName}" (${reassignSelectedClient.nit ? 'NIT: ' + reassignSelectedClient.nit : 'Hogar'}). Motivo: ${reassignReason.trim()}`;

            const updatedAdminNotes = `${selectedOrder.admin_notes || ''}\n${auditNote}`.trim();

            const newAddress = reassignSelectedClient.address || selectedOrder.shipping_address || '';
            const newLat = reassignSelectedClient.latitude || null;
            const newLng = reassignSelectedClient.longitude || null;

            // 0. Re-Cotización Atómica de Acuerdo (Escenario 436 SDD & Guardrail 3 Goldfish)
            // Al reasignar sede, re-cotizar order_items contra el acuerdo/lista del cliente destino
            let currentItems = selectedOrder.order_items || [];
            if (!currentItems || currentItems.length === 0) {
                const { data: dbItems } = await supabase
                    .from('order_items')
                    .select('*')
                    .eq('order_id', selectedOrder.id);
                currentItems = dbItems || [];
            }

            let recalculatedTotal = Number(selectedOrder.total || 0);
            let recalculatedSubtotal = Number(selectedOrder.subtotal || 0);
            let updatedItemsList = currentItems;

            if (currentItems.length > 0) {
                try {
                    const pricingRes = await fetch('/api/orders/resolve-agreement-pricing', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                            client_id: reassignSelectedClient.id,
                            delivery_date: selectedOrder.delivery_date,
                            client_type: isNewClientB2C ? 'B2C' : 'B2B'
                        })
                    });
                    const pricingJson = await pricingRes.json();
                    const contractPrices: Record<string, number> = pricingJson?.contractPrices || {};

                    if (contractPrices && Object.keys(contractPrices).length > 0) {
                        let newSubtotal = 0;
                        const itemUpdates: Array<{ id: string; unit_price: number }> = [];
                        updatedItemsList = currentItems.map((it: any) => {
                            const matchedPrice = contractPrices[it.product_id];
                            const unitPrice = (matchedPrice !== undefined && Number(matchedPrice) > 0)
                                ? Number(matchedPrice)
                                : 0;
                            const itemQty = Number(it.quantity || 0);
                            newSubtotal += Math.round(unitPrice * itemQty);
                            itemUpdates.push({
                                id: it.id,
                                unit_price: unitPrice
                            });
                            return {
                                ...it,
                                unit_price: unitPrice
                            };
                        });

                        // Persistir actualizaciones en order_items
                        await Promise.all(
                            itemUpdates.map(u => 
                                supabase.from('order_items').update({ unit_price: u.unit_price }).eq('id', u.id)
                            )
                        );

                        recalculatedSubtotal = newSubtotal;
                        const prevTax = Number(selectedOrder.tax || 0);
                        recalculatedTotal = newSubtotal + prevTax;
                    } else if (currentItems.length > 0) {
                        updatedItemsList = currentItems.map((it: any) => ({ ...it, unit_price: 0 }));
                        await Promise.all(
                            currentItems.map((it: any) =>
                                supabase.from('order_items').update({ unit_price: 0 }).eq('id', it.id)
                            )
                        );
                        recalculatedSubtotal = 0;
                        recalculatedTotal = Number(selectedOrder.tax || 0);
                    }
                } catch (priceErr) {
                    console.warn('Error resolviendo precios de acuerdo en reasignación:', priceErr);
                }
            }

            // 1. Update orders table in Supabase (including updating segment type and recalculated totals)
            const { error: orderError } = await supabase
                .from('orders')
                .update({
                    profile_id: reassignSelectedClient.id,
                    type: newOrderType,
                    shipping_address: newAddress,
                    latitude: newLat,
                    longitude: newLng,
                    geocoding_status: newLat && newLng ? 'SUCCESS' : 'PENDING',
                    admin_notes: updatedAdminNotes,
                    total: recalculatedTotal,
                    subtotal: recalculatedSubtotal
                })
                .eq('id', selectedOrder.id);

            if (orderError) {
                console.error('Error actualizando cliente en orders:', orderError);
                throw new Error(`Error en orders: ${orderError.message}`);
            }

            // 2. Insert into order_audit_logs for immutable trace (SDD v1.9.351 Escenario 368: real schema columns)
            const auditLog = {
                order_id: selectedOrder.id,
                action: 'CLIENT_REASSIGNMENT',
                old_data: {
                    user_id: selectedOrder.user_id || selectedOrder.profiles?.id,
                    type: selectedOrder.type,
                    customer_name: selectedOrder.customer_name,
                    customer_nit: selectedOrder.customer_nit,
                    customer_phone: selectedOrder.customer_phone,
                    shipping_address: selectedOrder.shipping_address,
                    latitude: selectedOrder.latitude,
                    longitude: selectedOrder.longitude
                },
                new_data: {
                    user_id: reassignSelectedClient.id,
                    type: newOrderType,
                    customer_name: destDisplayName,
                    customer_nit: reassignSelectedClient.nit,
                    customer_phone: reassignSelectedClient.phone || reassignSelectedClient.contact_phone,
                    shipping_address: newAddress,
                    latitude: newLat,
                    longitude: newLng,
                    changed_by: currentUser?.id || null,
                    operator_name: operatorName,
                    reason: reassignReason.trim()
                }
            };
            const { error: auditErr } = await supabase.from('order_audit_logs').insert([auditLog]);
            if (auditErr) {
                console.warn('No se pudo registrar en order_audit_logs:', auditErr);
            }

            // 3. Update local state
            const updatedOrder = {
                ...selectedOrder,
                type: newOrderType,
                profile_id: reassignSelectedClient.id,
                user_id: reassignSelectedClient.id,
                customer_name: destDisplayName,
                customer_nit: reassignSelectedClient.nit || null,
                customer_phone: reassignSelectedClient.phone || reassignSelectedClient.contact_phone || null,
                customer_email: reassignSelectedClient.email || null,
                shipping_address: newAddress,
                latitude: newLat,
                longitude: newLng,
                profiles: reassignSelectedClient,
                admin_notes: updatedAdminNotes,
                total: recalculatedTotal,
                subtotal: recalculatedSubtotal,
                order_items: updatedItemsList
            };

            setSelectedOrder(updatedOrder);
            setOrders(prev => prev.map(o => o.id === selectedOrder.id ? { ...o, ...updatedOrder } : o));
            setEditShippingAddress(newAddress);
            setEditLatitude(newLat);
            setEditLongitude(newLng);

            setIsReassignModalOpen(false);

            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(`Pedido reasignado exitosamente a "${reassignSelectedClient.company_name || reassignSelectedClient.contact_name}" con registro de auditoría.`, 'success');
            }
        } catch (err: any) {
            console.error('Error reasignando pedido:', err);
            alert(`Error al reasignar el pedido: ${err.message || 'Error desconocido'}`);
        } finally {
            setIsReassigning(false);
        }
    };

    const handleSaveFormalizeOc = async () => {
        if (!selectedOrder || !formalizeOcInput.trim()) {
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast('Debes ingresar el número de Orden de Compra (OC).', 'error');
            }
            return;
        }
        setIsSavingFormalizeOc(true);
        try {
            const cleanOc = formalizeOcInput.trim();
            const existingNotes = selectedOrder.admin_notes || '';
            const ocToken = `OC: ${cleanOc}`;
            const updatedNotes = existingNotes.includes('OC:') 
                ? existingNotes.replace(/\bOC:\s*([A-Za-z0-9\-_]+)/i, ocToken)
                : (existingNotes ? `${ocToken} | ${existingNotes}` : ocToken);
            
            const existingLogistics = selectedOrder.logistics_data || {};
            const updatedLogistics = {
                ...existingLogistics,
                purchase_order_number: cleanOc,
                colsubsidio_status: 'oc_formalizada'
            };

            const { error } = await supabase
                .from('orders')
                .update({
                    purchase_order_number: cleanOc,
                    admin_notes: updatedNotes,
                    logistics_data: updatedLogistics
                })
                .eq('id', selectedOrder.id);

            if (error) throw error;

            // Update local React states
            const updatedOrder = {
                ...selectedOrder,
                purchase_order_number: cleanOc,
                admin_notes: updatedNotes,
                logistics_data: updatedLogistics
            };
            setSelectedOrder(updatedOrder);
            setOrders(prev => prev.map(o => o.id === selectedOrder.id ? { ...o, ...updatedOrder } : o));

            setShowFormalizeOcModal(false);
            setFormalizeOcInput('');
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast('¡Orden de Compra formalizada con éxito!', 'success');
            }
        } catch (err: any) {
            console.error('Error formalizando OC:', err);
            if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast(`Error al guardar OC: ${err.message}`, 'error');
            }
        } finally {
            setIsSavingFormalizeOc(false);
        }
    };

        const handleOpenReplacementModal = async () => {
        if (!selectedOrder) return;
        setIsReplacementModalOpen(true);
        setLoadingPastOrders(true);
        setSelectedParentOrder(null);
        setNoPriorOrderException(false);
        setReplacementReason('');

        try {
            const profileId = selectedOrder.profile_id || selectedOrder.profiles?.id;
            let query = supabase
                .from('orders')
                .select(`
                    id, sequence_id, consecutive_id, created_at, delivery_date, total, status, customer_name,
                    order_items (id, product_id, quantity, unit, nickname, unit_price, total, products (id, name, sku, unit_of_measure))
                `)
                .neq('id', selectedOrder.id)
                .not('status', 'in', '(cancelled,billing_only)');

            if (profileId) {
                query = query.eq('profile_id', profileId);
            } else if (selectedOrder.customer_nit) {
                query = query.eq('customer_nit', selectedOrder.customer_nit);
            } else {
                query = query.eq('customer_name', selectedOrder.customer_name);
            }

            const { data, error } = await query
                .order('created_at', { ascending: false })
                .limit(5);

            if (!error && data) {
                setPastOrdersList(data);
            } else {
                console.error('Error fetching past orders for replacement:', error);
                setPastOrdersList([]);
            }
        } catch (err) {
            console.error('Error fetching past orders:', err);
            setPastOrdersList([]);
        } finally {
            setLoadingPastOrders(false);
        }
    };

    const handleConfirmReplacement = async () => {
        if (!selectedOrder) return;
        if (!selectedParentOrder && !noPriorOrderException) {
            alert('Debes seleccionar un pedido previo de referencia o marcar la excepción sin historial con justificación.');
            return;
        }
        if (noPriorOrderException && (!replacementReason || replacementReason.trim().length < 5)) {
            alert('Por favor ingresa una justificación válida para la reposición sin pedido previo en sistema (mínimo 5 caracteres).');
            return;
        }

        setIsSavingReplacement(true);
        try {
            const nowTimeStr = new Date().toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false });
            const nowDateStr = formatBogotaDate(new Date(), { day: '2-digit', month: '2-digit', year: 'numeric' });
            const operatorName = profile?.contact_name || (profile as any)?.email || currentUser?.email || 'Mesa de Control';

            const parentSequence = selectedParentOrder 
                ? (selectedParentOrder.sequence_id || selectedParentOrder.consecutive_id || getFriendlyOrderId(selectedParentOrder)) 
                : null;
            const parentId = selectedParentOrder ? selectedParentOrder.id : null;

            const auditTag = parentSequence 
                ? `[REPOSICIÓN DE GARANTÍA • DE PEDIDO #${parentSequence} el ${nowDateStr} ${nowTimeStr} por ${operatorName}]`
                : `[REPOSICIÓN DE GARANTÍA • SIN PEDIDO PREVIO: ${replacementReason.trim()} el ${nowDateStr} ${nowTimeStr} por ${operatorName}]`;

            const updatedNotes = `${selectedOrder.admin_notes || ''}\n${auditTag}`.trim();
            const updatedLogistics = {
                ...(selectedOrder.logistics_data || {}),
                is_replacement: true,
                replacement_at: new Date().toISOString(),
                replacement_by: operatorName,
                parent_order_id: parentId,
                parent_order_sequence: parentSequence,
                replacement_reason: selectedParentOrder 
                    ? `Garantía por reposición vinculada al pedido #${parentSequence}` 
                    : replacementReason.trim()
            };

            const itemsToUpsert = (orderItems || []).map((item: any) => ({
                id: item.id,
                order_id: selectedOrder.id,
                product_id: item.product_id || item.products?.id,
                quantity: item.quantity,
                unit: item.products?.unit_of_measure || item.unit || 'Kg',
                unit_price: 0,
                nickname: item.nickname || item.products?.name || ''
            }));

            const { data: { session } } = await supabase.auth.getSession();
            const response = await fetch('/api/orders/update', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {})
                },
                body: JSON.stringify({
                    orderId: selectedOrder.id,
                    updates: {
                        total: 0,
                        subtotal: 0,
                        tax: 0,
                        admin_notes: updatedNotes,
                        logistics_data: updatedLogistics
                    },
                    itemsToUpsert,
                    confirmLaunchedEdit: true,
                    auditLog: {
                        changed_by: operatorName,
                        change_type: 'replacement_converted',
                        reason: auditTag,
                        old_data: { total: selectedOrder.total },
                        new_data: { total: 0, is_replacement: true, parent_order_sequence: parentSequence }
                    }
                })
            });

            const result = await response.json();
            if (!response.ok || !result.success) {
                throw new Error(result.error || 'Error al persistir reposición en servidor');
            }

            const updatedItems = (orderItems || []).map((item: any) => ({
                ...item,
                unit_price: 0,
                subtotal: 0,
                total: 0
            }));
            setOrderItems(updatedItems);

            const serverLogistics = result.logistics_data || updatedLogistics;
            const updatedOrder = {
                ...selectedOrder,
                total: 0,
                subtotal: 0,
                tax: 0,
                admin_notes: updatedNotes,
                logistics_data: serverLogistics
            };
            setSelectedOrder(updatedOrder);
            setOrders(prev => prev.map(o => o.id === selectedOrder.id ? { ...o, ...updatedOrder } : o));

            setIsReplacementModalOpen(false);
            if (result.requiresRemissionReprint) {
                const wantsReprint = window.confirm(
                    '⚠️ ATENCIÓN: La remisión de este pedido ya había sido impresa anteriormente.\n\nPara evitar que salga desactualizada en bodega, debes REIMPRIMIRLA ahora.\n\n¿Deseas abrir la remisión actualizada para reimprimir?'
                );
                if (wantsReprint) {
                    window.open(`/admin/orders/contingency-print?mode=remissions&orderIds=${selectedOrder.id}&useLiveNet=1`, '_blank', 'noopener,noreferrer');
                }
            } else if (typeof window !== 'undefined' && (window as any).showToast) {
                (window as any).showToast('¡Pedido reclasificado con éxito a Reposición en Garantía ($0 COP)!', 'success');
            } else {
                alert('¡Pedido reclasificado con éxito a Reposición en Garantía ($0 COP)!');
            }
        } catch (err: any) {
            console.error('Error reclasificando a reposición:', err);
            alert(`Error al formalizar reposición: ${err.message || 'Error desconocido'}`);
        } finally {
            setIsSavingReplacement(false);
        }
    };

useEffect(() => {
        async function resolveContract() {
            if (!selectedOrder) {
                setContractPrices({});
                setAgreementPricesMap({});
                setAgreementProductIds(new Set());
                setAllowOffAgreement(true);
                setActivePricingModel(null);
                setIsB2CDefault(false);
                setIsContractExpired(false);
                setClientExceptions([]);
                setEditShippingAddress('');
                setEditLatitude(null);
                setEditLongitude(null);
                setGeocodedMessage(null);
                setShowAddressInput(false);
                setEditPurchaseOrder('');
                setEditSolped('');
                return;
            }

            setEditShippingAddress(selectedOrder.shipping_address || selectedOrder.profiles?.address || '');
            setEditLatitude(selectedOrder.latitude ?? selectedOrder.profiles?.latitude ?? null);
            setEditLongitude(selectedOrder.longitude ?? selectedOrder.profiles?.longitude ?? null);
            setGeocodedMessage(null);
            setShowAddressInput(false);

            const proc = getOrderProcurementReferences(selectedOrder);
            setEditPurchaseOrder(proc.purchaseOrderNumber || '');
            setEditSolped(proc.solpedNumber || '');

            const profileObj = selectedOrder.profiles;
            // Jerarquía Canónica (Escenario 452): Enviar siempre ID de sucursal primero para evaluar Nivel 1 (Sucursal > Matriz > Lista General)
            const effectiveClientId = profileObj?.id || profileObj?.parent_id;

            // 0. Fetch B2B Commercial Agreement Prices for this client (Canonical Resolver)
            let agreeMap: Record<string, number> = {};
            let apiResolvedPrices: Record<string, number> = {};
            const agreementProdIds = new Set<string>();
            let canOffAgreement = true;
            if (effectiveClientId) {
                try {
                    const checkDate = selectedOrder.delivery_date ? String(selectedOrder.delivery_date).split('T')[0] : '';
                    const orderDateParam = selectedOrder.created_at ? String(selectedOrder.created_at).split('T')[0] : '';
                    const res = await fetch(`/api/orders/resolve-agreement-pricing?client_id=${effectiveClientId}&order_date=${orderDateParam}&delivery_date=${checkDate}&client_type=B2B`);
                    if (res.ok) {
                        const json = await res.json();
                        if (Array.isArray(json.agreementProductIds)) {
                            json.agreementProductIds.forEach((id: string) => agreementProdIds.add(id));
                        }
                        if (json.contractPrices) {
                            apiResolvedPrices = json.contractPrices;
                            // Solo poblar agreementPricesMap con productos realmente pactados en el acuerdo (no con relleno de Lista General)
                            if (json.activeAgreement && agreementProdIds.size > 0) {
                                Object.entries(json.contractPrices).forEach(([pid, price]) => {
                                    if (agreementProdIds.has(pid)) {
                                        agreeMap[pid] = Number(price);
                                    }
                                });
                            }
                        }
                        if (json.allowOffAgreementPurchases !== undefined && json.allowOffAgreementPurchases !== null) {
                            canOffAgreement = Boolean(json.allowOffAgreementPurchases);
                        }
                    }
                } catch (e) {
                    console.warn('API agreement fetch error in admin order edit:', e);
                }
            }
            setAgreementPricesMap(agreeMap);
            setAgreementProductIds(agreementProdIds);
            setAllowOffAgreement(canOffAgreement);
            if (Object.keys(apiResolvedPrices).length > 0) {
                setContractPrices(apiResolvedPrices);
            }

            // 0.1 Determine allow_off_agreement_purchases restriction (fallback override)
            if (profileObj) {
                if (profileObj.allow_off_agreement_purchases !== undefined && profileObj.allow_off_agreement_purchases !== null) {
                    canOffAgreement = Boolean(profileObj.allow_off_agreement_purchases);
                }
                if (profileObj.parent_id && !profileObj.override_parent_off_agreement) {
                    try {
                        const { data: parentP } = await supabase
                            .from('profiles')
                            .select('allow_off_agreement_purchases')
                            .eq('id', profileObj.parent_id)
                            .single();
                        if (parentP && parentP.allow_off_agreement_purchases !== undefined && parentP.allow_off_agreement_purchases !== null) {
                            canOffAgreement = Boolean(parentP.allow_off_agreement_purchases);
                        }
                    } catch (e) {
                        console.error('Error fetching parent profile off agreement setting:', e);
                    }
                }
            }
            setAllowOffAgreement(canOffAgreement);

            let modelId = profileObj?.pricing_model_id || null;

            if (!modelId && profileObj?.parent_id) {
                try {
                    const { data: parentProfile } = await supabase
                        .from('profiles')
                        .select('pricing_model_id')
                        .eq('id', profileObj.parent_id)
                        .single();
                    if (parentProfile?.pricing_model_id) {
                        modelId = parentProfile.pricing_model_id;
                    }
                } catch (e) {
                    console.error('Error fetching parent profile pricing model:', e);
                }
            }
            const deliveryDate = editDeliveryDate || selectedOrder.delivery_date;

            // Load Client exceptions for B2B client
            if (profileObj?.id) {
                const { data: excs } = await supabase
                    .from('product_nicknames')
                    .select('*')
                    .eq('customer_id', profileObj.id);
                if (excs) setClientExceptions(excs);
            } else {
                setClientExceptions([]);
            }

            let resolvedModel: any = null;
            let expired = false;
            let b2cFallback = false;

            // 1. Fetch current pricing model if defined
            if (modelId) {
                const { data: pm } = await supabase
                    .from('pricing_models')
                    .select('*')
                    .eq('id', modelId)
                    .single();
                
                if (pm) {
                    resolvedModel = pm;
                    // Validate expiration against deliveryDate
                    if (deliveryDate) {
                        const delivery = deliveryDate.split('T')[0];
                        const start = pm.start_date?.split('T')[0];
                        const end = pm.end_date?.split('T')[0];
                        if (start && start > delivery) {
                            expired = true;
                        }
                        if (end && end < delivery) {
                            expired = true;
                        }
                    }
                }
            }

            // 2. Fallback to Clientes B2C if no model or if expired
            if (!resolvedModel || expired) {
                b2cFallback = true;
                const { data: b2cModel } = await supabase
                    .from('pricing_models')
                    .select('*')
                    .eq('name', 'Clientes B2C')
                    .single();
                
                if (b2cModel) {
                    resolvedModel = b2cModel;
                }
            }

            setActivePricingModel(resolvedModel);
            setIsB2CDefault(b2cFallback);
            setIsContractExpired(expired);

            // 3. Load prices for the resolved model with fallback B2C prices
            if (resolvedModel) {
                const map: Record<string, number> = {};
                const customIds = new Set<string>();

                // Fetch B2C prices first if active model is not Clientes B2C
                if (resolvedModel.name !== 'Clientes B2C') {
                    const { data: b2cModel } = await supabase
                        .from('pricing_models')
                        .select('id')
                        .eq('name', 'Clientes B2C')
                        .single();
                    
                    if (b2cModel) {
                        const { data: b2cPrices } = await supabase
                            .from('pricing_model_prices')
                            .select('product_id, price')
                            .eq('model_id', b2cModel.id);
                        
                        b2cPrices?.forEach((p: any) => {
                            map[p.product_id] = p.price;
                        });
                    }
                }

                // Fetch active model prices
                const { data: activePrices } = await supabase
                    .from('pricing_model_prices')
                    .select('product_id, price')
                    .eq('model_id', resolvedModel.id);
                
                activePrices?.forEach((p: any) => {
                    map[p.product_id] = p.price;
                    if (resolvedModel.name !== 'Clientes B2C') {
                        customIds.add(p.product_id);
                    }
                });

                setContractPrices({ ...map, ...apiResolvedPrices });
                setCustomPriceIds(customIds);
            } else {
                setContractPrices(apiResolvedPrices);
                setCustomPriceIds(new Set());
            }
        }

        resolveContract();
    }, [selectedOrder, editDeliveryDate]);

    useEffect(() => {
        let active = true;

        const fetchOrders = async (showSpinner = true) => {
            if (showSpinner) setLoading(true);
            try {
                let query = supabase
                    .from('orders')
                    .select('*, billing_invoices!orders_invoice_id_fkey(invoice_number, status), profiles:profiles(id, created_at, role, contact_phone, latitude, longitude, company_name, contact_name, nit, email, address, pricing_model_id, parent_id, payment_days, logistics_data, delivery_restrictions, document_type, remission_with_prices, print_invoice), order_items(id, product_id, quantity, unit, unit_price, nickname, products(id, name, sku, weight_kg, unit_of_measure, accounting_id, category, purchase_sublist, inventory_group, requires_label))')
                    .not('status', 'in', '(cancelled,billing_only,pending_payment)');



                if (selectedDate === 'history15') {
                    const bogotaEnd = getColombiaTime();
                    const endStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(bogotaEnd);
                    const bogotaStart = getColombiaTime();
                    bogotaStart.setDate(bogotaStart.getDate() - 15);
                    const startStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(bogotaStart);
                    query = query.gte('delivery_date', startStr).lte('delivery_date', endStr).limit(100);
                } else if (selectedDate && selectedDate !== 'all') {
                    query = query.eq('delivery_date', selectedDate);
                } else {
                    query = query.limit(50);
                }

                query = query.order('created_at', { ascending: false });


                const { data, error } = await query;

                if (error) {
                    console.error('Error fetching orders:', error);
                    return;
                }

                if (active) {
                    const profileIds = Array.from(new Set((data || []).map((o: any) => o.profile_id || o.profiles?.id).filter(Boolean)));
                    const sixtyDaysAgo = addBogotaDays(getBogotaDateString(), -60);

                    const [histOrdersRes, histPqrsRes] = await Promise.all([
                        profileIds.length > 0
                            ? supabase.from('orders').select('id, profile_id, status, delivery_date, created_at, total, subtotal').in('profile_id', profileIds).gte('delivery_date', sixtyDaysAgo)
                            : Promise.resolve({ data: [] }),
                        profileIds.length > 0
                            ? supabase.from('customer_service_pqrs').select('id, client_id, order_id, subject, created_at, status, primary_photo_url').in('client_id', profileIds).gte('created_at', sixtyDaysAgo)
                            : Promise.resolve({ data: [] })
                    ]);

                    const profilesByProfileId: Record<string, any> = {};
                    (data || []).forEach((o: any) => {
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

                    const processedData = (data || []).map(order => {
                        let name = 'Cliente Desconocido';
                        let phone = 'Sin Teléfono';

                        const isB2B = order.type?.startsWith('b2b') || order.profiles?.role === 'b2b_client';

                        if (order.profiles) {
                            // Unified Profile Logic
                            if (order.profiles.role === 'b2b_client') {
                                name = order.profiles.company_name || 'Sin Razón Social';
                            } else {
                                // Assume B2C or mixed
                                name = order.profiles.contact_name || order.profiles.company_name || 'Cliente Registrado';
                            }
                            phone = order.profiles.contact_phone || 'Sin Teléfono';
                        } else {
                            // FALLBACK: Use data directly from order table if profile is missing
                            // This happens with new B2C Wompi leads/orders
                            name = order.customer_name || 'Cliente Desconocido';
                            phone = order.customer_phone || 'Sin Teléfono';

                            if (name === 'Cliente Desconocido' && order.special_notes) {
                                const buyerMatch = order.special_notes.match(/\[COMPRADOR\s*\/\s*FACTURACIÓN:\s*(.*?)\s*\|/i);
                                const clientMatch = order.special_notes.match(/\[CLIENTE:\s*(.*?)\s*\|/i);
                                const recipientMatch = order.special_notes.match(/\[DESTINATARIO\s*\/\s*RECIBE\s*EN\s*PUERTA:\s*(.*?)\s*\|/i);

                                if (buyerMatch) {
                                    name = buyerMatch[1].trim();
                                } else if (clientMatch) {
                                    name = clientMatch[1].trim();
                                } else if (recipientMatch) {
                                    name = recipientMatch[1].trim();
                                }

                                const phoneMatch = order.special_notes.match(/Tel:\s*(.*?)\s*\|/i);
                                if (phoneMatch) phone = phoneMatch[1].trim();
                            }

                            if (order.admin_notes && order.admin_notes.includes('CLIENTE HOGAR')) {
                                const nameMatch = order.admin_notes.match(/Nombre: (.*?) \|/i);
                                const phoneMatch = order.admin_notes.match(/Tel: (.*?) \|/i);
                                if (nameMatch) name = nameMatch[1];
                                if (phoneMatch) phone = phoneMatch[1];
                            }
                        }

                        let nit = order.profiles?.nit || null;
                        if (!order.profiles && order.special_notes) {
                            const nitMatch = order.special_notes.match(/ID:\s*(.*?)(?:\]|\s*\|)/i);
                            if (nitMatch) nit = nitMatch[1].trim();
                        }

                        // Payment Method Logic
                        let paymentMethod = order.admin_notes && order.admin_notes.includes('[PAGO:') ? 
                                           order.admin_notes.match(/\[PAGO: (.*?)\]/)?.[1] : null;
                        
                        // Auto-detect Wompi if transaction ID exists but tags are missing
                        if (!paymentMethod && (order.wompi_transaction_id || order.type === 'b2c_wompi')) {
                            paymentMethod = 'Tarjeta / Wompi';
                        }

                        // Calculate total weight from order items
                        const items = order.order_items || [];
                        const calculatedWeight = items.reduce((sum: number, item: any) => {
                            return sum + computeLineWeightKg({
                                quantity: item.quantity,
                                billingUnit: item.unit,
                                productUnitOfMeasure: item.products?.unit_of_measure,
                                productWeightKg: item.products?.weight_kg
                            });
                        }, 0);

                        const totalWeight = calculatedWeight > 0 ? calculatedWeight : (order.total_weight_kg || 0);

                        // Align origin_source for B2B vs B2C
                        let originSource = order.origin_source;
                        if (isB2B && (originSource === 'web_b2c' || !originSource)) {
                            originSource = 'web_b2b';
                        }

                        // Resolve real physical shipping address
                        let addressToUse = order.shipping_address;
                        const isPlaceholderAddr = !addressToUse || 
                            addressToUse.toLowerCase().includes('registrada') || 
                            addressToUse.toLowerCase().includes('direccion registrada') || 
                            addressToUse.trim() === '';

                        if (isPlaceholderAddr) {
                            if (order.profiles?.address && order.profiles.address.trim() !== '') {
                                addressToUse = order.profiles.address;
                            } else if (order.profiles?.shipping_address && order.profiles.shipping_address.trim() !== '') {
                                addressToUse = order.profiles.shipping_address;
                            } else if (order.profiles?.company_name) {
                                addressToUse = `${order.profiles.company_name} - Sede Principal`;
                            } else {
                                addressToUse = 'Dirección Registrada';
                            }
                        }

                        const pid = order.profile_id || order.profiles?.id;

                        return {
                            ...order,
                            customer_name: name,
                            customer_phone: phone,
                            customer_nit: nit,
                            shipping_address: addressToUse,
                            paymentMethod: paymentMethod,
                            total_weight_kg: totalWeight,
                            item_count: items.length,
                            origin_source: originSource,
                            special_attention: pid ? specialAttentionMap[pid] : undefined,
                            isComplete: true
                        };
                    });
                    setOrders(processedData);
                    if (showSpinner) {
                        setSelectedOrders(new Set());
                    }
                }
            } catch (err) {
                console.error('Exception:', err);
            } finally {
                if (active && showSpinner) {
                    setLoading(false);
                }
            }
        };

        // 1. Initial Load
        fetchOrders(true);

        // 2. Supabase Realtime Subscription for instant live updates
        const ordersChannel = supabase
            .channel(`orders-live-${selectedDate || 'all'}`)
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'orders' },
                (payload) => {
                    console.log('[Realtime] Cambio detectado en pedidos:', payload.eventType);
                    fetchOrders(false);
                    fetchDateCounts();
                }
            )
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'order_items' },
                (payload) => {
                    console.log('[Realtime] Cambio detectado en ítems:', payload.eventType);
                    fetchOrders(false);
                    fetchDateCounts();
                }
            )
            .subscribe();

        // 3. Polling Interval (25s) as robust fallback for background tabs or network drops
        const pollInterval = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            fetchOrders(false);
            fetchDateCounts();
            refreshInventoryClosingAndGate(() => !active);
            // SPEC.md Escenario 430: Drenar la cola de correos salientes cuyo buffer de 2 min haya vencido
            fetch('/api/mail/process', { method: 'POST' }).catch(() => {});
        }, 25000);

        return () => {
            active = false;
            clearInterval(pollInterval);
            supabase.removeChannel(ordersChannel);
        };
    }, [selectedDate, refreshTrigger, fetchDateCounts, refreshInventoryClosingAndGate]);

    // Consulta aislada para filtro Estado = Cancelado (Escenario 672 — sin contaminar KPIs ni Realtime)
    useEffect(() => {
        if (filterStatus !== 'cancelled') {
            setCancelledOrders([]);
            setLoadingCancelled(false);
            return;
        }
        let active = true;
        setLoadingCancelled(true);
        (async () => {
            try {
                let query = supabase
                    .from('orders')
                    .select('*, billing_invoices!orders_invoice_id_fkey(invoice_number, status), profiles:profiles(id, created_at, role, contact_phone, latitude, longitude, company_name, contact_name, nit, email, address, pricing_model_id, parent_id, payment_days, logistics_data, delivery_restrictions, document_type, remission_with_prices, print_invoice), order_items(id, product_id, quantity, unit, unit_price, nickname, products(id, name, sku, weight_kg, unit_of_measure, accounting_id, category, purchase_sublist, inventory_group, requires_label))')
                    .eq('status', 'cancelled');

                if (selectedDate === 'history15') {
                    const endStr = getBogotaDateString();
                    const startStr = addBogotaDays(endStr, -15);
                    query = query.gte('delivery_date', startStr).lte('delivery_date', endStr).limit(100);
                } else if (selectedDate && selectedDate !== 'all') {
                    query = query.eq('delivery_date', selectedDate);
                } else {
                    query = query.limit(50);
                }

                const { data, error } = await query.order('created_at', { ascending: false });
                if (error) {
                    console.error('Error fetching cancelled orders:', error);
                    return;
                }
                if (!active) return;

                const normalized = (data || []).map((order: any) => {
                    const isB2B = order.type?.startsWith('b2b') || order.profiles?.role === 'b2b_client';
                    const customerName = order.profiles
                        ? (isB2B
                            ? (order.profiles.company_name || order.profiles.contact_name || order.customer_name || 'Cliente B2B')
                            : (order.profiles.contact_name || order.profiles.company_name || order.customer_name || 'Cliente B2C'))
                        : (order.customer_name || 'Cliente Desconocido');
                    const items = order.order_items || [];
                    const totalWeight = items.reduce((sum: number, item: any) => {
                        return sum + computeLineWeightKg({
                            quantity: item.quantity,
                            billingUnit: item.unit,
                            productUnitOfMeasure: item.products?.unit_of_measure,
                            productWeightKg: item.products?.weight_kg
                        });
                    }, 0) || order.total_weight_kg || 0;
                    const phone = order.profiles?.contact_phone || order.customer_phone || 'Sin Teléfono';
                    const nit = order.profiles?.nit || null;
                    const originSource = (isB2B && (order.origin_source === 'web_b2c' || !order.origin_source))
                        ? 'web_b2b'
                        : order.origin_source;
                    const addressToUse = order.shipping_address || order.profiles?.address || 'Dirección Registrada';

                    return {
                        ...order,
                        customer_name: customerName,
                        customer_phone: phone,
                        customer_nit: nit,
                        shipping_address: addressToUse,
                        total_weight_kg: totalWeight,
                        item_count: items.length,
                        origin_source: originSource,
                        isComplete: true,
                    };
                });
                setCancelledOrders(normalized);
            } catch (err) {
                console.error('Exception fetching cancelled orders:', err);
            } finally {
                if (active) setLoadingCancelled(false);
            }
        })();
        return () => {
            active = false;
        };
    }, [filterStatus, selectedDate, cancelledRefreshTick]);

    // Buscador Global en Vivo (todas las fechas y todos los estados) aislado de `orders` y KPIs (Escenario 473)
    useEffect(() => {
        const raw = searchTerm.trim();
        if (raw.length < 2 || raw.startsWith('@')) {
            setGlobalSearchOrders(null);
            setIsGlobalSearching(false);
            return;
        }

        let cancelled = false;
        const timer = setTimeout(async () => {
            setIsGlobalSearching(true);
            try {
                const token = raw.split(',')[0].trim();
                const safeToken = token.replace(/[,%()"\\]/g, '').trim();
                if (safeToken.length < 2) {
                    if (!cancelled) {
                        setGlobalSearchOrders(null);
                        setIsGlobalSearching(false);
                    }
                    return;
                }

                const { data: matchedProfiles } = await supabase
                    .from('profiles')
                    .select('id')
                    .or(`company_name.ilike.%${safeToken}%,contact_name.ilike.%${safeToken}%,nit.ilike.%${safeToken}%`)
                    .limit(30);

                const profileIds = (matchedProfiles || []).map((p: any) => p.id).filter(Boolean);
                const numericDigits = safeToken.replace(/^#/, '');
                const orParts = [
                    `purchase_order_number.ilike.%${safeToken}%`,
                    `admin_notes.ilike.%${safeToken}%`,
                    `shipping_address.ilike.%${safeToken}%`,
                    `special_notes.ilike.%${safeToken}%`
                ];
                if (/^\d+$/.test(numericDigits)) {
                    orParts.push(`sequence_id.eq.${parseInt(numericDigits, 10)}`);
                }
                if (profileIds.length > 0) {
                    orParts.push(`profile_id.in.(${profileIds.join(',')})`);
                }

                const { data: globalRows, error } = await supabase
                    .from('orders')
                    .select('*, billing_invoices!orders_invoice_id_fkey(invoice_number, status), profiles:profiles(id, created_at, role, contact_phone, latitude, longitude, company_name, contact_name, nit, email, address, pricing_model_id, parent_id, payment_days, logistics_data, delivery_restrictions, document_type, remission_with_prices, print_invoice), order_items(id, product_id, quantity, unit, unit_price, nickname, products(id, name, sku, weight_kg, unit_of_measure, accounting_id, category, purchase_sublist, inventory_group, requires_label))')
                    .or(orParts.join(','))
                    .order('created_at', { ascending: false })
                    .limit(60);

                if (error) {
                    console.error('Error en búsqueda global de pedidos:', error.message || JSON.stringify(error));
                    return;
                }

                if (!cancelled) {
                    const normalized = (globalRows || []).map((order: any) => {
                        const isB2B = order.type?.startsWith('b2b') || order.profiles?.role === 'b2b_client';
                        const customerName = order.profiles
                            ? (isB2B
                                ? (order.profiles.company_name || order.profiles.contact_name || order.customer_name || 'Cliente B2B')
                                : (order.profiles.contact_name || order.profiles.company_name || order.customer_name || 'Cliente B2C'))
                            : (order.customer_name || 'Cliente');
                        const totalWeight = (order.order_items || []).reduce((sum: number, item: any) => {
                            return sum + computeLineWeightKg({
                                quantity: item.quantity,
                                billingUnit: item.unit,
                                productUnitOfMeasure: item.products?.unit_of_measure,
                                productWeightKg: item.products?.weight_kg
                            });
                        }, 0) || order.total_weight_kg || 0;
                        const hasGPS = Boolean((order.latitude && order.longitude) || (order.profiles?.latitude && order.profiles?.longitude));
                        return {
                            ...order,
                            customer: customerName,
                            customer_name: customerName,
                            customer_nit: order.profiles?.nit || order.customer_nit || '',
                            customer_phone: order.profiles?.contact_phone || order.customer_phone || '',
                            totalKg: totalWeight,
                            isComplete: Boolean((order.shipping_address || order.profiles?.address) && hasGPS),
                            shipping_address: order.shipping_address || order.profiles?.address || 'Sin dirección',
                            isGlobalMatch: true
                        };
                    });
                    setGlobalSearchOrders(normalized);
                }
            } catch (err) {
                console.error('Global search exception:', err);
            } finally {
                if (!cancelled) setIsGlobalSearching(false);
            }
        }, 350);

        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [searchTerm]);



    // Detección de Colisiones de Pedidos Duplicados (Mismo cliente, fecha de entrega y sede)
    const duplicatesMap = useMemo(() => {
        return detectDuplicateOrders(orders);
    }, [orders]);

    const duplicateOrdersCount = useMemo(() => {
        let count = 0;
        duplicatesMap.forEach(d => {
            if (d.isDuplicate) count++;
        });
        return count;
    }, [duplicatesMap]);

    const filteredOrders = useMemo(() => {
        const baseList = filterStatus === 'cancelled' ? cancelledOrders : orders;
        const sourceOrders = globalSearchOrders !== null
            ? (() => {
                const merged = new Map<string, any>();
                baseList.forEach(o => merged.set(o.id, o));
                globalSearchOrders.forEach(o => {
                    if (!merged.has(o.id)) merged.set(o.id, o);
                });
                return Array.from(merged.values());
            })()
            : baseList;
        const filtered = sourceOrders.filter(order => {
            const hasGPS = (order.latitude && order.longitude) || (order.profiles?.latitude && order.profiles?.longitude);
            const isB2B = order.type?.startsWith('b2b') || order.profiles?.role === 'b2b_client';
            const friendlyId = getFriendlyOrderId(order).toLowerCase();
            const notes = `${order.admin_notes || ''} ${order.special_notes || ''}`.toLowerCase();
            const paymentMethodStr = (order.paymentMethod || '').toLowerCase();

            // 1. Channel Filter
            const activeChannel = filterChannel || selectedChannel;
            if (activeChannel) {
                if (activeChannel === 'web_b2c' && !(order.origin_source === 'web_b2c' || notes.includes('[origin: web_b2c]') || order.type === 'b2c_wompi')) return false;
                if (activeChannel === 'web_b2b' && !(order.origin_source === 'web_b2b' || notes.includes('[origin: web_b2b]'))) return false;
                if (activeChannel === 'email' && !(order.origin_source === 'email' || notes.includes('[origin: email]'))) return false;
                if (activeChannel === 'whatsapp' && !(order.origin_source === 'whatsapp' || notes.includes('[origin: whatsapp]'))) return false;
                if (activeChannel === 'phone' && !(order.origin_source === 'phone' || notes.includes('[origin: phone]'))) return false;
                if (activeChannel === 'file_upload' && !(order.origin_source === 'file_upload')) return false;
            }

            // 2. Status Filter
            if (filterStatus) {
                if (filterStatus === 'cobrar_puerta') {
                    const isDoor = paymentMethodStr.includes('puerta') || paymentMethodStr.includes('contraentrega') || notes.includes('cobrar') || notes.includes('puerta');
                    if (!isDoor) return false;
                } else {
                    if (order.status !== filterStatus) return false;
                }
            }

            // 3. GPS Filter
            if (filterGps) {
                if (filterGps === 'ok' && !hasGPS) return false;
                if (filterGps === 'missing' && hasGPS) return false;
            }

            // 4. Client Type Filter
            if (filterClientType) {
                if (filterClientType === 'b2b' && !isB2B) return false;
                if (filterClientType === 'b2c' && isB2B) return false;
            }

            // 5. Super-Buscador Multi-Criterio FruFresco (ID, Cliente, NIT, Teléfono, Dirección, Ítems/Productos, Notas, Comandos @)
            if (searchTerm) {
                // Soporte universal de comas como disyunción OR: "colsubsidio, corral"
                const orClauses = searchTerm.split(',').map(s => s.trim()).filter(Boolean);

                const matchesAnyClause = orClauses.some(clause => {
                    const cleanClause = normalizeSearchText(clause);
                    if (!cleanClause) return true;

                    // A. Comandos @ de Alta Precisión
                    if (cleanClause.startsWith('@')) {
                        const command = cleanClause.substring(1).replace(/[\s-]+/g, '_');
                        if (['sin_coordenadas', 'sin_coordinadas', 'sin_gps', 'nogps'].includes(command)) return !hasGPS;
                        if (['con_coordenadas', 'con_coordinadas', 'con_gps', 'gps'].includes(command)) return hasGPS;
                        if (['b2b', 'empresas', 'horeca', 'institucional'].includes(command)) return isB2B;
                        if (['b2c', 'hogar', 'hogares', 'personas'].includes(command)) return !isB2B;
                        if (['pendiente', 'pending', 'por_procesar', 'recibido'].includes(command)) return ['pending_approval', 'pending'].includes(order.status);
                        if (['para_compra', 'compra', 'compras'].includes(command)) return order.status === 'para_compra';
                        if (['aprobado', 'approved'].includes(command)) return order.status === 'approved';
                        if (['enviado', 'shipped', 'en_ruta', 'ruta'].includes(command)) return order.status === 'shipped';
                        if (['entregado', 'delivered', 'completado'].includes(command)) return ['delivered', 'completed'].includes(order.status);
                        if (['puerta', 'cobrar_puerta', 'efectivo', 'contraentrega'].includes(command)) {
                            return paymentMethodStr.includes('puerta') || paymentMethodStr.includes('contraentrega') || paymentMethodStr.includes('efectivo') || notes.includes('cobrar') || notes.includes('puerta');
                        }
                        if (['whatsapp'].includes(command)) return order.origin_source === 'whatsapp' || notes.includes('[origin: whatsapp]');
                        if (['email', 'correo'].includes(command)) return order.origin_source === 'email' || notes.includes('[origin: email]');
                        if (['web', 'app'].includes(command)) return order.origin_source?.startsWith('web') || notes.includes('[origin: web');
                        if (['alerta', 'incompleto', 'sin_completar'].includes(command)) return !order.isComplete;
                        if (['alertas_reales', 'alertas', 'riesgo'].includes(command)) {
                            const isZeroAlert = order.status !== 'cancelled' && !order.logistics_data?.is_replacement && !order.logistics_data?.off_agreement_priced && (order.total || 0) <= 0;
                            return duplicatesMap.has(order.id) || !order.isComplete || isZeroAlert;
                        }
                        if (['duplicado', 'duplicados', 'repetido', 'repetidos', 'doble', 'duplicada'].includes(command)) {
                            return duplicatesMap.has(order.id);
                        }
                        if (['especial', 'cuidado', 'cuidado_especial'].includes(command)) return Boolean(order.special_attention?.isActive);
                        if (['pqr', 'reclamo'].includes(command)) return order.special_attention?.code === 'recurring_pqr';
                        if (['nuevo', 'cliente_nuevo'].includes(command)) return order.special_attention?.code === 'new_client';
                        if (['seguimiento', 'consumo', 'bajo_consumo'].includes(command)) return order.special_attention?.code === 'low_consumption';
                    }

                    // B. Soporte de Prefijo #ID (#1373, #15)
                    if (clause.startsWith('#')) {
                        const targetId = clause.slice(1).trim().toLowerCase();
                        const orderSeqId = (order.sequence_id || '').toString().toLowerCase();
                        const orderFriendId = friendlyId.toLowerCase();
                        const orderRawId = (order.id || '').toString().toLowerCase();
                        return (
                            orderSeqId === targetId ||
                            orderFriendId === targetId ||
                            orderFriendId.endsWith(targetId) ||
                            orderFriendId.includes(targetId) ||
                            orderRawId === targetId
                        );
                    }

                    // C. Extracción de productos/SKUs dentro de los ítems del pedido
                    const productText = (order.order_items || [])
                        .map((item: any) => `${item.nickname || ''} ${item.products?.name || ''} ${item.products?.sku || ''} ${item.products?.accounting_id || ''}`)
                        .join(' ');

                    // D. Super-Corpus de Texto Consolidado con normalización fonética NFD (seseo / Z <-> S)
                    const searchableText = normalizeSearchText([
                        friendlyId,
                        friendlyId.replace(/[\s_-]/g, ''),
                        (order.sequence_id || '').toString(),
                        order.id,
                        order.customer_name,
                        order.customer_nit,
                        order.customer_phone,
                        order.shipping_address,
                        order.status,
                        getStatusLabel(order.status),
                        order.profiles?.company_name,
                        order.profiles?.contact_name,
                        order.profiles?.nit,
                        order.profiles?.email,
                        order.profiles?.contact_phone,
                        order.profiles?.address,
                        order.paymentMethod,
                        order.admin_notes,
                        order.special_notes,
                        order.special_attention?.isActive ? `especial ${order.special_attention.badgeShort} ${order.special_attention.printCode} ${order.special_attention.title}` : '',
                        duplicatesMap.has(order.id) ? 'duplicado repetido colision alerta_duplicado' : '',
                        productText
                    ].filter(Boolean).join(' '));

                    // E. Búsqueda Multi-Token AND: Todas las palabras de la cláusula deben coincidir
                    const tokens = cleanClause.split(/[\s]+/).filter(Boolean);
                    return tokens.every(token => searchableText.includes(token));
                });

                if (!matchesAnyClause) return false;
            }


            return true;
        });

        // 1. Si el usuario activó ordenamiento tri-estado por columna:
        if (sortField) {
            return filtered.sort((a, b) => {
                let comp = 0;
                switch (sortField) {
                    case 'id': {
                        const idA = Number(a.sequence_id) || Number(a.order_number) || new Date(a.created_at || 0).getTime();
                        const idB = Number(b.sequence_id) || Number(b.order_number) || new Date(b.created_at || 0).getTime();
                        comp = idA - idB;
                        break;
                    }
                    case 'customer': {
                        const nameA = a.customer_name || '';
                        const nameB = b.customer_name || '';
                        comp = nameA.localeCompare(nameB, 'es', { sensitivity: 'base', numeric: true });
                        break;
                    }
                    case 'address': {
                        const addrA = a.shipping_address || '';
                        const addrB = b.shipping_address || '';
                        comp = addrA.localeCompare(addrB, 'es', { sensitivity: 'base', numeric: true });
                        break;
                    }
                    case 'items': {
                        const wA = Number(a.total_weight_kg) || 0;
                        const wB = Number(b.total_weight_kg) || 0;
                        comp = wA !== wB ? wA - wB : (Number(a.item_count) || 0) - (Number(b.item_count) || 0);
                        break;
                    }
                    case 'total': {
                        const tA = parseFloat(a.total || a.total_amount) || 0;
                        const tB = parseFloat(b.total || b.total_amount) || 0;
                        comp = tA - tB;
                        break;
                    }
                    default:
                        comp = 0;
                }
                return sortOrder === 'asc' ? comp : -comp;
            });
        }

        // 2. Ordenamiento Natural Inteligente: Pedidos Express Same-Day Prioritarios y Novedades DE PRIMERO
        return filtered.sort((a, b) => {
            const aSameDayActive = (a.is_same_day || a.logistics_data?.is_same_day || a.admin_notes?.includes('SAME-DAY')) && !['delivered', 'cancelled'].includes(a.status);
            const bSameDayActive = (b.is_same_day || b.logistics_data?.is_same_day || b.admin_notes?.includes('SAME-DAY')) && !['delivered', 'cancelled'].includes(b.status);
            const aDup = duplicatesMap.has(a.id);
            const bDup = duplicatesMap.has(b.id);
            const aIncomplete = !a.isComplete;
            const bIncomplete = !b.isComplete;

            const aScore = (aSameDayActive ? 30 : 0) + (aDup ? 20 : 0) + (aIncomplete ? 10 : 0);
            const bScore = (bSameDayActive ? 30 : 0) + (bDup ? 20 : 0) + (bIncomplete ? 10 : 0);

            if (aScore !== bScore) {
                return bScore - aScore; // Mayor prioridad con novedad primero
            }

            // Si ambos tienen duplicado, agrupar las parejas juntas
            if (aDup && bDup) {
                const aGroup = duplicatesMap.get(a.id)?.groupKey || '';
                const bGroup = duplicatesMap.get(b.id)?.groupKey || '';
                if (aGroup !== bGroup) {
                    return aGroup.localeCompare(bGroup);
                }
            }

            // Secundario: Más recientes primero
            const aTime = new Date(a.created_at || 0).getTime();
            const bTime = new Date(b.created_at || 0).getTime();
            return bTime - aTime;
        });
    }, [orders, globalSearchOrders, duplicatesMap, selectedChannel, searchTerm, filterStatus, filterGps, filterChannel, filterClientType, sortField, sortOrder]);

    const filteredMetrics = useMemo(() => {
        const count = filteredOrders.length;
        const totalMoney = filteredOrders.reduce((acc, o) => acc + (parseFloat(o.total || o.total_amount) || 0), 0);
        return { count, totalMoney };
    }, [filteredOrders]);

    const toggleSelectAll = () => {
        // Seleccionar el 100% de los pedidos pendientes por procesar de la vista activa (incluyendo extemporáneos y excepciones B2B)
        const launchableOrders = filteredOrders.filter(o => o.isComplete && ['pending_approval', 'pending', 'recibido'].includes(o.status));
        if (launchableOrders.length === 0) return;
        if (selectedOrders.size === launchableOrders.length) {
            setSelectedOrders(new Set());
        } else {
            setSelectedOrders(new Set(launchableOrders.map(o => o.id)));
        }
    };

    const toggleSelectOrder = (id: string) => {
        const order = orders.find(o => o.id === id);
        // Prevent selecting orders already processed into logistics
        if (order && !['pending_approval', 'pending', 'recibido'].includes(order.status)) return;
        
        const newSet = new Set(selectedOrders);
        if (newSet.has(id)) {
            newSet.delete(id);
        } else {
            newSet.add(id);
        }
        setSelectedOrders(newSet);
    };



    const handleOrderClick = async (order: any) => {
        setSelectedOrder(order);
        setCancelledOrderItems(order?.logistics_data?.cancelled_items || []);
        setShowCancelledSection(false);
        setEditStatus(order.status);
        setEditDeliveryDate(order.delivery_date);
        const proc = getOrderProcurementReferences(order);
        setEditPurchaseOrder(proc.purchaseOrderNumber || '');
        setEditSolped(proc.solpedNumber || '');
        setEditMode(false);
        setLoadingItems(true);
        setOrderItems([]);
        setProductSearch('');
        setSearchResults([]);
        
        try {
            if (!order?.id) {
                alert('Error: ID de pedido no encontrado');
                return;
            }

            // --- REFINED FETCH LOGIC WITH FALLBACK ---
            let { data, error } = await supabase
                .from('order_items')
                .select(`
                    *,
                    products (
                        name, sku, accounting_id, unit_of_measure, weight_kg, image_url, iva_rate
                    )
                `)
                .eq('order_id', order.id);
            
            // FALLBACK: Si el Join falla (a veces por RLS o Schema Cache), pedimos los productos por separado
            if (error || !data || data.some(item => !item.products)) {
                console.warn('Falló el Join automático, intentando carga manual de productos...');
                
                const { data: rawItems, error: itemsErr } = await supabase
                    .from('order_items')
                    .select('*')
                    .eq('order_id', order.id);
                
                if (itemsErr) throw itemsErr;

                if (rawItems && rawItems.length > 0) {
                    const productIds = [...new Set(rawItems.map(i => i.product_id))];
                    const { data: rawProducts, error: prodErr } = await supabase
                        .from('products')
                        .select('id, name, sku, accounting_id, unit_of_measure, weight_kg, image_url, iva_rate, options_config')
                        .in('id', productIds);
                    
                    if (!prodErr && rawProducts) {
                        data = rawItems.map(item => ({
                            ...item,
                            products: rawProducts.find(p => p.id === item.product_id)
                        }));
                    } else {
                        data = rawItems; // Al menos mostramos las cantidades
                    }
                }
            }

            if (!data || data.length === 0) {
                console.warn('No se encontraron items para el pedido:', order.id);
            } else {
                console.log('Items cargados:', data.length);
            }

            setOrderItems(data || []);
        } catch (err: any) {
            console.error('Error fetching order items:', err);
            alert(`Error cargando productos: ${err.message || 'Error de conexión o permisos'}`);
        } finally {
            setLoadingItems(false);
        }
    };

    // Real-time calculations
    const currentTotal = orderItems.reduce((acc, item) => acc + Math.round((item.unit_price || 0) * item.quantity), 0);
    const currentTax = orderItems.reduce((acc, item) => {
        const price = Number(item.unit_price || 0);
        const qty = Number(item.quantity || 0);
        const itemTotal = price * qty;
        const rate = item.products?.iva_rate !== null && item.products?.iva_rate !== undefined ? Number(item.products.iva_rate) : 19;
        const ivaAmount = itemTotal * (rate / (100 + rate));
        return acc + ivaAmount;
    }, 0);
    const currentSubtotal = currentTotal - currentTax;
    const currentWeight = orderItems.reduce((acc, item) => {
        return acc + computeLineWeightKg({
            quantity: item.quantity,
            billingUnit: item.unit,
            productUnitOfMeasure: item.products?.unit_of_measure,
            productWeightKg: item.products?.weight_kg
        });
    }, 0);

    const handleSearchProducts = (term: string) => {
        setProductSearch(term);
    };

    const handleProductSearchKeyDown = (e: React.KeyboardEvent) => {
        if (searchResults.length === 0) return;
        
        let nextIndex = focusedProductIndex;
        if (e.key === 'ArrowDown') {
            e.preventDefault();
            nextIndex = focusedProductIndex < searchResults.length - 1 ? focusedProductIndex + 1 : focusedProductIndex;
            setFocusedProductIndex(nextIndex);
            setTimeout(() => {
                const el = document.getElementById(`search-item-${nextIndex}`);
                if (el) el.scrollIntoView({ block: 'nearest' });
            }, 10);
        } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            nextIndex = focusedProductIndex > 0 ? focusedProductIndex - 1 : focusedProductIndex;
            setFocusedProductIndex(nextIndex);
            setTimeout(() => {
                const el = document.getElementById(`search-item-${nextIndex}`);
                if (el) el.scrollIntoView({ block: 'nearest' });
            }, 10);
        } else if (e.key === 'Enter' || e.key === 'Tab') {
            if (focusedProductIndex >= 0 && focusedProductIndex < searchResults.length) {
                e.preventDefault();
                addProductToOrder(searchResults[focusedProductIndex]);
                setFocusedProductIndex(-1);
            }
        } else if (e.key === 'Escape') {
            setProductSearch('');
            setSearchResults([]);
            setFocusedProductIndex(-1);
        }
    };

    useEffect(() => {
        if (productSearch.length < 2) {
            setSearchResults([]);
            setSearching(false);
            return;
        }
        
        setSearching(true);
        const delayDebounceFn = setTimeout(async () => {
            console.log('Buscando productos en edición (debounced):', productSearch);
            try {
                const { data, error } = await supabase
                    .from('products')
                    .select('id, name, sku, accounting_id, unit_of_measure, weight_kg, options_config, image_url, iva_rate')
                    .eq('is_active', true)
                    .or(`name.ilike.%${productSearch}%,sku.ilike.%${productSearch}%`)
                    .limit(50);
                
                if (error) {
                    console.error('Error de Supabase:', error.message, error.details, error.hint, error.code);
                    throw error;
                }

                let finalProducts = data || [];

                // SI EL CLIENTE TIENE RESTRICCIÓN SOLO A CONVENIO (allowOffAgreement === false), FILTRAR ESTRICTAMENTE POR ACUERDO
                if (!allowOffAgreement && agreementProductIds.size > 0) {
                    finalProducts = finalProducts.filter(p => agreementProductIds.has(p.id));
                }
                
                console.log('Resultados encontrados en edición:', finalProducts.length);
                setSearchResults(finalProducts);
            } catch (err: any) {
                console.error('Excepción en búsqueda:', err);
                const msg = err.message || JSON.stringify(err);
                
                if (err.code === '42501' || msg.includes('permission denied')) {
                    alert('Error de Permisos (RLS): No tienes permiso para buscar en la tabla "products". Por favor, ejecuta el script SQL de permisos.');
                }
            } finally {
                setSearching(false);
            }
        }, 250);

        return () => clearTimeout(delayDebounceFn);
    }, [productSearch, allowOffAgreement, agreementPricesMap, agreementProductIds]);

    // Autofocus logic for sub-modal
    useEffect(() => {
        if (selectedProductForVariant) {
            const timer = setTimeout(() => {
                if (selectedProductForVariant.options_config && selectedProductForVariant.options_config.length > 0) {
                    const firstSelect = document.getElementById('modal-select-0');
                    if (firstSelect) firstSelect.focus();
                } else {
                    const qtyInput = document.getElementById('modal-qty-input');
                    if (qtyInput) {
                        (qtyInput as HTMLInputElement).focus();
                        (qtyInput as HTMLInputElement).select();
                    }
                }
            }, 80);
            return () => clearTimeout(timer);
        }
    }, [selectedProductForVariant]);

    // Close sub-modal on Escape keypress globally
    useEffect(() => {
        const handleGlobalKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                if (selectedProductForVariant) {
                    setSelectedProductForVariant(null);
                }
            }
        };
        window.addEventListener('keydown', handleGlobalKeyDown);
        return () => window.removeEventListener('keydown', handleGlobalKeyDown);
    }, [selectedProductForVariant]);

    const handleSelectKeyDown = (e: React.KeyboardEvent, index: number, totalOptions: number) => {
        if (e.key === 'Enter') {
            e.preventDefault();
            if (index < totalOptions - 1) {
                const nextSelect = document.getElementById(`modal-select-${index + 1}`);
                if (nextSelect) (nextSelect as HTMLElement).focus();
            } else {
                const qtyInput = document.getElementById('modal-qty-input');
                if (qtyInput) {
                    (qtyInput as HTMLElement).focus();
                    (qtyInput as HTMLInputElement).select();
                }
            }
        }
    };

    if (authLoading || !rolesLoaded) {
        return (
            <main style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: THEME.colors.background }}>
                <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '1rem' }}>
                    <Loader2 size={36} className="animate-spin" style={{ color: THEME.colors.primary }} />
                    <span style={{ color: THEME.colors.textSecondary, fontSize: '0.85rem', fontWeight: '600' }}>Cargando portal de pedidos...</span>
                </div>
            </main>
        );
    }

    if (!canView) {
        return (
            <main style={{ minHeight: '80vh', display: 'flex', alignItems: 'center', justifyContent: 'center', backgroundColor: THEME.colors.background }}>
                <div style={{
                    textAlign: 'center',
                    padding: '3rem',
                    backgroundColor: THEME.colors.surface,
                    borderRadius: THEME.radius.lg,
                    boxShadow: THEME.shadow.md,
                    maxWidth: '480px',
                    border: `1px solid ${THEME.colors.border}`,
                }}>
                    <div style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        width: '64px',
                        height: '64px',
                        borderRadius: '50%',
                        backgroundColor: 'rgba(239, 68, 68, 0.1)',
                        color: '#EF4444',
                        marginBottom: '1.5rem'
                    }}>
                        <ShieldAlert size={32} />
                    </div>
                    <h1 style={{ fontSize: '1.5rem', fontWeight: '700', color: THEME.colors.textMain, marginBottom: '0.75rem', fontFamily: THEME.typography.fontFamilyMain }}>
                        Acceso Restringido
                    </h1>
                    <p style={{ color: THEME.colors.textSecondary, fontSize: '0.9rem', lineHeight: '1.5', marginBottom: '1.5rem', fontFamily: THEME.typography.fontFamilySecondary }}>
                        No tienes permisos para visualizar el panel de pedidos. Si consideras que esto es un error, por favor contacta al administrador del sistema.
                    </p>
                    <Link href="/" style={{
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '0.75rem 1.5rem',
                        backgroundColor: THEME.colors.primary,
                        color: 'white',
                        fontWeight: '700',
                        fontSize: '0.875rem',
                        borderRadius: THEME.radius.md,
                        textDecoration: 'none',
                        transition: 'background-color 0.2s',
                    }}
                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = THEME.colors.primaryHover || '#16a34a'}
                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = THEME.colors.primary}
                    >
                        Volver al Inicio
                    </Link>
                </div>
            </main>
        );
    }

    const addProductToOrder = (product: any) => {
        if (scarcityLockedMap[product.id]) {
            alert(`"${product.name}" no se puede agregar al pedido: Insumo bloqueado por escasez en el mercado.`);
            return;
        }
        // 1. Check for product substitution exception
        const exc = clientExceptions.find(e => e.product_id === product.id);
        if (exc && exc.substitution_product_id) {
            const fetchAndSubstitute = async () => {
                const { data: subProduct } = await supabase
                    .from('products')
                    .select('id, name, sku, accounting_id, unit_of_measure, weight_kg, options_config, image_url, iva_rate')
                    .eq('id', exc.substitution_product_id)
                    .single();
                
                if (subProduct) {
                    const confirmSwap = window.confirm(`El cliente prefiere sustituir "${product.name}" por "${subProduct.name}". ¿Desea aplicar la sustitución?`);
                    if (confirmSwap) {
                        addProductToOrder(subProduct);
                        return;
                    }
                }
                proceedAddProduct(product, exc);
            };
            fetchAndSubstitute();
        } else {
            proceedAddProduct(product, exc);
        }
    };

    const openEditItemModal = async (item: any, idx: number) => {
        let product = item.products;
        if (!product?.options_config) {
            const { data: fullProd } = await supabase
                .from('products')
                .select('id, name, sku, accounting_id, unit_of_measure, weight_kg, options_config, image_url, iva_rate')
                .eq('id', item.product_id)
                .single();
            if (fullProd) {
                product = fullProd;
            }
        }

        setEditingItemIndex(idx);
        
        const opts = item.selected_options || {};
        setSelectedOptions({ ...opts });

        const dualMeta = getCoherentDualUnitMeta(item.quantity, item.unit, opts);
        const displayQty = dualMeta.hasMeta
            ? (dualMeta.coherent ? opts._original_qty : dualMeta.effectiveDiscreteQty)
            : (item.quantity || 1);
        setVariantQuantity(String(displayQty));
        
        const defaultUnit = product?.unit_of_measure || 'Kg';
        const isKg = isKgUnitName(defaultUnit);
        const nominalBaseWeight = !isKg && product.weight_kg && Number(product.weight_kg) > 0 ? Number(product.weight_kg) : 1;
        let initUnit = opts._original_unit || defaultUnit;
        let initFactor = opts._conversion_factor || nominalBaseWeight;
        
        Object.entries(opts).forEach(([optName, optVal]) => {
            if ((optName.toLowerCase().includes('presentaci') || optName.toLowerCase().includes('unidad')) && optVal) {
                const strVal = String(optVal);
                const clean = (strVal.includes('|') ? strVal.split('|')[0] : strVal).trim().toLowerCase();
                const baseUnitLower = (defaultUnit || 'kg').toLowerCase();
                if (isKgUnitName(clean)) {
                    initUnit = defaultUnit;
                    initFactor = 1;
                } else if (clean === baseUnitLower) {
                    initUnit = defaultUnit;
                    initFactor = nominalBaseWeight;
                } else if (strVal.includes('|')) {
                    const [base, gr] = strVal.split('|');
                    initUnit = `${base} de ${gr} gr`;
                    const pw = parseFloat(gr);
                    if (!isNaN(pw) && pw > 0) initFactor = pw / 1000;
                } else {
                    initUnit = strVal;
                    const pw = getParsedWeight(strVal);
                    if (pw !== null) initFactor = pw;
                }
            }
        });
        
        setSelectedUnit(initUnit);
        setSelectedConversionFactor(initFactor);
        setSelectedProductForVariant({
            ...product,
            id: item.product_id,
            name: item.products?.name || product?.name
        });
    };

    const proceedAddProduct = (product: any, exc: any) => {
        // Reset sub-modal states
        setEditingItemIndex(null);
        setVariantQuantity('1');
        setSelectedOptions({});

        // Pre-populate preferred variant options (if any)
        const initialOptions: Record<string, string> = {};
        if (exc && exc.preferred_options && typeof exc.preferred_options === 'object') {
            Object.entries(exc.preferred_options).forEach(([k, v]) => {
                initialOptions[k] = String(v);
            });
        }
        setSelectedOptions(initialOptions);

        // Always open the sub-modal to input quantity/variants (just like create page!)
        setSelectedProductForVariant(product);

        const defaultUnit = product.unit_of_measure || 'Kg';
        const isKg = isKgUnitName(defaultUnit);
        const nominalBaseWeight = !isKg && product.weight_kg && Number(product.weight_kg) > 0 ? Number(product.weight_kg) : 1;
        let initUnit = defaultUnit;
        let initFactor = nominalBaseWeight;

        Object.entries(initialOptions).forEach(([optName, optVal]) => {
            if ((optName.toLowerCase().includes('presentaci') || optName.toLowerCase().includes('unidad')) && optVal) {
                const strVal = String(optVal);
                const clean = (strVal.includes('|') ? strVal.split('|')[0] : strVal).trim().toLowerCase();
                const baseUnitLower = (defaultUnit || 'kg').toLowerCase();
                if (isKgUnitName(clean)) {
                    initUnit = defaultUnit;
                    initFactor = 1;
                } else if (clean === baseUnitLower) {
                    initUnit = defaultUnit;
                    initFactor = nominalBaseWeight;
                } else if (strVal.includes('|')) {
                    const [base, gr] = strVal.split('|');
                    initUnit = `${base} de ${gr} gr`;
                    const pw = parseFloat(gr);
                    if (!isNaN(pw) && pw > 0) initFactor = pw / 1000;
                } else {
                    initUnit = strVal;
                    const pw = getParsedWeight(strVal);
                    if (pw !== null) initFactor = pw;
                }
            }
        });

        setSelectedUnit(initUnit);
        setSelectedConversionFactor(initFactor);

        setProductSearch('');
        setSearchResults([]);
    };

    const confirmVariantAdd = () => {
        if (!selectedProductForVariant) return;
        const sortedOptionKeys = Object.keys(selectedOptions)
            .filter(k => !k.startsWith('_') && k !== 'nota_alistamiento' && k !== 'Nota alistamiento' && k !== 'Nota de alistamiento')
            .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
        const optionValues = sortedOptionKeys.filter(k => selectedOptions[k]).map(k => selectedOptions[k]);
        const variantLabel = optionValues.length > 0 ? optionValues.map(v => String(v).includes('|') ? `${String(v).split('|')[0]} (${String(v).split('|')[1]} gr)` : v).join(', ') : undefined;
        
        const qtyVal = parseFloat(String(variantQuantity).replace(',', '.')) || 1;
        
        const baseUnitLower = (selectedProductForVariant.unit_of_measure || 'Kg').toLowerCase();
        const isMasterKg = isKgUnitName(selectedProductForVariant.unit_of_measure || 'Kg');
        const nominalBaseWeight = !isMasterKg && selectedProductForVariant.weight_kg && Number(selectedProductForVariant.weight_kg) > 0
            ? Number(selectedProductForVariant.weight_kg)
            : 1;

        let resolvedUnit = selectedUnit || selectedProductForVariant.unit_of_measure || 'Kg';
        let resolvedFactor = selectedConversionFactor || nominalBaseWeight;

        Object.entries(selectedOptions).forEach(([optName, optVal]) => {
            if ((optName.toLowerCase().includes('presentaci') || optName.toLowerCase().includes('unidad')) && optVal) {
                const strVal = String(optVal);
                const clean = (strVal.includes('|') ? strVal.split('|')[0] : strVal).trim().toLowerCase();
                if (isKgUnitName(clean)) {
                    resolvedUnit = selectedProductForVariant.unit_of_measure || 'Kg';
                    resolvedFactor = 1;
                } else if (clean === baseUnitLower) {
                    resolvedUnit = selectedProductForVariant.unit_of_measure || 'Kg';
                    resolvedFactor = nominalBaseWeight;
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

        const baseQty = isMasterKg ? parseFloat((qtyVal * resolvedFactor).toFixed(3)) : qtyVal;

        // ── Dual-unit metadata: preserve physical count alongside billing Kg ──
        const dual = buildDualUnitMetadata({
            quantity: qtyVal,
            unit: resolvedUnit,
            selectedOptions,
            product: selectedProductForVariant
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
                    _original_qty: qtyVal,
                    _conversion_factor: resolvedFactor,
                    _original_unit: resolvedUnit,
                    _physical_instruction: cleanPhysicalInstruction(`${qtyVal} ${resolvedUnit}`) || `${qtyVal} ${resolvedUnit}`
                }
                : { ...selectedOptions });

        if (editingItemIndex !== null && editingItemIndex >= 0 && editingItemIndex < orderItems.length) {
            const newOrderItems = [...orderItems];
            newOrderItems[editingItemIndex] = {
                ...newOrderItems[editingItemIndex],
                quantity: baseQty,
                variant_label: variantLabel || null,
                selected_options: enrichedOptions,
                unit: selectedProductForVariant.unit_of_measure || 'Kg',
                isModified: true
            };
            setOrderItems(newOrderItems);
            setEditingItemIndex(null);
        } else {
            addOrUpdateItemInState(selectedProductForVariant, baseQty, variantLabel, enrichedOptions);
        }

        setSelectedProductForVariant(null);
    };

    const addOrUpdateItemInState = (product: any, qty: number, variantLabel?: string, optionsRaw?: any) => {
        const exc = clientExceptions.find(e => e.product_id === product.id);
        const finalLabel = variantLabel || '';
        const finalNickname = exc?.nickname || product.name;

        // Check if item with same product_id AND variant_label exists
        const existsIndex = orderItems.findIndex(item => 
            item.product_id === product.id && item.variant_label === (finalLabel || null)
        );

        if (existsIndex >= 0) {
            const newOrderItems = [...orderItems];
            newOrderItems[existsIndex] = {
                ...newOrderItems[existsIndex],
                quantity: newOrderItems[existsIndex].quantity + qty,
                unit: product.unit_of_measure || newOrderItems[existsIndex].unit || 'Kg',
                selected_options: optionsRaw || newOrderItems[existsIndex].selected_options,
                isModified: true
            };
            setOrderItems(newOrderItems);
        } else {
            const resolvedPrice = (agreementPricesMap[product.id] !== undefined && agreementPricesMap[product.id] !== null)
                ? Number(agreementPricesMap[product.id])
                : ((contractPrices[product.id] !== undefined && contractPrices[product.id] !== null)
                    ? Number(contractPrices[product.id])
                    : 0);
            const newItem = {
                order_id: selectedOrder.id,
                product_id: product.id,
                quantity: qty,
                unit_price: resolvedPrice,
                variant_label: finalLabel || null,
                selected_options: optionsRaw || {},
                nickname: finalNickname || null,
                unit: product.unit_of_measure || 'Kg',
                products: {
                    name: product.name,
                    sku: product.sku,
                    accounting_id: product.accounting_id,
                    unit_of_measure: product.unit_of_measure,
                    weight_kg: product.weight_kg,
                    iva_rate: product.iva_rate,
                    options_config: product.options_config
                },
                isNew: true
            };
            setOrderItems([...orderItems, newItem]);
        }
    };

    const updateItemQuantity = (idx: number, newQty: number) => {
        if (newQty < 0) return;
        const newOrderItems = [...orderItems];
        const currentItem = newOrderItems[idx];
        const prevOpts = currentItem.selected_options && typeof currentItem.selected_options === 'object'
            ? { ...currentItem.selected_options }
            : undefined;
        if (prevOpts && prevOpts._original_qty !== undefined) {
            const origUnit = String(prevOpts._original_unit || '').trim().toLowerCase();
            const itemUnit = String(currentItem.unit || '').trim().toLowerCase();
            const isMatchingUnit = !origUnit || origUnit === itemUnit;
            if (isMatchingUnit && !isKgUnitName(itemUnit)) {
                prevOpts._original_qty = newQty;
            }
        }
        newOrderItems[idx] = {
            ...currentItem,
            quantity: newQty,
            unit: currentItem.unit || currentItem.products?.unit_of_measure || 'Kg',
            ...(prevOpts !== undefined ? { selected_options: prevOpts } : {}),
            isModified: true
        };
        setOrderItems(newOrderItems);
    };

    const updateItemPrice = (idx: number, newPrice: number) => {
        if (newPrice < 0) return;
        const newOrderItems = [...orderItems];
        newOrderItems[idx] = { ...newOrderItems[idx], unit_price: newPrice, isModified: true };
        setOrderItems(newOrderItems);
    };

    const removeItemFromOrder = (idx: number) => {
        const itemToRemove = orderItems[idx];
        const reason = window.prompt(
            `Motivo de la cancelación de "${itemToRemove.products?.name || itemToRemove.nickname || 'Producto'}":`, 
            "Cancelado por solicitud del cliente"
        );
        if (reason === null) return; // Si el operador cancela el prompt, no hace nada

        const userTag = profile?.contact_name || (profile as any)?.email || 'Mesa de Control';

        const cancelledRecord = {
            id: itemToRemove.id || crypto.randomUUID(),
            product_id: itemToRemove.product_id,
            name: itemToRemove.products?.name || itemToRemove.nickname || 'Producto',
            sku: itemToRemove.products?.sku || '',
            quantity: itemToRemove.quantity,
            unit_price: itemToRemove.unit_price,
            unit: itemToRemove.unit || itemToRemove.products?.unit_of_measure || 'Kg',
            nickname: itemToRemove.nickname || null,
            variant_label: itemToRemove.variant_label || null,
            selected_options: itemToRemove.selected_options || {},
            cancelled_by_name: userTag,
            cancelled_at: new Date().toISOString(),
            reason: (reason || 'Cancelado por solicitud del cliente').trim(),
            products: itemToRemove.products
        };

        const newOrderItems = [...orderItems];
        newOrderItems.splice(idx, 1);
        setOrderItems(newOrderItems);
        setCancelledOrderItems(prev => [cancelledRecord, ...prev]);
        setShowCancelledSection(true);
    };

    const restoreCancelledItem = (cIdx: number) => {
        const itemToRestore = cancelledOrderItems[cIdx];
        
        const newCancelled = [...cancelledOrderItems];
        newCancelled.splice(cIdx, 1);
        setCancelledOrderItems(newCancelled);

        const restoredItem = {
            ...itemToRestore,
            order_id: selectedOrder.id,
            isModified: true,
            isNew: false
        };
        setOrderItems(prev => [...prev, restoredItem]);
    };

    const handleUpdateOrder = async () => {
        if (!selectedOrder) return;

        // SDD Escenario 312 / 332: Permitir guardado con ítems a $0 COP (Tarifa Pendiente / Remisión Fuera de Acuerdo)
        // Los productos sin tarifa pactada viajan a bodega a $0 COP y se liquidan posteriormente en Facturación Comercial.

        // Block Zero / Negative Quantities
        const zeroQtyItem = orderItems.find(item => !item.quantity || parseFloat(item.quantity.toString()) <= 0);
        if (zeroQtyItem) {
            alert(`No se puede guardar: El producto "${zeroQtyItem.products?.name || 'Item'}" tiene cantidad menor o igual a 0. Si desea eliminarlo, use el icono de la papelera.`);
            return;
        }

        // POKA-YOKE SDD ESCENARIO 219: Blindaje Integral de Fecha de Despacho (Anti-Retroactividad)
        if (editDeliveryDate) {
            const deliveryOnly = editDeliveryDate.split('T')[0];
            const originalDeliveryOnly = (selectedOrder.delivery_date || '').split('T')[0];
            if (deliveryOnly !== originalDeliveryOnly) {
                if (deliveryOnly < minDeliveryDate) {
                    alert(`Fecha no permitida: La nueva fecha de entrega (${deliveryOnly}) no puede ser anterior a la fecha mínima operativa permitida (${minDeliveryDate}). No se permiten entregas retroactivas.`);
                    return;
                }
                const holidayCheck = isValidDeliveryDate(deliveryOnly, allowSundaysSetting, allowHolidaysSetting, storeVacationConfig);
                if (!holidayCheck.valid) {
                    const isSpecialCase = isSelectedOrderReplacement || selectedOrder?.type?.startsWith('b2b');
                    if (isSpecialCase) {
                        const confirmException = window.confirm(
                            `AVISO DE CALENDARIO:\n\n` +
                            `La nueva fecha de entrega (${deliveryOnly}) corresponde a un día no habitual: ${holidayCheck.reason || 'Día no habilitado'}.\n\n` +
                            `¿Desea autorizar este despacho como excepción operativa de entrega?`
                        );
                        if (!confirmException) return;
                    } else {
                        alert(`Fecha de despacho rechazada: ${holidayCheck.reason || 'Día no habilitado según políticas de entrega (domingos/festivos desactivados).'}`);
                        return;
                    }
                }
            }
        }

        // Check Delivery Day Restriction Warning (Allows exceptional bypass upon user confirmation)
        const isB2B = selectedOrder.type?.startsWith('b2b') || selectedOrder.profiles?.role === 'b2b_client';
        let exceptionStamp = '';
        if (isB2B && !editDeliveryRestrictionStatus.isValid) {
            const confirmException = window.confirm(
                `ALERTA LOGÍSTICA DE ENTREGA:\n\n` +
                `Esta sede (${selectedOrder.profiles?.company_name || selectedOrder.customer_name || 'Cliente'}) solo recibe despachos los días:\n` +
                `${editDeliveryRestrictionStatus.allowedDaysNames}${editDeliveryRestrictionStatus.timeWindow || ''}\n\n` +
                `Fecha seleccionada: ${editDeliveryDate.split('T')[0]} (${editDeliveryRestrictionStatus.targetDayName}).\n\n` +
                `¿Deseas autorizar EXCEPCIONALMENTE este despacho fuera de los días habituales?`
            );
            if (!confirmException) {
                return;
            }
            exceptionStamp = ` [DESPACHO EXCEPCIONAL AUTORIZADO: Entrega en día no habitual (${editDeliveryRestrictionStatus.targetDayName})]`;
        }

        // Poka-Yoke Corporativo Colsubsidio: Exigir al menos OC o SOLPED
        const cleanOc = editPurchaseOrder.trim();
        const cleanSolped = editSolped.trim();
        if (isSelectedOrderColsubsidio && !cleanOc && !cleanSolped) {
            alert('Regla Corporativa Colsubsidio: Es OBLIGATORIO ingresar al menos el número de Orden de Compra (OC) o Solicitud de Pedido (SOLPED).');
            return;
        }

        setUpdateLoading(true);
        console.log('Iniciando actualización del pedido:', selectedOrder.id);
        
        try {
            // 1. Preparar nota de auditoría en admin_notes
            const nowTimeStr = new Date().toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit', hour12: false });
            const userTag = profile?.contact_name || (profile as any)?.email || 'Mesa de Control';
            const auditStamp = ` [Audit ${nowTimeStr}: Edición por ${userTag}]`;
            let updatedAdminNotes = `${selectedOrder.admin_notes || ''}${exceptionStamp}${auditStamp}`.trim();

            if (cleanOc) {
                if (updatedAdminNotes.includes('OC:')) {
                    updatedAdminNotes = updatedAdminNotes.replace(/\bOC:\s*([A-Za-z0-9\-_]+)/i, `OC: ${cleanOc}`);
                } else {
                    updatedAdminNotes = `OC: ${cleanOc} | ${updatedAdminNotes}`.trim();
                }
            }
            if (cleanSolped) {
                if (updatedAdminNotes.includes('SOLPED:')) {
                    updatedAdminNotes = updatedAdminNotes.replace(/\bSOLPED:\s*([A-Za-z0-9\-_]+)/i, `SOLPED: ${cleanSolped}`);
                } else {
                    updatedAdminNotes = `SOLPED: ${cleanSolped} | ${updatedAdminNotes}`.trim();
                }
            }

            // 2. Consultar ítems originales para detectar eliminaciones reales
            const { data: originalItems, error: fetchErr } = await supabase
                .from('order_items')
                .select('*')
                .eq('order_id', selectedOrder.id);
            
            if (fetchErr) throw fetchErr;
            
            const originalIds = originalItems?.map(item => item.id) || [];
            const currentIds = orderItems.filter(item => !item.isNew).map(item => item.id);
            const idsToDelete = originalIds.filter(id => !currentIds.includes(id));

            // 3. Preparar ítems para Upsert (Nuevos o Modificados)
            const itemsToUpsert = orderItems.filter(item => item.isNew || item.isModified).map(item => {
                const numericPrice = Number(item.unit_price || 0);
                const isPendingTariff = numericPrice <= 0;
                let mergedSelectedOptions = item.selected_options;
                if (isPendingTariff) {
                    mergedSelectedOptions = { ...(item.selected_options || {}), tarifa_pendiente: true, _off_agreement: true };
                } else if (item.selected_options && (item.selected_options.tarifa_pendiente || item.selected_options._off_agreement)) {
                    const cleanedOpts = { ...item.selected_options };
                    delete cleanedOpts.tarifa_pendiente;
                    delete cleanedOpts._off_agreement;
                    mergedSelectedOptions = cleanedOpts;
                }

                const baseItem: any = {
                    order_id: selectedOrder.id,
                    product_id: item.product_id,
                    quantity: item.quantity,
                    unit_price: isPendingTariff ? 0 : numericPrice,
                    variant_label: item.variant_label,
                    selected_options: mergedSelectedOptions,
                    nickname: item.nickname || item.variant_label || null,
                    unit: item.unit || item.products?.unit_of_measure || 'Kg'
                };
                if (!item.isNew && item.id) {
                    baseItem.id = item.id;
                }
                return baseItem;
            });

            // 4. Solicitar razón de modificación de auditoría (Escenario 669: fricción obligatoria si está lanzado o facturado)
            const isPrepaidLocked = isOrderMonetarilyLocked(selectedOrder);
            const hasItemMutation = !isPrepaidLocked && (idsToDelete.length > 0 || itemsToUpsert.length > 0);
            const isLaunchedGuarded = isOrderLaunchedForEditGuard(selectedOrder);
            let confirmLaunchedEdit = false;
            let resolvedAuditReason = 'Edición manual en Control Tower';

            if (hasItemMutation && isLaunchedGuarded) {
                const enteredReason = window.prompt(
                    '⚠️ PEDIDO YA LANZADO / FACTURADO\n\nEste cambio afectará "Vta. Adicional" (sin tocar Venta Inicial).\nIngresa un motivo específico (mín. 8 caracteres, ej. "Cliente pidió 40 und extra por correo OC 4506..."):'
                );
                if (enteredReason === null) {
                    setUpdateLoading(false);
                    return;
                }
                const reasonCheck = validateLaunchedOrderEditReason(enteredReason);
                if ('error' in reasonCheck) {
                    alert(reasonCheck.error);
                    setUpdateLoading(false);
                    return;
                }
                resolvedAuditReason = reasonCheck.reason;
                confirmLaunchedEdit = true;
            } else {
                const auditReason = window.prompt("Razón de la modificación (opcional para justificar cambios de precios o cantidades al equipo Logístico):");
                if (auditReason === null) {
                    setUpdateLoading(false);
                    return;
                }
                resolvedAuditReason = auditReason.trim() || 'Edición manual en Control Tower';
            }

            // 4.5. Alerta no bloqueante de colisión parcial por producto (mismo cliente + fecha + producto)
            if (hasItemMutation && selectedOrder.profile_id && editDeliveryDate) {
                const addedOrIncreasedIds = itemsToUpsert
                    .filter((up: any) => {
                        if (!up.id) return true;
                        const prev = (originalItems || []).find((o: any) => o.id === up.id);
                        return !prev || Number(up.quantity) > Number(prev.quantity);
                    })
                    .map((up: any) => String(up.product_id || ''))
                    .filter(Boolean);
                if (addedOrIncreasedIds.length > 0) {
                    const collisions = findSameDayProductCollisions({
                        orders: orders || [],
                        profileId: selectedOrder.profile_id,
                        deliveryDate: editDeliveryDate,
                        productIds: addedOrIncreasedIds,
                        excludeOrderId: selectedOrder.id,
                    });
                    if (collisions.length > 0) {
                        const summary = collisions
                            .slice(0, 6)
                            .map(c => `• Pedido #${c.sequenceId ?? '?'} (${c.purchaseOrderNumber || 'Sin OC'}) — ${c.productName || 'Producto'}: ${c.quantity} ${c.unit || ''}`)
                            .join('\n');
                        const proceed = window.confirm(
                            `ALERTA ANTI-DUPLICADO (mismo cliente, fecha y producto):\n\n${summary}\n\n¿Confirmas que NO es una duplicación y deseas guardar el cambio?`
                        );
                        if (!proceed) {
                            setUpdateLoading(false);
                            return;
                        }
                    }
                }
            }

            const auditLog = {
                changed_by: currentUser?.id || null,
                change_type: 'modification',
                reason: resolvedAuditReason,
                old_data: { 
                    status: selectedOrder.status, 
                    delivery_date: selectedOrder.delivery_date, 
                    total: selectedOrder.total,
                    items: originalItems 
                },
                new_data: { 
                    status: editStatus, 
                    delivery_date: editDeliveryDate, 
                    total: currentTotal,
                    items: orderItems 
                }
            };

            // 5. Llamada segura al backend (inmune a restricciones RLS de clientes o líderes)
            const effectivePoNumber = cleanOc || (cleanSolped ? `SOLPED: ${cleanSolped}` : null);
            const rawPrevNotes = String(selectedOrder.admin_notes || '');
            const hadUnpricedMarker =
                rawPrevNotes.includes('DESPACHADO SIN PRECIO') ||
                rawPrevNotes.includes('SE DESPACHÓ SIN PRECIO') ||
                Boolean(selectedOrder.logistics_data?.is_off_agreement_split && !selectedOrder.logistics_data?.off_agreement_priced);
            const isGiftOrRepOrder = Boolean(
                selectedOrder.logistics_data?.is_gift_remission ||
                selectedOrder.logistics_data?.document_type_override === 'gift_remission' ||
                selectedOrder.logistics_data?.is_replacement ||
                rawPrevNotes.toUpperCase().includes('REMISIÓN DE OBSEQUIO') ||
                rawPrevNotes.toUpperCase().includes('REPOSICIÓN')
            );
            const allActiveItemsPriced = orderItems.length > 0 && orderItems.every(it => Number(it.unit_price || 0) > 0);

            let finalAdminNotes = updatedAdminNotes;
            const baseUpdatedLogistics: Record<string, any> = {
                ...(selectedOrder.logistics_data || {}),
                cancelled_items: cancelledOrderItems,
                purchase_order_number: cleanOc || null,
                solped_number: cleanSolped || null,
                is_colsubsidio: isSelectedOrderColsubsidio || selectedOrder.logistics_data?.is_colsubsidio,
                colsubsidio_status: cleanOc ? 'oc_formalizada' : (cleanSolped ? 'solped_provisional' : 'none')
            };

            if (hadUnpricedMarker && !isGiftOrRepOrder && allActiveItemsPriced) {
                finalAdminNotes = finalAdminNotes
                    .replace(/\[FUERA DE ACUERDO\s*-\s*DESPACHADO SIN PRECIO[^\]]*\]/gi, '')
                    .replace(/\[DESPACHADO SIN PRECIO[^\]]*\]/gi, '')
                    .replace(/\[SE DESPACHÓ SIN PRECIO[^\]]*\]/gi, '')
                    .trim();
                baseUpdatedLogistics.off_agreement_priced = true;
                if (baseUpdatedLogistics.document_type_override === 'remission') {
                    delete baseUpdatedLogistics.document_type_override;
                }
                if (baseUpdatedLogistics.remission_with_prices_override === false) {
                    delete baseUpdatedLogistics.remission_with_prices_override;
                }
            }
            const updatedLogisticsData = baseUpdatedLogistics;

            const { data: { session } } = await supabase.auth.getSession();
            const logisticsUpdates: Record<string, any> = {
                status: editStatus,
                delivery_date: editDeliveryDate,
                shipping_address: editShippingAddress,
                latitude: editLatitude,
                longitude: editLongitude,
                geocoding_status: editLatitude && editLongitude ? 'SUCCESS' : 'PENDING',
                purchase_order_number: effectivePoNumber,
                admin_notes: finalAdminNotes,
                logistics_data: updatedLogisticsData
            };
            if (!isPrepaidLocked) {
                logisticsUpdates.total = currentTotal;
                logisticsUpdates.total_weight_kg = currentWeight;
                logisticsUpdates.subtotal = currentSubtotal;
                logisticsUpdates.tax = currentTax;
            }
            const response = await fetch('/api/orders/update', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {})
                },
                body: JSON.stringify({
                    orderId: selectedOrder.id,
                    updates: logisticsUpdates,
                    idsToDelete: isPrepaidLocked ? [] : idsToDelete,
                    itemsToUpsert: isPrepaidLocked ? [] : itemsToUpsert,
                    auditLog,
                    confirmLaunchedEdit,
                })
            });

            const result = await response.json();
            if (!response.ok || !result.success) {
                throw new Error(result.error || 'Error al persistir cambios en el servidor');
            }

            // 6. Actualizar ítems locales con la confirmación fidedigna de la BD
            if (Array.isArray(result.items)) {
                setOrderItems(result.items);
            }

            // 7. Refrescar pedidos y pedido seleccionado (preservando totales/flete intactos si es prepagado)
            const preservedTotals = isPrepaidLocked
                ? {
                    total: selectedOrder.total,
                    total_weight_kg: selectedOrder.total_weight_kg,
                    subtotal: selectedOrder.subtotal,
                    tax: selectedOrder.tax,
                }
                : {
                    total: currentTotal,
                    total_weight_kg: currentWeight,
                    subtotal: currentSubtotal,
                    tax: currentTax,
                };
            const serverLogistics = result.logistics_data || updatedLogisticsData;
            setOrders(orders.map(o => o.id === selectedOrder.id ? { 
                ...o, 
                status: editStatus, 
                delivery_date: editDeliveryDate, 
                shipping_address: editShippingAddress,
                latitude: editLatitude,
                longitude: editLongitude,
                geocoding_status: editLatitude && editLongitude ? 'SUCCESS' : 'PENDING',
                purchase_order_number: effectivePoNumber,
                ...preservedTotals,
                admin_notes: updatedAdminNotes,
                logistics_data: serverLogistics
            } : o));
            
            setSelectedOrder({ 
                ...selectedOrder, 
                status: editStatus, 
                delivery_date: editDeliveryDate,
                shipping_address: editShippingAddress,
                latitude: editLatitude,
                longitude: editLongitude,
                geocoding_status: editLatitude && editLongitude ? 'SUCCESS' : 'PENDING',
                purchase_order_number: effectivePoNumber,
                ...preservedTotals,
                admin_notes: updatedAdminNotes,
                logistics_data: serverLogistics
            });
            
            setEditMode(false);
            if (result.requiresRemissionReprint) {
                const wantsReprint = window.confirm(
                    '⚠️ ATENCIÓN: La remisión de este pedido ya había sido impresa anteriormente.\n\nPara evitar que salga incompleta o desactualizada en bodega, debes REIMPRIMIRLA ahora.\n\n¿Deseas abrir la remisión actualizada para reimprimir?'
                );
                if (wantsReprint) {
                    window.open(`/admin/orders/contingency-print?mode=remissions&orderIds=${selectedOrder.id}&useLiveNet=1`, '_blank', 'noopener,noreferrer');
                }
            } else {
                alert('Pedido actualizado correctamente');
            }
        } catch (err: any) {
            console.error('Error crítico actualizando pedido:', err);
            alert(`Error al actualizar el pedido: ${err.message || 'Error desconocido'}`);
        } finally {
            setUpdateLoading(false);
        }
    };

    const openCancelOrderModal = () => {
        if (!selectedOrder) return;
        const eligibility = canCancelOrder(selectedOrder);
        if ('error' in eligibility) {
            alert(eligibility.error);
            return;
        }
        setCancelReasonCode('');
        setCancelNote('');
        setCancelConfirmedCheck(false);
        setCancelOrderError(null);
        setShowCancelOrderModal(true);
    };

    const handleConfirmCancelOrder = async () => {
        if (!selectedOrder) return;
        const eligibility = canCancelOrder(selectedOrder);
        if ('error' in eligibility) {
            setCancelOrderError(eligibility.error);
            return;
        }

        const validation = validateOrderCancellationInput({
            reasonCode: cancelReasonCode,
            note: cancelNote,
            confirmed: cancelConfirmedCheck,
        });
        if ('error' in validation) {
            setCancelOrderError(validation.error);
            return;
        }

        setIsCancellingOrder(true);
        setCancelOrderError(null);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            const res = await fetch('/api/orders/update', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
                },
                body: JSON.stringify({
                    orderId: selectedOrder.id,
                    updates: { status: 'cancelled' },
                    confirmCancelOrder: true,
                    cancellation: {
                        reason_code: validation.reasonCode,
                        note: validation.note || undefined,
                    },
                }),
            });

            const result = await res.json().catch(() => null);
            if (!res.ok || !result?.success) {
                throw new Error(result?.error || `Error ${res.status} al cancelar el pedido`);
            }

            const cancelledId = selectedOrder.id;
            const friendlyId = getFriendlyOrderId(selectedOrder);

            setOrders(prev => prev.filter(o => o.id !== cancelledId));
            setSelectedOrders(prev => {
                if (!prev.has(cancelledId)) return prev;
                const next = new Set(prev);
                next.delete(cancelledId);
                return next;
            });
            setCancelledRefreshTick(t => t + 1);
            fetchDateCounts();
            setShowCancelOrderModal(false);
            setSelectedOrder(null);
            setEditMode(false);
            alert(`Pedido #${friendlyId} cancelado (${validation.reasonLabel}).`);
        } catch (err: any) {
            console.error('Error cancelando pedido:', err);
            setCancelOrderError(err?.message || 'Error desconocido al cancelar el pedido.');
        } finally {
            setIsCancellingOrder(false);
        }
    };


    const handleExportRelacionDocumentos = async () => {
        setIsExportingRelacion(true);
        try {
            const targetDate = selectedDate !== 'all' && selectedDate !== 'history15' ? selectedDate : getTomorrowDateStr();
            await exportRelacionDocumentosWithPicker({ selectedDate: targetDate });
        } catch (err: any) {
            console.error('[LoadingPage] Error exportando relación de documentos:', err);
            alert(`Error al generar Relación de Documentos: ${err?.message || 'Error desconocido'}`);
        } finally {
            setIsExportingRelacion(false);
        }
    };

    const isWithinCutoffWindow = () => {
        const bogota = getColombiaTime();
        const hours = bogota.getHours();
        const minutes = bogota.getMinutes();
        const totalMinutes = hours * 60 + minutes;
        const startMinutes = 10 * 60; // 10:00 AM (600 min)
        const endMinutes = 23 * 60 + 50; // 23:50 PM (1430 min)
        return totalMinutes >= startMinutes && totalMinutes <= endMinutes;
    };

    const handleOpenLogisticsLaunch = () => {
        if (selectedOrders.size === 0) return;

        const todayStr = getBogotaDateString();
        const tomorrowStr = getTomorrowDateStr();
        const selectedList = orders.filter(o => selectedOrders.has(o.id));

        // 1. Validate Delivery Date: permit HOY (D+0) y MAÑANA (D+1) para operación continua
        const invalidDateOrders = selectedList.filter(o => o.delivery_date !== todayStr && o.delivery_date !== tomorrowStr);
        if (invalidDateOrders.length > 0) {
            const isSuperAdmin = profile?.role === 'admin' || profile?.role === 'sys_admin' || Boolean(profile?.custom_permissions?.includes('*'));
            const distinctInvalidDates = Array.from(new Set(invalidDateOrders.map(o => o.delivery_date || 'Sin Fecha'))).join(', ');
            
            if (!isSuperAdmin) {
                alert(`RESTRICCIÓN DE FECHA OPERATIVA:\n\nSolo es posible enviar al Proceso Logístico los pedidos cuya fecha de entrega sea HOY (${todayStr}) o MAÑANA (${tomorrowStr}).\n\nSe detectaron ${invalidDateOrders.length} pedido(s) con fechas no permitidas (${distinctInvalidDates}).\n\nPor favor filtra o selecciona únicamente los pedidos de entrega para hoy (${todayStr}) o mañana (${tomorrowStr}).`);
                return;
            } else {
                const forceDate = confirm(`RESTRICCIÓN DE FECHA OPERATIVA:\n\nSe detectaron ${invalidDateOrders.length} pedido(s) con fecha diferente a hoy (${todayStr}) o mañana (${tomorrowStr}): ${distinctInvalidDates}.\n\n¿Deseas forzar el lanzamiento de todos modos con permisos de Administrador?`);
                if (!forceDate) return;
            }
        }

        // 2. Validate Cutoff Window: ONLY between 10:00 AM and 23:50 PM (Hora Colombia)
        if (!isWithinCutoffWindow()) {
            const bogota = getColombiaTime();
            const currentH = String(bogota.getHours()).padStart(2, '0');
            const currentM = String(bogota.getMinutes()).padStart(2, '0');
            const isSuperAdmin = profile?.role === 'admin' || profile?.role === 'sys_admin' || Boolean(profile?.custom_permissions?.includes('*'));

            if (!isSuperAdmin) {
                alert(`FUERA DE LA VENTANA DE CORTE OPERATIVO:\n\nEl lanzamiento a Proceso Logístico para hoy (${todayStr}) / mañana (${tomorrowStr}) está habilitado únicamente entre las 10:00 AM y las 23:50 PM (Hora Colombia).\n\nHora actual: ${currentH}:${currentM}.\n\nLa consolidación de compras y despacho opera dentro de este horario.`);
                return;
            } else {
                const forceTime = confirm(`FUERA DE LA VENTANA DE CORTE OPERATIVO:\n\nHora actual: ${currentH}:${currentM} (Ventana estándar: 10:00 AM - 23:50 PM).\n\n¿Deseas autorizar el lanzamiento logístico como Administrador?`);
                if (!forceTime) return;
            }
        }

        // 3. Poka-Yoke Anti-Pedidos Viejos (Regla 3 niveles): <=7 procede, 8..15 avisa, >15 bloquea
        const getOrderAgeDays = (o: any): number => {
            const createdBogota = getBogotaDateString(o.created_at);
            if (!createdBogota) return 0;
            const d = diffBogotaDays(createdBogota, todayStr);
            return Number.isFinite(d) ? d : 0;
        };
        const blockedOldOrders = selectedList.filter(o => getOrderAgeDays(o) > 15);
        if (blockedOldOrders.length > 0) {
            const blockedSample = blockedOldOrders
                .slice(0, 5)
                .map(o => `#${getFriendlyOrderId(o)} (${getBogotaDateString(o.created_at)})`)
                .join(', ');
            alert(
                `LANZAMIENTO BLOQUEADO (PEDIDOS > 15 DÍAS DE ANTIGÜEDAD):\n\n` +
                `Se detectaron ${blockedOldOrders.length} pedido(s) creados hace más de 15 días:\n` +
                `${blockedSample}${blockedOldOrders.length > 5 ? '...' : ''}\n\n` +
                `Estos pedidos deben anularse o reingresarse con fecha vigente para evitar despachos obsoletos.`
            );
            return;
        }
        const warnOldOrders = selectedList.filter(o => {
            const age = getOrderAgeDays(o);
            return age >= 8 && age <= 15;
        });
        if (warnOldOrders.length > 0) {
            const warnSample = warnOldOrders
                .slice(0, 5)
                .map(o => `#${getFriendlyOrderId(o)} (${getBogotaDateString(o.created_at)})`)
                .join(', ');
            const confirmStale = confirm(
                `ALERTA DE PEDIDOS ANTIGUOS (8–15 DÍAS):\n\n` +
                `Se detectaron ${warnOldOrders.length} pedido(s) creados hace entre 8 y 15 días:\n` +
                `${warnSample}${warnOldOrders.length > 5 ? '...' : ''}\n\n` +
                `Verifica que no sean duplicados antes de lanzarlos a compra.\n\n` +
                `¿Confirmas lanzarlos de todos modos?`
            );
            if (!confirmStale) return;
        }

        setTargetStatusToConfirm('para_compra');
        setShowConfirmModal(true);
    };

    const handleBulkAction = async (targetStatus: string, skipNativeConfirm: boolean = false): Promise<{
        ok: boolean;
        requestedCount: number;
        updatedCount: number;
        failedCount: number;
        totalKg: number;
        maxSpace: number;
        launchedAtCot: string;
        batchDate: string;
    } | null> => {
        if (selectedOrders.size === 0) return null;
        
        const selectedList = orders.filter(o => selectedOrders.has(o.id));
        if (!skipNativeConfirm && !confirmMissingSplitSiblings(selectedList)) {
            return null;
        }
        if (targetStatus === 'para_compra') {
            if (!inventoryGateStatus) {
                alert('Verificando estado de cierre de inventario. Espera un momento e intenta de nuevo.');
                return null;
            }
            if (inventoryGateStatus.level !== 'green') {
                setShowInventoryGateModal(true);
                return null;
            }
            const todayStr = getBogotaDateString();
            const tomorrowStr = getTomorrowDateStr();
            const invalidDateOrders = selectedList.filter(o => o.delivery_date !== todayStr && o.delivery_date !== tomorrowStr);
            const isSuperAdmin = profile?.role === 'admin' || profile?.role === 'sys_admin' || Boolean(profile?.custom_permissions?.includes('*'));

            if (invalidDateOrders.length > 0 && !isSuperAdmin) {
                alert(`No se puede proceder: Hay pedidos seleccionados con fecha diferente a hoy (${todayStr}) o mañana (${tomorrowStr}).`);
                return null;
            }
            if (!isWithinCutoffWindow() && !isSuperAdmin) {
                alert(`No se puede proceder: Fuera de la ventana de corte operativo (10:00 AM a 23:50 PM).`);
                return null;
            }
            const getBulkAgeDays = (o: any): number => {
                const createdBogota = getBogotaDateString(o.created_at);
                if (!createdBogota) return 0;
                const d = diffBogotaDays(createdBogota, todayStr);
                return Number.isFinite(d) ? d : 0;
            };
            const blockedOldBulk = selectedList.filter(o => getBulkAgeDays(o) > 15);
            if (blockedOldBulk.length > 0) {
                const blockedSample = blockedOldBulk
                    .slice(0, 5)
                    .map(o => `#${getFriendlyOrderId(o)} (${getBogotaDateString(o.created_at)})`)
                    .join(', ');
                alert(
                    `LANZAMIENTO BLOQUEADO (PEDIDOS > 15 DÍAS DE ANTIGÜEDAD):\n\n` +
                    `${blockedOldBulk.length} pedido(s) fueron creados hace más de 15 días: ${blockedSample}${blockedOldBulk.length > 5 ? '...' : ''}.\n\n` +
                    `Deben anularse o reingresarse con fecha vigente.`
                );
                return null;
            }
            if (!skipNativeConfirm) {
                const warnOldBulk = selectedList.filter(o => {
                    const age = getBulkAgeDays(o);
                    return age >= 8 && age <= 15;
                });
                if (warnOldBulk.length > 0) {
                    const warnSample = warnOldBulk
                        .slice(0, 5)
                        .map(o => `#${getFriendlyOrderId(o)} (${getBogotaDateString(o.created_at)})`)
                        .join(', ');
                    const okStale = confirm(
                        `ALERTA DE PEDIDOS ANTIGUOS (8–15 DÍAS):\n\n` +
                        `${warnOldBulk.length} pedido(s) fueron creados hace entre 8 y 15 días: ${warnSample}${warnOldBulk.length > 5 ? '...' : ''}.\n` +
                        `Verifica que no sean duplicados.\n\n` +
                        `¿Confirmas continuar?`
                    );
                    if (!okStale) return null;
                }
            }
        }

        const confirmMsg = targetStatus === 'para_compra' 
            ? `¿Estás seguro de enviar ${selectedOrders.size} pedidos al PROCESO LOGÍSTICO (Compras, Picking y Ruteo)?` 
            : `¿Cambiar estado de ${selectedOrders.size} pedidos a ${targetStatus}?`;
        
        if (!skipNativeConfirm && !confirm(confirmMsg)) return null;

        setUpdateLoading(true);
        try {
            const targetIds = Array.from(selectedOrders);
            let updateQuery = supabase
                .from('orders')
                .update({ status: targetStatus })
                .in('id', targetIds);
            if (targetStatus === 'para_compra') {
                updateQuery = updateQuery.in('status', ['pending_approval', 'pending', 'recibido']);
            }
            const { data: updatedRows, error } = await updateQuery.select('id');

            if (error) throw error;
            const updatedIds = Array.isArray(updatedRows) ? updatedRows.map((r: any) => r.id).filter(Boolean) : [];
            const updatedCount = updatedIds.length;
            if (targetStatus === 'para_compra' && updatedCount === 0) {
                alert('No se actualizó ningún pedido en base de datos. Verifica los permisos o el estado actual.');
                return null;
            }

            if (targetStatus === 'para_compra' && updatedIds.length > 0) {
                const { data: { session: freezeSession } } = await supabase.auth.getSession();
                const freezeRes = await fetch('/api/orders/launch-freeze', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        ...(freezeSession?.access_token ? { Authorization: `Bearer ${freezeSession.access_token}` } : {})
                    },
                    body: JSON.stringify({
                        orderIds: updatedIds,
                        deliveryDate: /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? selectedDate : undefined,
                        reason: 'launch_operation'
                    })
                });
                const freezeJson = await freezeRes.json().catch(() => null);
                if (!freezeRes.ok || !freezeJson?.success) {
                    const freezeErrMsg = freezeJson?.error || `HTTP ${freezeRes.status} congelando snapshot de despacho`;
                    alert(`Error al sellar Remisión Inmutable (launch-freeze): ${freezeErrMsg}`);
                    return null;
                }
            }

            let allocatedSpacesMap: Record<string, number[]> = {};
            let spaceAllocErrorMsg: string | null = null;
            if (targetStatus === 'para_compra' && selectedList.length > 0) {
                try {
                    allocatedSpacesMap = await ensureUniversalStagingSpaces(selectedList, supabase);
                } catch (spaceErr: any) {
                    spaceAllocErrorMsg = spaceErr?.message || 'Error desconocido al asignar espacios físicos.';
                    console.warn('[handleBulkAction] Advertencia asignando bahías de alistamiento:', spaceErr);
                }
            }

            const totalKg = selectedList.reduce((s, o) => s + (Number(o.total_weight_kg) || 0), 0);
            const allSpaces = selectedList
                .flatMap((o) => {
                    const assigned = allocatedSpacesMap[o.id];
                    return Array.isArray(assigned) && assigned.length > 0 ? assigned : (Array.isArray(o.warehouse_spaces) ? o.warehouse_spaces : []);
                })
                .map(Number)
                .filter((n: number) => Number.isFinite(n) && n > 0);
            const maxSpace = allSpaces.length > 0 ? Math.max(...allSpaces) : 0;
            const batchDate = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? selectedDate : getTomorrowDateStr();
            const launchedAtCot = formatBogotaDate(new Date(), {
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
                hour12: false,
            });

            const launchedIds = new Set(selectedOrders);
            setSelectedOrders(new Set());
            setOrders(prev => prev.map(o => {
                if (!launchedIds.has(o.id)) return o;
                const assignedSpaces = allocatedSpacesMap[o.id];
                return {
                    ...o,
                    status: targetStatus,
                    ...(Array.isArray(assignedSpaces) && assignedSpaces.length > 0 ? { warehouse_spaces: assignedSpaces } : {}),
                };
            }));
            setRefreshTrigger(prev => prev + 1); // Trigger refresh
            if (spaceAllocErrorMsg) {
                alert(`Pedidos lanzados a Proceso Logístico, pero hubo una advertencia al asignar espacios físicos en bodega:\n\n${spaceAllocErrorMsg}\n\nVerifica las bahías antes de imprimir remisiones.`);
            } else if (!skipNativeConfirm) {
                alert('Pedidos enviados a Proceso Logístico correctamente');
            }

            return {
                ok: true,
                requestedCount: targetIds.length,
                updatedCount,
                failedCount: Math.max(0, targetIds.length - updatedCount),
                totalKg,
                maxSpace,
                launchedAtCot,
                batchDate,
            };

        } catch (err: any) {
            console.error('Error in bulk update:', err);
            alert(`Error al actualizar: ${err.message}`);
            return null;
        } finally {
            setUpdateLoading(false);
        }
    };

    const resetFilters = () => {
        setSelectedDate(getBogotaDateString());
        setSearchTerm('');
    };

    // Summary Metrics (Dashboard)
    const isZeroPriceAlert = (o: any) =>
        o.status !== 'cancelled' &&
        !o.logistics_data?.is_replacement &&
        !o.logistics_data?.off_agreement_priced &&
        (o.total || 0) <= 0;

    const totalOrders = orders.length;
    const totalSales = orders.reduce((sum, o) => sum + (o.total || 0), 0);
    const totalWeightTons = (orders.reduce((sum, o) => sum + (o.total_weight_kg || 0), 0) / 1000);
    const pendingProcessCount = orders.filter(o => isPendingReleaseStatus(o.status)).length;
    const incompleteCount = orders.filter(o => !o.isComplete).length;
    const zeroPriceAlertCount = orders.filter(isZeroPriceAlert).length;
    const realAlertsCount = new Set(
        orders.filter(o => duplicatesMap.has(o.id) || !o.isComplete || isZeroPriceAlert(o)).map(o => o.id)
    ).size;
    const toManageTotal = pendingEmailCount + radarUrgentCount;

    let deliveryDateSubtitle = 'Todos los registros';
    if (selectedDate === getTomorrowDateStr()) deliveryDateSubtitle = 'Para entrega mañana';
    else if (selectedDate === getTodayDateStr()) deliveryDateSubtitle = 'Para entrega hoy';
    else if (selectedDate === getYesterdayDateStr()) deliveryDateSubtitle = 'Para entrega ayer';
    else if (selectedDate === 'history15') deliveryDateSubtitle = 'Últimos 15 días';
    else if (selectedDate && selectedDate !== 'all') deliveryDateSubtitle = `Para entrega ${selectedDate}`;


    return (
        <div style={{ minHeight: '100vh', backgroundColor: THEME.colors.background, fontFamily: THEME.typography?.fontFamilyMain || 'var(--font-outfit), sans-serif' }}>
            {inventoryToast && (
                <div
                    role="status"
                    style={{
                        position: 'fixed',
                        top: '94px',
                        right: '24px',
                        zIndex: 90,
                        maxWidth: '400px',
                        display: 'flex',
                        alignItems: 'flex-start',
                        gap: '10px',
                        padding: '12px 14px',
                        borderRadius: '12px',
                        backgroundColor: inventoryToast.tone === 'green' ? '#ECFDF5' : '#FFFBEB',
                        border: `1.5px solid ${inventoryToast.tone === 'green' ? '#34D399' : '#FBBF24'}`,
                        color: inventoryToast.tone === 'green' ? '#065F46' : '#92400E',
                        boxShadow: '0 12px 30px rgba(15, 23, 42, 0.16)',
                    }}
                >
                    <CheckCircle2
                        size={19}
                        color={inventoryToast.tone === 'green' ? '#059669' : '#D97706'}
                        style={{ flexShrink: 0, marginTop: '1px' }}
                    />
                    <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontSize: '0.82rem', fontWeight: 800, lineHeight: 1.25 }}>
                            {inventoryToast.title}
                        </div>
                        <div style={{ fontSize: '0.74rem', fontWeight: 600, marginTop: '2px', lineHeight: 1.35 }}>
                            {inventoryToast.subtitle}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => setInventoryToast(null)}
                        style={{
                            background: 'transparent',
                            border: 'none',
                            padding: '2px',
                            cursor: 'pointer',
                            color: 'inherit',
                            opacity: 0.7,
                        }}
                        title="Cerrar notificación"
                    >
                        <X size={15} />
                    </button>
                </div>
            )}
            
            <div style={{ maxWidth: '1600px', margin: '0 auto', padding: '0.4rem 2rem' }}>
                <header style={{ marginBottom: '0.65rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '36px', height: '36px', borderRadius: THEME.radius.md, backgroundColor: THEME.colors.primaryLight, color: THEME.colors.primary }}>
                                <FileText size={18} strokeWidth={1.5} />
                            </div>
                            <h1 style={{ fontSize: '1.5rem', fontWeight: '800', color: THEME.colors.textMain, margin: 0, letterSpacing: '-0.02em' }}>Cargue de Pedidos</h1>
                        </div>
                    </div>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' }}>
                        {/* BADGE VISUAL DE CIERRE DE INVENTARIO DE HOY (MOVIDO AL HEADER PARA 0PX EN EJE Y) */}
                        {todayClosingState && (() => {
                            const todayStr = getBogotaDateString();
                            const shortToday = `${todayStr.slice(8, 10)}/${todayStr.slice(5, 7)}`;
                            const isLocked = todayClosingState === 'locked';
                            const isPartial = todayClosingState === 'partial';
                            const isReopened = todayClosingState === 'reopened';
                            const bg = isLocked ? '#ECFDF5' : (isPartial || isReopened) ? '#FFFBEB' : '#FEF2F2';
                            const border = isLocked ? '#86EFAC' : (isPartial || isReopened) ? '#FCD34D' : '#FCA5A5';
                            const color = isLocked ? '#065F46' : (isPartial || isReopened) ? '#92400E' : '#991B1B';
                            const dot = isLocked ? '#10B981' : (isPartial || isReopened) ? '#F59E0B' : '#EF4444';
                            const label = isLocked
                                ? `Inv. Hoy (${shortToday}): Cerrado`
                                : isPartial
                                    ? `Inv. Hoy (${shortToday}): Parcial (Listo)`
                                    : isReopened
                                        ? `Inv. Hoy (${shortToday}): Reabierto`
                                        : `Inv. Hoy (${shortToday}): Sin cerrar`;
                            const tooltip = isLocked
                                ? `El inventario de hoy (${todayStr}) ya fue cerrado oficialmente.`
                                : isPartial
                                    ? `Cierre parcial del ${todayStr}: Conteo Físico avalado para lanzar la operación. Pendiente completar cierre contable definitivo.`
                                    : isReopened
                                        ? `El inventario de hoy (${todayStr}) fue reabierto y falta volver a sellarlo.`
                                        : `Aún no se ha ejecutado el cierre de inventario de hoy (${todayStr}).`;

                            return (
                                <Link
                                    href={`/admin/commercial/inventory?date=${todayStr}`}
                                    title={tooltip}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        padding: '5px 11px',
                                        borderRadius: '8px',
                                        whiteSpace: 'nowrap',
                                        textDecoration: 'none',
                                        backgroundColor: bg,
                                        border: `1px solid ${border}`,
                                        color,
                                        fontSize: '0.73rem',
                                        fontWeight: '800',
                                        boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
                                    }}
                                >
                                    <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: dot }} />
                                    <span>{label}</span>
                                </Link>
                            );
                        })()}

                        <button
                            type="button"
                            onClick={() => setKpisCollapsed(v => !v)}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '5px 11px',
                                borderRadius: '8px',
                                border: `1px solid ${THEME.colors.border}`,
                                backgroundColor: '#FFFFFF',
                                color: THEME.colors.textSecondary,
                                fontSize: '0.73rem',
                                fontWeight: '700',
                                cursor: 'pointer',
                                whiteSpace: 'nowrap',
                                boxShadow: '0 1px 2px rgba(0,0,0,0.04)',
                            }}
                            title={kpisCollapsed ? 'Mostrar indicadores KPI' : 'Colapsar indicadores KPI'}
                        >
                            {kpisCollapsed ? <ChevronDown size={14} /> : <ChevronUp size={14} />}
                            <span>{kpisCollapsed ? 'Mostrar KPIs' : 'Colapsar KPIs'}</span>
                        </button>
                    </div>
                </header>

                {/* DASHBOARD INDICATORS (COMPACT & ACTIONABLE) */}
                {!kpisCollapsed && (
                    <div style={{ 
                        display: 'grid', 
                        gridTemplateColumns: 'repeat(5, 1fr)', 
                        gap: '0.85rem', 
                        marginBottom: '0.75rem'
                    }}>
                        <KPICard
                            title="Total Pedidos"
                            value={loading ? <AntigravityDotsSpinner size="sm" color="primary" label="Cargando pedidos" /> : formatNumber(totalOrders)}
                            icon={<Package size={17} strokeWidth={1.6} />}
                            color="#6366F1"
                            subtitle={loading ? 'Sincronizando...' : (pendingProcessCount > 0 ? `${deliveryDateSubtitle} · ${pendingProcessCount} por procesar` : deliveryDateSubtitle)}
                        />
                        <KPICard
                            title="Valor Carga"
                            value={loading ? <AntigravityDotsSpinner size="sm" color="primary" label="Cargando valor" /> : formatMoney(totalSales)}
                            icon={<Coins size={17} strokeWidth={1.6} />}
                            color="#10B981"
                            subtitle={loading ? 'Sincronizando...' : (zeroPriceAlertCount > 0 ? `${zeroPriceAlertCount} pedido(s) en $0` : 'Monto bruto')}
                        />
                        <KPICard
                            title="Peso Total"
                            value={loading ? <AntigravityDotsSpinner size="sm" color="amber" label="Cargando peso" /> : `${formatNumber(totalWeightTons, 2)} TON`}
                            icon={<Truck size={17} strokeWidth={1.6} />}
                            color="#F59E0B"
                            subtitle="Logística"
                        />
                        <KPICard
                            title="Por Gestionar"
                            value={(!emailCountsLoaded || !radarLoaded) ? <AntigravityDotsSpinner size="sm" color="amber" label="Cargando pendientes" /> : formatNumber(toManageTotal)}
                            icon={<Inbox size={17} strokeWidth={1.6} />}
                            color={toManageTotal > 0 ? '#D97706' : '#0891B2'}
                            subtitle={(!emailCountsLoaded || !radarLoaded) ? 'Sincronizando...' : `${pendingEmailCount} correo(s) · ${radarUrgentCount} radar`}
                            active={activeTab === 'emails'}
                            onClick={() => {
                                if (pendingEmailCount > 0) {
                                    setActiveTab('emails');
                                } else if (radarUrgentCount > 0) {
                                    setRadarOpenTrigger(n => n + 1);
                                } else {
                                    setActiveTab('emails');
                                }
                            }}
                        />
                        <KPICard
                            title="Alertas Reales"
                            value={loading ? <AntigravityDotsSpinner size="sm" color="danger" label="Cargando alertas" /> : formatNumber(realAlertsCount)}
                            icon={<AlertTriangle size={17} strokeWidth={1.6} />}
                            color={realAlertsCount > 0 ? '#EF4444' : '#10B981'}
                            subtitle={loading ? 'Sincronizando...' : (realAlertsCount > 0 ? `${duplicateOrdersCount} dup · ${zeroPriceAlertCount} en $0 · ${incompleteCount} inc` : 'Sin bloqueos operativos')}
                            active={activeTab === 'orders' && searchTerm === '@alertas_reales'}
                            onClick={() => {
                                setActiveTab('orders');
                                setSearchTerm(prev => (prev === '@alertas_reales' ? '' : '@alertas_reales'));
                            }}
                        />
                    </div>
                )}

                {/* AI HEALTH ALERT BANNER (NON-INTRUSIVE) */}
                {aiHealth && !aiBannerDismissed && (
                    <div style={{
                        backgroundColor: '#FFFBEB',
                        border: '1px solid #FCD34D',
                        borderRadius: '12px',
                        padding: '12px 18px',
                        marginBottom: '1.2rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '14px',
                        boxShadow: '0 2px 6px rgba(245, 158, 11, 0.08)'
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                            <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: '#FEF3C7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                <AlertTriangle size={18} color="#D97706" />
                            </div>
                            <div>
                                <div style={{ fontSize: '0.84rem', fontWeight: '800', color: '#92400E' }}>
                                    Aviso de Motor IA: {aiHealth.message || 'Interrupción temporal en la extracción automática.'}
                                </div>
                                <div style={{ fontSize: '0.74rem', color: '#B45309', fontWeight: '500', display: 'flex', alignItems: 'center', gap: '5px', marginTop: '2px' }}>
                                    <Zap size={13} strokeWidth={2.5} style={{ color: '#D97706', flexShrink: 0 }} />
                                    <span><strong>La operación manual continúa 100% activa</strong> (puedes digitar pedidos, seleccionar clientes y adjuntar archivos normalmente). Por favor notifica a administración.</span>
                                </div>
                            </div>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                            <button
                                type="button"
                                onClick={checkAiHealth}
                                style={{
                                    padding: '5px 12px',
                                    borderRadius: '6px',
                                    backgroundColor: '#FFFFFF',
                                    border: '1px solid #FCD34D',
                                    color: '#92400E',
                                    fontSize: '0.75rem',
                                    fontWeight: '800',
                                    cursor: 'pointer'
                                }}
                            >
                                Re-verificar
                            </button>
                            <button
                                type="button"
                                onClick={() => setAiBannerDismissed(true)}
                                style={{ background: 'none', border: 'none', color: '#92400E', cursor: 'pointer', padding: '4px' }}
                                title="Cerrar aviso"
                            >
                                <X size={16} />
                            </button>
                        </div>
                    </div>
                )}

                {/* UNIFIED STICKY CONTROL DOCK (BELOW 85px NAVBAR - ZERO TRANSPARENT GAPS) */}
                <div 
                    ref={setDockNode}
                    style={{ 
                        position: 'sticky',
                        top: '85px',
                        zIndex: 45,
                        backgroundColor: '#F8FAFC',
                        padding: activeTab === 'orders' ? '0.5rem 0.8rem 0.6rem 0.8rem' : '0.35rem 0.8rem 0.35rem 0.8rem',
                        marginBottom: '0',
                        borderBottom: '1px solid #E2E8F0',
                        boxShadow: '0 4px 8px rgba(0, 0, 0, 0.04)'
                    }}
                >

                    {/* TOP BAR: TABS (LEFT) + REAL-TIME CUTOFF TELEMETRY / COUNTDOWN (RIGHT) */}
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        flexWrap: 'wrap',
                        gap: '10px',
                        marginBottom: activeTab === 'orders' ? '0.6rem' : '0'
                    }}>
                        {/* TABS FOR ORDERS VS EMAILS (PILL / SEGMENTED CONTROL CORPORATIVO) */}
                        <div style={{ 
                            display: 'inline-flex', 
                            alignItems: 'center',
                            gap: '6px', 
                            backgroundColor: '#E2E8F0',
                            padding: '4px',
                            borderRadius: '10px',
                            border: '1px solid #CBD5E1'
                        }}>
                        <button 
                            type="button"
                            onClick={() => setActiveTab('orders')}
                            style={{
                                padding: '6px 14px',
                                border: 'none',
                                borderRadius: '7px',
                                backgroundColor: activeTab === 'orders' ? THEME.colors.primary : 'transparent',
                                color: activeTab === 'orders' ? '#FFFFFF' : '#475569',
                                fontWeight: activeTab === 'orders' ? '800' : '600',
                                fontSize: '0.85rem',
                                cursor: 'pointer',
                                transition: 'all 0.15s ease-in-out',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                boxShadow: activeTab === 'orders' ? '0 2px 6px rgba(13, 122, 87, 0.35)' : 'none'
                            }}
                        >
                            <Package size={16} strokeWidth={activeTab === 'orders' ? 2.2 : 1.8} color={activeTab === 'orders' ? '#FFFFFF' : '#64748B'} />
                            <span>Pedidos del Día</span>
                            {totalOrders > 0 && (
                                <span style={{ 
                                    backgroundColor: activeTab === 'orders' ? 'rgba(255, 255, 255, 0.25)' : '#CBD5E1', 
                                    color: activeTab === 'orders' ? '#FFFFFF' : '#334155', 
                                    padding: '1px 7px', 
                                    borderRadius: '12px', 
                                    fontSize: '0.72rem',
                                    fontWeight: '800'
                                }}>
                                    {totalOrders}
                                </span>
                            )}
                        </button>
                        <button 
                            type="button"
                            onClick={() => setActiveTab('emails')}
                            style={{
                                padding: '6px 14px',
                                border: 'none',
                                borderRadius: '7px',
                                backgroundColor: activeTab === 'emails' ? THEME.colors.primary : 'transparent',
                                color: activeTab === 'emails' ? '#FFFFFF' : '#475569',
                                fontWeight: activeTab === 'emails' ? '800' : '600',
                                fontSize: '0.85rem',
                                cursor: 'pointer',
                                transition: 'all 0.15s ease-in-out',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                boxShadow: activeTab === 'emails' ? '0 2px 6px rgba(13, 122, 87, 0.35)' : 'none'
                            }}
                        >
                            <Mail size={16} strokeWidth={activeTab === 'emails' ? 2.2 : 1.8} color={activeTab === 'emails' ? '#FFFFFF' : '#64748B'} />
                            <span>Bandeja de Entrada Email</span>
                            {pendingEmailCount > 0 && (
                                <span style={{ 
                                    backgroundColor: activeTab === 'emails' ? 'rgba(255, 255, 255, 0.25)' : '#E2E8F0', 
                                    color: activeTab === 'emails' ? '#FFFFFF' : '#0D7A57', 
                                    padding: '1px 7px', 
                                    borderRadius: '12px', 
                                    fontSize: '0.72rem',
                                    fontWeight: '800',
                                    border: activeTab === 'emails' ? '1px solid transparent' : '1px solid #CBD5E1'
                                }}>
                                    {pendingEmailCount}
                                </span>
                            )}
                        </button>
                        <button 
                            type="button"
                            onClick={() => setActiveTab('outbox')}
                            style={{
                                padding: '6px 14px',
                                border: 'none',
                                borderRadius: '7px',
                                backgroundColor: activeTab === 'outbox' ? THEME.colors.primary : 'transparent',
                                color: activeTab === 'outbox' ? '#FFFFFF' : '#475569',
                                fontWeight: activeTab === 'outbox' ? '800' : '600',
                                fontSize: '0.85rem',
                                cursor: 'pointer',
                                transition: 'all 0.15s ease-in-out',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '8px',
                                boxShadow: activeTab === 'outbox' ? '0 2px 6px rgba(13, 122, 87, 0.35)' : 'none'
                            }}
                        >
                            <Send size={16} strokeWidth={activeTab === 'outbox' ? 2.2 : 1.8} color={activeTab === 'outbox' ? '#FFFFFF' : '#64748B'} />
                            <span>Bandeja de Salida Email</span>
                            {sentEmailCount > 0 && (
                                <span style={{ 
                                    backgroundColor: activeTab === 'outbox' ? 'rgba(255, 255, 255, 0.25)' : '#E2E8F0', 
                                    color: activeTab === 'outbox' ? '#FFFFFF' : '#0D7A57', 
                                    padding: '1px 7px', 
                                    borderRadius: '12px', 
                                    fontSize: '0.72rem',
                                    fontWeight: '800',
                                    border: activeTab === 'outbox' ? '1px solid transparent' : '1px solid #CBD5E1'
                                }}>
                                    {sentEmailCount}
                                </span>
                            )}
                        </button>
                        </div>

                        <FrequencyRadarDrawer
                            targetDate={selectedDate && /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? selectedDate : getTomorrowDateStr()}
                            onCountChange={(count) => {
                                setRadarUrgentCount(count);
                                setRadarLoaded(true);
                            }}
                            openTrigger={radarOpenTrigger}
                        />

                        {/* PILL UNIFICADO COMPACTO: TANDA ACTIVA + RELOJ CIERRE (1 SOLA LÍNEA) */}
                        {activeTab === 'orders' && (() => {
                            const bogotaNow = currentTime;
                            const targetCutoff = new Date(bogotaNow);
                            targetCutoff.setHours(cutoffHourState, 0, 0, 0);
                            const diffMs = targetCutoff.getTime() - bogotaNow.getTime();
                            const cutoffLabel = cutoffHourState > 12 ? `${cutoffHourState - 12}:00 PM` : `${cutoffHourState}:00 AM`;
                            const pad = (n: number) => String(n).padStart(2, '0');
                            const totalSeconds = Math.max(0, Math.floor(diffMs / 1000));
                            const hours = Math.floor(totalSeconds / 3600);
                            const minutes = Math.floor((totalSeconds % 3600) / 60);
                            const seconds = totalSeconds % 60;
                            const isImminent = cutoffRulesActive && diffMs > 0 && totalSeconds < 15 * 60;
                            const shortTargetDate = selectedDate === getTomorrowDateStr()
                                ? `${getTomorrowDateStr().slice(8, 10)}/${getTomorrowDateStr().slice(5, 7)}`
                                : selectedDate === getTodayDateStr()
                                    ? `${getTodayDateStr().slice(8, 10)}/${getTodayDateStr().slice(5, 7)}`
                                    : selectedDate === getYesterdayDateStr()
                                        ? `${getYesterdayDateStr().slice(8, 10)}/${getYesterdayDateStr().slice(5, 7)}`
                                        : selectedDate;

                            return (
                                <div
                                    title={cutoffRulesActive ? `Corte programado hoy a las ${cutoffLabel}.` : 'Horario flexible activo en Ajustes (/admin/settings).'}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '8px',
                                        padding: '4px 10px',
                                        borderRadius: '8px',
                                        whiteSpace: 'nowrap',
                                        background: selectedDate === getTomorrowDateStr() ? '#ECFDF5' :
                                            selectedDate === getTodayDateStr() ? '#F0F9FF' :
                                            selectedDate === getYesterdayDateStr() ? '#FEF3C7' :
                                            selectedDate === 'history15' ? '#FAF5FF' : '#F8FAFC',
                                        border: `1px solid ${
                                            isImminent ? '#FCA5A5' :
                                            selectedDate === getTomorrowDateStr() ? '#6EE7B7' :
                                            selectedDate === getTodayDateStr() ? '#7DD3FC' :
                                            selectedDate === getYesterdayDateStr() ? '#FCD34D' :
                                            selectedDate === 'history15' ? '#D8B4FE' : '#CBD5E1'
                                        }`,
                                        boxShadow: isImminent ? '0 0 8px rgba(239, 68, 68, 0.25)' : '0 1px 2px rgba(0, 0, 0, 0.04)',
                                        fontSize: '0.72rem',
                                        fontWeight: '800',
                                        color: selectedDate === getTomorrowDateStr() ? '#065F46' :
                                            selectedDate === getTodayDateStr() ? '#075985' :
                                            selectedDate === getYesterdayDateStr() ? '#92400E' :
                                            selectedDate === 'history15' ? '#5B21B6' : '#1E293B',
                                    }}
                                >
                                    {selectedDate === getTomorrowDateStr() ? <Sparkles size={14} strokeWidth={2.4} /> :
                                     selectedDate === getTodayDateStr() ? <Truck size={14} strokeWidth={2.4} /> :
                                     selectedDate === getYesterdayDateStr() ? <History size={14} strokeWidth={2.4} /> :
                                     <Calendar size={14} strokeWidth={2.4} />}
                                    <span>
                                        {selectedDate === getTomorrowDateStr() ? `Mañana (${shortTargetDate})` :
                                         selectedDate === getTodayDateStr() ? `Hoy (${shortTargetDate})` :
                                         selectedDate === getYesterdayDateStr() ? `Ayer (${shortTargetDate})` :
                                         selectedDate === 'history15' ? 'Historial 15d' : shortTargetDate}
                                        {' · '}{filteredOrders.length} listos
                                    </span>
                                    <span style={{ opacity: 0.35 }}>|</span>
                                    {!cutoffRulesActive ? (
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#047857' }}>
                                            <Clock size={13} /> Sin límite ({cutoffLabel})
                                        </span>
                                    ) : diffMs <= 0 ? (
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#475569' }}>
                                            <Lock size={13} /> Corte {cutoffLabel}
                                        </span>
                                    ) : (
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', color: isImminent ? '#991B1B' : 'inherit' }}>
                                            <Clock size={13} />
                                            <span style={{ fontFamily: 'monospace, monospace', fontWeight: '900', backgroundColor: 'rgba(255,255,255,0.85)', padding: '1px 5px', borderRadius: '4px' }}>
                                                {pad(hours)}:{pad(minutes)}:{pad(seconds)}
                                            </span>
                                            <span style={{ opacity: 0.85 }}>({cutoffLabel})</span>
                                        </span>
                                    )}
                                </div>
                            );
                        })()}

                        {/* ALERTA DE DUPLICADOS EN FILA 1 (PARA NO DESBORDAR LA BARRA DE HERRAMIENTAS) */}
                        {activeTab === 'orders' && duplicateOrdersCount > 0 && (
                            <button
                                type="button"
                                onClick={() => setSearchTerm(searchTerm === '@duplicado' ? '' : '@duplicado')}
                                style={{
                                    backgroundColor: searchTerm === '@duplicado' ? '#991B1B' : '#DC2626',
                                    color: '#FFFFFF',
                                    border: '1px solid #B91C1C',
                                    borderRadius: '8px',
                                    padding: '4px 10px',
                                    fontSize: '0.72rem',
                                    fontWeight: '900',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    whiteSpace: 'nowrap',
                                    boxShadow: '0 1px 4px rgba(220, 38, 38, 0.3)',
                                    flexShrink: 0
                                }}
                                title="Filtrar pedidos duplicados (mismo cliente, fecha y sede)"
                            >
                                <AlertTriangle size={13} color="#FFFFFF" strokeWidth={2.8} />
                                <span>{duplicateOrdersCount} DUPLICADO(S)</span>
                            </button>
                        )}


                    </div>

                    {activeTab === 'orders' && (
                        <>
                        {activeDigitalBatchBanner && (
                            <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '10px',
                                flexWrap: 'wrap',
                                padding: '0.55rem 0.9rem',
                                marginBottom: '0.55rem',
                                borderRadius: '10px',
                                backgroundColor: '#ECFDF5',
                                border: '1px solid #6EE7B7',
                                color: '#065F46',
                                fontSize: '0.78rem',
                                fontWeight: 700
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                    <CheckCircle2 size={16} color="#059669" />
                                    <span style={{ fontWeight: 900 }}>Turno Digital Activo</span>
                                    <span style={{ color: '#047857' }}>
                                        · {activeDigitalBatchBanner.count} pedidos · {(activeDigitalBatchBanner.totalKg / 1000).toFixed(2)} TON
                                        {activeDigitalBatchBanner.maxSpace > 0 ? ` · Espacios 1–${activeDigitalBatchBanner.maxSpace}` : ''}
                                    </span>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <Link
                                        href={`/ops/picking/dashboard?date=${activeDigitalBatchBanner.date}`}
                                        style={{ color: '#047857', fontWeight: 900, textDecoration: 'none', fontSize: '0.75rem' }}
                                    >
                                        Ver Avance en Planta →
                                    </Link>
                                    <button
                                        type="button"
                                        onClick={() => setActiveDigitalBatchBanner(null)}
                                        aria-label="Cerrar aviso de turno activo"
                                        style={{ background: 'none', border: 'none', color: '#047857', cursor: 'pointer', padding: '2px', display: 'flex' }}
                                    >
                                        <X size={14} />
                                    </button>
                                </div>
                            </div>
                        )}
                        {/* UNIFIED SLENDER CONTROL BAR */}
                        <div style={{ 

                            display: 'flex', 
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            gap: '1rem', 
                            backgroundColor: 'white', 
                            padding: '0.4rem 0.6rem', 
                            borderRadius: '10px', 
                            boxShadow: '0 2px 4px rgba(0,0,0,0.03)',
                            border: '1px solid #E5E7EB'
                        }}>



                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flex: 1, minWidth: 0 }}>
                        {/* Selector Integrado de Fecha de Entrega */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '5px' }}>
                            <div
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    height: '38px',
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#FFFFFF',
                                    overflow: 'hidden',
                                    cursor: 'pointer',
                                    boxSizing: 'border-box'
                                }}
                                onClick={(e) => {
                                    const input = e.currentTarget.querySelector('input');
                                    if (input) (input as any).showPicker?.();
                                }}
                                title="Seleccionar fecha de entrega"
                            >
                                <span style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    padding: '0 8px',
                                    height: '100%',
                                    backgroundColor: '#FFFFFF'
                                }}>
                                    <Calendar size={13} strokeWidth={1.7} style={{ marginRight: '4px', color: THEME.colors.primary, flexShrink: 0 }} />
                                    <input
                                        type="date"
                                        className="clean-date-input"
                                        value={['history15', 'all'].includes(selectedDate) ? '' : selectedDate}
                                        onChange={(e) => setSelectedDate(e.target.value)}
                                        style={{
                                            border: 'none',
                                            background: 'transparent',
                                            fontSize: '0.78rem',
                                            fontWeight: '800',
                                            color: '#0F172A',
                                            outline: 'none',
                                            cursor: 'pointer',
                                            width: '106px'
                                        }}
                                    />
                                </span>
                            </div>

                            {/* Button: Mañana (Corte Activo) */}
                            <button 
                                onClick={() => setSelectedDate(getTomorrowDateStr())}
                                style={{
                                    height: '38px',
                                    padding: '0 10px',
                                    borderRadius: '8px',
                                    border: selectedDate === getTomorrowDateStr() ? `2px solid ${THEME.colors.primary}` : '1px solid #E2E8F0',
                                    backgroundColor: selectedDate === getTomorrowDateStr() ? '#ECFDF5' : '#F8FAFC',
                                    fontSize: '0.75rem',
                                    fontWeight: '900',
                                    color: selectedDate === getTomorrowDateStr() ? '#065F46' : '#475569',
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    boxShadow: selectedDate === getTomorrowDateStr() ? '0 2px 4px rgba(16, 185, 129, 0.15)' : 'none',
                                    transition: 'all 0.15s'
                                }}
                                title="Ver pedidos programados para entregar MAÑANA"
                            >
                                <Star size={13} fill="currentColor" />
                                <span>Mañana</span>
                                {((selectedDate === getTomorrowDateStr() ? orders.length : dateCounts.tomorrow) > 0) && (
                                    <span style={{
                                        padding: '1px 5px',
                                        borderRadius: '4px',
                                        fontSize: '0.65rem',
                                        fontWeight: '800',
                                        backgroundColor: selectedDate === getTomorrowDateStr() ? 'rgba(6, 95, 70, 0.2)' : '#E2E8F0',
                                        color: selectedDate === getTomorrowDateStr() ? '#065F46' : '#475569'
                                    }}>
                                        {selectedDate === getTomorrowDateStr() ? orders.length : dateCounts.tomorrow}
                                    </span>
                                )}
                            </button>

                            {/* Button: Hoy (En Ruta) */}
                            <button 
                                onClick={() => setSelectedDate(getTodayDateStr())}
                                style={{
                                    height: '38px',
                                    padding: '0 9px',
                                    borderRadius: '8px',
                                    border: selectedDate === getTodayDateStr() ? '2px solid #0284C7' : '1px solid #E2E8F0',
                                    backgroundColor: selectedDate === getTodayDateStr() ? '#E0F2FE' : '#F8FAFC',
                                    fontSize: '0.75rem',
                                    fontWeight: '800',
                                    color: selectedDate === getTodayDateStr() ? '#0369A1' : '#64748B',
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    boxShadow: selectedDate === getTodayDateStr() ? '0 2px 4px rgba(2, 132, 199, 0.15)' : 'none',
                                    transition: 'all 0.15s'
                                }}
                                title="Ver pedidos programados para entregar HOY (Monitoreo en tiempo real)"
                            >
                                <span>Hoy</span>
                                {((selectedDate === getTodayDateStr() ? orders.length : dateCounts.today) > 0) && (
                                    <span style={{
                                        padding: '1px 5px',
                                        borderRadius: '4px',
                                        fontSize: '0.65rem',
                                        fontWeight: '800',
                                        backgroundColor: selectedDate === getTodayDateStr() ? '#0284C7' : '#DCFCE7',
                                        color: selectedDate === getTodayDateStr() ? '#FFFFFF' : '#166534'
                                    }}>
                                        {selectedDate === getTodayDateStr() ? orders.length : dateCounts.today}
                                    </span>
                                )}
                            </button>

                            {/* Button: Ayer */}
                            <button 
                                onClick={() => setSelectedDate(getYesterdayDateStr())}
                                style={{
                                    height: '38px',
                                    padding: '0 9px',
                                    borderRadius: '8px',
                                    border: selectedDate === getYesterdayDateStr() ? '2px solid #D97706' : '1px solid #E2E8F0',
                                    backgroundColor: selectedDate === getYesterdayDateStr() ? '#FEF3C7' : '#F8FAFC',
                                    fontSize: '0.75rem',
                                    fontWeight: '800',
                                    color: selectedDate === getYesterdayDateStr() ? '#92400E' : '#64748B',
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    transition: 'all 0.15s'
                                }}
                                title="Ver pedidos entregados AYER"
                            >
                                <span>Ayer</span>
                                {dateCounts.yesterday > 0 && (
                                    <span style={{
                                        padding: '1px 5px',
                                        borderRadius: '4px',
                                        fontSize: '0.65rem',
                                        fontWeight: '800',
                                        backgroundColor: selectedDate === getYesterdayDateStr() ? '#D97706' : '#E2E8F0',
                                        color: selectedDate === getYesterdayDateStr() ? '#FFFFFF' : '#475569'
                                    }}>
                                        {dateCounts.yesterday}
                                    </span>
                                )}
                            </button>

                            {/* Button: Historial (15 Días) */}
                            <button 
                                onClick={() => setSelectedDate('history15')}
                                style={{
                                    height: '38px',
                                    padding: '0 9px',
                                    borderRadius: '8px',
                                    border: selectedDate === 'history15' ? '2px solid #8B5CF6' : '1px solid #E2E8F0',
                                    backgroundColor: selectedDate === 'history15' ? '#F3E8FF' : '#F8FAFC',
                                    fontSize: '0.75rem',
                                    fontWeight: '800',
                                    color: selectedDate === 'history15' ? '#6B21A8' : '#64748B',
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    transition: 'all 0.15s'
                                }}
                                title="Consultar pedidos procesados en los últimos 15 días"
                            >
                                <History size={13} strokeWidth={2} />
                                <span>Historial</span>
                            </button>

                        </div>

                        {/* Superbuscador Omnibox Universal FruFresco (SDD Escenario 57 / EFE-1 / Escenario 473) */}
                        <GalleryOmnibox
                            value={searchTerm}
                            onChange={setSearchTerm}
                            placeholder="Buscar en TODAS las fechas y estados (#ID, OC/SOLPED, cliente, NIT, dirección)..."
                            filteredCount={filteredOrders.length}
                            totalCount={globalSearchOrders !== null ? filteredOrders.length : totalOrders}
                            style={{ flex: 1, minWidth: '140px', maxWidth: 'none' }}
                        />

                        {/* Info Button for Commands */}
                        <div 
                            onMouseEnter={() => setShowHelpTooltip(true)}
                            onMouseLeave={() => setShowHelpTooltip(false)}
                            style={{ 
                                position: 'relative',
                                width: '38px', 
                                height: '38px', 
                                borderRadius: '8px', 
                                backgroundColor: '#EFF6FF', 
                                color: '#2563EB', 
                                display: 'flex', 
                                alignItems: 'center', 
                                justifyContent: 'center', 
                                cursor: 'help',
                                border: '1px solid #DBEAFE',
                                fontSize: '0.9rem',
                                fontWeight: '900',
                                flexShrink: 0
                            }}
                        >
                            i
                            {showHelpTooltip && (
                                <div style={{
                                    position: 'absolute',
                                    top: '42px',
                                    right: '0',
                                    width: '280px',
                                    backgroundColor: '#1E293B',
                                    color: 'white',
                                    padding: '1rem',
                                    borderRadius: '12px',
                                    boxShadow: '0 10px 25px rgba(0,0,0,0.2)',
                                    zIndex: 1000,
                                    fontSize: '0.7rem',
                                    lineHeight: '1.4',
                                    pointerEvents: 'none',
                                    animation: 'fadeInUp 0.2s ease-out'
                                }}>
                                    <div style={{ fontWeight: '900', color: '#38BDF8', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <Zap size={13} style={{ color: '#38BDF8' }} /> COMANDOS RÁPIDOS (@)
                                    </div>
                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px' }}>
                                        <div>
                                            <b style={{ color: '#FCD34D' }}>@pendiente</b>: Recibidos<br/>
                                            <b style={{ color: '#FCD34D' }}>@aprobado</b>: Aprobados<br/>
                                            <b style={{ color: '#FCD34D' }}>@compra</b>: Compras<br/>
                                            <b style={{ color: '#FCD34D' }}>@b2b</b>: Corporativos
                                        </div>
                                        <div>
                                            <b style={{ color: '#FCD34D' }}>@b2c</b>: Hogares<br/>
                                            <b style={{ color: '#FCD34D' }}>@sin_gps</b>: Falta geo<br/>
                                            <b style={{ color: '#FCD34D' }}>@web</b>: De la App<br/>
                                            <b style={{ color: '#FCD34D' }}>@pago</b>: Pagados
                                        </div>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* Botón Unificado de Filtros FruFresco (SDD Escenario 427) */}
                        <div style={{ position: 'relative' }}>
                            <button
                                type="button"
                                onClick={() => setShowFiltersPopover(!showFiltersPopover)}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    padding: '0 0.6rem',
                                    height: '38px',
                                    borderRadius: '8px',
                                    border: (filterClientType || filterChannel || filterGps || filterStatus) ? '1.5px solid #0D7A57' : '1px solid #CBD5E1',
                                    backgroundColor: (filterClientType || filterChannel || filterGps || filterStatus) ? '#F0FDF4' : '#FFFFFF',
                                    color: (filterClientType || filterChannel || filterGps || filterStatus) ? '#0D7A57' : '#475569',
                                    fontWeight: '800',
                                    fontSize: '0.78rem',
                                    cursor: 'pointer',
                                    boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                                    transition: 'all 0.15s',
                                    flexShrink: 0
                                }}
                                title="Filtrar por tipo de cliente, canal de origen, GPS o estado"
                            >
                                <SlidersHorizontal size={14} strokeWidth={2.2} />
                                <span>Filtros</span>
                                {((filterClientType ? 1 : 0) + (filterChannel ? 1 : 0) + (filterGps ? 1 : 0) + (filterStatus ? 1 : 0)) > 0 && (
                                    <span style={{
                                        backgroundColor: '#0D7A57',
                                        color: '#FFFFFF',
                                        borderRadius: '10px',
                                        padding: '1px 6px',
                                        fontSize: '0.68rem',
                                        fontWeight: '900'
                                    }}>
                                        {(filterClientType ? 1 : 0) + (filterChannel ? 1 : 0) + (filterGps ? 1 : 0) + (filterStatus ? 1 : 0)}
                                    </span>
                                )}
                            </button>

                            {showFiltersPopover && (
                                <>
                                    <div 
                                        onClick={() => setShowFiltersPopover(false)} 
                                        style={{ position: 'fixed', inset: 0, zIndex: 110 }} 
                                    />
                                    <div 
                                        style={{
                                            position: 'absolute',
                                            top: '44px',
                                            right: 0,
                                            zIndex: 120,
                                            width: '320px',
                                            backgroundColor: '#FFFFFF',
                                            borderRadius: '12px',
                                            border: '1px solid #CBD5E1',
                                            boxShadow: '0 12px 28px rgba(0, 0, 0, 0.15)',
                                            padding: '1rem',
                                            display: 'flex',
                                            flexDirection: 'column',
                                            gap: '0.75rem'
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #F1F5F9', paddingBottom: '0.5rem' }}>
                                            <span style={{ fontWeight: '900', fontSize: '0.82rem', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <SlidersHorizontal size={14} color="#0D7A57" /> Filtros Operativos
                                            </span>
                                            {(filterClientType || filterChannel || filterGps || filterStatus) && (
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        setFilterClientType('');
                                                        setFilterChannel('');
                                                        setSelectedChannel('');
                                                        setFilterGps('');
                                                        setFilterStatus('');
                                                    }}
                                                    style={{
                                                        background: 'none',
                                                        border: 'none',
                                                        color: '#EF4444',
                                                        fontSize: '0.72rem',
                                                        fontWeight: '800',
                                                        cursor: 'pointer',
                                                        padding: 0
                                                    }}
                                                >
                                                    Limpiar todo
                                                </button>
                                            )}
                                        </div>

                                        {/* Filtro: Tipo de Cliente */}
                                        <div>
                                            <label style={{ fontSize: '0.70rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase', marginBottom: '4px', display: 'block' }}>
                                                Tipo de Cliente
                                            </label>
                                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
                                                {[
                                                    { id: '', label: 'Todos' },
                                                    { id: 'b2b', label: 'B2B' },
                                                    { id: 'b2c', label: 'B2C' }
                                                ].map(item => (
                                                    <button
                                                        key={item.id}
                                                        type="button"
                                                        onClick={() => setFilterClientType(item.id)}
                                                        style={{
                                                            padding: '5px 8px',
                                                            borderRadius: '6px',
                                                            border: filterClientType === item.id ? '1.5px solid #0D7A57' : '1px solid #E2E8F0',
                                                            backgroundColor: filterClientType === item.id ? '#ECFDF5' : '#F8FAFC',
                                                            color: filterClientType === item.id ? '#065F46' : '#475569',
                                                            fontSize: '0.72rem',
                                                            fontWeight: '800',
                                                            cursor: 'pointer'
                                                        }}
                                                    >
                                                        {item.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        {/* Filtro: Canal de Origen */}
                                        <div>
                                            <label style={{ fontSize: '0.70rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase', marginBottom: '4px', display: 'block' }}>
                                                Canal de Origen
                                            </label>
                                            <select
                                                value={filterChannel}
                                                onChange={(e) => {
                                                    setFilterChannel(e.target.value);
                                                    setSelectedChannel(e.target.value);
                                                }}
                                                style={{
                                                    width: '100%',
                                                    padding: '6px 8px',
                                                    borderRadius: '6px',
                                                    border: '1px solid #CBD5E1',
                                                    fontSize: '0.76rem',
                                                    fontWeight: '700',
                                                    color: '#0F172A',
                                                    backgroundColor: '#FFFFFF',
                                                    outline: 'none'
                                                }}
                                            >
                                                <option value="">Todos los canales</option>
                                                <option value="web_b2b">Web Institucional (B2B)</option>
                                                <option value="web_b2c">Web Hogar (B2C)</option>
                                                <option value="email">Correo Electrónico</option>
                                                <option value="whatsapp">WhatsApp</option>
                                                <option value="phone">Teléfono</option>
                                                <option value="file_upload">Carga Masiva</option>
                                            </select>
                                        </div>

                                        {/* Filtro: GPS */}
                                        <div>
                                            <label style={{ fontSize: '0.70rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase', marginBottom: '4px', display: 'block' }}>
                                                Estado GPS
                                            </label>
                                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '4px' }}>
                                                {[
                                                    { id: '', label: 'Todos' },
                                                    { id: 'ok', label: 'GPS OK' },
                                                    { id: 'missing', label: 'Sin GPS' }
                                                ].map(item => (
                                                    <button
                                                        key={item.id}
                                                        type="button"
                                                        onClick={() => setFilterGps(item.id)}
                                                        style={{
                                                            padding: '5px 8px',
                                                            borderRadius: '6px',
                                                            border: filterGps === item.id ? '1.5px solid #0D7A57' : '1px solid #E2E8F0',
                                                            backgroundColor: filterGps === item.id ? '#ECFDF5' : '#F8FAFC',
                                                            color: filterGps === item.id ? '#065F46' : '#475569',
                                                            fontSize: '0.72rem',
                                                            fontWeight: '800',
                                                            cursor: 'pointer'
                                                        }}
                                                    >
                                                        {item.label}
                                                    </button>
                                                ))}
                                            </div>
                                        </div>

                                        {/* Filtro: Estado del Pedido */}
                                        <div>
                                            <label style={{ fontSize: '0.70rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase', marginBottom: '4px', display: 'block' }}>
                                                Estado del Pedido
                                            </label>
                                            <select
                                                value={filterStatus}
                                                onChange={(e) => setFilterStatus(e.target.value)}
                                                style={{
                                                    width: '100%',
                                                    padding: '6px 8px',
                                                    borderRadius: '6px',
                                                    border: '1px solid #CBD5E1',
                                                    fontSize: '0.76rem',
                                                    fontWeight: '700',
                                                    color: '#0F172A',
                                                    backgroundColor: '#FFFFFF',
                                                    outline: 'none'
                                                }}
                                            >
                                                <option value="">Todos los estados</option>
                                                <option value="para_compra">Compras / QA</option>
                                                <option value="pending_approval">Por Aprobar</option>
                                                <option value="approved">Aprobado</option>
                                                <option value="picking">En Preparación</option>
                                                <option value="shipped">Despachado</option>
                                                <option value="delivered">Entregado</option>
                                                <option value="cancelled">Cancelado</option>
                                                <option value="cobrar_puerta">Cobrar en puerta</option>
                                            </select>
                                        </div>
                                    </div>
                                </>
                            )}
                        </div>

                        {/* View Mode Toggle (Table / Cards Gallery) */}
                        <div style={{ display: 'flex', alignItems: 'center', backgroundColor: '#F1F5F9', borderRadius: '8px', padding: '3px', gap: '2px', border: '1px solid #E2E8F0', flexShrink: 0 }}>
                            <button
                                type="button"
                                onClick={() => setViewMode('table')}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    padding: '6px 8px',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: viewMode === 'table' ? '#FFFFFF' : 'transparent',
                                    color: viewMode === 'table' ? '#0F172A' : '#64748B',
                                    fontWeight: viewMode === 'table' ? '800' : '600',
                                    fontSize: '0.74rem',
                                    cursor: 'pointer',
                                    boxShadow: viewMode === 'table' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                    transition: 'all 0.15s'
                                }}
                                title="Vista Lista / Tabla"
                                aria-label="Vista Lista / Tabla"
                            >
                                <List size={15} strokeWidth={2.2} />
                            </button>
                            <button
                                type="button"
                                onClick={() => setViewMode('cards')}
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    padding: '6px 8px',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: viewMode === 'cards' ? '#FFFFFF' : 'transparent',
                                    color: viewMode === 'cards' ? '#0F172A' : '#64748B',
                                    fontWeight: viewMode === 'cards' ? '800' : '600',
                                    fontSize: '0.74rem',
                                    cursor: 'pointer',
                                    boxShadow: viewMode === 'cards' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                    transition: 'all 0.15s'
                                }}
                                title="Vista Galería (Cuadrícula)"
                                aria-label="Vista Galería (Cuadrícula)"
                            >
                                <Grid size={15} strokeWidth={2.2} />
                            </button>
                        </div>

                        {/* Exportar Relación de Documentos (.xlsx) - Formato Operacional Oficial */}
                        <button
                            type="button"
                            onClick={handleExportRelacionDocumentos}
                            disabled={isExportingRelacion}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                height: '38px',
                                padding: '0 10px',
                                backgroundColor: '#ECFDF5',
                                color: '#065F46',
                                border: '1.5px solid #A7F3D0',
                                borderRadius: '8px',
                                fontSize: '0.74rem',
                                fontWeight: '800',
                                cursor: isExportingRelacion ? 'wait' : 'pointer',
                                boxShadow: '0 1px 2px rgba(16, 185, 129, 0.1)',
                                transition: 'all 0.15s ease',
                                whiteSpace: 'nowrap',
                                flexShrink: 0
                            }}
                            onMouseEnter={e => {
                                e.currentTarget.style.backgroundColor = '#059669';
                                e.currentTarget.style.color = '#FFFFFF';
                            }}
                            onMouseLeave={e => {
                                e.currentTarget.style.backgroundColor = '#ECFDF5';
                                e.currentTarget.style.color = '#065F46';
                            }}
                            title="Descargar planilla oficial de Relación de Documentos (.xlsx) para la fecha seleccionada"
                            aria-label="Descargar planilla oficial de Relación de Documentos (.xlsx)"
                        >
                            <FileSpreadsheet size={15} />
                            <span>{isExportingRelacion ? 'Exportando...' : 'Excel'}</span>
                        </button>

                        {/* Imprimir Remisiones Universales (Apto para pendientes + aprobados mixtos) */}
                        <a
                            href={(() => {
                                const dateParam = /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? selectedDate : getBogotaDateString();
                                return selectedOrders.size > 0
                                    ? `/admin/orders/contingency-print?mode=remissions&orderIds=${Array.from(selectedOrders).join(',')}&date=${dateParam}`
                                    : `/admin/orders/contingency-print?mode=remissions&date=${dateParam}`;
                            })()}
                            target="_blank"
                            rel="noreferrer"
                            onClick={(e) => {
                                const targetList = selectedOrders.size > 0
                                    ? orders.filter(o => selectedOrders.has(o.id))
                                    : filteredOrders;
                                if (!confirmMissingSplitSiblings(targetList)) {
                                    e.preventDefault();
                                }
                            }}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                height: '38px',
                                padding: '0 12px',
                                backgroundColor: '#EFF6FF',
                                color: '#1D4ED8',
                                border: '1.5px solid #BFDBFE',
                                borderRadius: '8px',
                                fontSize: '0.74rem',
                                fontWeight: '800',
                                textDecoration: 'none',
                                boxShadow: '0 1px 2px rgba(29, 78, 216, 0.08)',
                                whiteSpace: 'nowrap',
                                flexShrink: 0
                            }}
                            title={selectedOrders.size > 0
                                ? `Imprimir remisiones de los ${selectedOrders.size} pedido(s) seleccionados`
                                : 'Abrir centro de impresión de remisiones para la fecha seleccionada (incluye pendientes y en compra)'}
                        >
                            <Printer size={15} />
                            <span>{selectedOrders.size > 0 ? `Remisiones (${selectedOrders.size})` : 'Remisiones'}</span>
                        </a>

                        {/* New Order Button */}
                        <Link href="/admin/orders/create" style={{ 
                            backgroundColor: THEME.colors.primary, 
                            color: 'white', 
                            padding: '0 1rem', 
                            borderRadius: '8px', 
                            textDecoration: 'none',
                            fontWeight: '800', 
                            fontSize: '0.78rem',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '6px',
                            height: '38px',
                            whiteSpace: 'nowrap',
                            flexShrink: 0,
                            boxShadow: '0 1px 3px rgba(13, 122, 87, 0.2)',
                            transition: 'background-color 0.2s'
                        }} onMouseEnter={(e) => e.currentTarget.style.backgroundColor = THEME.colors.primaryHover}
                           onMouseLeave={(e) => e.currentTarget.style.backgroundColor = THEME.colors.primary}>
                            <Plus size={15} strokeWidth={2} /> Nuevo Pedido
                        </Link>

                    </div>
                </div>
                </>
                )}
                </div>



                {activeTab === 'orders' ? (
                    <>



                    
                    {/* Bulk Action Floating Bar (Placeholder for now) */}
                    {selectedOrders.size > 0 && (
                        <div style={{ 
                            position: 'fixed', 
                            bottom: '2.2rem', 
                            left: '50%', 
                            transform: 'translateX(-50%)', 
                            backgroundColor: '#FFFFFF', 
                            color: '#0F172A', 
                            padding: '0.65rem 1.1rem 0.65rem 1.4rem', 
                            borderRadius: '100px', 
                            border: '1px solid #CBD5E1',
                            boxShadow: '0 20px 40px -8px rgba(15, 23, 42, 0.25), 0 0 0 1px rgba(15, 23, 42, 0.08), 0 4px 10px -2px rgba(15, 23, 42, 0.06)', 
                            zIndex: 1000,
                            display: 'flex',
                            alignItems: 'center',
                            gap: '1.2rem',
                            animation: 'slideUp 0.25s ease-out'
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', borderRight: '1px solid #E2E8F0', paddingRight: '1.1rem' }}>
                                <span style={{ 
                                    backgroundColor: '#ECFDF5', 
                                    color: '#065F46', 
                                    fontWeight: '900', 
                                    fontSize: '0.88rem', 
                                    padding: '3px 10px', 
                                    borderRadius: '100px', 
                                    border: '1.5px solid #10B981',
                                    boxShadow: '0 1px 3px rgba(16, 185, 129, 0.2)'
                                }}>
                                    {selectedOrders.size}
                                </span>
                                <span style={{ fontWeight: '800', fontSize: '0.85rem', color: '#0F172A' }}>
                                    Seleccionados
                                </span>
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <button 
                                    onClick={handleOpenLogisticsLaunch}
                                    disabled={updateLoading}
                                    style={{
                                        backgroundColor: THEME.colors.primary,
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: '100px',
                                        padding: '0.65rem 1.4rem',
                                        fontWeight: '900',
                                        fontSize: '0.88rem',
                                        cursor: updateLoading ? 'wait' : 'pointer',
                                        boxShadow: '0 4px 14px rgba(13, 122, 87, 0.4)',
                                        opacity: updateLoading ? 0.7 : 1,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '7px',
                                        transition: 'all 0.15s ease'
                                    }}
                                    onMouseEnter={e => e.currentTarget.style.backgroundColor = THEME.colors.primaryHover}
                                    onMouseLeave={e => e.currentTarget.style.backgroundColor = THEME.colors.primary}
                                >
                                    {updateLoading ? (
                                        <>
                                            <Loader2 size={16} className="animate-spin" />
                                            <span>Procesando...</span>
                                        </>
                                    ) : (
                                        <>
                                            <Truck size={16} strokeWidth={2.4} />
                                            <span>Enviar a Proceso Logístico</span>
                                        </>
                                    )}
                                </button>
                                <button 
                                    onClick={() => setSelectedOrders(new Set())}
                                    style={{
                                        backgroundColor: '#F8FAFC',
                                        color: '#64748B',
                                        border: '1px solid #CBD5E1',
                                        borderRadius: '100px',
                                        padding: '0.65rem 1.1rem',
                                        fontWeight: '700',
                                        fontSize: '0.82rem',
                                        cursor: 'pointer',
                                        transition: 'all 0.15s ease'
                                    }}
                                    onMouseEnter={e => { e.currentTarget.style.backgroundColor = '#F1F5F9'; e.currentTarget.style.color = '#0F172A'; }}
                                    onMouseLeave={e => { e.currentTarget.style.backgroundColor = '#F8FAFC'; e.currentTarget.style.color = '#64748B'; }}
                                >
                                    Cancelar
                                </button>
                            </div>
                            <style>{`
                                @keyframes slideUp {
                                    from { transform: translate(-50%, 100%); opacity: 0; }
                                    to { transform: translate(-50%, 0); opacity: 1; }
                                }
                            `}</style>
                        </div>

                    )}




                {/* Loading */}
                {(loading || (filterStatus === 'cancelled' && loadingCancelled)) && (
                    <div style={{ textAlign: 'center', padding: '3rem', backgroundColor: 'white', borderRadius: '12px' }}>
                        <div style={{ color: THEME.colors.primary, marginBottom: '1rem', display: 'flex', justifyContent: 'center' }}><RefreshCw size={48} strokeWidth={1.5} className="animate-spin" /></div>
                        <div style={{ color: '#64748B' }}>Cargando pedidos...</div>
                    </div>
                )}

                {/* Empty */}
                {!loading && !(filterStatus === 'cancelled' && loadingCancelled) && filteredOrders.length === 0 && (
                    <div style={{ textAlign: 'center', padding: '3.5rem 2rem', backgroundColor: 'white', borderRadius: '16px', border: '1px solid #E2E8F0', boxShadow: '0 4px 12px rgba(0,0,0,0.02)', margin: '1rem 0' }}>
                        <div style={{ color: '#94A3B8', marginBottom: '1rem', display: 'flex', justifyContent: 'center' }}>
                            <PackageOpen size={54} strokeWidth={1.2} />
                        </div>
                        <div style={{ color: '#0F172A', fontWeight: '800', fontSize: '0.95rem', marginBottom: '0.4rem' }}>
                            No se encontraron pedidos con estos criterios
                        </div>
                        <div style={{ color: '#64748B', fontSize: '0.85rem', marginBottom: '1.5rem', maxWidth: '480px', margin: '0 auto 1.5rem' }}>
                            {selectedDate && selectedDate !== 'all'
                                ? `No hay entregas registradas para la fecha seleccionada (${selectedDate}). Puedes consultar los pedidos de hoy o ver todas las fechas.`
                                : 'Intenta ajustar tus criterios de búsqueda o limpiar los filtros activos.'}
                        </div>
                        <div style={{ display: 'flex', gap: '10px', justifyContent: 'center', flexWrap: 'wrap' }}>
                            <button 
                                onClick={() => {
                                    const todayStr = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
                                    setSelectedDate(todayStr);
                                }}
                                style={{ backgroundColor: THEME.colors.primary, color: 'white', border: 'none', padding: '0.6rem 1.2rem', borderRadius: '8px', fontWeight: '800', fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                            >
                                <Calendar size={14} /> Ver Pedidos de Hoy
                            </button>
                            <button 
                                onClick={() => setSelectedDate('all')}
                                style={{ backgroundColor: '#EEF2FF', color: '#4F46E5', border: '1px solid #C7D2FE', padding: '0.6rem 1.2rem', borderRadius: '8px', fontWeight: '800', fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                            >
                                <Globe size={14} /> Ver Pedidos de Todas las Fechas
                            </button>
                            {hasActiveFilters && (
                                <button 
                                    onClick={clearAllFilters}
                                    style={{ backgroundColor: '#FEE2E2', color: '#DC2626', border: '1px solid #FCA5A5', padding: '0.6rem 1.2rem', borderRadius: '8px', fontWeight: '800', fontSize: '0.8rem', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '6px' }}
                                >
                                    <X size={14} /> Limpiar Filtros
                                </button>
                            )}
                        </div>
                    </div>
                )}

                {/* Barra de Filtros Activos y Totales */}
                {hasActiveFilters && (
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0', padding: '0.6rem 1rem', borderRadius: '10px', marginBottom: '1rem', flexWrap: 'wrap', gap: '0.5rem' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                            <span style={{ fontSize: '0.75rem', fontWeight: '800', color: '#15803D', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <Filter size={14} /> Filtros Activos:
                            </span>
                            {filterClientType && (
                                <span style={{ fontSize: '0.7rem', backgroundColor: '#DCFCE7', color: '#166534', padding: '2px 8px', borderRadius: '12px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    Tipo: {filterClientType === 'b2b' ? 'Institucional' : 'Hogar'}
                                    <X size={12} style={{ cursor: 'pointer' }} onClick={() => setFilterClientType('')} />
                                </span>
                            )}
                            {filterGps && (
                                <span style={{ fontSize: '0.7rem', backgroundColor: '#DCFCE7', color: '#166534', padding: '2px 8px', borderRadius: '12px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    GPS: {filterGps === 'ok' ? 'GPS OK' : 'SIN GPS'}
                                    <X size={12} style={{ cursor: 'pointer' }} onClick={() => setFilterGps('')} />
                                </span>
                            )}
                            {(filterChannel || selectedChannel) && (
                                <span style={{ fontSize: '0.7rem', backgroundColor: '#DCFCE7', color: '#166534', padding: '2px 8px', borderRadius: '12px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    Canal: {filterChannel || selectedChannel}
                                    <X size={12} style={{ cursor: 'pointer' }} onClick={() => { setFilterChannel(''); setSelectedChannel(''); }} />
                                </span>
                            )}
                            {filterStatus && (
                                <span style={{ fontSize: '0.7rem', backgroundColor: '#DCFCE7', color: '#166534', padding: '2px 8px', borderRadius: '12px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    Estado: {filterStatus === 'cobrar_puerta' ? 'Cobrar en Puerta' : getStatusLabel(filterStatus)}
                                    <X size={12} style={{ cursor: 'pointer' }} onClick={() => setFilterStatus('')} />
                                </span>
                            )}
                            {searchTerm && (
                                <span style={{ fontSize: '0.7rem', backgroundColor: '#DCFCE7', color: '#166534', padding: '2px 8px', borderRadius: '12px', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                    {globalSearchOrders !== null ? 'Búsqueda Global (todas las fechas/estados)' : 'Texto'}: "{searchTerm}" {isGlobalSearching ? '...' : ''}
                                    <X size={12} style={{ cursor: 'pointer' }} onClick={() => setSearchTerm('')} />
                                </span>
                            )}
                            <span style={{ fontSize: '0.75rem', fontWeight: '700', color: '#475569', marginLeft: '6px' }}>
                                ({filteredMetrics.count} pedidos • Total: {formatMoney(filteredMetrics.totalMoney)})
                            </span>
                        </div>
                        <button 
                            onClick={clearAllFilters}
                            style={{ fontSize: '0.7rem', fontWeight: '800', color: '#DC2626', backgroundColor: '#FEE2E2', border: '1px solid #FCA5A5', padding: '4px 10px', borderRadius: '6px', cursor: 'pointer' }}
                        >
                            Limpiar Todo
                        </button>
                    </div>
                )}

                {/* Backdrop global para cerrar dropdowns de encabezado */}
                {openHeaderDropdown && (
                    <div 
                        onClick={() => setOpenHeaderDropdown(null)} 
                        onMouseDown={() => setOpenHeaderDropdown(null)} style={{ position: 'fixed', inset: 0, zIndex: 90, backgroundColor: 'transparent' }} 
                    />
                )}

                {/* List View (Conditional) */}
                {!loading && !(filterStatus === 'cancelled' && loadingCancelled) && filteredOrders.length > 0 && (
                    <>
                        {viewMode === 'table' ? (
                            <div style={{ backgroundColor: THEME.colors.surface, borderRadius: THEME.radius.lg, overflow: 'visible', boxShadow: THEME.shadow.sm, border: `1px solid ${THEME.colors.border}` }}>
                                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, textAlign: 'left' }}>
                                    <thead style={{ position: 'sticky', top: `${85 + dockHeight}px`, zIndex: openHeaderDropdown ? 95 : 35, backgroundColor: '#F1F5F9' }}>
                                        <tr style={{ backgroundColor: '#F1F5F9', borderBottom: '2px solid #CBD5E1', boxShadow: '0 4px 6px -1px rgba(0,0,0,0.04)' }}>




                                            <th style={{ position: 'sticky', top: `${85 + dockHeight}px`, zIndex: openHeaderDropdown ? 95 : 35, padding: '0.85rem 0.75rem', width: '13%', textAlign: 'left', backgroundColor: '#F1F5F9', borderBottom: '2px solid #CBD5E1', borderTopLeftRadius: THEME.radius.lg, ...THEME.typography?.tableHeader }}>
                                                <div 
                                                    onClick={() => handleSort('id')}
                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer', userSelect: 'none', color: sortField === 'id' ? THEME.colors.primary : '#0F172A' }}
                                                    title="Ordenar por ID / Fecha"
                                                >
                                                    <span>ID / TIPO</span>
                                                    {sortField === 'id' ? (
                                                        sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.8} /> : <ArrowDown size={12} strokeWidth={2.8} />
                                                    ) : (
                                                        <ArrowUpDown size={11} strokeWidth={2} style={{ color: '#94A3B8' }} />
                                                    )}
                                                </div>
                                            </th>
                                            <th style={{ position: 'sticky', top: `${85 + dockHeight}px`, zIndex: openHeaderDropdown ? 95 : 35, padding: '0.85rem 0.75rem', width: '31%', textAlign: 'left', backgroundColor: '#F1F5F9', borderBottom: '2px solid #CBD5E1', ...THEME.typography?.tableHeader }}>
                                                <div 
                                                    onClick={() => handleSort('customer')}
                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer', userSelect: 'none', color: sortField === 'customer' ? THEME.colors.primary : '#0F172A' }}
                                                    title="Ordenar alfabéticamente por cliente"
                                                >
                                                    <span>CLIENTE / SEDE & CANAL</span>
                                                    {sortField === 'customer' ? (
                                                        sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.8} /> : <ArrowDown size={12} strokeWidth={2.8} />
                                                    ) : (
                                                        <ArrowUpDown size={11} strokeWidth={2} style={{ color: '#94A3B8' }} />
                                                    )}
                                                </div>
                                            </th>
                                            <th style={{ position: 'sticky', top: `${85 + dockHeight}px`, zIndex: openHeaderDropdown ? 95 : 35, padding: '0.85rem 0.75rem', width: '27%', textAlign: 'left', backgroundColor: '#F1F5F9', borderBottom: '2px solid #CBD5E1', ...THEME.typography?.tableHeader }}>
                                                <div 
                                                    onClick={() => handleSort('address')}
                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', cursor: 'pointer', userSelect: 'none', color: sortField === 'address' ? THEME.colors.primary : '#0F172A' }}
                                                    title="Ordenar por dirección de entrega"
                                                >
                                                    <span>DIRECCIÓN / GPS</span>
                                                    {sortField === 'address' ? (
                                                        sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.8} /> : <ArrowDown size={12} strokeWidth={2.8} />
                                                    ) : (
                                                        <ArrowUpDown size={11} strokeWidth={2} style={{ color: '#94A3B8' }} />
                                                    )}
                                                </div>
                                            </th>
                                            <th style={{ position: 'sticky', top: `${85 + dockHeight}px`, zIndex: openHeaderDropdown ? 95 : 35, padding: '0.85rem 0.65rem', width: '10%', textAlign: 'center', backgroundColor: '#F1F5F9', borderBottom: '2px solid #CBD5E1', ...THEME.typography?.tableHeader }}>
                                                <div 
                                                    onClick={() => handleSort('items')}
                                                    style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px', cursor: 'pointer', userSelect: 'none', width: '100%', color: sortField === 'items' ? THEME.colors.primary : '#0F172A' }}
                                                    title="Ordenar por peso y productos"
                                                >
                                                    <span>ITEMS / PESO</span>
                                                    {sortField === 'items' ? (
                                                        sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.8} /> : <ArrowDown size={12} strokeWidth={2.8} />
                                                    ) : (
                                                        <ArrowUpDown size={11} strokeWidth={2} style={{ color: '#94A3B8' }} />
                                                    )}
                                                </div>
                                            </th>
                                            <th style={{ position: 'sticky', top: `${85 + dockHeight}px`, zIndex: openHeaderDropdown ? 95 : 35, padding: '0.85rem 0.65rem', width: '15%', textAlign: 'right', backgroundColor: '#F1F5F9', borderBottom: '2px solid #CBD5E1', ...THEME.typography?.tableHeader }}>
                                                <div 
                                                    onClick={() => handleSort('total')}
                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', justifyContent: 'flex-end', width: '100%', cursor: 'pointer', userSelect: 'none', color: sortField === 'total' ? THEME.colors.primary : '#0F172A' }}
                                                    title="Ordenar por monto total"
                                                >
                                                    <span>VALOR & ESTADO</span>
                                                    {sortField === 'total' ? (
                                                        sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.8} /> : <ArrowDown size={12} strokeWidth={2.8} />
                                                    ) : (
                                                        <ArrowUpDown size={11} strokeWidth={2} style={{ color: '#94A3B8' }} />
                                                    )}
                                                </div>
                                            </th>
                                            <th style={{ position: 'sticky', top: `${85 + dockHeight}px`, zIndex: openHeaderDropdown ? 95 : 35, padding: '0.85rem 0.5rem', width: '4%', textAlign: 'center', backgroundColor: '#F1F5F9', borderBottom: '2px solid #CBD5E1', borderTopRightRadius: THEME.radius.lg }}>
                                                {(() => {
                                                    const launchableOrders = filteredOrders.filter(o => o.isComplete && ['pending_approval', 'pending', 'recibido'].includes(o.status));
                                                    const isAllSelected = launchableOrders.length > 0 && selectedOrders.size === launchableOrders.length;
                                                    return (
                                                        <input 
                                                            type="checkbox" 
                                                            checked={isAllSelected}
                                                            disabled={launchableOrders.length === 0}
                                                            onChange={toggleSelectAll}
                                                            style={{ 
                                                                cursor: launchableOrders.length > 0 ? 'pointer' : 'not-allowed',
                                                                opacity: launchableOrders.length > 0 ? 1 : 0.4 
                                                            }}
                                                            title={launchableOrders.length > 0 ? `Seleccionar ${launchableOrders.length} pedido(s) pendientes por procesar` : 'No hay pedidos pendientes por procesar'}
                                                        />
                                                    );
                                                })()}
                                            </th>



                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredOrders.map((order) => {
                                            const isB2B = order.type?.startsWith('b2b') || order.profiles?.role === 'b2b_client';
                                            const hasGPS = (order.latitude && order.longitude) || (order.profiles?.latitude && order.profiles?.longitude);
                                            const friendlyId = getFriendlyOrderId(order);
                                            const duplicateInfo = duplicatesMap.get(order.id);

                                            return (
                                                <tr key={order.id} 
                                                    onClick={() => handleOrderClick(order)}
                                                    style={{ 
                                                        borderBottom: '1px solid #F1F5F9', 
                                                        borderLeft: duplicateInfo ? '8px solid #DC2626' : !order.isComplete ? '4px solid #F43F5E' : '8px solid transparent',
                                                        transition: 'all 0.15s ease-in-out', 
                                                        cursor: 'pointer',
                                                        backgroundColor: duplicateInfo ? '#FEF2F2' : !order.isComplete ? '#FFF1F2' : 'transparent',
                                                        boxShadow: duplicateInfo ? 'inset 0 0 0 1px #FCA5A5' : 'none'
                                                    }}
                                                    onMouseEnter={(e) => e.currentTarget.style.backgroundColor = duplicateInfo ? '#FEE2E2' : !order.isComplete ? '#FFE4E6' : '#F9FAFB'}
                                                    onMouseLeave={(e) => e.currentTarget.style.backgroundColor = duplicateInfo ? '#FEF2F2' : !order.isComplete ? '#FFF1F2' : 'transparent'}
                                                >
                                                    <td style={{ padding: '0.75rem 0.85rem', verticalAlign: 'middle' }}>
                                                        <div style={{ fontWeight: '900', fontSize: '0.88rem', color: '#0F172A', letterSpacing: '-0.01em', lineHeight: '1.2' }}>
                                                            {friendlyId}
                                                        </div>
                                                        {order.created_at && (
                                                            <div style={{ fontSize: '0.66rem', color: '#475569', fontWeight: '600', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', whiteSpace: 'nowrap' }} title={`Creado: ${new Date(order.created_at).toLocaleString('es-CO', { timeZone: 'America/Bogota' })}`}>
                                                                    <Clock size={10} strokeWidth={2.2} style={{ color: '#0D7A57' }} />
                                                                    <span>{formatCreatedAt(order.created_at)}</span>
                                                                </span>
                                                                {order.delivery_date && (
                                                                    <span style={{ display: 'inline-flex', alignItems: 'center', backgroundColor: '#F1F5F9', color: '#334155', padding: '1px 5px', borderRadius: '4px', fontSize: '0.62rem', fontWeight: '800', whiteSpace: 'nowrap' }}>
                                                                        Ent: {order.delivery_date}
                                                                    </span>
                                                                )}
                                                                {(() => {
                                                                    const audit = getOrderLastAudit(order);
                                                                    if (!audit) return null;
                                                                    return (
                                                                        <span 
                                                                            title={audit.full}
                                                                            style={{ 
                                                                                display: 'inline-flex', 
                                                                                alignItems: 'center', 
                                                                                gap: '2px', 
                                                                                backgroundColor: audit.type === 'reassign' ? '#FEF3C7' : '#EFF6FF', 
                                                                                color: audit.type === 'reassign' ? '#92400E' : '#1D4ED8', 
                                                                                padding: '1px 5px', 
                                                                                borderRadius: '4px', 
                                                                                fontSize: '0.62rem', 
                                                                                fontWeight: '800', 
                                                                                border: `1px solid ${audit.type === 'reassign' ? '#FCD34D' : '#BFDBFE'}`,
                                                                                whiteSpace: 'nowrap',
                                                                                lineHeight: '1.2'
                                                                            }}
                                                                        >
                                                                            <Edit2 size={8} strokeWidth={2.5} /> {audit.label}
                                                                        </span>
                                                                    );
                                                                })()}
                                                            </div>
                                                        )}


                                                        <div style={{ marginTop: '4px', display: 'flex', flexWrap: 'wrap', gap: '4px', alignItems: 'center' }}>
                                                            {isB2B ? (
                                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.64rem', fontWeight: '800', color: '#4F46E5', backgroundColor: '#EEF2FF', padding: '1px 6px', borderRadius: '4px' }}>
                                                                    <Building2 size={10} strokeWidth={2} /> Institucional
                                                                </span>
                                                            ) : (
                                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.64rem', fontWeight: '800', color: '#BE185D', backgroundColor: '#FCE7F3', padding: '1px 6px', borderRadius: '4px' }}>
                                                                    <Home size={10} strokeWidth={2} /> Hogar
                                                                </span>
                                                            )}
                                                            {Array.isArray(order.warehouse_spaces) && order.warehouse_spaces.length > 0 && (
                                                                <span
                                                                    style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', fontSize: '0.64rem', fontWeight: '800', color: '#0369A1', backgroundColor: '#E0F2FE', border: '1px solid #BAE6FD', padding: '1px 6px', borderRadius: '4px' }}
                                                                    title={`Espacio físico asignado: ${formatSpaceLabel(order.warehouse_spaces)}`}
                                                                >
                                                                    <Layers size={10} strokeWidth={2.2} /> Espacio {formatSpaceLabel(order.warehouse_spaces)}
                                                                </span>
                                                            )}
                                                            {duplicateInfo && (
                                                                <span 
                                                                    title={duplicateInfo.alertMessage}
                                                                    style={{
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: '4px',
                                                                        backgroundColor: '#DC2626',
                                                                        color: '#FFFFFF',
                                                                        border: '1px solid #B91C1C',
                                                                        borderRadius: '5px',
                                                                        padding: '2px 8px',
                                                                        fontSize: '0.67rem',
                                                                        fontWeight: '900',
                                                                        letterSpacing: '0.01em',
                                                                        boxShadow: '0 2px 5px rgba(220, 38, 38, 0.35)'
                                                                    }}
                                                                >
                                                                    <AlertTriangle size={11} strokeWidth={3} style={{ color: '#FFFFFF' }} />
                                                                    <span>DUPLICADO #{duplicateInfo.otherFriendlyIds.join(', #')}</span>
                                                                </span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    {/* 2. CLIENTE / SEDE & CANAL */}
                                                    <td style={{ padding: '0.8rem 1rem' }}>
                                                        {(() => {
                                                            const { mainName, branchName } = parseCustomerHierarchy(order.customer_name);
                                                            return (
                                                                <div>
                                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                                                        <span style={{ fontWeight: '800', fontSize: '0.92rem', color: '#0F172A', letterSpacing: '-0.01em' }}>
                                                                            {mainName}
                                                                        </span>
                                                                        <SpecialClientBadge state={order.special_attention} />
                                                                    </div>

                                                                    {branchName && (
                                                                        <div style={{ marginTop: '2px' }}>
                                                                            <span style={{
                                                                                fontSize: '0.72rem',
                                                                                fontWeight: '800',
                                                                                color: '#4338CA',
                                                                                backgroundColor: '#EEF2FF',
                                                                                border: '1px solid #C7D2FE',
                                                                                padding: '1px 6px',
                                                                                borderRadius: '4px',
                                                                                display: 'inline-flex',
                                                                                alignItems: 'center',
                                                                                gap: '4px'
                                                                            }}>
                                                                                <Building2 size={10} strokeWidth={2} style={{ color: '#4F46E5' }} />
                                                                                <span>{branchName}</span>
                                                                            </span>
                                                                        </div>
                                                                    )}

                                                                    <div style={{ marginTop: '4px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                                        {getChannelBadge(order.origin_source, isB2B)}

                                                                        {order.customer_phone && (
                                                                            <span style={{ fontSize: '0.70rem', color: '#64748B', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                                <Phone size={10} strokeWidth={1.5} style={{ color: '#94A3B8' }} /> 
                                                                                {order.customer_phone}
                                                                            </span>
                                                                        )}

                                                                        {/* SPEC.md Escenario 432, 437 & 498: Señalización Cromática de Documento de Despacho (FAC-IMP, REM-$, REM-S/S) + Factura Emitida */}
                                                                        {(() => {
                                                                            const prof = Array.isArray(order.profiles) ? order.profiles[0] : (order.profiles || {});
                                                                            const isB2BProfile = prof?.role === 'b2b_client';
                                                                            const isHogarOrder = !isB2BProfile && (order.type === 'b2c' || order.type === 'b2c_wompi' || order.type === 'hogar' || prof?.role === 'b2c_client' || prof?.role === 'client' || (order.admin_notes && order.admin_notes.includes('CLIENTE HOGAR')));
                                                                            const rawDoc = isHogarOrder ? 'remission' : (order.logistics_data?.document_type_override || prof?.document_type || 'remission');
                                                                            const withPrices = isHogarOrder ? true : ((order.logistics_data?.remission_with_prices_override ?? prof?.remission_with_prices) !== false);
                                                                            const docBadge = getDocumentBadgeStyle(rawDoc, withPrices);
                                                                            const invObj = Array.isArray(order.billing_invoices) ? order.billing_invoices[0] : order.billing_invoices;

                                                                            return (
                                                                                <>
                                                                                    <span 
                                                                                        title={docBadge.title}
                                                                                        style={{
                                                                                            fontSize: '0.62rem',
                                                                                            fontWeight: '900',
                                                                                            backgroundColor: docBadge.bg,
                                                                                            color: docBadge.color,
                                                                                            border: `1px solid ${docBadge.border}`,
                                                                                            padding: '1px 6px',
                                                                                            borderRadius: '4px',
                                                                                            display: 'inline-flex',
                                                                                            alignItems: 'center',
                                                                                            gap: '3px',
                                                                                            letterSpacing: '0.02em',
                                                                                            boxShadow: rawDoc === 'invoice' ? '0 1px 2px rgba(239, 68, 68, 0.2)' : 'none'
                                                                                        }}
                                                                                    >
                                                                                        <FileText size={10} strokeWidth={2} />
                                                                                        {docBadge.label}
                                                                                    </span>
                                                                                    {invObj?.invoice_number && (
                                                                                        <span
                                                                                            title={`Factura emitida: ${invObj.invoice_number} (${invObj.status || 'pending'})`}
                                                                                            style={{
                                                                                                fontSize: '0.62rem',
                                                                                                fontWeight: '900',
                                                                                                backgroundColor: '#ECFDF5',
                                                                                                color: '#065F46',
                                                                                                border: '1px solid #6EE7B7',
                                                                                                padding: '1px 6px',
                                                                                                borderRadius: '4px',
                                                                                                display: 'inline-flex',
                                                                                                alignItems: 'center',
                                                                                                gap: '3px',
                                                                                                letterSpacing: '0.02em'
                                                                                            }}
                                                                                        >
                                                                                            <FileText size={10} strokeWidth={2.2} />
                                                                                            {invObj.invoice_number}
                                                                                        </span>
                                                                                    )}
                                                                                </>
                                                                            );
                                                                        })()}

                                                                        {(() => {
                                                                            const rep = getOrderReplacementInfo(order);
                                                                            if (!rep.isReplacement && !rep.childReplacementSequenceId) return null;
                                                                            if (rep.isReplacement) {
                                                                                return (
                                                                                    <Link
                                                                                        href={rep.parentOrderId ? `/admin/orders/${rep.parentOrderId}` : '#'}
                                                                                        onClick={(e) => e.stopPropagation()}
                                                                                        title={rep.parentSequenceId ? `Haga clic para ver el Pedido Padre #${rep.parentSequenceId}` : 'Reposición de Garantía ($0 COP)'}
                                                                                        style={{
                                                                                            backgroundColor: '#EEF2FF',
                                                                                            color: '#4338CA',
                                                                                            border: '1.2px solid #818CF8',
                                                                                            borderRadius: '5px',
                                                                                            padding: '1px 6px',
                                                                                            fontSize: '0.64rem',
                                                                                            fontWeight: '900',
                                                                                            display: 'inline-flex',
                                                                                            alignItems: 'center',
                                                                                            gap: '3px',
                                                                                            textDecoration: 'none'
                                                                                        }}
                                                                                    >
                                                                                        <RotateCcw size={9} strokeWidth={2.8} />
                                                                                        <span>{rep.parentSequenceId ? `HIJO DE #${rep.parentSequenceId}` : 'REPOSICIÓN ($0 COP)'}</span>
                                                                                    </Link>
                                                                                );
                                                                            }
                                                                            if (rep.childReplacementSequenceId) {
                                                                                return (
                                                                                    <Link
                                                                                        href={rep.childReplacementOrderId ? `/admin/orders/${rep.childReplacementOrderId}` : '#'}
                                                                                        onClick={(e) => e.stopPropagation()}
                                                                                        title={`Haga clic para ver el Pedido Hijo de Reposición #${rep.childReplacementSequenceId}`}
                                                                                        style={{
                                                                                            backgroundColor: '#ECFDF5',
                                                                                            color: '#047857',
                                                                                            border: '1.2px solid #6EE7B7',
                                                                                            borderRadius: '5px',
                                                                                            padding: '1px 6px',
                                                                                            fontSize: '0.64rem',
                                                                                            fontWeight: '900',
                                                                                            display: 'inline-flex',
                                                                                            alignItems: 'center',
                                                                                            gap: '3px',
                                                                                            textDecoration: 'none'
                                                                                        }}
                                                                                    >
                                                                                        <RotateCcw size={9} strokeWidth={2.8} />
                                                                                        <span>TIENE HIJO #{rep.childReplacementSequenceId}</span>
                                                                                    </Link>
                                                                                );
                                                                            }
                                                                            return null;
                                                                        })()}
                                                                        {(() => {
                                                                            const sChildren = splitChildrenByParentId.get(String(order.id)) || [];
                                                                            const sParent = splitParentByOrderId.get(String(order.id));
                                                                            if (sChildren.length === 0 && !sParent) return null;
                                                                            if (sParent) {
                                                                                const pLabel = sParent.sequence_id ? `#${sParent.sequence_id}` : `#${String(sParent.id).slice(0, 8)}`;
                                                                                return (
                                                                                    <span
                                                                                        title={`Remisión $0 fuera de acuerdo vinculada al Pedido Padre ${pLabel}`}
                                                                                        style={{
                                                                                            backgroundColor: '#FFFBEB',
                                                                                            color: '#B45309',
                                                                                            border: '1.2px solid #FCD34D',
                                                                                            borderRadius: '5px',
                                                                                            padding: '1px 6px',
                                                                                            fontSize: '0.64rem',
                                                                                            fontWeight: '900',
                                                                                            display: 'inline-flex',
                                                                                            alignItems: 'center',
                                                                                            gap: '3px',
                                                                                        }}
                                                                                    >
                                                                                        <Link2 size={9} strokeWidth={2.5} />
                                                                                        <span>HIJO $0 DE {pLabel}</span>
                                                                                    </span>
                                                                                );
                                                                            }
                                                                            const cLabels = sChildren.map((c: any) => (c.sequence_id ? `#${c.sequence_id}` : `#${String(c.id).slice(0, 8)}`)).join(', ');
                                                                            return (
                                                                                <span
                                                                                    title={`Este pedido tiene Remisión $0 hermana fuera de acuerdo (${cLabels})`}
                                                                                    style={{
                                                                                        backgroundColor: '#FEF3C7',
                                                                                        color: '#92400E',
                                                                                        border: '1.2px solid #F59E0B',
                                                                                        borderRadius: '5px',
                                                                                        padding: '1px 6px',
                                                                                        fontSize: '0.64rem',
                                                                                        fontWeight: '900',
                                                                                        display: 'inline-flex',
                                                                                        alignItems: 'center',
                                                                                        gap: '3px',
                                                                                    }}
                                                                                >
                                                                                    <Link2 size={9} strokeWidth={2.5} />
                                                                                    <span>INCLUYE REM. $0 ({cLabels})</span>
                                                                                </span>
                                                                            );
                                                                        })()}
                                                                        {order.logistics_data?.requires_remission_reprint === true && order.status !== 'cancelled' && (
                                                                            <a
                                                                                href={`/admin/orders/contingency-print?mode=remissions&orderIds=${order.id}&useLiveNet=1`}
                                                                                target="_blank"
                                                                                rel="noreferrer"
                                                                                onClick={(e) => e.stopPropagation()}
                                                                                title="Este pedido fue editado después de imprimir la remisión. Haz clic para reimprimir la versión actualizada."
                                                                                style={{
                                                                                    backgroundColor: '#FEF2F2',
                                                                                    color: '#B91C1C',
                                                                                    border: '1.4px solid #EF4444',
                                                                                    borderRadius: '5px',
                                                                                    padding: '1px 6px',
                                                                                    fontSize: '0.64rem',
                                                                                    fontWeight: '900',
                                                                                    display: 'inline-flex',
                                                                                    alignItems: 'center',
                                                                                    gap: '3px',
                                                                                    textDecoration: 'none',
                                                                                }}
                                                                            >
                                                                                <AlertTriangle size={9} strokeWidth={2.5} />
                                                                                <span>REIMPRIMIR REMISIÓN</span>
                                                                            </a>
                                                                        )}
                                                                    </div>
                                                                </div>
                                                            );
                                                        })()}
                                                    </td>

                                                    {/* 3. DIRECCIÓN & GPS */}
                                                    <td style={{ padding: '0.8rem 1rem' }}>
                                                        <div 
                                                            title={order.shipping_address || ''} 
                                                            style={{ fontSize: '0.82rem', color: '#1E293B', fontWeight: '600', maxWidth: '280px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                                                        >
                                                            {order.shipping_address || 'Sin dirección registrada'}
                                                        </div>
                                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '3px' }}>
                                                            {hasGPS ? (
                                                                <span style={{ fontSize: '0.65rem', color: '#059669', fontWeight: '900', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                    <MapPin size={11} strokeWidth={2} /> GPS OK
                                                                </span>
                                                            ) : (
                                                                <span style={{ fontSize: '0.65rem', color: '#9CA3AF', fontWeight: '700', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                    <AlertTriangle size={11} strokeWidth={2} /> SIN GPS
                                                                </span>
                                                            )}
                                                            {duplicateInfo && (
                                                                <span style={{
                                                                    fontSize: '0.65rem',
                                                                    fontWeight: '900',
                                                                    color: '#991B1B',
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '4px',
                                                                    backgroundColor: '#FEE2E2',
                                                                    padding: '2px 7px',
                                                                    borderRadius: '5px',
                                                                    border: '1.5px solid #F87171',
                                                                    boxShadow: '0 1px 2px rgba(220, 38, 38, 0.15)'
                                                                }} title={duplicateInfo.alertMessage}>
                                                                    <AlertTriangle size={10} strokeWidth={2.8} style={{ color: '#DC2626' }} />
                                                                    <span>{duplicateInfo.groupKey.startsWith('oc_') ? 'MISMA OC Y FECHA' : 'MISMA SEDE Y FECHA'}</span>
                                                                </span>
                                                            )}
                                                        </div>
                                                    </td>

                                                    {/* 4. ITEMS & PESO */}
                                                    <td style={{ padding: '0.8rem 1rem', textAlign: 'center' }}>
                                                        <div style={{ fontWeight: '800', color: '#0F172A', fontSize: '0.88rem' }}>
                                                            {formatNumber(order.total_weight_kg, 1)} kg
                                                        </div>
                                                        {order.item_count > 0 && (
                                                            <div style={{ fontSize: '0.68rem', color: '#64748B', fontWeight: '600', marginTop: '2px' }}>
                                                                {order.item_count} {order.item_count === 1 ? 'prod' : 'prods'}
                                                            </div>
                                                        )}
                                                    </td>

                                                    {/* 5. VALOR & ESTADO */}
                                                    <td style={{ padding: '0.8rem 1rem', textAlign: 'right' }}>
                                                        {(() => {
                                                            const rep = getOrderReplacementInfo(order);
                                                            const itemsList = Array.isArray(order.order_items) ? order.order_items : [];
                                                            const singleItem = itemsList.length === 1 ? itemsList[0] : null;
                                                            const singleItemName = `${singleItem?.products?.name || ''} ${singleItem?.nickname || ''}`.trim();
                                                            const isSingleSkuGift = Boolean(
                                                                singleItem && (
                                                                    Number(singleItem?.products?.accounting_id) === 1062 ||
                                                                    /\bobsequio\b/i.test(singleItemName)
                                                                )
                                                            );

                                                            return (
                                                                <div>
                                                                    <div style={{ fontWeight: '900', color: rep.isReplacement ? '#047857' : isSingleSkuGift ? '#7C3AED' : '#059669', fontSize: '0.94rem', fontVariantNumeric: 'tabular-nums', fontFamily: 'var(--font-outfit), sans-serif' }}>
                                                                        {rep.isReplacement ? '$0 COP' : formatMoney(order.total)}
                                                                    </div>
                                                                    <div style={{ marginTop: '4px', display: 'flex', justifyContent: 'flex-end', flexDirection: 'column', alignItems: 'flex-end', gap: '3px' }}>
                                                                        <div style={{
                                                                            padding: '2px 8px', borderRadius: '5px', fontSize: '0.65rem', fontWeight: '900',
                                                                            backgroundColor: order.status === 'cancelled' ? '#FEF2F2' : order.status === 'pending_approval' ? '#FEF3C7' : order.status === 'approved' ? '#DCFCE7' : order.status === 'delivered' ? '#ECFDF5' : '#F3F4F6',
                                                                            color: order.status === 'cancelled' ? '#991B1B' : order.status === 'pending_approval' ? '#92400E' : order.status === 'approved' ? '#15803D' : order.status === 'delivered' ? '#059669' : '#4B5563',
                                                                            border: order.status === 'cancelled' ? '1px solid #FCA5A5' : 'none',
                                                                            display: 'inline-block'
                                                                        }}>
                                                                            {getStatusLabel(order.status)}
                                                                        </div>
                                                                        {order.status === 'cancelled' && (() => {
                                                                            const cInfo = extractOrderCancellationInfo(order.logistics_data);
                                                                            if (!cInfo) return null;
                                                                            return (
                                                                                <span
                                                                                    title={cInfo.note ? `${cInfo.reason_label}: ${cInfo.note}` : cInfo.reason_label}
                                                                                    style={{
                                                                                        fontSize: '0.60rem',
                                                                                        fontWeight: '800',
                                                                                        color: '#B91C1C',
                                                                                        maxWidth: '175px',
                                                                                        overflow: 'hidden',
                                                                                        textOverflow: 'ellipsis',
                                                                                        whiteSpace: 'nowrap',
                                                                                    }}
                                                                                >
                                                                                    {cInfo.short_label || cInfo.reason_label}
                                                                                </span>
                                                                            );
                                                                        })()}
                                                                    </div>
                                                                </div>
                                                            );
                                                        })()}
                                                    </td>


                                                    <td style={{ padding: '1rem', textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                                                        {['pending_approval', 'pending', 'recibido'].includes(order.status) ? (
                                                            <input 
                                                                type="checkbox" 
                                                                checked={selectedOrders.has(order.id)}
                                                                disabled={!order.isComplete}
                                                                onChange={(e) => { e.stopPropagation(); toggleSelectOrder(order.id); }}
                                                                style={{ cursor: order.isComplete ? 'pointer' : 'not-allowed' }}
                                                            />
                                                        ) : (
                                                            <div 
                                                                title={order.status === 'cancelled' ? 'Pedido cancelado (solo lectura)' : 'Pedido bloqueado: ya se encuentra en el flujo de Compras / Logística'} 
                                                                style={{ 
                                                                    display: 'inline-flex', 
                                                                    alignItems: 'center', 
                                                                    justifyContent: 'center', 
                                                                    width: '20px', 
                                                                    height: '20px', 
                                                                    borderRadius: '50%',
                                                                    backgroundColor: '#F1F5F9',
                                                                    border: '1px solid #CBD5E1',
                                                                    color: '#94A3B8'
                                                                }}
                                                            >
                                                                <Lock size={11} strokeWidth={2.4} />
                                                            </div>
                                                        )}
                                                    </td>

                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>
                        ) : (
                            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))', gap: '1.2rem' }}>
                                {filteredOrders.map(order => (
                                    <OrderCard 
                                        key={order.id} 
                                        order={order} 
                                        isSelected={selectedOrders.has(order.id)}
                                        onToggleSelect={() => toggleSelectOrder(order.id)}
                                        onClick={() => handleOrderClick(order)} 
                                        duplicateInfo={duplicatesMap.get(order.id)}
                                        onPrintRemission={handlePrintSingleRemission}
                                        splitChildren={splitChildrenByParentId.get(String(order.id))}
                                        splitParent={splitParentByOrderId.get(String(order.id))}
                                        onCheckSplitSibling={() => confirmMissingSplitSiblings([order])}
                                    />
                                ))}
                            </div>
                        )}
                    </>
                )}

                <div style={{ textAlign: 'center', marginTop: '1rem', color: '#94A3B8', fontSize: '0.8rem', fontWeight: '700' }}>
                    {filteredOrders.length} pedido(s) encontrado(s) en {viewMode === 'table' ? 'vista lista' : 'vista cuadrícula'}
                </div>

                {/* Bulk Confirm Modal - FruFresco Light Design Manual System */}
                {showConfirmModal && (() => {
                    const selectedOrdersList = filteredOrders.filter(o => selectedOrders.has(o.id));
                    const unselectedOrdersCount = filteredOrders.length - selectedOrders.size;
                    const uniqueClients = new Set(selectedOrdersList.map(o => (o.customer_name || o.profiles?.company_name || o.profiles?.contact_name || o.id).trim())).size;

                    // Cálculo de destinos físicos reales (paradas de transporte en ruta)
                    const cleanDestAddress = (addr?: string | null) => {
                        if (!addr) return '';
                        return addr
                            .replace(/valor total del pedido[\s\S]*/i, '')
                            .toLowerCase()
                            .normalize('NFD')
                            .replace(/[\u0300-\u036f]/g, '')
                            .replace(/[^a-z0-9]/g, '')
                            .trim();
                    };

                    const isGenericAddr = (addr?: string | null) => {
                        const norm = cleanDestAddress(addr);
                        return !norm || norm.includes('registrada') || norm.includes('desconocid');
                    };

                    const uniqueDestinationsSet = new Set<string>();
                    selectedOrdersList.forEach(o => {
                        const clientName = (o.customer_name || o.profiles?.company_name || o.profiles?.contact_name || o.id).trim();
                        const rawAddr = o.shipping_address || o.profiles?.address || '';
                        const cleanedAddr = cleanDestAddress(rawAddr);

                        let destKey = '';
                        if (isGenericAddr(rawAddr)) {
                            destKey = `generic_${clientName}_${o.id}`;
                        } else {
                            // Agrupa por cliente y dirección física normalizada (35 caracteres base para tolerar sufijos de ciudad)
                            destKey = `${clientName.toLowerCase().replace(/[^a-z0-9]/g, '')}___${cleanedAddr.substring(0, 35)}`;
                        }
                        uniqueDestinationsSet.add(destKey);
                    });
                    const uniqueDestinations = uniqueDestinationsSet.size;

                    const b2bCount = selectedOrdersList.filter(o => o.type?.startsWith('b2b') || o.profiles?.role === 'b2b_client').length;
                    const b2cCount = selectedOrdersList.length - b2bCount;
                    const totalWeight = selectedOrdersList.reduce((sum, o) => sum + (o.total_weight_kg || 0), 0);
                    const totalValue = selectedOrdersList.reduce((sum, o) => sum + (o.total || 0), 0);
                    
                    return (
                        <div style={{
                            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                            backgroundColor: 'rgba(15, 23, 42, 0.65)',
                            display: 'flex', alignItems: 'center', justifyContent: 'center',
                            zIndex: 2000, backdropFilter: 'blur(6px)', padding: '1rem'
                        }} onClick={() => setShowConfirmModal(false)}>
                            <div style={{
                                backgroundColor: '#FFFFFF',
                                borderRadius: '20px',
                                width: '100%',
                                maxWidth: '840px',
                                maxHeight: '92vh',
                                overflowY: 'auto',
                                padding: '1.25rem 1.5rem',
                                boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.35), 0 0 0 1px rgba(15, 23, 42, 0.08)',
                                display: 'flex', flexDirection: 'column', gap: '0.85rem',
                                color: '#0F172A',
                                position: 'relative'
                            }} onClick={e => e.stopPropagation()}>

                                {/* 1. Encabezado Compacto SpaceX */}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #E2E8F0', paddingBottom: '0.75rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', color: THEME.colors.primary, flexShrink: 0 }}>
                                            <Sparkles size={20} strokeWidth={2.2} />
                                        </div>
                                        <div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                <h2 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '900', color: '#0F172A', letterSpacing: '-0.02em' }}>
                                                    Lanzamiento de Tanda Logística
                                                </h2>
                                                <span style={{ fontSize: '0.66rem', backgroundColor: '#ECFDF5', color: '#065F46', fontWeight: '800', padding: '2px 7px', borderRadius: '6px', border: '1px solid #A7F3D0' }}>
                                                    {(() => {
                                                        const todayStr = getBogotaDateString();
                                                        const tomorrowStr = getTomorrowDateStr();
                                                        const selectedDates = new Set(orders.filter(o => selectedOrders.has(o.id)).map(o => o.delivery_date));
                                                        const hasToday = selectedDates.has(todayStr);
                                                        const hasTomorrow = selectedDates.has(tomorrowStr);
                                                        if (hasToday && !hasTomorrow) return `HOY (${todayStr})`;
                                                        if (hasToday && hasTomorrow) return `HOY / MAÑANA (${todayStr} · ${tomorrowStr})`;
                                                        return `MAÑANA (${tomorrowStr})`;
                                                    })()}
                                                </span>
                                            </div>
                                            <p style={{ color: '#64748B', margin: '2px 0 0', fontSize: '0.74rem' }}>
                                                Consolidación de tanda y transición operativa hacia compras, alistamiento y ruta.
                                            </p>
                                        </div>
                                    </div>
                                    <button 
                                        onClick={() => setShowConfirmModal(false)}
                                        style={{ background: '#F1F5F9', border: 'none', borderRadius: '8px', padding: '6px', cursor: 'pointer', color: '#64748B', display: 'flex', alignItems: 'center' }}
                                        title="Cerrar ventana"
                                    >
                                        <X size={18} />
                                    </button>
                                </div>

                                {/* 2. Franja Unificada de Telemetría (Single-Decker HUD) */}
                                <div style={{
                                    display: 'grid',
                                    gridTemplateColumns: 'repeat(4, 1fr)',
                                    gap: '8px',
                                    backgroundColor: '#F8FAFC',
                                    border: '1px solid #E2E8F0',
                                    borderRadius: '12px',
                                    padding: '8px 12px'
                                }}>
                                    <div>
                                        <div style={{ fontSize: '0.65rem', color: '#64748B', fontWeight: '800', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                            <Package size={11} style={{ color: THEME.colors.primary }} /> Pedidos & Sedes
                                        </div>
                                        <div style={{ fontSize: '1.05rem', fontWeight: '900', color: '#0F172A', marginTop: '1px' }}>
                                            {selectedOrders.size} <span style={{ fontSize: '0.70rem', fontWeight: '700', color: '#64748B' }}>({uniqueDestinations} sedes)</span>
                                        </div>
                                    </div>

                                    <div>
                                        <div style={{ fontSize: '0.65rem', color: '#64748B', fontWeight: '800', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                            <Building2 size={11} style={{ color: '#4F46E5' }} /> Segmentación
                                        </div>
                                        <div style={{ fontSize: '1.05rem', fontWeight: '900', color: '#4338CA', marginTop: '1px' }}>
                                            {b2bCount} <span style={{ fontSize: '0.70rem', fontWeight: '700', color: '#64748B' }}>B2B • {b2cCount} B2C</span>
                                        </div>
                                    </div>

                                    <div>
                                        <div style={{ fontSize: '0.65rem', color: '#64748B', fontWeight: '800', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                            <Scale size={11} style={{ color: '#D97706' }} /> Peso Estimado
                                        </div>
                                        <div style={{ fontSize: '1.05rem', fontWeight: '900', color: '#B45309', marginTop: '1px' }}>
                                            {formatNumber(totalWeight, 1)} <span style={{ fontSize: '0.70rem', fontWeight: '700', color: '#64748B' }}>kg</span>
                                        </div>
                                    </div>

                                    <div>
                                        <div style={{ fontSize: '0.65rem', color: '#64748B', fontWeight: '800', textTransform: 'uppercase', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                            <Coins size={11} style={{ color: '#10B981' }} /> Facturación Bruta
                                        </div>
                                        <div style={{ fontSize: '1.05rem', fontWeight: '900', color: '#059669', marginTop: '1px' }}>
                                            {formatMoney(totalValue)}
                                        </div>
                                    </div>
                                </div>

                                {/* Banner Condicional de Cobertura */}
                                {unselectedOrdersCount > 0 ? (
                                    <div style={{ backgroundColor: '#FFF1F2', border: '1px solid #FECDD3', borderRadius: '8px', padding: '5px 10px', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.72rem', color: '#9F1239' }}>
                                        <AlertTriangle size={14} style={{ color: '#E11D48', flexShrink: 0 }} />
                                        <span>Hay <strong>{unselectedOrdersCount} pedido(s)</strong> disponibles sin seleccionar que quedarán en espera para otra tanda.</span>
                                    </div>
                                ) : (
                                    <div style={{ backgroundColor: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '8px', padding: '5px 10px', display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.72rem', color: '#166534' }}>
                                        <CheckCircle2 size={14} style={{ color: '#16A34A', flexShrink: 0 }} />
                                        <span><strong>Cobertura 100%:</strong> Todos los pedidos disponibles en pantalla están incluidos en este lote.</span>
                                    </div>
                                )}

                                {/* 3. Las 2 Vías de Despacho (Planta vs Digital) - Arquitectura Lado a Lado UX-First */}
                                <div style={{ display: 'grid', gridTemplateColumns: '1.25fr 1fr', gap: '10px' }}>
                                    {/* Opción A: Operación Habitual (Digital + Papel de Ruta) */}
                                    <div style={{
                                        backgroundColor: '#0F172A',
                                        borderRadius: '14px',
                                        padding: '1rem',
                                        color: '#FFFFFF',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        justifyContent: 'space-between',
                                        boxShadow: '0 8px 20px -4px rgba(15, 23, 42, 0.35)',
                                        border: '1.5px solid #1E293B'
                                    }}>
                                        <div>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#34D399', fontWeight: '900', fontSize: '0.80rem' }}>
                                                    <Truck size={15} /> Operación Habitual (Digital + Ruta)
                                                </div>
                                                <span style={{ fontSize: '0.62rem', backgroundColor: 'rgba(16, 185, 129, 0.2)', color: '#A7F3D0', padding: '2px 6px', borderRadius: '6px', fontWeight: '900', border: '1px solid rgba(16, 185, 129, 0.4)' }}>
                                                    ESTÁNDAR DIARIO • 95%
                                                </span>
                                            </div>
                                            <div style={{ fontSize: '0.72rem', color: '#94A3B8', lineHeight: '1.35' }}>
                                                Pasa las <strong>{selectedOrders.size} órdenes</strong> a compras y picking. Entrega inmediata de <strong>Remisiones en duplicado</strong> y <strong>Rótulos térmicos</strong> de canastilla para el camión.
                                            </div>
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                setShowConfirmModal(false);
                                                setShowLockWarningModal(true);
                                            }}
                                            style={{
                                                marginTop: '0.85rem',
                                                padding: '9px 14px',
                                                backgroundColor: '#0D7A57',
                                                color: '#FFFFFF',
                                                borderRadius: '9px',
                                                fontSize: '0.80rem',
                                                fontWeight: '900',
                                                border: 'none',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                gap: '6px',
                                                boxShadow: '0 3px 10px rgba(13, 122, 87, 0.35)',
                                                transition: 'all 0.15s ease'
                                            }}
                                            onMouseEnter={e => e.currentTarget.style.backgroundColor = '#0B684A'}
                                            onMouseLeave={e => e.currentTarget.style.backgroundColor = '#0D7A57'}
                                        >
                                            <CheckCircle2 size={14} />
                                            <span>CONTINUAR AL CIERRE DE OPERACIÓN -&gt;</span>
                                        </button>
                                    </div>

                                    {/* Opción B: Contingencia en Planta (Asistente 4 Pasos BCP) */}
                                    <div style={{
                                        backgroundColor: '#FFFFFF',
                                        borderRadius: '14px',
                                        padding: '1rem',
                                        border: '1.5px solid #CBD5E1',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        justifyContent: 'space-between'
                                    }}>
                                        <div>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#B45309', fontWeight: '900', fontSize: '0.80rem' }}>
                                                    <Layers size={15} /> Contingencia de Planta
                                                </div>
                                                <span style={{ fontSize: '0.62rem', backgroundColor: '#FEF3C7', color: '#92400E', padding: '2px 6px', borderRadius: '6px', fontWeight: '800', border: '1px solid #FDE68A' }}>
                                                    EXCEPCIÓN • 5%
                                                </span>
                                            </div>
                                            <div style={{ fontSize: '0.72rem', color: '#64748B', lineHeight: '1.35' }}>
                                                Para emergencias sin red o cuando se requiere asignar físicamente las 150 bahías en piso (LIFO) e imprimir el paquete de 6 planillas de piso.
                                            </div>
                                        </div>

                                        <button
                                            type="button"
                                            onClick={() => {
                                                setShowConfirmModal(false);
                                                setShowManualWizard(true);
                                            }}
                                            style={{
                                                marginTop: '0.85rem',
                                                padding: '9px 14px',
                                                backgroundColor: '#FFFFFF',
                                                color: '#0F172A',
                                                border: '1.5px solid #0F172A',
                                                borderRadius: '9px',
                                                fontSize: '0.78rem',
                                                fontWeight: '800',
                                                cursor: 'pointer',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                gap: '6px',
                                                transition: 'all 0.15s ease'
                                            }}
                                            onMouseEnter={e => {
                                                e.currentTarget.style.backgroundColor = '#0F172A';
                                                e.currentTarget.style.color = '#FFFFFF';
                                            }}
                                            onMouseLeave={e => {
                                                e.currentTarget.style.backgroundColor = '#FFFFFF';
                                                e.currentTarget.style.color = '#0F172A';
                                            }}
                                        >
                                            <Layers size={14} />
                                            <span>ABRIR ASISTENTE DE PISO (4 PASOS) -&gt;</span>
                                        </button>
                                    </div>
                                </div>

                                {/* 4. Barra Inferior de Acción Limpia */}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', borderTop: '1px solid #E2E8F0', paddingTop: '0.65rem' }}>
                                    <button
                                        type="button"
                                        onClick={() => setShowConfirmModal(false)}
                                        style={{
                                            padding: '6px 14px',
                                            backgroundColor: '#F1F5F9',
                                            color: '#475569',
                                            border: 'none',
                                            borderRadius: '8px',
                                            fontSize: '0.75rem',
                                            fontWeight: '800',
                                            cursor: 'pointer'
                                        }}
                                    >
                                        Revisar de nuevo
                                    </button>
                                </div>

                            </div>
                        </div>
                    );
                })()}

                {/* MODAL DE PUNTO DE NO RETORNO (ADVERTENCIA EXPLICITA DE CIERRE Y CONGELAMIENTO COMERCIAL) */}
                {showLockWarningModal && (
                    <div style={{
                        position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                        backgroundColor: 'rgba(15, 23, 42, 0.70)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        zIndex: 2100, backdropFilter: 'blur(6px)', padding: '1rem'
                    }} onClick={() => setShowLockWarningModal(false)}>
                        <div style={{
                            backgroundColor: '#FFFFFF',
                            borderRadius: '18px',
                            width: '100%',
                            maxWidth: '520px',
                            padding: '1.5rem',
                            boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.4), 0 0 0 1px rgba(15, 23, 42, 0.08)',
                            display: 'flex', flexDirection: 'column', gap: '1rem',
                            color: '#0F172A'
                        }} onClick={e => e.stopPropagation()}>
                            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
                                <div style={{
                                    width: '44px', height: '44px', borderRadius: '12px',
                                    backgroundColor: '#FEF3C7', color: '#D97706',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    flexShrink: 0
                                }}>
                                    <AlertTriangle size={24} />
                                </div>
                                <div>
                                    <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '900', color: '#0F172A', letterSpacing: '-0.01em' }}>
                                        Cierre Definitivo de Tanda y Paso a Operación
                                    </h3>
                                    <div style={{ fontSize: '0.72rem', color: '#B45309', fontWeight: '700', marginTop: '2px' }}>
                                        PUNTO DE NO RETORNO OPERATIVO
                                    </div>
                                </div>
                            </div>

                            <div style={{
                                backgroundColor: '#FFFBEB',
                                border: '1px solid #FDE68A',
                                borderRadius: '12px',
                                padding: '0.9rem',
                                fontSize: '0.80rem',
                                color: '#78350F',
                                lineHeight: '1.45'
                            }}>
                                <p style={{ margin: '0 0 8px 0' }}>
                                    Estás a punto de enviar <strong>{selectedOrders.size} pedidos</strong> a la operación de compras y bodega.
                                </p>
                                <p style={{ margin: '0 0 8px 0', fontWeight: '700' }}>
                                    A partir de este instante, los pedidos cambiarán de estado a <span style={{ color: '#0D7A57', textDecoration: 'underline' }}>para_compra</span> y <strong>quedarán congelados para edición comercial</strong> (ya no se podrán modificar cantidades, precios ni canastas desde esta vista).
                                </p>
                                <div style={{
                                    borderTop: '1px dashed #F59E0B',
                                    paddingTop: '6px',
                                    marginTop: '6px',
                                    color: '#065F46',
                                    fontSize: '0.74rem',
                                    fontWeight: '800',
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '6px'
                                }}>
                                    <Printer size={13} color="#0D7A57" />
                                    <span>Al confirmar, se abrirá de inmediato la entrega e impresión de tus <strong>Remisiones de Entrega</strong> y <strong>Rótulos Térmicos</strong>.</span>
                                </div>
                            </div>

                            <div style={{ display: 'flex', gap: '10px', marginTop: '0.25rem' }}>
                                <button
                                    type="button"
                                    onClick={() => setShowLockWarningModal(false)}
                                    style={{
                                        flex: 1,
                                        padding: '10px',
                                        backgroundColor: '#F1F5F9',
                                        color: '#475569',
                                        border: 'none',
                                        borderRadius: '10px',
                                        fontSize: '0.80rem',
                                        fontWeight: '800',
                                        cursor: 'pointer'
                                    }}
                                >
                                    Seguir Editando
                                </button>
                                <button
                                    type="button"
                                    disabled={updateLoading}
                                    onClick={async () => {
                                        if (!inventoryGateStatus) {
                                            alert('Verificando estado de cierre de inventario. Espera un momento e intenta de nuevo.');
                                            return;
                                        }
                                        if (inventoryGateStatus.level !== 'green') {
                                            setShowLockWarningModal(false);
                                            setShowInventoryGateModal(true);
                                            return;
                                        }
                                        const ids = Array.from(selectedOrders);
                                        setShowLockWarningModal(false);
                                        const launchRes = await handleBulkAction('para_compra', true);
                                        if (!launchRes || !launchRes.ok || launchRes.updatedCount === 0) return;
                                        setLastLaunchedOrderIds(ids);
                                        setDigitalLaunchSummary(launchRes);
                                        const targetShiftDate = launchRes.batchDate;
                                        try {
                                            const shiftRes = await fetch('/api/ops/shifts', {
                                                method: 'POST',
                                                headers: { 'Content-Type': 'application/json' },
                                                credentials: 'include',
                                                body: JSON.stringify({ action: 'set_mode', mode: 'digital_native', shift_date: targetShiftDate })
                                            });
                                            if (!shiftRes.ok) {
                                                console.warn('[Opción A] No se pudo activar turno digital_native:', shiftRes.status);
                                            }
                                        } catch (shiftErr) {
                                            console.warn('[Opción A] Error activando turno digital_native:', shiftErr);
                                        }
                                        setPostLaunchStep('documents');
                                        setPostLaunchPrintConfirmed(false);
                                        setShowPostLaunchModal(true);
                                    }}
                                    style={{
                                        flex: 1.7,
                                        padding: '10px 14px',
                                        backgroundColor: '#0D7A57',
                                        color: '#FFFFFF',
                                        border: 'none',
                                        borderRadius: '10px',
                                        fontSize: '0.78rem',
                                        fontWeight: '900',
                                        cursor: updateLoading ? 'wait' : 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '6px',
                                        boxShadow: '0 4px 12px rgba(13, 122, 87, 0.35)'
                                    }}
                                >
                                    {updateLoading ? (
                                        <>
                                            <Loader2 size={16} className="animate-spin" />
                                            <span>Procesando...</span>
                                        </>
                                    ) : (
                                        <>
                                            <Printer size={15} />
                                            <span>Confirmar y Pasar a Impresión (Remisiones + Rótulos) -&gt;</span>
                                        </>
                                    )}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* MODAL FRICCIÓN CONSCIENTE: INVENTARIO SIN CERRAR ANTES DE LANZAR OPERACIÓN (ESCENARIO 457) */}
                {showInventoryGateModal && inventoryGateStatus && (
                    <div
                        style={{
                            position: 'fixed',
                            inset: 0,
                            backgroundColor: 'rgba(15, 23, 42, 0.72)',
                            backdropFilter: 'blur(3px)',
                            zIndex: 10050,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '1rem',
                        }}
                    >
                        <div
                            style={{
                                width: '100%',
                                maxWidth: '540px',
                                backgroundColor: '#FFFFFF',
                                borderRadius: '16px',
                                border: `2px solid ${inventoryGateStatus.level === 'red' ? '#EF4444' : '#F59E0B'}`,
                                boxShadow: '0 24px 48px rgba(0,0,0,0.28)',
                                overflow: 'hidden',
                            }}
                        >
                            <div
                                style={{
                                    padding: '1rem 1.25rem',
                                    backgroundColor: inventoryGateStatus.level === 'red' ? '#FEF2F2' : '#FFFBEB',
                                    borderBottom: `1px solid ${inventoryGateStatus.level === 'red' ? '#FECACA' : '#FDE68A'}`,
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: '10px',
                                }}
                            >
                                <ShieldAlert size={22} color={inventoryGateStatus.level === 'red' ? '#DC2626' : '#D97706'} />
                                <div>
                                    <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 900, color: '#0F172A' }}>
                                        {inventoryGateStatus.headline}
                                    </h3>
                                    <p style={{ margin: '2px 0 0', fontSize: '0.76rem', fontWeight: 600, color: '#475569' }}>
                                        {inventoryGateStatus.detail}
                                    </p>
                                </div>
                            </div>

                            <div style={{ padding: '1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                                {inventoryGateStatus.pendingColumns.length > 0 && (
                                    <div style={{ padding: '0.65rem 0.85rem', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0' }}>
                                        <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#334155', marginBottom: '4px' }}>
                                            Pasos pendientes en Sábana Diaria ({inventoryGateStatus.lastOperatedDate}):
                                        </div>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                                            {inventoryGateStatus.pendingColumns.map(col => (
                                                <span key={col} style={{ fontSize: '0.7rem', fontWeight: 800, padding: '2px 8px', borderRadius: '999px', backgroundColor: '#FEF3C7', color: '#92400E', border: '1px solid #FCD34D' }}>
                                                    {col}
                                                </span>
                                            ))}
                                        </div>
                                    </div>
                                )}

                                <Link
                                    href={`/admin/commercial/inventory${inventoryGateStatus.lastOperatedDate ? `?date=${inventoryGateStatus.lastOperatedDate}` : ''}`}
                                    style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: '8px',
                                        padding: '0.7rem 1rem',
                                        borderRadius: '10px',
                                        backgroundColor: '#0D7A57',
                                        color: '#FFFFFF',
                                        fontWeight: 900,
                                        fontSize: '0.82rem',
                                        textDecoration: 'none',
                                        boxShadow: '0 4px 12px rgba(13, 122, 87, 0.28)',
                                    }}
                                >
                                    <span>Ir a Completar y Cerrar Inventario ({inventoryGateStatus.lastOperatedDate || 'Hoy'})</span>
                                </Link>

                                <div style={{ padding: '0.75rem', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                    <span style={{ fontSize: '0.74rem', color: '#991B1B', fontWeight: 800 }}>
                                        Lanzamiento bloqueado: es obligatorio registrar Cierre Parcial (Conteo Físico) o Cierre Total de inventario antes de lanzar la operación.
                                    </span>
                                    <button
                                        type="button"
                                        onClick={() => setShowInventoryGateModal(false)}
                                        style={{ padding: '7px 14px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#334155', fontSize: '0.75rem', fontWeight: 800, cursor: 'pointer', flexShrink: 0 }}
                                    >
                                        Entendido
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {/* MODAL DE ÉXITO Y ENTREGA INMEDIATA DE DOCUMENTOS (REMISIONES + RÓTULOS) */}
                {showPostLaunchModal && (
                    <div style={{
                        position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                        backgroundColor: 'rgba(15, 23, 42, 0.75)',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        zIndex: 2200, backdropFilter: 'blur(8px)', padding: '1rem'
                    }}>
                        <div style={{
                            backgroundColor: '#FFFFFF',
                            borderRadius: '20px',
                            width: '100%',
                            maxWidth: '760px',
                            padding: '1.75rem',
                            boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.4), 0 0 0 1px rgba(15, 23, 42, 0.08)',
                            display: 'flex', flexDirection: 'column', gap: '1.25rem',
                            color: '#0F172A'
                        }} onClick={e => e.stopPropagation()}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                <div style={{
                                    width: '48px', height: '48px', borderRadius: '14px',
                                    backgroundColor: '#ECFDF5', color: '#0D7A57',
                                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                                    border: '1px solid #A7F3D0'
                                }}>
                                    <CheckCircle2 size={26} strokeWidth={2.5} />
                                </div>
                                <div>
                                    <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: '900', color: '#0F172A', letterSpacing: '-0.02em' }}>
                                        {postLaunchStep === 'confirmed'
                                            ? 'Tanda Sellada y Confirmada en Operación'
                                            : '¡Tanda Lanzada Exitosamente a Operación!'}
                                    </h3>
                                    <div style={{ fontSize: '0.75rem', color: '#059669', fontWeight: '700', marginTop: '2px' }}>
                                        {digitalLaunchSummary
                                            ? `${digitalLaunchSummary.updatedCount} / ${digitalLaunchSummary.requestedCount} pedidos sellados en estado COMPRAS / QA (para_compra)`
                                            : `${lastLaunchedOrderIds.length} pedidos transferidos a compras y picking`}
                                    </div>
                                </div>
                            </div>

                            {(() => {
                                const totalKg = digitalLaunchSummary?.totalKg ?? 0;
                                const maxSpace = digitalLaunchSummary?.maxSpace ?? 0;
                                const updatedCount = digitalLaunchSummary?.updatedCount ?? lastLaunchedOrderIds.length;
                                const requestedCount = digitalLaunchSummary?.requestedCount ?? lastLaunchedOrderIds.length;
                                const failedCount = digitalLaunchSummary?.failedCount ?? 0;
                                const batchDate = digitalLaunchSummary?.batchDate || (/^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? selectedDate : getTomorrowDateStr());
                                const launchedAtCot = digitalLaunchSummary?.launchedAtCot || '';
                                const handleConfirmToFinalScreen = () => {
                                    setActiveDigitalBatchBanner({ count: updatedCount, totalKg, maxSpace, date: batchDate });
                                    setPostLaunchStep('confirmed');
                                    window.showToast?.(`Turno Digital Activo: ${updatedCount} pedidos sellados en para_compra.`, 'success');
                                };
                                const handleCloseToGallery = () => {
                                    setShowPostLaunchModal(false);
                                    setPostLaunchStep('documents');
                                    setPostLaunchOpenedRemissions(false);
                                    setPostLaunchOpenedLabels(false);
                                };
                                return (
                                    <>
                                        {/* Banda de resumen operativo */}
                                        <div style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            gap: '10px',
                                            flexWrap: 'wrap',
                                            padding: '0.6rem 0.9rem',
                                            borderRadius: '10px',
                                            backgroundColor: '#F8FAFC',
                                            border: '1px solid #E2E8F0',
                                            fontSize: '0.76rem',
                                            fontWeight: '800',
                                            color: '#0F172A',
                                            fontVariantNumeric: 'tabular-nums'
                                        }}>
                                            <span>{updatedCount} / {requestedCount} Pedidos</span>
                                            <span style={{ color: '#CBD5E1' }}>•</span>
                                            <span>{(totalKg / 1000).toFixed(2)} TON ({totalKg.toFixed(1)} kg)</span>
                                            {maxSpace > 0 && (
                                                <>
                                                    <span style={{ color: '#CBD5E1' }}>•</span>
                                                    <span style={{ color: '#0369A1' }}>Espacios 1–{maxSpace}</span>
                                                </>
                                            )}
                                            {launchedAtCot && (
                                                <>
                                                    <span style={{ color: '#CBD5E1' }}>•</span>
                                                    <span style={{ color: '#475569' }}>Sello: {launchedAtCot} COT</span>
                                                </>
                                            )}
                                            <span style={{ color: '#CBD5E1' }}>•</span>
                                            <span style={{
                                                padding: '2px 7px',
                                                borderRadius: '9999px',
                                                backgroundColor: failedCount === 0 ? '#DCFCE7' : '#FEF3C7',
                                                color: failedCount === 0 ? '#166534' : '#92400E',
                                                fontSize: '0.70rem',
                                                fontWeight: '900'
                                            }}>
                                                {failedCount} fallidos
                                            </span>
                                        </div>

                                        {postLaunchStep === 'confirmed' ? (
                                            <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                                <div style={{
                                                    padding: '1rem 1.15rem',
                                                    borderRadius: '12px',
                                                    backgroundColor: '#F0FDF4',
                                                    border: '1.5px solid #86EFAC',
                                                    color: '#14532D',
                                                    fontSize: '0.84rem',
                                                    fontWeight: '700',
                                                    lineHeight: '1.5'
                                                }}>
                                                    Cambio de estado confirmado en base de datos ({updatedCount} pedidos en <strong>COMPRAS / QA</strong>). Los pedidos quedaron listos para Compras y Alistamiento.
                                                </div>
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '10px', flexWrap: 'wrap', borderTop: '1px solid #E2E8F0', paddingTop: '0.9rem' }}>
                                                    <button
                                                        type="button"
                                                        onClick={handleCloseToGallery}
                                                        style={{
                                                            padding: '9px 18px',
                                                            backgroundColor: '#0D7A57',
                                                            color: '#FFFFFF',
                                                            borderRadius: '9px',
                                                            fontSize: '0.82rem',
                                                            fontWeight: '900',
                                                            border: 'none',
                                                            cursor: 'pointer',
                                                            boxShadow: '0 4px 12px rgba(13, 122, 87, 0.28)'
                                                        }}
                                                    >
                                                        Volver a Cargue de Pedidos
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <>
                                                <div style={{ fontSize: '0.80rem', color: '#475569', lineHeight: '1.4' }}>
                                                    Los pedidos ya están en estado <strong>para_compra</strong> y sincronizados con tablets. Imprime ahora los <strong>2 documentos físicos obligatorios</strong> (Remisiones y Rótulos Térmicos):
                                                </div>

                                                {/* Document Cards */}
                                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '10px' }}>
                                                    {/* Remisiones */}
                                                    <a
                                                        href={`/admin/orders/contingency-print?mode=remissions&orderIds=${lastLaunchedOrderIds.join(',')}&date=${batchDate}`}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        onClick={() => setPostLaunchOpenedRemissions(true)}
                                                        style={{
                                                            backgroundColor: postLaunchOpenedRemissions ? '#F0FDF4' : '#F8FAFC',
                                                            border: postLaunchOpenedRemissions ? '1.5px solid #10B981' : '1.5px solid #0284C7',
                                                            borderRadius: '12px',
                                                            padding: '1rem',
                                                            textDecoration: 'none',
                                                            display: 'flex',
                                                            flexDirection: 'column',
                                                            justifyContent: 'space-between',
                                                            gap: '8px',
                                                            transition: 'all 0.15s ease'
                                                        }}
                                                    >
                                                        <div>
                                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#0369A1', fontWeight: '900', fontSize: '0.85rem' }}>
                                                                    <Printer size={16} /> Remisiones
                                                                </span>
                                                                {postLaunchOpenedRemissions && (
                                                                    <span style={{ fontSize: '0.66rem', fontWeight: '800', color: '#065F46', backgroundColor: '#D1FAE5', padding: '2px 7px', borderRadius: '9999px' }}>
                                                                        Abierto
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div style={{ fontSize: '0.70rem', color: '#64748B', marginTop: '4px' }}>
                                                                Juegos en duplicado (Original Cliente y Copia Archivo) para firma en entrega.
                                                            </div>
                                                        </div>
                                                        <div style={{
                                                            padding: '7px 10px',
                                                            backgroundColor: '#0284C7',
                                                            color: '#FFFFFF',
                                                            borderRadius: '8px',
                                                            fontSize: '0.75rem',
                                                            fontWeight: '800',
                                                            textAlign: 'center',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            gap: '5px'
                                                        }}>
                                                            <span>Imprimir Remisiones ({lastLaunchedOrderIds.length})</span>
                                                            <ExternalLink size={12} />
                                                        </div>
                                                    </a>

                                                    {/* Rótulos Térmicos */}
                                                    <a
                                                        href={`/admin/orders/print-labels?orderIds=${lastLaunchedOrderIds.join(',')}&type=product&filter=requires_label`}
                                                        target="_blank"
                                                        rel="noopener noreferrer"
                                                        onClick={() => setPostLaunchOpenedLabels(true)}
                                                        style={{
                                                            backgroundColor: postLaunchOpenedLabels ? '#F0FDF4' : '#F8FAFC',
                                                            border: postLaunchOpenedLabels ? '1.5px solid #10B981' : '1.5px solid #7E22CE',
                                                            borderRadius: '12px',
                                                            padding: '1rem',
                                                            textDecoration: 'none',
                                                            display: 'flex',
                                                            flexDirection: 'column',
                                                            justifyContent: 'space-between',
                                                            gap: '8px',
                                                            transition: 'all 0.15s ease'
                                                        }}
                                                    >
                                                        <div>
                                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#6B21A8', fontWeight: '900', fontSize: '0.85rem' }}>
                                                                    <Tag size={16} /> Rótulos Térmicos
                                                                </span>
                                                                {postLaunchOpenedLabels && (
                                                                    <span style={{ fontSize: '0.66rem', fontWeight: '800', color: '#065F46', backgroundColor: '#D1FAE5', padding: '2px 7px', borderRadius: '9999px' }}>
                                                                        Abierto
                                                                    </span>
                                                                )}
                                                            </div>
                                                            <div style={{ fontSize: '0.70rem', color: '#64748B', marginTop: '4px' }}>
                                                                Etiquetas adhesivas con QR y célula para rotulado de canastillas en piso.
                                                            </div>
                                                        </div>
                                                        <div style={{
                                                            padding: '7px 10px',
                                                            backgroundColor: '#7E22CE',
                                                            color: '#FFFFFF',
                                                            borderRadius: '8px',
                                                            fontSize: '0.75rem',
                                                            fontWeight: '800',
                                                            textAlign: 'center',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            gap: '5px'
                                                        }}>
                                                            <span>Imprimir Rótulos</span>
                                                            <ExternalLink size={12} />
                                                        </div>
                                                    </a>
                                                </div>

                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px', flexWrap: 'wrap', borderTop: '1px solid #E2E8F0', paddingTop: '0.75rem' }}>
                                                    <label style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '8px',
                                                        fontSize: '0.78rem',
                                                        fontWeight: '700',
                                                        color: postLaunchPrintConfirmed ? '#0D7A57' : '#334155',
                                                        cursor: 'pointer',
                                                        userSelect: 'none'
                                                    }}>
                                                        <input
                                                            type="checkbox"
                                                            checked={postLaunchPrintConfirmed}
                                                            onChange={(e) => setPostLaunchPrintConfirmed(e.target.checked)}
                                                            style={{
                                                                width: '16px',
                                                                height: '16px',
                                                                accentColor: '#0D7A57',
                                                                cursor: 'pointer'
                                                            }}
                                                        />
                                                        <span>Confirmo que ya imprimí Remisiones y Rótulos Térmicos</span>
                                                    </label>
                                                    <button
                                                        type="button"
                                                        disabled={!postLaunchPrintConfirmed}
                                                        onClick={handleConfirmToFinalScreen}
                                                        style={{
                                                            padding: '8px 18px',
                                                            backgroundColor: postLaunchPrintConfirmed ? '#0D7A57' : '#CBD5E1',
                                                            color: postLaunchPrintConfirmed ? '#FFFFFF' : '#64748B',
                                                            borderRadius: '9px',
                                                            fontSize: '0.80rem',
                                                            fontWeight: '800',
                                                            border: 'none',
                                                            cursor: postLaunchPrintConfirmed ? 'pointer' : 'not-allowed',
                                                            transition: 'all 0.15s ease'
                                                        }}
                                                    >
                                                        Confirmar Cierre de Tanda
                                                    </button>
                                                </div>
                                            </>
                                        )}
                                    </>
                                );
                            })()}
                        </div>
                    </div>
                )}

                {/* Asistente Guiado de Despacho Manual (Poka-Yoke) */}
                <DeliveryDatePrintGuardModal
                    order={printGuardOrder}
                    onClose={() => setPrintGuardOrder(null)}
                    onDeliveryDateUpdated={(oid, newDate) => {
                        const applyLocalDateReset = <T extends { id?: string; logistics_data?: Record<string, unknown> | null }>(row: T): T =>
                            row.id === oid
                                ? {
                                      ...row,
                                      ...applyDeliveryDateChangeSpaceReset(
                                          { delivery_date: newDate },
                                          row.logistics_data ?? null
                                      ),
                                  }
                                : row;
                        setOrders((prev) => prev.map((o) => applyLocalDateReset(o)));
                        setGlobalSearchOrders((prev) => (prev ? prev.map((o) => applyLocalDateReset(o)) : null));
                        setSelectedOrder((prev: Record<string, unknown> | null) =>
                            prev && prev.id === oid
                                ? {
                                      ...prev,
                                      ...applyDeliveryDateChangeSpaceReset(
                                          { delivery_date: newDate },
                                          (prev.logistics_data as Record<string, unknown> | null | undefined) ?? null
                                      ),
                                  }
                                : prev
                        );
                        if (selectedOrder?.id === oid) {
                            setEditDeliveryDate(newDate);
                        }
                        setRefreshTrigger((prev) => prev + 1);
                    }}
                />

                <ManualDispatchWizardModal
                    isOpen={showManualWizard}
                    onClose={() => setShowManualWizard(false)}
                    selectedOrderIds={selectedOrders}
                    orders={orders}
                    deliveryDate={/^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? selectedDate : getTomorrowDateStr()}
                    onSuccess={() => {
                        setSelectedOrders(new Set());
                        setRefreshTrigger(prev => prev + 1);
                    }}
                />


                {/* Order Details Modal */}
                {selectedOrder && (
                    <div style={{
                        position: 'fixed',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        backgroundColor: 'rgba(15, 23, 42, 0.75)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 2000,
                        backdropFilter: 'blur(8px)',
                        padding: '0.75rem'
                    }} onClick={() => setSelectedOrder(null)}>
                        <div style={{
                            backgroundColor: 'white',
                            borderRadius: '16px',
                            width: '96%',
                            maxWidth: '1280px',
                            maxHeight: '94vh',
                            display: 'flex',
                            flexDirection: 'column',
                            boxShadow: '0 25px 50px -12px rgba(0,0,0,0.5)',
                            overflow: 'hidden',
                            border: '1px solid rgba(255,255,255,0.2)'
                        }} onClick={e => e.stopPropagation()}>
                            {/* Modal Header Docked & Ultra-Compact */}
                            <div style={{ 
                                padding: '0.65rem 1.25rem', 
                                borderBottom: '1px solid #E2E8F0', 
                                display: 'flex', 
                                flexDirection: 'column',
                                gap: '6px',
                                background: 'linear-gradient(to right, #F8FAFC, #FFFFFF)'
                            }}>
                                {/* Header Tier 1: ID, Badges & Actions */}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                        <h2 style={{ margin: 0, fontSize: '1.25rem', color: '#0F172A', fontWeight: '900', lineHeight: 1.1 }}>
                                            Pedido {getFriendlyOrderId(selectedOrder)}
                                        </h2>
                                        <span style={{
                                            padding: '2px 8px',
                                            borderRadius: '12px',
                                            fontSize: '0.72rem',
                                            fontWeight: '800',
                                            backgroundColor: 
                                                selectedOrder.status === 'cancelled' ? '#FEF2F2' :
                                                selectedOrder.status === 'pending_approval' ? '#FEF3C7' : 
                                                selectedOrder.status === 'approved' ? '#D1FAE5' :
                                                selectedOrder.status === 'picking' ? '#FEF08A' :
                                                selectedOrder.status === 'shipped' ? '#DBEAFE' : '#F1F5F9',
                                            color: 
                                                selectedOrder.status === 'cancelled' ? '#991B1B' :
                                                selectedOrder.status === 'pending_approval' ? '#92400E' : 
                                                selectedOrder.status === 'approved' ? '#065F46' :
                                                selectedOrder.status === 'picking' ? '#854D0E' :
                                                selectedOrder.status === 'shipped' ? '#1E40AF' : '#475569',
                                            border: selectedOrder.status === 'cancelled' ? '1px solid #FCA5A5' : 'none'
                                        }}>
                                            {getStatusLabel(selectedOrder.status)}
                                        </span>

                                        {(() => {
                                            const rep = getOrderReplacementInfo(selectedOrder);
                                            if (!rep.isReplacement && !rep.childReplacementSequenceId) return null;
                                            if (rep.isReplacement) {
                                                return (
                                                    <span style={{
                                                        padding: '2px 8px',
                                                        borderRadius: '12px',
                                                        fontSize: '0.72rem',
                                                        fontWeight: '900',
                                                        backgroundColor: '#EEF2FF',
                                                        color: '#4338CA',
                                                        border: '1px solid #818CF8',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px'
                                                    }}>
                                                        <RotateCcw size={11} strokeWidth={2.8} />
                                                        REPOSICIÓN {rep.parentSequenceId ? `DE #${rep.parentSequenceId}` : '($0 COP)'}
                                                    </span>
                                                );
                                            }
                                            return (
                                                <span style={{
                                                    padding: '2px 8px',
                                                    borderRadius: '12px',
                                                    fontSize: '0.72rem',
                                                    fontWeight: '900',
                                                    backgroundColor: '#ECFDF5',
                                                    color: '#047857',
                                                    border: '1px solid #6EE7B7',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px'
                                                }}>
                                                    <RotateCcw size={11} strokeWidth={2.8} />
                                                    TIENE REPOSICIÓN #{rep.childReplacementSequenceId}
                                                </span>
                                            );
                                        })()}

                                        {(() => {
                                            const proc = getOrderProcurementReferences(selectedOrder);
                                            if (proc.status === 'none' && !proc.isColsubsidio) return null;

                                            if (proc.status === 'none' && proc.isColsubsidio) {
                                                return (
                                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                                        <span style={{
                                                            padding: '2px 8px',
                                                            borderRadius: '12px',
                                                            fontSize: '0.72rem',
                                                            fontWeight: '900',
                                                            backgroundColor: '#FEF2F2',
                                                            color: '#991B1B',
                                                            border: '1px solid #F87171',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '4px'
                                                        }}>
                                                            <AlertTriangle size={11} strokeWidth={2.8} />
                                                            <span>COLSUBSIDIO: Sin OC / SOLPED</span>
                                                        </span>
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setShowFormalizeOcModal(true);
                                                                setFormalizeOcInput('');
                                                            }}
                                                            style={{
                                                                backgroundColor: '#DC2626',
                                                                color: 'white',
                                                                border: 'none',
                                                                borderRadius: '6px',
                                                                padding: '2px 8px',
                                                                fontSize: '0.7rem',
                                                                fontWeight: '800',
                                                                cursor: 'pointer',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '3px',
                                                                boxShadow: '0 1px 2px rgba(220, 38, 38, 0.25)'
                                                            }}
                                                            title="Ingresar la Orden de Compra (OC) o SOLPED obligatoria de Colsubsidio"
                                                        >
                                                            <Edit3 size={10} /> Asignar OC
                                                        </button>
                                                    </div>
                                                );
                                            }

                                            return (
                                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                                    <span style={{
                                                        padding: '2px 8px',
                                                        borderRadius: '12px',
                                                        fontSize: '0.72rem',
                                                        fontWeight: '900',
                                                        backgroundColor: proc.status === 'oc_formalizada' ? '#ECFDF5' : '#FEF3C7',
                                                        color: proc.status === 'oc_formalizada' ? '#065F46' : '#92400E',
                                                        border: proc.status === 'oc_formalizada' ? '1px solid #34D399' : '1px solid #F59E0B',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px'
                                                    }}>
                                                        <FileText size={11} strokeWidth={2.8} />
                                                        <span>{proc.status === 'oc_formalizada' ? `OC: ${proc.purchaseOrderNumber}${proc.solpedNumber ? ` (SOLPED: ${proc.solpedNumber})` : ''}` : `SOLPED: ${proc.solpedNumber} (Pendiente OC)`}</span>
                                                    </span>
                                                    {proc.status === 'solped_provisional' && (
                                                        <button
                                                            type="button"
                                                            onClick={() => {
                                                                setShowFormalizeOcModal(true);
                                                                setFormalizeOcInput('');
                                                            }}
                                                            style={{
                                                                backgroundColor: '#0D7A57',
                                                                color: 'white',
                                                                border: 'none',
                                                                borderRadius: '6px',
                                                                padding: '2px 8px',
                                                                fontSize: '0.7rem',
                                                                fontWeight: '800',
                                                                cursor: 'pointer',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '3px',
                                                                boxShadow: '0 1px 2px rgba(13, 122, 87, 0.25)'
                                                            }}
                                                            title="Registrar la Orden de Compra (OC) oficial emitida por Colsubsidio"
                                                        >
                                                            <Edit3 size={10} /> Formalizar OC
                                                        </button>
                                                    )}
                                                </div>
                                            );
                                        })()}

                                        {selectedOrder.created_at && (
                                            <div style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '4px',
                                                backgroundColor: '#F8FAFC',
                                                border: '1px solid #E2E8F0',
                                                padding: '2px 8px',
                                                borderRadius: '6px',
                                                fontSize: '0.72rem',
                                                color: '#334155',
                                                fontWeight: '700'
                                            }}>
                                                <Clock size={11} strokeWidth={2.2} style={{ color: '#0D7A57' }} />
                                                <span>{formatCreatedAt(selectedOrder.created_at)}</span>
                                                {(() => {
                                                    const audit = getOrderLastAudit(selectedOrder);
                                                    if (!audit) return null;
                                                    return (
                                                        <span 
                                                            title={audit.full}
                                                            style={{ color: '#1D4ED8', marginLeft: '4px', borderLeft: '1px solid #CBD5E1', paddingLeft: '6px', display: 'inline-flex', alignItems: 'center', gap: '2px' }}
                                                        >
                                                            <Edit2 size={10} strokeWidth={2.2} /> {audit.full}
                                                        </span>
                                                    );
                                                })()}
                                            </div>
                                        )}
                                    </div>

                                    {/* Right Actions & Close */}
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                                        {selectedOrder.status !== 'cancelled' && (
                                            <a
                                                href={`/admin/orders/contingency-print?mode=remissions&orderIds=${selectedOrder.id}${selectedOrder?.logistics_data?.requires_remission_reprint ? '&useLiveNet=1' : ''}`}
                                                target="_blank"
                                                rel="noreferrer"
                                                onClick={(e) => {
                                                    if (
                                                        shouldPromptDeliveryDateRatificationOnPrint(
                                                            selectedOrder?.delivery_date,
                                                            undefined,
                                                            selectedOrder
                                                        )
                                                    ) {
                                                        e.preventDefault();
                                                        handlePrintSingleRemission(selectedOrder);
                                                    }
                                                }}
                                                style={{
                                                    backgroundColor: '#F0FDF4',
                                                    color: '#166534',
                                                    border: '1px solid #BBF7D0',
                                                    padding: '5px 10px',
                                                    borderRadius: '8px',
                                                    fontSize: '0.78rem',
                                                    fontWeight: '800',
                                                    textDecoration: 'none',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px',
                                                    boxShadow: '0 1px 2px rgba(16, 185, 129, 0.1)',
                                                    cursor: 'pointer'
                                                }}
                                                title="Abrir e imprimir el juego de Remisión Duplex (Cliente + Contabilidad) con QR de PQR para este pedido"
                                            >
                                                <Printer size={13} strokeWidth={2.2} style={{ color: '#059669' }} />
                                                <span>Imprimir Remisión</span>
                                            </a>
                                        )}
                                        {isOrderLocked() ? (
                                            <div style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '4px',
                                                backgroundColor: selectedOrder.status === 'cancelled' ? '#FEF2F2' : '#F1F5F9',
                                                color: selectedOrder.status === 'cancelled' ? '#991B1B' : '#64748B',
                                                padding: '4px 10px',
                                                borderRadius: '8px',
                                                fontSize: '0.78rem',
                                                fontWeight: '700',
                                                border: selectedOrder.status === 'cancelled' ? '1px solid #FCA5A5' : '1px solid #CBD5E1'
                                            }}>
                                                <Lock size={12} style={{ color: '#EF4444' }} /> {selectedOrder.status === 'cancelled' ? 'Cancelado' : 'Edición Cerrada'}
                                            </div>
                                        ) : !editMode ? (
                                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                                                {canCancelOrder(selectedOrder).allowed && (
                                                    <button
                                                        type="button"
                                                        onClick={openCancelOrderModal}
                                                        disabled={isCancellingOrder}
                                                        style={{
                                                            backgroundColor: '#FEF2F2',
                                                            color: '#DC2626',
                                                            border: '1px solid #FCA5A5',
                                                            padding: '5px 10px',
                                                            borderRadius: '8px',
                                                            fontSize: '0.78rem',
                                                            fontWeight: '800',
                                                            cursor: isCancellingOrder ? 'not-allowed' : 'pointer',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '4px',
                                                            transition: 'all 0.15s'
                                                        }}
                                                        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#FEE2E2'; }}
                                                        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#FEF2F2'; }}
                                                        title="Cancelar pedido (requiere tipificación obligatoria y doble confirmación)"
                                                    >
                                                        <XCircle size={13} strokeWidth={2.2} />
                                                        <span>Cancelar Pedido</span>
                                                    </button>
                                                )}
                                                <button 
                                                    onClick={() => {
                                                        const proc = getOrderProcurementReferences(selectedOrder);
                                                        setEditPurchaseOrder(proc.purchaseOrderNumber || '');
                                                        setEditSolped(proc.solpedNumber || '');
                                                        setEditMode(true);
                                                    }}
                                                    style={{
                                                        backgroundColor: '#0891B2',
                                                        color: 'white',
                                                        border: 'none',
                                                        padding: '5px 12px',
                                                        borderRadius: '8px',
                                                        fontSize: '0.8rem',
                                                        fontWeight: '700',
                                                        cursor: 'pointer',
                                                        boxShadow: '0 2px 4px -1px rgba(8, 145, 178, 0.4)',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px'
                                                    }}
                                                >
                                                    <Edit2 size={11} strokeWidth={2} /> Modificar
                                                </button>
                                            </div>
                                        ) : (
                                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                                                <button 
                                                    onClick={handleUpdateOrder}
                                                    disabled={updateLoading}
                                                    style={{
                                                        backgroundColor: '#059669',
                                                        color: 'white',
                                                        border: 'none',
                                                        padding: '5px 14px',
                                                        borderRadius: '8px',
                                                        fontSize: '0.8rem',
                                                        fontWeight: '700',
                                                        cursor: updateLoading ? 'not-allowed' : 'pointer',
                                                        opacity: updateLoading ? 0.7 : 1,
                                                        boxShadow: '0 2px 4px -1px rgba(5, 150, 105, 0.4)',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '5px'
                                                    }}
                                                >
                                                    <CheckCircle2 size={13} strokeWidth={2} />
                                                    <span>{updateLoading ? 'Guardando...' : 'Guardar'}</span>
                                                </button>
                                            </div>
                                        )}
                                        <button 
                                            onClick={() => setSelectedOrder(null)}
                                            style={{ 
                                                background: '#F1F5F9', 
                                                border: 'none', 
                                                width: '32px', 
                                                height: '32px', 
                                                borderRadius: '8px', 
                                                cursor: 'pointer', 
                                                color: '#64748B',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center'
                                            }}
                                            title="Cerrar detalle de pedido"
                                        >
                                            <X size={17} strokeWidth={2.2} />
                                        </button>
                                    </div>
                                </div>

                                {selectedOrder.status === 'cancelled' && (() => {
                                    const cancelInfo = extractOrderCancellationInfo(selectedOrder.logistics_data);
                                    return (
                                        <div style={{ backgroundColor: '#FEF2F2', border: '1.5px solid #FCA5A5', color: '#991B1B', padding: '8px 12px', borderRadius: '8px', fontSize: '0.76rem', fontWeight: '700', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                                            <XCircle size={15} style={{ color: '#DC2626', flexShrink: 0, marginTop: '2px' }} />
                                            <div>
                                                <div style={{ fontWeight: '900' }}>
                                                    PEDIDO CANCELADO {cancelInfo ? `· ${cancelInfo.reason_label}` : ''}
                                                </div>
                                                {cancelInfo?.note && (
                                                    <div style={{ color: '#7F1D1D', marginTop: '2px' }}>Observación: {cancelInfo.note}</div>
                                                )}
                                                {(cancelInfo?.cancelled_by_name || cancelInfo?.cancelled_at) && (
                                                    <div style={{ color: '#B91C1C', fontSize: '0.70rem', marginTop: '2px' }}>
                                                        {cancelInfo.cancelled_by_name ? `Por: ${cancelInfo.cancelled_by_name}` : ''}
                                                        {cancelInfo.cancelled_at ? ` · ${formatBogotaDate(cancelInfo.cancelled_at, { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
                                                    </div>
                                                )}
                                            </div>
                                        </div>
                                    );
                                })()}

                                {selectedOrder.billing_cut_id && (
                                    <div style={{ backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', padding: '6px 12px', borderRadius: '8px', fontSize: '0.74rem', fontWeight: '800', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <AlertTriangle size={13} style={{ color: '#DC2626', flexShrink: 0 }} />
                                        <span>AVISO DE INTEGRIDAD CONTABLE: Este pedido ya fue pre-facturado en Corte PM (World Office). Su factura física ya fue emitida. Cualquier modificación física de cantidades requerirá nota contable de ajuste.</span>
                                    </div>
                                )}

                                {selectedOrder.logistics_data?.requires_remission_reprint === true && (
                                    <div style={{ backgroundColor: '#FEF2F2', border: '1.5px solid #EF4444', color: '#991B1B', padding: '8px 12px', borderRadius: '8px', fontSize: '0.75rem', fontWeight: '800', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '10px', flexWrap: 'wrap' }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <AlertTriangle size={14} style={{ color: '#DC2626', flexShrink: 0 }} />
                                            <span>REMISIÓN DESFASADA: Este pedido fue editado tras su impresión/congelación. Debe reimprimirse para evitar despacho con versión vieja.</span>
                                        </div>
                                        <button
                                            type="button"
                                            onClick={() => window.open(`/admin/orders/contingency-print?mode=remissions&orderIds=${selectedOrder.id}&useLiveNet=1`, '_blank', 'noopener,noreferrer')}
                                            style={{ backgroundColor: '#DC2626', color: '#FFFFFF', border: 'none', borderRadius: '6px', padding: '5px 10px', fontSize: '0.72rem', fontWeight: '800', cursor: 'pointer', whiteSpace: 'nowrap' }}
                                        >
                                            Reimprimir remisión ahora
                                        </button>
                                    </div>
                                )}

                                {selectedOrder.logistics_data?.requires_invoice_adjustment === true && (
                                    <div style={{ backgroundColor: '#FEF2F2', border: '1.5px solid #EF4444', color: '#991B1B', padding: '8px 12px', borderRadius: '8px', fontSize: '0.75rem', fontWeight: '800', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                        <AlertTriangle size={14} style={{ color: '#DC2626', flexShrink: 0 }} />
                                        <span>
                                            FACTURA DESFASADA (EDITADO)
                                            {selectedOrder.logistics_data?.requires_invoice_adjustment_by ? ` por ${selectedOrder.logistics_data.requires_invoice_adjustment_by}` : ''}
                                            : Requiere Nota Crédito o refacturación en Cartera / Facturación.
                                        </span>
                                    </div>
                                )}

                                {/* Header Tier 2: Client, Address, Meta & Reassignment */}
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '0.82rem' }}>
                                        <span style={{ fontWeight: '800', color: '#1E293B', fontSize: '0.92rem' }}>{selectedOrder.customer_name}</span>
                                        <SpecialClientBadge state={selectedOrder.special_attention} />
                                        {selectedOrder.customer_nit && (
                                            <span style={{ fontSize: '0.78rem', color: '#64748B', fontWeight: '500' }}>
                                                (NIT: {selectedOrder.customer_nit})
                                            </span>
                                        )}
                                        <span style={{ color: '#CBD5E1' }}>•</span>
                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#334155' }}>
                                            <MapPin size={12} strokeWidth={1.8} style={{ color: '#0D7A57', flexShrink: 0 }} />
                                            <span style={{ fontWeight: '700' }}>{selectedOrder.shipping_address}</span>
                                        </div>
                                        {selectedOrder.latitude && selectedOrder.longitude ? (
                                            <span style={{ fontSize: '0.66rem', backgroundColor: '#ECFDF5', color: '#065F46', padding: '1px 5px', borderRadius: '4px', fontWeight: '800', border: '1px solid #A7F3D0', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                                <CheckCircle2 size={9} /> GPS: {Number(selectedOrder.latitude).toFixed(4)}, {Number(selectedOrder.longitude).toFixed(4)}
                                            </span>
                                        ) : selectedOrder.profiles?.latitude && selectedOrder.profiles?.longitude ? (
                                            <span style={{ fontSize: '0.66rem', backgroundColor: '#F0F9FF', color: '#0369A1', padding: '1px 5px', borderRadius: '4px', fontWeight: '700', border: '1px solid #BAE6FD', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                                <Globe size={9} /> GPS Perfil: {Number(selectedOrder.profiles.latitude).toFixed(4)}, {Number(selectedOrder.profiles.longitude).toFixed(4)}
                                            </span>
                                        ) : (
                                            <span style={{ fontSize: '0.66rem', backgroundColor: '#FEF3C7', color: '#B45309', padding: '1px 5px', borderRadius: '4px', fontWeight: '800', border: '1px solid #FCD34D', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                                <AlertTriangle size={9} /> Sin GPS Propio
                                            </span>
                                        )}
                                        <span style={{ color: '#CBD5E1' }}>•</span>
                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', color: '#475569' }}>
                                            <Phone size={11} strokeWidth={1.8} />
                                            <span>{selectedOrder.customer_phone || 'Sin tel.'}</span>
                                        </div>
                                        {selectedOrder.paymentMethod && (
                                            <div style={{ fontWeight: '700', color: '#166534', backgroundColor: '#DCFCE7', padding: '1px 6px', borderRadius: '4px', fontSize: '0.72rem' }}>
                                                {selectedOrder.paymentMethod}
                                            </div>
                                        )}
                                    </div>
                                    {editMode && !isOrderMonetarilyLocked(selectedOrder) && (
                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                            <button
                                                type="button"
                                                onClick={handleOpenReassignModal}
                                                style={{
                                                    backgroundColor: '#EFF6FF',
                                                    color: '#1D4ED8',
                                                    border: '1px solid #93C5FD',
                                                    borderRadius: '6px',
                                                    padding: '2px 8px',
                                                    fontSize: '0.7rem',
                                                    fontWeight: '800',
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px',
                                                    transition: 'all 0.15s'
                                                }}
                                                title="Reasignar este pedido completo a otro cliente o sucursal con trazabilidad inmutable"
                                            >
                                                <UserCheck size={11} strokeWidth={2} /> Reasignar Cliente
                                            </button>
                                            <button
                                                type="button"
                                                onClick={handleOpenReplacementModal}
                                                style={{
                                                    backgroundColor: selectedOrder.logistics_data?.is_replacement ? '#EEF2FF' : '#FEF3C7',
                                                    color: selectedOrder.logistics_data?.is_replacement ? '#4338CA' : '#B45309',
                                                    border: selectedOrder.logistics_data?.is_replacement ? '1px solid #818CF8' : '1px solid #FCD34D',
                                                    borderRadius: '6px',
                                                    padding: '2px 8px',
                                                    fontSize: '0.7rem',
                                                    fontWeight: '800',
                                                    cursor: 'pointer',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '4px',
                                                    transition: 'all 0.15s'
                                                }}
                                                title="Marcar o modificar condición de Reposición en Garantía ($0 COP) y vincular con pedido original"
                                            >
                                                <RotateCcw size={11} strokeWidth={2.2} /> 
                                                {selectedOrder.logistics_data?.is_replacement ? 'Vínculo Reposición' : 'Marcar Reposición ($0 COP)'}
                                            </button>
                                        </div>
                                    )}
                                </div>

                                {/* Header Tier 3: Operational Banner Special Attention (Only if active) */}
                                {selectedOrder.special_attention?.isActive && (
                                    <div style={{
                                        padding: '4px 10px',
                                        borderRadius: '8px',
                                        backgroundColor: '#FEF2F2',
                                        border: '1px solid #F87171',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '8px',
                                        fontSize: '0.72rem'
                                    }}>
                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: '#991B1B', fontWeight: '800' }}>
                                            <ShieldAlert size={14} strokeWidth={2.4} />
                                            <span>ATENCIÓN OPERATIVA: {selectedOrder.special_attention.title.toUpperCase()}</span>
                                            <span style={{ fontWeight: '500', color: '#7F1D1D', marginLeft: '4px' }}>
                                                {selectedOrder.special_attention.subtitle}
                                            </span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <span style={{ fontSize: '0.65rem', fontWeight: '800', padding: '1px 6px', borderRadius: '4px', backgroundColor: '#FEE2E2', color: '#B91C1C', border: '1px solid #F87171' }}>
                                                {selectedOrder.special_attention.progressLabel}
                                            </span>
                                            {selectedOrder.special_attention.actionPath && (
                                                <Link 
                                                    href={selectedOrder.special_attention.actionPath}
                                                    style={{
                                                        padding: '1px 6px',
                                                        borderRadius: '4px',
                                                        backgroundColor: '#DC2626',
                                                        color: 'white',
                                                        fontSize: '0.68rem',
                                                        fontWeight: '800',
                                                        textDecoration: 'none',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '3px'
                                                    }}
                                                >
                                                    {selectedOrder.special_attention.actionLabel || 'Ver'} <ExternalLink size={9} />
                                                </Link>
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>

                            {/* Modal Body (Scrollable Container) */}
                            <div style={{ padding: '0', overflowY: 'auto', flex: 1, position: 'relative' }}>
                                {(() => {
                                    const modalDup = duplicatesMap.get(selectedOrder.id);
                                    if (!modalDup || !modalDup.isDuplicate) return null;

                                    return (
                                        <div style={{
                                            margin: '0.75rem 1.25rem 0.5rem 1.25rem',
                                            padding: '8px 12px',
                                            borderRadius: '8px',
                                            backgroundColor: '#FEF2F2',
                                            border: '1.5px solid #F87171',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: '12px',
                                            boxShadow: '0 2px 8px rgba(220, 38, 38, 0.12)'
                                        }}>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                                <div style={{
                                                    width: '32px',
                                                    height: '32px',
                                                    borderRadius: '8px',
                                                    backgroundColor: '#DC2626',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'center',
                                                    flexShrink: 0
                                                }}>
                                                    <AlertTriangle size={18} color="#FFFFFF" strokeWidth={2.6} />
                                                </div>
                                                <div>
                                                    <div style={{ fontSize: '0.85rem', fontWeight: '900', color: '#991B1B' }}>
                                                        ALERTA: POSIBLE PEDIDO DUPLICADO
                                                    </div>
                                                    <div style={{ fontSize: '0.75rem', color: '#B91C1C', fontWeight: '600' }}>
                                                        {modalDup.alertMessage} (Cliente: <strong>{modalDup.matchingCriteria.client}</strong>, Fecha: <strong>{modalDup.matchingCriteria.deliveryDate}</strong>, Sede: <strong>{modalDup.matchingCriteria.address}</strong>)
                                                    </div>
                                                </div>
                                            </div>
                                            {modalDup.otherOrders.length > 0 && (
                                                <div style={{ display: 'flex', gap: '6px', flexShrink: 0 }}>
                                                    {modalDup.otherOrders.map((otherOrder: any) => (
                                                        <button
                                                            key={otherOrder.id}
                                                            type="button"
                                                            onClick={() => handleOrderClick(otherOrder)}
                                                            style={{
                                                                backgroundColor: '#DC2626',
                                                                color: '#FFFFFF',
                                                                border: 'none',
                                                                borderRadius: '6px',
                                                                padding: '6px 10px',
                                                                fontSize: '0.74rem',
                                                                fontWeight: '800',
                                                                cursor: 'pointer',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                gap: '4px'
                                                            }}
                                                            onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#B91C1C'}
                                                            onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#DC2626'}
                                                        >
                                                            <ExternalLink size={11} strokeWidth={2.5} />
                                                            Ver #{getFriendlyOrderId(otherOrder)}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    );
                                })()}
                                {editMode && (
                                    <div style={{ padding: '0.65rem 1.25rem', backgroundColor: '#F0FDFA', borderBottom: '1px solid #D1FAE5' }}>
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 2.2fr', gap: '0.85rem', marginBottom: '0.75rem' }}>
                                            {/* Fecha de Entrega */}
                                            <div>
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                                                    <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: '800', color: '#065F46' }}>FECHA DE ENTREGA</label>
                                                    {isSelectedOrderReplacement && (
                                                        <span style={{ fontSize: '0.62rem', fontWeight: '800', color: '#047857', backgroundColor: '#D1FAE5', padding: '1px 5px', borderRadius: '4px' }}>
                                                            REPOSICIÓN
                                                        </span>
                                                    )}
                                                </div>
                                                <input 
                                                    type="date"
                                                    min={minDeliveryDate}
                                                    value={editDeliveryDate}
                                                    onChange={(e) => {
                                                        const val = e.target.value;
                                                        if (val) {
                                                            if (val < minDeliveryDate) {
                                                                alert(`Fecha no permitida: La fecha de entrega (${val}) no puede ser anterior a hoy (${minDeliveryDate}). No se permiten entregas retroactivas.`);
                                                                return;
                                                            }
                                                            const check = isValidDeliveryDate(val, allowSundaysSetting, allowHolidaysSetting, storeVacationConfig);
                                                            if (!check.valid) {
                                                                const isSpecialCase = isSelectedOrderReplacement || selectedOrder?.type?.startsWith('b2b');
                                                                if (isSpecialCase) {
                                                                    const confirmException = window.confirm(
                                                                        `AVISO DE CALENDARIO:\n\n` +
                                                                        `La fecha seleccionada (${val}) es ${check.reason || 'un día no habitual de despacho'}.\n\n` +
                                                                        `¿Desea autorizar esta fecha como excepción operativa de entrega?`
                                                                    );
                                                                    if (!confirmException) {
                                                                        const nextV = getNextValidDeliveryDate(val, allowSundaysSetting, allowHolidaysSetting, storeVacationConfig);
                                                                        setEditDeliveryDate(formatDateToYYYYMMDD(nextV));
                                                                        return;
                                                                    }
                                                                } else {
                                                                    alert(`${check.reason || 'Día no habilitado para entregas.'}`);
                                                                    const nextV = getNextValidDeliveryDate(val, allowSundaysSetting, allowHolidaysSetting, storeVacationConfig);
                                                                    setEditDeliveryDate(formatDateToYYYYMMDD(nextV));
                                                                    return;
                                                                }
                                                            }
                                                            setEditDeliveryDate(val);
                                                        }
                                                    }}
                                                    onClick={(e) => (e.target as any).showPicker?.()}
                                                    style={{
                                                        width: '100%',
                                                        padding: '6px 8px',
                                                        borderRadius: '6px',
                                                        border: !editDeliveryRestrictionStatus.isValid ? '1.5px solid #F87171' : '1px solid #A7F3D0',
                                                        backgroundColor: !editDeliveryRestrictionStatus.isValid ? '#FEF2F2' : '#FFFFFF',
                                                        fontSize: '0.82rem',
                                                        cursor: 'pointer',
                                                        fontWeight: '700'
                                                    }}
                                                />
                                                {!editDeliveryRestrictionStatus.isValid ? (
                                                    <div style={{
                                                        marginTop: '4px',
                                                        padding: '4px 6px',
                                                        backgroundColor: '#FEF2F2',
                                                        border: '1px solid #FECACA',
                                                        borderRadius: '6px',
                                                        fontSize: '0.7rem',
                                                        display: 'flex',
                                                        alignItems: 'flex-start',
                                                        gap: '4px'
                                                    }}>
                                                        <AlertTriangle size={12} style={{ color: '#DC2626', flexShrink: 0, marginTop: '1px' }} />
                                                        <div>
                                                            <div style={{ fontWeight: '800', color: '#991B1B' }}>Día no habitual:</div>
                                                            <div style={{ color: '#7F1D1D', fontWeight: '500' }}>{editDeliveryRestrictionStatus.message}</div>
                                                            <div style={{ color: '#047857', fontWeight: '700', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '3px' }}><Check size={12} /> Puedes guardar para autorizar el despacho excepcional.</div>
                                                        </div>
                                                    </div>
                                                ) : (
                                                    <p style={{ margin: '3px 0 0', fontSize: '0.7rem', color: '#047857', fontStyle: 'italic', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                                        <Info size={11} /> Mueve el pedido al día seleccionado.
                                                    </p>
                                                )}
                                            </div>

                                            {/* Dirección Exclusiva del Pedido y Georreferenciación GPS */}
                                            <div>
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                                                    <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: '800', color: '#065F46' }}>
                                                        DIRECCIÓN DE ENTREGA (EXCLUSIVA PARA ESTE PEDIDO)
                                                    </label>
                                                    <span style={{ fontSize: '0.65rem', backgroundColor: '#E0F2FE', color: '#0369A1', padding: '1px 6px', borderRadius: '10px', fontWeight: '800', border: '1px solid #7DD3FC', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                        <MapPin size={9} /> No altera sucursal Maestra
                                                    </span>
                                                </div>

                                                {!showAddressInput ? (
                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', backgroundColor: '#FFFFFF', padding: '5px 10px', borderRadius: '6px', border: '1px solid #A7F3D0' }}>
                                                        <div style={{ fontSize: '0.82rem', color: '#334155', fontWeight: '700', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                                            <MapPin size={13} strokeWidth={1.5} style={{ color: '#0D7A57', flexShrink: 0 }} />
                                                            <span>{editShippingAddress || 'Dirección por defecto de la sucursal'}</span>
                                                        </div>
                                                        <button
                                                            type="button"
                                                            onClick={() => setShowAddressInput(true)}
                                                            style={{
                                                                padding: '4px 8px',
                                                                borderRadius: '6px',
                                                                backgroundColor: '#0D7A57',
                                                                color: 'white',
                                                                border: 'none',
                                                                fontSize: '0.72rem',
                                                                fontWeight: '800',
                                                                cursor: 'pointer',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '4px',
                                                                whiteSpace: 'nowrap'
                                                            }}
                                                        >
                                                            <Edit3 size={11} /> Cambiar dirección
                                                        </button>
                                                    </div>
                                                ) : (
                                                    <div>
                                                        <div style={{ display: 'flex', gap: '6px' }}>
                                                            <input 
                                                                type="text"
                                                                value={editShippingAddress}
                                                                onChange={(e) => {
                                                                    setEditShippingAddress(e.target.value);
                                                                    setGeocodedMessage(null);
                                                                }}
                                                                placeholder="Ej: Calle 63 # 77 - 73 Sede Especial"
                                                                style={{
                                                                    flex: 1,
                                                                    padding: '6px 10px',
                                                                    borderRadius: '6px',
                                                                    border: '1px solid #A7F3D0',
                                                                    fontSize: '0.82rem',
                                                                    outline: 'none',
                                                                    fontWeight: '600'
                                                                }}
                                                            />
                                                            <button
                                                                type="button"
                                                                onClick={handleGeocodeAddress}
                                                                disabled={isGeocoding}
                                                                title="Georreferenciar dirección y obtener coordenadas GPS para este pedido"
                                                                style={{
                                                                    padding: '0 8px',
                                                                    borderRadius: '6px',
                                                                    backgroundColor: '#0D7A57',
                                                                    color: 'white',
                                                                    border: 'none',
                                                                    fontSize: '0.72rem',
                                                                    fontWeight: '800',
                                                                    cursor: isGeocoding ? 'wait' : 'pointer',
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '4px',
                                                                    whiteSpace: 'nowrap'
                                                                }}
                                                            >
                                                                {isGeocoding ? <Loader2 size={12} className="animate-spin" /> : <MapPin size={12} />}
                                                                {isGeocoding ? 'Buscando GPS...' : 'Georreferenciar GPS'}
                                                            </button>
                                                        </div>
                                                        {geocodedMessage && (
                                                            <div style={{ marginTop: '4px', fontSize: '0.72rem', fontWeight: '700', color: editLatitude ? '#065F46' : '#B45309', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                                                <MapPin size={11} /> {geocodedMessage}
                                                            </div>
                                                        )}
                                                        {editLatitude && editLongitude && !geocodedMessage && (
                                                            <div style={{ marginTop: '4px', fontSize: '0.7rem', color: '#047857', fontWeight: '700', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                                                <CheckCircle2 size={11} /> GPS: {editLatitude.toFixed(4)}, {editLongitude.toFixed(4)}
                                                            </div>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </div>

                                        {/* Campos de Referencia Comercial / Compras (OC & SOLPED) */}
                                        <div style={{
                                            display: 'grid',
                                            gridTemplateColumns: '1fr 1fr',
                                            gap: '0.85rem',
                                            marginBottom: '0.75rem',
                                            padding: '0.5rem 0.85rem',
                                            backgroundColor: isSelectedOrderColsubsidio ? '#EFF6FF' : '#FFFFFF',
                                            borderRadius: '8px',
                                            border: isSelectedOrderColsubsidio ? '1px solid #93C5FD' : '1px solid #D1FAE5'
                                        }}>
                                            {/* Orden de Compra (OC) */}
                                            <div>
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                                                    <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', fontWeight: '800', color: isSelectedOrderColsubsidio ? '#1E40AF' : '#065F46' }}>
                                                        <FileText size={11} /> # ORDEN DE COMPRA (OC)
                                                    </label>
                                                    {isSelectedOrderColsubsidio && (
                                                        <span style={{ fontSize: '0.62rem', backgroundColor: '#DBEAFE', color: '#1E40AF', padding: '1px 6px', borderRadius: '8px', fontWeight: '800', border: '1px solid #BFDBFE', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                            <Building2 size={10} strokeWidth={2.5} /> Colsubsidio
                                                        </span>
                                                    )}
                                                </div>
                                                <input 
                                                    type="text"
                                                    value={editPurchaseOrder}
                                                    onChange={(e) => setEditPurchaseOrder(e.target.value)}
                                                    placeholder="Ej: 4500123456"
                                                    style={{
                                                        width: '100%',
                                                        padding: '6px 8px',
                                                        borderRadius: '6px',
                                                        border: isSelectedOrderColsubsidio && !editPurchaseOrder.trim() && !editSolped.trim() ? '1.5px solid #F87171' : '1px solid #CBD5E1',
                                                        backgroundColor: '#FFFFFF',
                                                        fontSize: '0.82rem',
                                                        fontWeight: '700',
                                                        color: '#1E293B',
                                                        outline: 'none'
                                                    }}
                                                />
                                                <p style={{ margin: '2px 0 0', fontSize: '0.68rem', color: isSelectedOrderColsubsidio && !editPurchaseOrder.trim() && !editSolped.trim() ? '#DC2626' : '#64748B', fontWeight: isSelectedOrderColsubsidio && !editPurchaseOrder.trim() && !editSolped.trim() ? '700' : 'normal', display: 'flex', alignItems: 'center', gap: '3px' }}>
                                                    {isSelectedOrderColsubsidio 
                                                        ? (!editPurchaseOrder.trim() && !editSolped.trim() ? <><AlertTriangle size={11} strokeWidth={2.5} /> Obligatorio ingresar OC o SOLPED</> : 'Número oficial de OC.')
                                                        : 'Número de orden de compra (opcional).'}
                                                </p>
                                            </div>

                                            {/* SOLPED */}
                                            <div>
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '3px' }}>
                                                    <label style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '0.72rem', fontWeight: '800', color: isSelectedOrderColsubsidio ? '#1E40AF' : '#065F46' }}>
                                                        <Clock size={11} /> # SOLICITUD DE PEDIDO (SOLPED)
                                                    </label>
                                                    {isSelectedOrderColsubsidio && (
                                                        <span style={{ 
                                                            fontSize: '0.62rem', 
                                                            backgroundColor: editSolped.trim() && !editPurchaseOrder.trim() ? '#FEF3C7' : '#F1F5F9', 
                                                            color: editSolped.trim() && !editPurchaseOrder.trim() ? '#B45309' : '#64748B', 
                                                            padding: '1px 6px', 
                                                            borderRadius: '8px', 
                                                            fontWeight: '800', 
                                                            border: editSolped.trim() && !editPurchaseOrder.trim() ? '1px solid #FCD34D' : '1px solid #E2E8F0'
                                                        }}>
                                                            {editSolped.trim() && !editPurchaseOrder.trim() ? 'Provisional' : 'Referencia'}
                                                        </span>
                                                    )}
                                                </div>
                                                <input 
                                                    type="text"
                                                    value={editSolped}
                                                    onChange={(e) => setEditSolped(e.target.value)}
                                                    placeholder="Ej: 1000987654"
                                                    style={{
                                                        width: '100%',
                                                        padding: '6px 8px',
                                                        borderRadius: '6px',
                                                        border: isSelectedOrderColsubsidio && !editPurchaseOrder.trim() && !editSolped.trim() ? '1.5px solid #F87171' : '1px solid #CBD5E1',
                                                        backgroundColor: '#FFFFFF',
                                                        fontSize: '0.82rem',
                                                        fontWeight: '700',
                                                        color: '#1E293B',
                                                        outline: 'none'
                                                    }}
                                                />
                                                <p style={{ margin: '2px 0 0', fontSize: '0.68rem', color: '#64748B' }}>
                                                    {isSelectedOrderColsubsidio 
                                                        ? 'Número de SOLPED si aún no se formaliza la OC.' 
                                                        : 'Código de referencia interna de compra (opcional).'}
                                                </p>
                                            </div>
                                        </div>

                                        {/* Product Search (oculto en pedidos prepagados bloqueados monetariamente) */}
                                        {!isOrderMonetarilyLocked(selectedOrder) && (
                                        <div style={{ position: 'relative' }}>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                                                <label style={{ fontSize: '0.72rem', fontWeight: '800', color: '#065F46' }}>
                                                    AGREGAR PRODUCTO (NOMBRE O SKU)
                                                </label>
                                                {!allowOffAgreement ? (
                                                    <span style={{ fontSize: '0.66rem', backgroundColor: '#FEF3C7', color: '#B45309', padding: '1px 6px', borderRadius: '10px', fontWeight: '800', border: '1px solid #F59E0B', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                        <Lock size={10} /> Restringido a Convenio
                                                    </span>
                                                ) : (
                                                    <span style={{ fontSize: '0.66rem', backgroundColor: '#E0F2FE', color: '#0369A1', padding: '1px 6px', borderRadius: '10px', fontWeight: '800', border: '1px solid #7DD3FC', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                        <Unlock size={10} /> Permite Fuera de Convenio
                                                    </span>
                                                )}
                                            </div>
                                            <div style={{ display: 'flex', gap: '8px' }}>
                                                <div style={{ position: 'relative', flex: 1 }}>
                                                    <input 
                                                        type="text"
                                                        placeholder={!allowOffAgreement ? "Buscar productos en convenio comercial..." : "Buscar productos para agregar..."}
                                                        value={productSearch}
                                                        onChange={(e) => { handleSearchProducts(e.target.value); setFocusedProductIndex(-1); }}
                                                        onKeyDown={handleProductSearchKeyDown}
                                                        style={{
                                                            width: '100%',
                                                            padding: '7px 12px',
                                                            borderRadius: '8px',
                                                            border: '1.5px solid #A7F3D0',
                                                            fontSize: '0.88rem',
                                                            outline: 'none',
                                                            transition: 'border-color 0.2s'
                                                        }}
                                                        onFocus={(e) => e.target.style.borderColor = '#059669'}
                                                        onBlur={(e) => e.target.style.borderColor = '#A7F3D0'}
                                                    />
                                                    {searching && (
                                                        <div style={{ position: 'absolute', right: '10px', top: '9px' }}>
                                                            <Loader2 size={15} className="animate-spin" style={{ color: '#059669' }} />
                                                        </div>
                                                    )}
                                                </div>
                                            </div>

                                            {/* Search Results Dropdown */}
                                            {searchResults.length > 0 && (
                                                <div style={{
                                                    position: 'absolute',
                                                    top: '100%',
                                                    left: 0,
                                                    right: 0,
                                                    backgroundColor: 'white',
                                                    borderRadius: '8px',
                                                    boxShadow: '0 10px 25px rgba(0,0,0,0.15)',
                                                    zIndex: 20,
                                                    marginTop: '4px',
                                                    border: '1px solid #E2E8F0',
                                                    maxHeight: '260px',
                                                    overflowY: 'auto'
                                                }}>
                                                    {searchResults.map((prod, idx) => {
                                                        const isAgreePrice = agreementProductIds.has(prod.id) && agreementPricesMap[prod.id] !== undefined && agreementPricesMap[prod.id] !== null;
                                                        const resolvedPrice = isAgreePrice
                                                            ? Number(agreementPricesMap[prod.id])
                                                            : ((contractPrices[prod.id] !== undefined && contractPrices[prod.id] !== null)
                                                                ? Number(contractPrices[prod.id])
                                                                : 0);

                                                        return (
                                                            <div 
                                                                key={prod.id}
                                                                id={`search-item-${idx}`}
                                                                onClick={() => addProductToOrder(prod)}
                                                                className="search-item"
                                                                onMouseEnter={() => setFocusedProductIndex(idx)}
                                                                style={{
                                                                    padding: '8px 12px',
                                                                    cursor: 'pointer',
                                                                    borderBottom: '1px solid #F1F5F9',
                                                                    display: 'flex',
                                                                    justifyContent: 'space-between',
                                                                    alignItems: 'center',
                                                                    backgroundColor: focusedProductIndex === idx ? '#F0FDF4' : 'transparent',
                                                                    transition: 'background-color 0.15s'
                                                                }}
                                                            >
                                                                <div>
                                                                    <div style={{ fontWeight: '700', color: '#1E293B', fontSize: '0.85rem' }}>{prod.name}</div>
                                                                    <div style={{ fontSize: '0.72rem', color: '#64748B' }}>
                                                                        ID: #{prod.accounting_id || 'Sin ID'} | {formatMoney(resolvedPrice)} / {prod.unit_of_measure}
                                                                    </div>
                                                                </div>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                                    {isAgreePrice ? (
                                                                        <span style={{ fontSize: '0.62rem', backgroundColor: '#DCFCE7', color: '#15803D', border: '1px solid #86EFAC', padding: '1px 5px', borderRadius: '4px', fontWeight: '800' }}>
                                                                            Convenio
                                                                        </span>
                                                                    ) : (
                                                                        <span style={{ fontSize: '0.62rem', backgroundColor: '#F3F4F6', color: '#4B5563', border: '1px solid #E5E7EB', padding: '1px 5px', borderRadius: '4px', fontWeight: '800' }}>
                                                                            Lista General
                                                                        </span>
                                                                    )}
                                                                    {prod.options_config && prod.options_config.length > 0 && (
                                                                        <span style={{ fontSize: '0.62rem', backgroundColor: '#FEF3C7', color: '#D97706', padding: '1px 4px', borderRadius: '4px', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                                                            <Settings size={9} strokeWidth={2.2} /> Opciones
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>
                                                        );
                                                    })}
                                                </div>
                                            )}
                                        </div>
                                        )}
                                    </div>
                                )}

                                {editMode && isOrderMonetarilyLocked(selectedOrder) && (
                                    <div style={{
                                        marginBottom: '0.75rem',
                                        padding: '0.65rem 0.9rem',
                                        backgroundColor: '#EFF6FF',
                                        border: '1px solid #3B82F6',
                                        borderRadius: '10px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '8px',
                                        color: '#1E3A8A',
                                        fontSize: '0.8rem',
                                        fontWeight: '700'
                                    }}>
                                        <Lock size={15} style={{ flexShrink: 0, color: '#2563EB' }} />
                                        <span>Pedido Prepagado — Edición monetaria bloqueada (solo cambios logísticos; adiciones en pedido separado y devoluciones por PQR / Nota Crédito)</span>
                                    </div>
                                )}

                                {editMode && !isOrderMonetarilyLocked(selectedOrder) && (
                                    Boolean(extractDispatchSnapshot(selectedOrder?.logistics_data, selectedOrder?.created_at)) ||
                                    (selectedOrderLaunchCutoffIso !== null &&
                                        Boolean(selectedOrder?.created_at) &&
                                        Date.parse(selectedOrder.created_at) > Date.parse(selectedOrderLaunchCutoffIso))
                                ) && (
                                    <div style={{
                                        marginBottom: '0.75rem',
                                        padding: '0.65rem 0.9rem',
                                        backgroundColor: '#FEF3C7',
                                        border: '1px solid #F59E0B',
                                        borderRadius: '10px',
                                        display: 'flex',
                                        alignItems: 'center',
                                        gap: '8px',
                                        color: '#92400E',
                                        fontSize: '0.8rem',
                                        fontWeight: '700'
                                    }}>
                                        <Lock size={15} style={{ flexShrink: 0, color: '#D97706' }} />
                                        <span>Remisión Congelada — Edición solo para efectos contables (deltas positivos entran automáticamente a Col M Venta Adicional)</span>
                                    </div>
                                )}

                                {loadingItems ? (
                                    <div style={{ textAlign: 'center', padding: '3rem' }}>
                                        <div style={{ color: THEME.colors.textSecondary, marginBottom: '1rem', display: 'flex', justifyContent: 'center' }}><PackageOpen size={36} strokeWidth={1.5} /></div>
                                        <p style={{ color: '#64748B', fontWeight: '600', fontSize: '0.95rem' }}>Preparando el detalle de los productos...</p>
                                    </div>
                                ) : (
                                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                        <thead style={{ position: 'sticky', top: 0, zIndex: 10, backgroundColor: '#F8FAFC', boxShadow: '0 1px 2px rgba(0,0,0,0.06)' }}>
                                            <tr style={{ textAlign: 'left', borderBottom: '1px solid #E2E8F0' }}>
                                                <th style={{ padding: '0.45rem 0.85rem', fontSize: '0.72rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', width: '75px' }}>ID</th>
                                                <th style={{ padding: '0.45rem 0.85rem', fontSize: '0.72rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase' }}>PRODUCTO</th>
                                                <th style={{ padding: '0.45rem 0.65rem', fontSize: '0.72rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', textAlign: 'center', width: '140px' }}>CANTIDAD</th>
                                                <th style={{ padding: '0.45rem 0.65rem', fontSize: '0.72rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', textAlign: 'right', width: '120px' }}>PRECIO U.</th>
                                                <th style={{ padding: '0.45rem 0.85rem', fontSize: '0.72rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', textAlign: 'right', width: '120px' }}>SUBTOTAL</th>
                                                {editMode && !isOrderMonetarilyLocked(selectedOrder) && <th style={{ width: '40px', padding: '0.45rem 0.5rem' }}></th>}
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {orderItems.map((item, idx) => (
                                                <tr key={idx} style={{ 
                                                    borderBottom: '1px solid #F1F5F9',
                                                    backgroundColor: item.isNew ? '#F0F9FF' : 'transparent',
                                                    transition: 'background-color 0.1s'
                                                }}>
                                                    <td style={{ padding: '0.4rem 0.85rem', fontSize: '0.82rem', color: '#475569', fontWeight: '800' }}>
                                                         {item.products?.accounting_id || '-'}
                                                     </td>
                                                    <td style={{ padding: '0.4rem 0.85rem' }}>
                                                         <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                                                             <div style={{ fontWeight: '800', color: '#0F172A', fontSize: '0.88rem' }}>
                                                                 {item.products?.name}
                                                                 {item.isNew && <span style={{ marginLeft: '6px', fontSize: '0.6rem', backgroundColor: '#0EA5E9', color: 'white', padding: '1px 5px', borderRadius: '4px' }}>NUEVO</span>}
                                                             </div>
                                                             {editMode && !isOrderMonetarilyLocked(selectedOrder) && (
                                                                 <button
                                                                     type="button"
                                                                     onClick={() => openEditItemModal(item, idx)}
                                                                     style={{
                                                                         backgroundColor: '#F8FAFC',
                                                                         border: '1px solid #CBD5E1',
                                                                         borderRadius: '6px',
                                                                         padding: '2px 6px',
                                                                         fontSize: '0.7rem',
                                                                         fontWeight: '700',
                                                                         color: '#334155',
                                                                         cursor: 'pointer',
                                                                         display: 'inline-flex',
                                                                         alignItems: 'center',
                                                                         gap: '3px',
                                                                         transition: 'all 0.15s ease-in-out'
                                                                     }}
                                                                     onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#EFF6FF'}
                                                                     onMouseLeave={(e) => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                                                                     title="Editar presentación y cantidad de este ítem"
                                                                 >
                                                                     <Edit2 size={10} strokeWidth={2.2} style={{ color: '#2563EB' }} />
                                                                     <span>Opciones</span>
                                                                 </button>
                                                             )}
                                                         </div>
                                                         <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px', marginTop: '2px', alignItems: 'center' }}>
                                                             {(() => {
                                                                 const exc = clientExceptions.find(e => e.product_id === (item.product_id || item.products?.id));
                                                                 const mergedOptions = resolveEffectiveSelectedOptions(item.selected_options, exc);
                                                                 const badges = resolveProductCharacteristicsBadges({
                                                                     variant_label: item.variant_label,
                                                                     nickname: item.nickname,
                                                                     selected_options: mergedOptions,
                                                                     unit: item.unit || item.products?.unit_of_measure,
                                                                     products: item.products,
                                                                     product_name: item.products?.name
                                                                 });
                                                                 if (!badges || badges.length === 0) return null;
                                                                 return badges.map((badge, bIdx) => (
                                                                     <div 
                                                                         key={bIdx}
                                                                         style={{ 
                                                                             fontSize: '0.68rem', 
                                                                             color: badge.color, 
                                                                             fontWeight: '700', 
                                                                             backgroundColor: badge.backgroundColor, 
                                                                             border: badge.borderColor ? `1px solid ${badge.borderColor}` : 'none',
                                                                             padding: '1px 6px', 
                                                                             borderRadius: '4px', 
                                                                             display: 'inline-flex', 
                                                                             alignItems: 'center', 
                                                                             gap: '3px'
                                                                         }}
                                                                     >
                                                                         <Sparkles size={9} strokeWidth={1.5} /> {badge.text}
                                                                     </div>
                                                                 ));
                                                             })()}
                                                             {(() => {
                                                                 const exc = clientExceptions.find(e => e.product_id === (item.product_id || item.products?.id));
                                                                 return (
                                                                     <>
                                                                         {exc?.picking_note && (
                                                                             <div style={{ fontWeight: '600', color: '#D97706', fontSize: '0.7rem', backgroundColor: '#FEF3C7', padding: '1px 6px', borderRadius: '4px', border: '1px solid #FCD34D', display: 'inline-flex', alignItems: 'center' }}>
                                                                                 Nota: {exc.picking_note}
                                                                             </div>
                                                                         )}
                                                                         {exc?.delivery_note && (
                                                                             <div style={{ fontWeight: '600', color: '#4F46E5', fontSize: '0.7rem', backgroundColor: '#EEF2FF', padding: '1px 6px', borderRadius: '4px', border: '1px solid #C7D2FE', display: 'inline-flex', alignItems: 'center' }}>
                                                                                 Entr: {exc.delivery_note}
                                                                             </div>
                                                                         )}
                                                                         {!(item.unit_price) || parseFloat(item.unit_price.toString()) <= 0 ? (
                                                                             <span style={{ fontSize: '0.7rem', backgroundColor: '#FEF3C7', color: '#B45309', border: '1px solid #FCD34D', padding: '1px 5px', borderRadius: '4px', fontWeight: 'bold', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                                 <AlertTriangle size={10} strokeWidth={2.5} /> Tarifa Pendiente ($0)
                                                                             </span>
                                                                         ) : contractPrices[item.product_id] !== undefined && contractPrices[item.product_id] !== null ? (
                                                                             customPriceIds.has(item.product_id) ? (
                                                                                 <span style={{ fontSize: '0.7rem', backgroundColor: '#E0F2FE', color: '#0369A1', padding: '1px 5px', borderRadius: '4px', fontWeight: 'bold' }}>
                                                                                     Tarifa Contrato
                                                                                 </span>
                                                                             ) : (
                                                                                 <span style={{ fontSize: '0.7rem', backgroundColor: '#FFF7ED', color: '#C2410C', padding: '1px 5px', borderRadius: '4px', fontWeight: 'bold' }}>
                                                                                     Tarifa B2C (Defecto)
                                                                                 </span>
                                                                             )
                                                                         ) : (
                                                                             <span style={{ fontSize: '0.7rem', backgroundColor: '#ECFDF5', color: '#047857', padding: '1px 5px', borderRadius: '4px', fontWeight: 'bold' }}>
                                                                                 Tarifa Asignada
                                                                             </span>
                                                                         )}
                                                                     </>
                                                                 );
                                                             })()}
                                                         </div>
                                                    </td>
                                                    <td style={{ padding: '0.4rem 0.65rem', textAlign: 'center' }}>
                                                        {editMode && !isOrderMonetarilyLocked(selectedOrder) ? (
                                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                                                                    <input 
                                                                        type="number"
                                                                        step="any"
                                                                        value={item.quantity === 0 ? '' : item.quantity}
                                                                        onFocus={(e) => e.target.select()}
                                                                        onChange={(e) => {
                                                                            const val = e.target.value === '' ? 0 : (parseFloat(e.target.value) || 0);
                                                                            updateItemQuantity(idx, val);
                                                                        }}
                                                                        style={{ width: '65px', height: '28px', textAlign: 'center', padding: '2px 4px', borderRadius: '6px', border: '1px solid #CBD5E1', fontWeight: '800', backgroundColor: 'white', fontSize: '0.85rem' }}
                                                                    />
                                                                    <span style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: '600' }}>{item.unit || item.products?.unit_of_measure}</span>
                                                                </div>
                                                                {(() => {
                                                                    const specText = formatStructuredSpecification({
                                                                        quantity: item.quantity,
                                                                        unit: item.unit || item.products?.unit_of_measure,
                                                                        variant_label: item.variant_label,
                                                                        nickname: item.nickname,
                                                                        selected_options: item.selected_options
                                                                    });
                                                                    if (!specText) return null;
                                                                    return (
                                                                        <span 
                                                                            onClick={() => openEditItemModal(item, idx)}
                                                                            style={{
                                                                                fontSize: '0.68rem',
                                                                                fontWeight: '700',
                                                                                color: '#065F46',
                                                                                backgroundColor: '#D1FAE5',
                                                                                border: '1px solid #6EE7B7',
                                                                                borderRadius: '4px',
                                                                                padding: '1px 6px',
                                                                                whiteSpace: 'nowrap',
                                                                                cursor: 'pointer'
                                                                            }}
                                                                            title="Hacer clic para editar en modal"
                                                                        >
                                                                            {specText}
                                                                        </span>
                                                                    );
                                                                })()}
                                                            </div>
                                                        ) : (
                                                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '2px' }}>
                                                                <span style={{ 
                                                                    padding: '3px 8px', 
                                                                    backgroundColor: '#F1F5F9', 
                                                                    borderRadius: '6px', 
                                                                    fontWeight: '800', 
                                                                    color: '#334155',
                                                                    fontSize: '0.88rem'
                                                                }}>
                                                                    {formatQuantity(item.quantity)} 
                                                                    <span style={{ fontSize: '0.72rem', color: '#64748B', marginLeft: '3px', fontWeight: '600' }}>
                                                                        {item.unit || item.products?.unit_of_measure}
                                                                    </span>
                                                                </span>
                                                                {/* Especificación Culinaria/Operativa Estructurada (e.g. "12 und de 2 kg; Maduro") */}
                                                                {(() => {
                                                                    const specText = formatStructuredSpecification({
                                                                        quantity: item.quantity,
                                                                        unit: item.unit || item.products?.unit_of_measure,
                                                                        variant_label: item.variant_label,
                                                                        nickname: item.nickname,
                                                                        selected_options: item.selected_options
                                                                    });
                                                                    if (!specText) return null;
                                                                    return (
                                                                        <span style={{
                                                                            fontSize: '0.68rem',
                                                                            fontWeight: '700',
                                                                            color: '#065F46',
                                                                            backgroundColor: '#D1FAE5',
                                                                            border: '1px solid #6EE7B7',
                                                                            borderRadius: '4px',
                                                                            padding: '1px 6px',
                                                                            whiteSpace: 'nowrap'
                                                                        }}>
                                                                            {specText}
                                                                        </span>
                                                                    );
                                                                })()}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td style={{ padding: '0.4rem 0.65rem', textAlign: 'right', color: '#1E293B', fontWeight: '800', fontSize: '0.88rem' }}>
                                                        {editMode && !isOrderMonetarilyLocked(selectedOrder) ? (
                                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '3px' }}>
                                                                <span style={{ fontSize: '0.75rem', color: '#64748B', fontWeight: '700' }}>$</span>
                                                                <input 
                                                                    type="number"
                                                                    step="any"
                                                                    value={item.unit_price === 0 ? '' : item.unit_price}
                                                                    placeholder="0"
                                                                    onFocus={(e) => e.target.select()}
                                                                    onChange={(e) => {
                                                                        const val = e.target.value === '' ? 0 : (parseFloat(e.target.value) || 0);
                                                                        updateItemPrice(idx, val);
                                                                    }}
                                                                    style={{ 
                                                                        width: '80px', 
                                                                        height: '28px',
                                                                        textAlign: 'right', 
                                                                        padding: '2px 6px', 
                                                                        borderRadius: '6px', 
                                                                        border: (!item.unit_price || item.unit_price <= 0) ? '2px solid #EF4444' : '1px solid #CBD5E1', 
                                                                        fontWeight: '800', 
                                                                        backgroundColor: (!item.unit_price || item.unit_price <= 0) ? '#FEF2F2' : 'white',
                                                                        color: '#0F172A',
                                                                        fontSize: '0.85rem'
                                                                    }}
                                                                />
                                                            </div>
                                                        ) : (
                                                            formatMoney(item.unit_price || 0)
                                                        )}
                                                    </td>
                                                    <td style={{ padding: '0.4rem 0.85rem', textAlign: 'right', fontWeight: '900', color: '#059669', fontSize: '0.92rem' }}>
                                                        {formatMoney((item.unit_price || 0) * item.quantity)}
                                                    </td>
                                                    {editMode && !isOrderMonetarilyLocked(selectedOrder) && (
                                                        <td style={{ padding: '0.4rem 0.5rem', textAlign: 'center' }}>
                                                            <button 
                                                                onClick={() => removeItemFromOrder(idx)}
                                                                style={{ background: 'none', border: 'none', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', color: '#EF4444', padding: '2px' }}
                                                                title="Eliminar de la orden"
                                                            >
                                                                <Trash2 size={15} strokeWidth={1.5} />
                                                            </button>
                                                        </td>
                                                    )}
                                                </tr>
                                            ))}
                                            {orderItems.length === 0 && (
                                                <tr>
                                                    <td colSpan={editMode ? 6 : 5} style={{ padding: '3rem', textAlign: 'center', color: '#94A3B8', fontSize: '0.9rem' }}>
                                                        No se encontraron productos en este pedido
                                                    </td>
                                                </tr>
                                            )}
                                        </tbody>
                                    </table>
                                )}

                                {/* Sección de Productos Cancelados / Descartados (Dentro del scroll del body) */}
                                {cancelledOrderItems.length > 0 && (
                                    <div style={{ margin: '0.65rem 1.25rem', border: '1px solid #FECACA', borderRadius: '8px', overflow: 'hidden', backgroundColor: '#FFF5F5' }}>
                                        <button
                                            type="button"
                                            onClick={() => setShowCancelledSection(!showCancelledSection)}
                                            style={{
                                                width: '100%',
                                                padding: '0.5rem 1rem',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'space-between',
                                                background: '#FEF2F2',
                                                border: 'none',
                                                cursor: 'pointer',
                                                borderBottom: showCancelledSection ? '1px solid #FCA5A5' : 'none'
                                            }}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <span style={{ 
                                                    backgroundColor: '#EF4444', 
                                                    color: 'white', 
                                                    fontSize: '0.68rem', 
                                                    fontWeight: '800', 
                                                    padding: '1px 6px', 
                                                    borderRadius: '9999px' 
                                                }}>
                                                    {cancelledOrderItems.length}
                                                </span>
                                                <span style={{ fontWeight: '800', color: '#991B1B', fontSize: '0.8rem' }}>
                                                    Productos Cancelados / Removidos del Pedido
                                                </span>
                                                <span style={{ fontSize: '0.7rem', color: '#B91C1C' }}>
                                                    (Excluidos de compras, alistamiento y facturación)
                                                </span>
                                            </div>
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#991B1B', fontSize: '0.75rem', fontWeight: '700' }}>
                                                <span>{showCancelledSection ? 'Ocultar' : 'Ver detalle'}</span>
                                                {showCancelledSection ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                            </div>
                                        </button>

                                        {showCancelledSection && (
                                            <div style={{ padding: '0.5rem 0.85rem', overflowX: 'auto' }}>
                                                <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '0.8rem' }}>
                                                    <thead>
                                                        <tr style={{ borderBottom: '1px solid #FCA5A5', color: '#7F1D1D', textAlign: 'left', fontSize: '0.7rem' }}>
                                                            <th style={{ padding: '4px 6px' }}>PRODUCTO CANCELADO</th>
                                                            <th style={{ padding: '4px 6px', textAlign: 'center' }}>CANTIDAD</th>
                                                            <th style={{ padding: '4px 6px', textAlign: 'right' }}>PRECIO U.</th>
                                                            <th style={{ padding: '4px 6px', textAlign: 'right' }}>SUBTOTAL</th>
                                                            <th style={{ padding: '4px 6px' }}>MOTIVO & AUDITORÍA</th>
                                                            {editMode && <th style={{ padding: '4px 6px', textAlign: 'center' }}>ACCIÓN</th>}
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {cancelledOrderItems.map((cItem, cIdx) => (
                                                            <tr key={cItem.id || cIdx} style={{ borderBottom: '1px dashed #FECACA', color: '#991B1B' }}>
                                                                <td style={{ padding: '6px' }}>
                                                                    <div style={{ fontWeight: '700', textDecoration: 'line-through', color: '#991B1B' }}>
                                                                        {cItem.product_name || cItem.name || cItem.products?.name || 'Producto'}
                                                                    </div>
                                                                    <div style={{ fontSize: '0.68rem', color: '#B91C1C' }}>
                                                                        #{cItem.products?.accounting_id || 'S/N'} {cItem.variant_label ? `· ${cItem.variant_label}` : ''}
                                                                    </div>
                                                                </td>
                                                                <td style={{ padding: '6px', textAlign: 'center', fontWeight: '600' }}>
                                                                    {cItem.quantity} {cItem.unit || cItem.products?.unit_of_measure}
                                                                </td>
                                                                <td style={{ padding: '6px', textAlign: 'right', fontWeight: '600' }}>
                                                                    {formatMoney(cItem.unit_price || 0)}
                                                                </td>
                                                                <td style={{ padding: '6px', textAlign: 'right', fontWeight: '700' }}>
                                                                    {formatMoney((cItem.unit_price || 0) * (cItem.quantity || 0))}
                                                                </td>
                                                                <td style={{ padding: '6px' }}>
                                                                    <div style={{ fontSize: '0.72rem', fontWeight: '700', color: '#7F1D1D' }}>
                                                                        {cItem.cancellation_reason || cItem.reason || 'Sin motivo especificado'}
                                                                    </div>
                                                                    <div style={{ fontSize: '0.66rem', color: '#B91C1C', marginTop: '1px' }}>
                                                                        {(cItem.cancelled_by || cItem.cancelled_by_name) ? `Por: ${cItem.cancelled_by || cItem.cancelled_by_name}` : ''} {cItem.cancelled_at ? `· ${formatBogotaDate(cItem.cancelled_at, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : ''}
                                                                    </div>
                                                                </td>
                                                                {editMode && (
                                                                    <td style={{ padding: '6px', textAlign: 'center' }}>
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => restoreCancelledItem(cIdx)}
                                                                            style={{
                                                                                backgroundColor: '#ECFDF5',
                                                                                color: '#047857',
                                                                                border: '1px solid #A7F3D0',
                                                                                borderRadius: '6px',
                                                                                padding: '3px 8px',
                                                                                fontSize: '0.72rem',
                                                                                fontWeight: '800',
                                                                                cursor: 'pointer',
                                                                                display: 'inline-flex',
                                                                                alignItems: 'center',
                                                                                gap: '3px'
                                                                            }}
                                                                            title="Restaurar este producto nuevamente a la orden activa"
                                                                        >
                                                                            <RotateCcw size={11} strokeWidth={2} />
                                                                            <span>Restaurar</span>
                                                                        </button>
                                                                    </td>
                                                                )}
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </div>

                            {/* Modal Footer Docked & Ultra-Compact */}
                            <div style={{ 
                                padding: '0.55rem 1.25rem', 
                                borderTop: '1px solid #E2E8F0', 
                                backgroundColor: '#F8FAFC', 
                                display: 'flex', 
                                justifyContent: 'space-between', 
                                alignItems: 'center' 
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '1.75rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <div style={{ color: THEME.colors.textSecondary }}><Truck size={18} strokeWidth={1.8} /></div>
                                        <div>
                                            <div style={{ fontSize: '0.62rem', color: '#64748B', fontWeight: '800', textTransform: 'uppercase' }}>PESO TOTAL</div>
                                            <div style={{ fontWeight: '900', color: '#1E293B', fontSize: '0.95rem', lineHeight: 1 }}>
                                                {formatNumber(currentWeight, 1)} kg
                                            </div>
                                        </div>
                                    </div>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <div style={{ color: THEME.colors.textSecondary }}><Globe size={18} strokeWidth={1.8} /></div>
                                        <div>
                                            <div style={{ fontSize: '0.62rem', color: '#64748B', fontWeight: '800', textTransform: 'uppercase' }}>CANAL</div>
                                            <div style={{ marginTop: '1px' }}>
                                                {getChannelBadge(selectedOrder.origin_source)}
                                            </div>
                                        </div>
                                    </div>
                                    {selectedOrder.document_url && (
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <div style={{ color: '#3B82F6' }}><FileText size={18} strokeWidth={1.8} /></div>
                                            <div>
                                                <div style={{ fontSize: '0.62rem', color: '#64748B', fontWeight: '800', textTransform: 'uppercase' }}>DOCUMENTO</div>
                                                <div style={{ marginTop: '1px' }}>
                                                    <a 
                                                        href={selectedOrder.document_url} 
                                                        target="_blank" 
                                                        rel="noopener noreferrer"
                                                        style={{ 
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '3px',
                                                            backgroundColor: '#EFF6FF', 
                                                            color: '#1D4ED8', 
                                                            padding: '2px 6px', 
                                                            borderRadius: '4px', 
                                                            fontWeight: '800', 
                                                            fontSize: '0.72rem', 
                                                            border: '1px solid #BFDBFE',
                                                            textDecoration: 'none',
                                                            transition: 'all 0.2s'
                                                        }}
                                                        onMouseEnter={e => {
                                                            e.currentTarget.style.backgroundColor = '#DBEAFE';
                                                        }}
                                                        onMouseLeave={e => {
                                                            e.currentTarget.style.backgroundColor = '#EFF6FF';
                                                        }}
                                                    >
                                                        Ver Anexo ↗
                                                    </a>
                                                </div>
                                            </div>
                                        </div>
                                    )}
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '1.25rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px', fontSize: '0.78rem', color: '#64748B' }}>
                                        <div>
                                            <span>Subtotal: </span>
                                            <span style={{ fontWeight: '700', color: '#334155' }}>{formatMoney(currentSubtotal)}</span>
                                        </div>
                                        <span style={{ color: '#CBD5E1' }}>•</span>
                                        <div>
                                            <span>IVA: </span>
                                            <span style={{ fontWeight: '700', color: '#334155' }}>{formatMoney(currentTax)}</span>
                                        </div>
                                    </div>
                                    <div style={{ width: '1px', height: '22px', backgroundColor: '#CBD5E1' }} />
                                    <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
                                        <span style={{ fontSize: '0.72rem', color: '#0F172A', fontWeight: '800', textTransform: 'uppercase' }}>TOTAL:</span>
                                        <span style={{ fontSize: '1.35rem', fontWeight: '900', color: '#059669', lineHeight: 1 }}>
                                            {formatMoney(currentTotal)}
                                        </span>
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                )}
{/* --- VARIANT SELECTION MODAL (SUB-MODAL) --- */}
                {selectedProductForVariant && (() => {
                    const exc = clientExceptions.find(e => e.product_id === selectedProductForVariant.id);
                    
                    // Build options list for unit selection (strictly base units & operational conversions, excluding ecommerce units)
                    const optionsList: { unit: string; factor: number; label: string }[] = [];
                    const baseUnit = selectedProductForVariant.unit_of_measure || 'Kg';
                    const isKgProd = isKgUnitName(baseUnit);
                    const nominalBaseWeight = !isKgProd && selectedProductForVariant.weight_kg && Number(selectedProductForVariant.weight_kg) > 0
                        ? Number(selectedProductForVariant.weight_kg)
                        : 1;
                    
                    optionsList.push({
                        unit: baseUnit,
                        factor: nominalBaseWeight,
                        label: `${baseUnit} (Base)`
                    });
                    
                    const itemConversions = conversions.filter(c => c.product_id === selectedProductForVariant.id);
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

                    // Prepare normalized options config for loading modal
                    let rawLoadingOpts: any[] = (selectedProductForVariant.options_config || [])
                        .map((opt: any) => {
                            if (opt.name && opt.name.toLowerCase().trim() === 'gramaje frutas') {
                                return { ...opt, name: 'Gramaje' };
                            }
                            return opt;
                        });

                    // Si el producto no tiene Gramaje pero tiene equivalencias o presentaciones < 1000 gr, derivarlo
                    const hasGram = rawLoadingOpts.some((c: any) => (c.name || '').toLowerCase().trim() === 'gramaje');
                    if (!hasGram) {
                        const derivedGramajes = new Set<string>();
                        const presConfig = rawLoadingOpts.find((c: any) => c.name && (c.name.toLowerCase().includes('presentaci') || c.name.toLowerCase().includes('unidad')));
                        if (presConfig && Array.isArray(presConfig.values)) {
                            presConfig.values.forEach((v: string) => {
                                const m = v.match(/(\d+)\s*gr/i);
                                if (m) {
                                    const g = parseInt(m[1], 10);
                                    if (g > 0 && g < 1000) derivedGramajes.add(`${g} gr`);
                                }
                            });
                        }
                        conversions.filter(c => c.product_id === selectedProductForVariant.id).forEach(c => {
                            const factor = parseFloat(c.conversion_factor);
                            if (factor > 0 && factor < 1) {
                                const gr = Math.round(factor * 1000);
                                derivedGramajes.add(`${gr} gr`);
                            }
                        });
                        if (derivedGramajes.size > 0) {
                            const sortedDer = Array.from(derivedGramajes).sort((a, b) => (parseInt(a) || 0) - (parseInt(b) || 0));
                            rawLoadingOpts.push({
                                name: 'Gramaje',
                                values: sortedDer,
                                show_in_picking: true,
                                show_on_web: false
                            });
                        }
                    }

                    // Ordenar: Presentación primero (0), Gramaje segundo (1), resto A-Z
                    const normalizedLoadingOptions = rawLoadingOpts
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
                            const isGram = (opt.name || '').toLowerCase().includes('gramaje');
                            if (isGram) {
                                const values = opt.values || [];
                                const hasStd = values.some((v: string) => v.toLowerCase().includes('estandar') || v.toLowerCase().includes('estándar'));
                                if (!hasStd) {
                                    return { ...opt, values: ['Estándar', ...values] };
                                }
                            }
                            return opt;
                        });

                    const baseUnitLower = (selectedProductForVariant.unit_of_measure || 'Kg').toLowerCase();

                    // Determine dynamic unit label and factor from presentation / selectedOptions
                    let dynamicUnitLabel = selectedUnit || selectedProductForVariant.unit_of_measure || 'Kg';
                    let dynamicUnitFactor = selectedConversionFactor || nominalBaseWeight;

                    normalizedLoadingOptions.forEach((opt: any) => {
                        if (opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad')) {
                            const optVal = selectedOptions[opt.name];
                            if (optVal) {
                                const strVal = String(optVal);
                                const clean = (strVal.includes('|') ? strVal.split('|')[0] : strVal).trim().toLowerCase();
                                if (isKgUnitName(clean)) {
                                    dynamicUnitLabel = selectedProductForVariant.unit_of_measure || 'Kg';
                                    dynamicUnitFactor = 1;
                                } else if (clean === baseUnitLower) {
                                    dynamicUnitLabel = selectedProductForVariant.unit_of_measure || 'Kg';
                                    dynamicUnitFactor = nominalBaseWeight;
                                } else if (strVal.includes('|')) {
                                    const [base, gr] = strVal.split('|');
                                    dynamicUnitLabel = `${base} de ${gr} gr`;
                                    const pw = parseFloat(gr);
                                    if (!isNaN(pw) && pw > 0) dynamicUnitFactor = pw / 1000;
                                } else {
                                    dynamicUnitLabel = strVal;
                                    const pw = getParsedWeight(strVal);
                                    if (pw !== null) dynamicUnitFactor = pw;
                                }
                            }
                        }
                    });

                    if (dynamicUnitLabel && !optionsList.some(o => o.unit.toLowerCase() === dynamicUnitLabel.toLowerCase())) {
                        optionsList.push({
                            unit: dynamicUnitLabel,
                            factor: dynamicUnitFactor,
                            label: `${dynamicUnitLabel} (${dynamicUnitFactor} Kg)`
                        });
                    }

                    const parsedVariantQty = parseFloat(String(variantQuantity).replace(',', '.')) || 0;
                    const calculatedTotalKg = parsedVariantQty * dynamicUnitFactor;

                    return (
                        <div style={{
                            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                            backgroundColor: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                            zIndex: 3000, 
                            backdropFilter: 'blur(3px)',
                            padding: '1rem'
                        }} onClick={() => setSelectedProductForVariant(null)}>
                            <div 
                                style={{ 
                                    backgroundColor: 'white', 
                                    padding: '1.25rem 1.5rem', 
                                    borderRadius: '24px', 
                                    width: '95%', 
                                    maxWidth: '820px', 
                                    maxHeight: '90vh',
                                    overflowY: 'auto',
                                    boxShadow: '0 20px 25px -5px rgba(0,0,0,0.15)', 
                                    position: 'relative',
                                    textAlign: 'left'
                                }}
                                onClick={e => e.stopPropagation()}
                            >
                                <button 
                                    onClick={() => setSelectedProductForVariant(null)}
                                    style={{
                                        position: 'absolute',
                                        top: '1.5rem',
                                        right: '1.5rem',
                                        border: 'none',
                                        background: '#F1F5F9',
                                        width: '32px',
                                        height: '32px',
                                        borderRadius: '50%',
                                        cursor: 'pointer',
                                        color: '#64748B',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center'
                                    }}
                                >
                                    <X size={18} strokeWidth={2.2} />
                                </button>

                                {/* Flex container for header */}
                                <div style={{ display: 'flex', gap: '2rem', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.65rem', borderBottom: '1px solid #F1F5F9', paddingBottom: '0.65rem', flexWrap: 'wrap' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '1.2rem' }}>
                                        {selectedProductForVariant.image_url ? (
                                            <img 
                                                src={selectedProductForVariant.image_url} 
                                                alt={selectedProductForVariant.name}
                                                style={{ width: '48px', height: '48px', borderRadius: '10px', objectFit: 'cover', boxShadow: '0 4px 10px rgba(0,0,0,0.08)' }}
                                            />
                                        ) : (
                                            <div style={{
                                                width: '48px', height: '48px', borderRadius: '10px',
                                                backgroundColor: '#F3F4F6',
                                                border: '1px solid #E5E7EB',
                                                display: 'flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                boxShadow: '0 4px 10px rgba(0,0,0,0.04)'
                                            }}>
                                                <Package size={22} style={{ color: '#9CA3AF' }} />
                                            </div>
                                        )}
                                        <div>
                                            <h3 style={{ fontSize: '1.25rem', fontWeight: '900', color: '#111827', margin: 0 }}>{selectedProductForVariant.name}</h3>
                                            <p style={{ color: '#6B7280', fontSize: '0.85rem', margin: '4px 0 0 0', fontWeight: '600' }}>
                                                Personaliza tu producto:
                                            </p>
                                        </div>
                                    </div>
                                </div>

                                {/* Client notes box */}
                                {exc && (
                                    <div style={{
                                        backgroundColor: '#FEF3C7',
                                        border: '1px solid #FCD34D',
                                        borderRadius: '12px',
                                        padding: '0.8rem 1.2rem',
                                        margin: '0.5rem 0 1.2rem 0',
                                        textAlign: 'left',
                                        fontSize: '0.8rem',
                                        color: '#92400E',
                                        lineHeight: '1.4'
                                    }}>
                                        <div style={{ fontWeight: 'bold', marginBottom: '4px', textTransform: 'uppercase', fontSize: '0.7rem', color: '#B45309', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                            <Info size={13} style={{ color: '#B45309' }} /> REQUERIMIENTOS DEL CLIENTE:
                                        </div>
                                        {exc.nickname && exc.nickname.trim().toLowerCase() !== selectedProductForVariant.name.trim().toLowerCase() && (
                                            <div><strong>Nombre/Alias:</strong> {exc.nickname}</div>
                                        )}
                                        {exc.picking_note && <div><strong>Nota:</strong> {exc.picking_note}</div>}
                                        {exc.delivery_note && <div><strong>Nota Entrega:</strong> {exc.delivery_note}</div>}
                                    </div>
                                )}

                                {/* DISCRETE PRODUCT CONFIG ACTION BAR */}
                                <div style={{
                                    display: 'flex',
                                    justifyContent: 'center',
                                    gap: '12px',
                                    fontSize: '0.75rem',
                                    color: '#9CA3AF',
                                    marginBottom: '0.75rem', fontWeight: '700'
                                }}>
                                    <button
                                        type="button"
                                        tabIndex={-1}
                                        onClick={() => alert("Para editar las variantes Estructurales, por favor ve al panel de catálogo de productos o a la creación del pedido.")}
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
                                        onClick={() => {
                                            if (window.confirm("¿Quieres crear una nueva equivalencia? Te redirigiremos al catálogo de productos.")) {
                                                setSelectedProductForVariant(null);
                                                window.location.href = '/admin/products';
                                            }
                                        }}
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
                                        <Scale size={12} strokeWidth={2} /> Editar Equivalencias
                                    </button>
                                </div>

                                {/* Options Rendering */}
                                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
                                {normalizedLoadingOptions.map((opt: any, index: number) => {
                                    const isPresentation = opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad');
                                    const isGram = opt.name.toLowerCase().includes('gramaje');
                                    const baseUnitLower = (selectedProductForVariant.unit_of_measure || 'Kg').toLowerCase();
                                    const isKgProduct = isKgUnitName(selectedProductForVariant.unit_of_measure || 'Kg');

                                    // Determinar si la presentación seleccionada es Kg
                                    const presOpt = normalizedLoadingOptions.find((o: any) => o.name.toLowerCase().includes('presentaci') || o.name.toLowerCase().includes('unidad'));
                                    const currentPresVal = presOpt ? (selectedOptions[presOpt.name] !== undefined && selectedOptions[presOpt.name] !== '' ? selectedOptions[presOpt.name] : (isKgProduct ? 'Kg' : (presOpt.values?.[0] || ''))) : '';
                                    const cleanPres = (currentPresVal.includes('|') ? currentPresVal.split('|')[0] : currentPresVal).trim().toLowerCase();
                                    const isPresKg = isKgUnitName(cleanPres) || cleanPres === baseUnitLower;

                                    // POKA-YOKE CONDICIONAL: Si es Gramaje y la presentación NO es Kg (es por unidad/empaque discreto), ocultar Gramaje!
                                    if (isGram && !isPresKg) {
                                        return null;
                                    }

                                    const defaultVal = isPresentation && isKgProduct ? 'Kg' : (isPresentation ? opt.values?.[0] || '' : (isGram ? 'Estándar' : ''));
                                    const selectVal = selectedOptions[opt.name] !== undefined && selectedOptions[opt.name] !== '' ? selectedOptions[opt.name] : defaultVal;

                                    return (
                                        <div key={opt.name} style={{ marginBottom: '0.65rem', textAlign: 'left' }}>
                                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', marginBottom: '0.2rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                                {opt.name}
                                            </label>
                                            <select
                                                id={`modal-select-${index}`}
                                                value={selectVal}
                                                onChange={(e) => {
                                                    const val = e.target.value;
                                                    setSelectedOptions(prev => {
                                                        const next = { ...prev, [opt.name]: val };
                                                        // Si se cambia la Presentación a una unidad discreta (no Kg), limpiar Gramaje
                                                        if (isPresentation) {
                                                            const cleanUnit = val.includes('|') ? val.split('|')[0] : val;
                                                            const defaultUnit = selectedProductForVariant.unit_of_measure || 'Kg';
                                                            const isKgSel = isKgUnitName(cleanUnit) || cleanUnit.toLowerCase() === defaultUnit.toLowerCase();
                                                            if (!isKgSel) {
                                                                Object.keys(next).forEach(k => {
                                                                    if (k.toLowerCase().includes('gramaje')) delete next[k];
                                                                });
                                                            }
                                                        }
                                                        return next;
                                                    });
                                                    if (isPresentation) {
                                                        const cleanUnit = val.includes('|') ? val.split('|')[0] : val;
                                                        const defaultUnit = selectedProductForVariant.unit_of_measure || 'Kg';
                                                        const isKgSel = isKgUnitName(cleanUnit);
                                                        const isDefaultUnit = cleanUnit.toLowerCase() === defaultUnit.toLowerCase();

                                                        if (isKgSel) {
                                                            setSelectedUnit('Kg');
                                                            setSelectedConversionFactor(1);
                                                        } else if (isDefaultUnit) {
                                                            setSelectedUnit(defaultUnit);
                                                            setSelectedConversionFactor(nominalBaseWeight);
                                                        } else {
                                                            const matchedUnit = optionsList.find(o => o.unit.toLowerCase() === cleanUnit.toLowerCase());
                                                            if (matchedUnit) {
                                                                setSelectedUnit(matchedUnit.unit);
                                                                setSelectedConversionFactor(matchedUnit.factor);
                                                            } else {
                                                                const parsedWeight = getParsedWeight(val);
                                                                if (parsedWeight !== null) {
                                                                    setSelectedUnit(cleanUnit);
                                                                    setSelectedConversionFactor(parsedWeight);
                                                                }
                                                            }
                                                        }
                                                    }
                                                }}
                                                onKeyDown={(e) => handleSelectKeyDown(e, index, normalizedLoadingOptions.length)}
                                                style={{
                                                    width: '100%',
                                                    padding: '0.5rem 0.75rem',
                                                    border: '2px solid #E2E8F0',
                                                    borderRadius: '10px',
                                                    fontSize: '0.92rem',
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

                                {/* Quantity & Unit select grid */}
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', margin: '0.75rem 0', textAlign: 'left' }}>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', marginBottom: '0.2rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                            Cantidad
                                        </label>
                                        <input
                                            id="modal-qty-input"
                                            type="text"
                                            value={variantQuantity}
                                            onChange={(e) => {
                                                const val = e.target.value.replace(',', '.');
                                                setVariantQuantity(val);
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    const unitSel = document.getElementById('modal-unit-select');
                                                    if (unitSel) {
                                                        unitSel.focus();
                                                    } else {
                                                        confirmVariantAdd();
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
                                                backgroundColor: '#F9FAFB',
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
                                            }}
                                        />
                                    </div>

                                    <div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                                            <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', margin: 0 }}>
                                                Unidad de Medida
                                            </label>
                                            {parsedVariantQty > 0 && dynamicUnitFactor > 0 && (() => {
                                                const selectedGramajeVal = selectedOptions['Gramaje'] || selectedOptions['Gramaje frutas'] || '';
                                                let pieceWeightGr = 0;
                                                if (selectedGramajeVal && selectedGramajeVal.toLowerCase() !== 'estándar' && selectedGramajeVal.toLowerCase() !== 'estandar') {
                                                    const mg = String(selectedGramajeVal).match(/(\d+)\s*(?:gr|g)?/i);
                                                    if (mg) pieceWeightGr = parseInt(mg[1], 10);
                                                }

                                                const presOpt = normalizedLoadingOptions.find((o: any) => o.name.toLowerCase().includes('presentaci') || o.name.toLowerCase().includes('unidad'));
                                                const currentPresVal = presOpt ? (selectedOptions[presOpt.name] !== undefined && selectedOptions[presOpt.name] !== '' ? selectedOptions[presOpt.name] : (isKgUnitName(selectedProductForVariant.unit_of_measure || 'Kg') ? 'Kg' : (presOpt.values?.[0] || ''))) : '';
                                                const cleanPres = (currentPresVal.includes('|') ? currentPresVal.split('|')[0] : currentPresVal).trim().toLowerCase();
                                                const isPresKg = isKgUnitName(cleanPres) || cleanPres === baseUnitLower;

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
                                                                ? `Total: ${formatNumber(calculatedTotalKg, 2)} kg (~${approxUnits} und de ${pieceWeightGr} gr)`
                                                                : `Total: ${formatNumber(calculatedTotalKg, 2)} kg`}
                                                        </span>
                                                    </span>
                                                );
                                            })()}
                                        </div>
                                        <select
                                            id="modal-unit-select"
                                            value={selectedUnit}
                                            onChange={(e) => {
                                                const opt = optionsList.find(o => o.unit === e.target.value);
                                                if (opt) {
                                                    setSelectedUnit(opt.unit);
                                                    setSelectedConversionFactor(opt.factor);
                                                }
                                            }}
                                            onKeyDown={(e) => {
                                                if (e.key === 'Tab' && !e.shiftKey) {
                                                    e.preventDefault();
                                                    const addBtn = document.getElementById('modal-add-button');
                                                    if (addBtn) addBtn.focus();
                                                } else if (e.key === 'Enter') {
                                                    e.preventDefault();
                                                    confirmVariantAdd();
                                                }
                                            }}
                                            style={{
                                                width: '100%',
                                                padding: '0.5rem 0.75rem',
                                                border: '2px solid #E2E8F0',
                                                borderRadius: '10px',
                                                fontSize: '0.92rem',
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
                                            {optionsList.map(o => (
                                                <option key={o.unit} value={o.unit}>{o.label}</option>
                                            ))}
                                        </select>
                                    </div>
                                </div>

                                {/* Panel de Equivalencias Premium */}
                                {itemConversions.length > 0 && (
                                    <div style={{
                                        margin: '0.75rem 0',
                                        padding: '1rem',
                                        backgroundColor: '#F0FDF4',
                                        borderRadius: '12px',
                                        border: '1px solid #DCFCE7',
                                        textAlign: 'left'
                                    }}>
                                        <div style={{ fontSize: '0.85rem', fontWeight: '800', color: '#15803D', marginBottom: '8px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                            <Scale size={16} strokeWidth={2.2} /> Conversiones de Equivalencia Sugeridas
                                        </div>
                                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
                                            {itemConversions.map(c => {
                                                const isSelected = selectedUnit === c.from_unit;
                                                return (
                                                    <button
                                                        key={c.id}
                                                        type="button"
                                                        onClick={() => {
                                                            setSelectedUnit(c.from_unit);
                                                            setSelectedConversionFactor(parseFloat(c.conversion_factor) || 1);
                                                        }}
                                                        style={{
                                                            backgroundColor: isSelected ? '#DCFCE7' : 'white',
                                                            border: `1px solid ${isSelected ? '#15803D' : '#CBD5E1'}`,
                                                            color: isSelected ? '#15803D' : '#334155',
                                                            padding: '6px 12px',
                                                            borderRadius: '8px',
                                                            fontSize: '0.85rem',
                                                            fontWeight: '700',
                                                            cursor: 'pointer',
                                                            transition: 'all 0.2s',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '4px'
                                                        }}
                                                    >
                                                        {c.from_unit} ({c.conversion_factor} {c.to_unit})
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>
                                )}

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

                                {/* Footer buttons */}
                                <div style={{ 
                                    display: 'grid', 
                                    gridTemplateColumns: '1fr 1fr', 
                                    gap: '1rem', 
                                    marginTop: '1rem',
                                    position: 'sticky',
                                    bottom: '-2rem',
                                    backgroundColor: 'white',
                                    paddingTop: '1rem',
                                    paddingBottom: '0.5rem',
                                    borderTop: '1px solid #F1F5F9',
                                    zIndex: 10
                                }}>
                                    <button 
                                        onClick={() => {
                                            setSelectedProductForVariant(null);
                                            setEditingItemIndex(null);
                                        }}
                                        style={{ padding: '12px', borderRadius: '12px', border: '1px solid #CBD5E1', backgroundColor: 'white', fontWeight: '700', color: '#64748B', cursor: 'pointer' }}
                                    >
                                        Cancelar
                                    </button>
                                    <button 
                                        id="modal-add-button"
                                        onClick={confirmVariantAdd}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' || e.key === 'Tab') {
                                                e.preventDefault();
                                                confirmVariantAdd();
                                            }
                                        }}
                                        style={{ padding: '12px', borderRadius: '12px', border: 'none', backgroundColor: '#059669', color: 'white', fontWeight: '800', cursor: 'pointer', boxShadow: '0 4px 6px -1px rgba(5, 150, 105, 0.2)' }}
                                    >
                                        {editingItemIndex !== null ? 'Guardar Cambios' : 'Agregar'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    );
                })()}

                {/* MODAL INTERACTIVO DE GEORREFERENCIACIÓN GPS */}
                {isMapPickerOpen && (
                    <div 
                        style={{
                            position: 'fixed',
                            inset: 0,
                            backgroundColor: 'rgba(0,0,0,0.6)',
                            backdropFilter: 'blur(6px)',
                            zIndex: 3000,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '1rem'
                        }}
                        onClick={() => setIsMapPickerOpen(false)}
                    >
                        <div 
                            style={{
                                backgroundColor: 'white',
                                borderRadius: '24px',
                                width: '95%',
                                maxWidth: '920px',
                                maxHeight: '92vh',
                                display: 'flex',
                                flexDirection: 'column',
                                boxShadow: '0 25px 50px -12px rgba(0,0,0,0.5)',
                                overflow: 'hidden',
                                border: '1px solid rgba(255,255,255,0.2)'
                            }}
                            onClick={e => e.stopPropagation()}
                        >
                            {/* Modal Header */}
                            <div style={{
                                padding: '1.25rem 1.75rem',
                                borderBottom: '1px solid #E2E8F0',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                background: 'linear-gradient(to right, #F8FAFC, #FFFFFF)'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
                                    <div style={{ width: '36px', height: '36px', borderRadius: '10px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <MapPin size={20} style={{ color: '#0D7A57' }} />
                                    </div>
                                    <div>
                                        <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: '900', color: '#0F172A' }}>
                                            Georreferenciación GPS de Pedido
                                        </h3>
                                        <p style={{ margin: 0, fontSize: '0.78rem', color: '#64748B', fontWeight: '600' }}>
                                            Ajuste de ubicación de entrega para {selectedOrder?.customer_name || 'este pedido'} ({getFriendlyOrderId(selectedOrder)})
                                        </p>
                                    </div>
                                </div>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <button
                                        type="button"
                                        onClick={() => handleSmartGeocodeInModal()}
                                        disabled={isGeocoding}
                                        title="Georreferenciar automáticamente la dirección usando Inteligencia Artificial"
                                        style={{
                                            backgroundColor: '#0D7A57',
                                            color: 'white',
                                            border: 'none',
                                            padding: '0.5rem 1.1rem',
                                            borderRadius: '10px',
                                            fontSize: '0.78rem',
                                            fontWeight: '800',
                                            cursor: isGeocoding ? 'wait' : 'pointer',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '6px',
                                            boxShadow: '0 2px 5px rgba(13, 122, 87, 0.25)',
                                            transition: 'all 0.2s'
                                        }}
                                    >
                                        {isGeocoding ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} />}
                                        {isGeocoding ? 'Buscando...' : 'Pin inteligente (IA)'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setIsMapPickerOpen(false)}
                                        style={{ background: '#F1F5F9', border: 'none', width: '36px', height: '36px', borderRadius: '10px', cursor: 'pointer', color: '#64748B', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                                    >
                                        <X size={18} strokeWidth={2.2} />
                                    </button>
                                </div>
                            </div>

                            {/* Modal Body */}
                            <div style={{ padding: '1.5rem 1.75rem', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: '1.5rem', alignItems: 'start' }}>
                                    {/* Left Column: Form & Coordinates */}
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.2rem' }}>
                                        <div>
                                            <label style={{ fontSize: '0.7rem', fontWeight: '800', color: '#64748B', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>
                                                DIRECCIÓN DE ENTREGA (EXCLUSIVA DE ESTE PEDIDO)
                                            </label>
                                            <input 
                                                type="text"
                                                value={tempAddress}
                                                onChange={(e) => setTempAddress(e.target.value)}
                                                placeholder="Ej: Calle 63 # 77 - 73"
                                                style={{ width: '100%', padding: '10px 12px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.88rem', fontWeight: '600', outline: 'none' }}
                                            />
                                        </div>

                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem' }}>
                                            <div>
                                                <label style={{ fontSize: '0.68rem', fontWeight: '800', color: '#64748B', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>
                                                    CIUDAD / MNPIO
                                                </label>
                                                <input 
                                                    type="text"
                                                    value={tempCity}
                                                    onChange={(e) => setTempCity(e.target.value)}
                                                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: '700', backgroundColor: '#F8FAFC' }}
                                                />
                                            </div>
                                            <div>
                                                <label style={{ fontSize: '0.68rem', fontWeight: '800', color: '#64748B', display: 'block', marginBottom: '4px', textTransform: 'uppercase' }}>
                                                    DEPARTAMENTO
                                                </label>
                                                <input 
                                                    type="text"
                                                    value="Cundinamarca"
                                                    readOnly
                                                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem', fontWeight: '700', backgroundColor: '#F8FAFC' }}
                                                />
                                            </div>
                                        </div>

                                        {/* PANEL DE GEOCERCAS MANUAL */}
                                        <div style={{ backgroundColor: '#F8FAFC', padding: '1.2rem', borderRadius: '16px', border: '1px solid #E2E8F0' }}>
                                            <div style={{ fontSize: '0.7rem', fontWeight: '800', color: '#475569', marginBottom: '0.8rem', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                                                GEOCERCAS (LAT/LNG)
                                            </div>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginBottom: '0.8rem' }}>
                                                <div>
                                                    <label style={{ fontSize: '0.65rem', fontWeight: '800', color: '#64748B', display: 'block', marginBottom: '4px' }}>LAT</label>
                                                    <input 
                                                        type="number"
                                                        step="0.000001"
                                                        value={tempLat}
                                                        onChange={(e) => setTempLat(parseFloat(e.target.value) || tempLat)}
                                                        style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.85rem', fontWeight: '800', color: '#0F172A', outline: 'none' }}
                                                    />
                                                </div>
                                                <div>
                                                    <label style={{ fontSize: '0.65rem', fontWeight: '800', color: '#64748B', display: 'block', marginBottom: '4px' }}>LNG</label>
                                                    <input 
                                                        type="number"
                                                        step="0.000001"
                                                        value={tempLng}
                                                        onChange={(e) => setTempLng(parseFloat(e.target.value) || tempLng)}
                                                        style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.85rem', fontWeight: '800', color: '#0F172A', outline: 'none' }}
                                                    />
                                                </div>
                                            </div>
                                            <div style={{ fontSize: '0.7rem', fontWeight: '800', color: '#D97706', display: 'flex', alignItems: 'center', gap: '5px' }}>
                                                <AlertTriangle size={13} /> AJUSTE MANUAL (VERIFICA EN MAPA)
                                            </div>
                                        </div>

                                        {tempGeocodeMsg && (
                                            <div style={{ fontSize: '0.75rem', fontWeight: '700', color: '#047857', backgroundColor: '#ECFDF5', padding: '8px 12px', borderRadius: '8px', border: '1px solid #A7F3D0', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                <CheckCircle2 size={13} /> {tempGeocodeMsg}
                                            </div>
                                        )}
                                    </div>

                                    {/* Right Column: Interactive Map Box */}
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.8rem' }}>
                                        <div style={{ height: '320px', width: '100%', borderRadius: '16px', overflow: 'hidden', border: '1px solid #CBD5E1', boxShadow: '0 4px 6px -1px rgba(0, 0, 0, 0.1)', position: 'relative' }}>
                                            <div ref={mapPickerContainerRef} style={{ width: '100%', height: '100%' }} />
                                        </div>
                                        <div style={{ backgroundColor: '#ECFDF5', padding: '0.8rem 1rem', borderRadius: '12px', fontSize: '0.75rem', color: '#065F46', fontWeight: '700', border: '1px solid #A7F3D0', display: 'flex', alignItems: 'center', gap: '8px' }}>
                                            <Sparkles size={14} style={{ color: '#059669', flexShrink: 0 }} />
                                            <span>Tip: Puedes arrastrar el marcador rojo en el mapa para ubicar el punto de entrega exacto si la dirección es ambigua.</span>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Modal Footer */}
                            <div style={{ padding: '1rem 1.75rem', borderTop: '1px solid #E2E8F0', display: 'flex', justifyContent: 'flex-end', gap: '1rem', backgroundColor: '#F8FAFC' }}>
                                <button 
                                    type="button"
                                    onClick={() => setIsMapPickerOpen(false)}
                                    style={{ padding: '10px 20px', borderRadius: '10px', border: '1px solid #CBD5E1', backgroundColor: 'white', fontWeight: '700', color: '#64748B', cursor: 'pointer', fontSize: '0.85rem' }}
                                >
                                    Cancelar
                                </button>
                                <button 
                                    type="button"
                                    onClick={handleConfirmMapCoordinates}
                                    style={{ padding: '10px 24px', borderRadius: '10px', border: 'none', backgroundColor: '#0D7A57', color: 'white', fontWeight: '800', cursor: 'pointer', fontSize: '0.85rem', display: 'inline-flex', alignItems: 'center', gap: '6px', boxShadow: '0 4px 6px -1px rgba(13, 122, 87, 0.3)' }}
                                >
                                    <CheckCircle2 size={16} /> Confirmar Coordenadas GPS para este Pedido
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* MODAL DE REASIGNACIÓN DE CLIENTE / SUCURSAL CON DOBLE CONFIRMACIÓN */}
                {isReassignModalOpen && selectedOrder && (
                    <div 
                        style={{
                            position: 'fixed',
                            inset: 0,
                            backgroundColor: 'rgba(15, 23, 42, 0.65)',
                            backdropFilter: 'blur(6px)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            zIndex: 4000,
                            padding: '1rem'
                        }}
                        onClick={() => !isReassigning && setIsReassignModalOpen(false)}
                    >
                        <div 
                            style={{
                                backgroundColor: 'white',
                                borderRadius: '20px',
                                width: '100%',
                                maxWidth: '640px',
                                maxHeight: '90vh',
                                display: 'flex',
                                flexDirection: 'column',
                                overflow: 'hidden',
                                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                                border: '1px solid #CBD5E1'
                            }}
                            onClick={(e) => e.stopPropagation()}
                        >
                            {/* Modal Header */}
                            <div style={{
                                padding: '1.25rem 1.75rem',
                                borderBottom: '1px solid #E2E8F0',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                backgroundColor: reassignStep === 'confirm' ? '#FFFBEB' : '#F8FAFC'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <div style={{
                                        width: '40px',
                                        height: '40px',
                                        borderRadius: '12px',
                                        backgroundColor: reassignStep === 'confirm' ? '#FEF3C7' : '#EFF6FF',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        color: reassignStep === 'confirm' ? '#D97706' : '#2563EB'
                                    }}>
                                        {reassignStep === 'confirm' ? <AlertTriangle size={20} /> : <UserCheck size={20} />}
                                    </div>
                                    <div>
                                        <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: '800', color: '#1E293B' }}>
                                            {reassignStep === 'confirm' ? 'Confirmar Reasignación de Pedido' : `Reasignar Pedido ${getFriendlyOrderId(selectedOrder)}`}
                                        </h3>
                                        <p style={{ margin: '2px 0 0', fontSize: '0.75rem', color: '#64748B' }}>
                                            {reassignStep === 'confirm' ? 'Paso 2 de 2: Doble verificación y justificación obligatoria' : 'Paso 1 de 2: Selecciona el nuevo cliente o sucursal'}
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => !isReassigning && setIsReassignModalOpen(false)}
                                    disabled={isReassigning}
                                    style={{
                                        background: '#F1F5F9',
                                        border: 'none',
                                        width: '36px',
                                        height: '36px',
                                        borderRadius: '10px',
                                        fontSize: '0.95rem',
                                        cursor: isReassigning ? 'not-allowed' : 'pointer',
                                        color: '#64748B',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center'
                                    }}
                                >
                                    <X size={18} strokeWidth={2.2} />
                                </button>
                            </div>

                            {/* Modal Body */}
                            <div style={{ padding: reassignStep === 'confirm' ? '1rem 1.5rem' : '1.5rem 1.75rem', overflowY: 'auto', flex: 1, display: 'flex', flexDirection: 'column', gap: reassignStep === 'confirm' ? '0.75rem' : '1.25rem' }}>
                                {reassignStep === 'search' ? (
                                    <>
                                        {/* Current Client Banner */}
                                        {(() => {
                                            const isCurrentB2B = selectedOrder.type?.startsWith('b2b') || selectedOrder.profiles?.role === 'b2b_client';
                                            return (
                                                <div style={{ backgroundColor: '#F8FAFC', padding: '0.85rem 1rem', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                                                        <div style={{ fontSize: '0.7rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                                                            Cliente / Sucursal Actual
                                                        </div>
                                                        <span style={{
                                                            fontSize: '0.65rem',
                                                            fontWeight: '800',
                                                            padding: '2px 8px',
                                                            borderRadius: '6px',
                                                            backgroundColor: isCurrentB2B ? '#EEF2FF' : '#FCE7F3',
                                                            color: isCurrentB2B ? '#4F46E5' : '#BE185D',
                                                            border: `1px solid ${isCurrentB2B ? '#E0E7FF' : '#FBCFE8'}`,
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '4px'
                                                        }}>
                                                            {isCurrentB2B ? <Building2 size={11} strokeWidth={2.5} /> : <Home size={11} strokeWidth={2.5} />}
                                                            {isCurrentB2B ? 'Institucional' : 'Hogar'}
                                                        </span>
                                                    </div>
                                                    <div style={{ fontWeight: '800', color: '#1E293B', fontSize: '0.95rem', marginTop: '3px' }}>
                                                        {selectedOrder.customer_name}
                                                    </div>
                                                    <div style={{ fontSize: '0.78rem', color: '#64748B', marginTop: '2px' }}>
                                                        {selectedOrder.customer_nit && <span>NIT: {selectedOrder.customer_nit} • </span>}
                                                        {selectedOrder.customer_phone && <span>Tel: {selectedOrder.customer_phone} • </span>}
                                                        <span>{selectedOrder.shipping_address || 'Sin dirección registrada'}</span>
                                                    </div>
                                                </div>
                                            );
                                        })()}

                                        {/* Segment Filter Tabs */}
                                        <div>
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '6px' }}>
                                                <span style={{ fontSize: '0.72rem', fontWeight: '800', color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                                                    Filtrar por Segmento:
                                                </span>
                                                <span style={{ fontSize: '0.7rem', color: '#94A3B8', fontWeight: '600' }}>
                                                    {reassignClientTypeTab === 'b2c' ? 'Clientes Hogar (B2C)' : reassignClientTypeTab === 'b2b' ? 'Clientes Institucionales (B2B)' : 'Todos los Clientes'}
                                                </span>
                                            </div>
                                            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.2fr auto', gap: '8px' }}>
                                                <button
                                                    type="button"
                                                    onClick={() => setReassignClientTypeTab('b2c')}
                                                    style={{
                                                        padding: '8px 12px',
                                                        borderRadius: '9px',
                                                        border: reassignClientTypeTab === 'b2c' ? '1.5px solid #EC4899' : '1px solid #E2E8F0',
                                                        backgroundColor: reassignClientTypeTab === 'b2c' ? '#FDF2F8' : '#F8FAFC',
                                                        color: reassignClientTypeTab === 'b2c' ? '#BE185D' : '#64748B',
                                                        fontWeight: '800',
                                                        fontSize: '0.8rem',
                                                        cursor: 'pointer',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        gap: '6px',
                                                        transition: 'all 0.15s ease',
                                                        boxShadow: reassignClientTypeTab === 'b2c' ? '0 2px 4px rgba(236, 72, 153, 0.15)' : 'none'
                                                    }}
                                                >
                                                    <Home size={14} strokeWidth={2.5} />
                                                    <span>Hogar (B2C)</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setReassignClientTypeTab('b2b')}
                                                    style={{
                                                        padding: '8px 12px',
                                                        borderRadius: '9px',
                                                        border: reassignClientTypeTab === 'b2b' ? '1.5px solid #6366F1' : '1px solid #E2E8F0',
                                                        backgroundColor: reassignClientTypeTab === 'b2b' ? '#EEF2FF' : '#F8FAFC',
                                                        color: reassignClientTypeTab === 'b2b' ? '#4F46E5' : '#64748B',
                                                        fontWeight: '800',
                                                        fontSize: '0.8rem',
                                                        cursor: 'pointer',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        gap: '6px',
                                                        transition: 'all 0.15s ease',
                                                        boxShadow: reassignClientTypeTab === 'b2b' ? '0 2px 4px rgba(99, 102, 241, 0.15)' : 'none'
                                                    }}
                                                >
                                                    <Building2 size={14} strokeWidth={2.5} />
                                                    <span>Institucional (B2B)</span>
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => setReassignClientTypeTab('all')}
                                                    style={{
                                                        padding: '8px 14px',
                                                        borderRadius: '9px',
                                                        border: reassignClientTypeTab === 'all' ? '1.5px solid #64748B' : '1px solid #E2E8F0',
                                                        backgroundColor: reassignClientTypeTab === 'all' ? '#F1F5F9' : '#F8FAFC',
                                                        color: reassignClientTypeTab === 'all' ? '#1E293B' : '#64748B',
                                                        fontWeight: '800',
                                                        fontSize: '0.8rem',
                                                        cursor: 'pointer',
                                                        display: 'flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        gap: '4px',
                                                        transition: 'all 0.15s ease',
                                                        boxShadow: reassignClientTypeTab === 'all' ? '0 2px 4px rgba(100, 116, 139, 0.15)' : 'none'
                                                    }}
                                                >
                                                    <span>Todos</span>
                                                </button>
                                            </div>
                                        </div>

                                        {/* Search Box */}
                                        <div>
                                            <label style={{ display: 'block', fontSize: '0.8rem', fontWeight: '800', color: '#1E293B', marginBottom: '6px' }}>
                                                {reassignClientTypeTab === 'b2c' 
                                                    ? 'Buscar Cliente Hogar por Nombre, Teléfono o Dirección:' 
                                                    : reassignClientTypeTab === 'b2b'
                                                        ? 'Buscar Empresa, Sucursal o NIT:'
                                                        : 'Buscar Cliente Hogar o Institucional:'}
                                            </label>
                                            <div style={{ position: 'relative' }}>
                                                <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                                                <input 
                                                    type="text"
                                                    value={reassignSearch}
                                                    onChange={(e) => setReassignSearch(e.target.value)}
                                                    placeholder={
                                                        reassignClientTypeTab === 'b2c'
                                                            ? 'Ej: Pruebas, Luis Fernando, 3005555555...'
                                                            : reassignClientTypeTab === 'b2b'
                                                                ? 'Ej: Club del Comercio, Colsubsidio, 901509376...'
                                                                : 'Ej: Pruebas, Colsubsidio, Cafetería...'
                                                    }
                                                    autoFocus
                                                    style={{
                                                        width: '100%',
                                                        padding: '10px 12px 10px 38px',
                                                        borderRadius: '10px',
                                                        border: '1.5px solid #CBD5E1',
                                                        fontSize: '0.9rem',
                                                        fontWeight: '600',
                                                        outline: 'none'
                                                    }}
                                                />
                                                {reassignSearch && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setReassignSearch('')}
                                                        style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                                                    >
                                                        <X size={14} strokeWidth={2.2} />
                                                    </button>
                                                )}
                                            </div>
                                        </div>

                                        {/* Results List */}
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', maxHeight: '280px', overflowY: 'auto' }}>
                                            {reassignLoadingClients ? (
                                                <div style={{ textAlign: 'center', padding: '1.25rem 1.5rem', color: '#64748B', fontSize: '0.85rem' }}>
                                                    <Loader2 size={24} className="animate-spin" style={{ margin: '0 auto 8px', color: '#2563EB' }} />
                                                    Cargando clientes y sucursales...
                                                </div>
                                            ) : filteredReassignClients.length === 0 ? (
                                                <div style={{ textAlign: 'center', padding: '1.25rem 1.5rem', color: '#94A3B8', fontSize: '0.85rem' }}>
                                                    {reassignClientTypeTab === 'b2c'
                                                        ? 'No se encontraron clientes Hogar (B2C) con esa búsqueda.'
                                                        : reassignClientTypeTab === 'b2b'
                                                            ? 'No se encontraron clientes o sucursales institucionales (B2B).'
                                                            : 'No se encontraron clientes con esa búsqueda.'}
                                                </div>
                                            ) : (
                                                filteredReassignClients.map((client) => {
                                                    const parentMatrix = client.parent_id ? reassignMatrixClientsMap.get(client.parent_id) : null;
                                                    const isDirectBranch = Boolean(client.isDirectSearchedBranch && parentMatrix);
                                                    const isClientB2C = client.role === 'b2c_client' || (client.role === 'client' && !client.is_corporate_parent && !client.parent_id);
                                                    const displayName = isClientB2C 
                                                        ? (client.contact_name || client.company_name || 'Cliente Hogar') 
                                                        : (client.company_name || client.contact_name || 'Empresa B2B');
                                                    const displayPhone = client.contact_phone || client.phone;

                                                    return (
                                                        <div
                                                            key={client.id}
                                                            onClick={() => {
                                                                setReassignSelectedClient(client);
                                                                setReassignStep('confirm');
                                                            }}
                                                            style={{
                                                                padding: '0.85rem 1rem',
                                                                borderRadius: '12px',
                                                                border: '1px solid #E2E8F0',
                                                                backgroundColor: 'white',
                                                                cursor: 'pointer',
                                                                transition: 'all 0.15s',
                                                                display: 'flex',
                                                                justifyContent: 'space-between',
                                                                alignItems: 'center',
                                                                gap: '12px'
                                                            }}
                                                            onMouseEnter={(e) => {
                                                                e.currentTarget.style.backgroundColor = isClientB2C ? '#FDF2F8' : '#F0FDF4';
                                                                e.currentTarget.style.borderColor = isClientB2C ? '#F472B6' : '#86EFAC';
                                                            }}
                                                            onMouseLeave={(e) => {
                                                                e.currentTarget.style.backgroundColor = 'white';
                                                                e.currentTarget.style.borderColor = '#E2E8F0';
                                                            }}
                                                        >
                                                            <div style={{ minWidth: 0, flex: 1 }}>
                                                                <div style={{ fontWeight: '800', color: '#1E293B', fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                                    <span style={{ wordBreak: 'break-word' }}>{displayName}</span>
                                                                    {isClientB2C ? (
                                                                        <span style={{ fontSize: '0.64rem', backgroundColor: '#FCE7F3', color: '#BE185D', padding: '1px 6px', borderRadius: '5px', fontWeight: '800', border: '1px solid #FBCFE8', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                            <Home size={10} strokeWidth={2.5} /> Hogar
                                                                        </span>
                                                                    ) : (
                                                                        <span style={{ fontSize: '0.64rem', backgroundColor: '#EEF2FF', color: '#4F46E5', padding: '1px 6px', borderRadius: '5px', fontWeight: '800', border: '1px solid #E0E7FF', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                            <Building2 size={10} strokeWidth={2.5} /> Institucional
                                                                        </span>
                                                                    )}
                                                                    {isDirectBranch && (
                                                                        <span style={{ fontSize: '0.64rem', backgroundColor: '#FFF7ED', color: '#C2410C', padding: '1px 6px', borderRadius: '5px', fontWeight: '800', border: '1px solid #FFEDD5', textTransform: 'uppercase' }}>
                                                                            Sucursal
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <div style={{ fontSize: '0.76rem', color: '#64748B', marginTop: '3px', lineHeight: '1.3' }}>
                                                                    {isDirectBranch && parentMatrix && <span style={{ fontWeight: '700', color: '#475569' }}>Matriz: {parentMatrix.company_name} • </span>}
                                                                    {isClientB2C ? (
                                                                        <>
                                                                            {displayPhone && <span>Tel: {displayPhone} • </span>}
                                                                            <span>{client.address || 'Sin dirección registrada'}</span>
                                                                            {client.nit && <span style={{ color: '#94A3B8' }}> • Doc: {client.nit}</span>}
                                                                        </>
                                                                    ) : (
                                                                        <>
                                                                            <span>NIT: {client.nit || 'N/A'} • </span>
                                                                            <span>{client.address || 'Sin dirección'}</span>
                                                                            {displayPhone && <span style={{ color: '#94A3B8' }}> • Tel: {displayPhone}</span>}
                                                                        </>
                                                                    )}
                                                                </div>
                                                            </div>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexShrink: 0 }}>
                                                                {client.latitude && client.longitude ? (
                                                                    <span style={{ fontSize: '0.65rem', backgroundColor: '#ECFDF5', color: '#065F46', padding: '2px 6px', borderRadius: '4px', fontWeight: '700', border: '1px solid #A7F3D0' }}>
                                                                        GPS OK
                                                                    </span>
                                                                ) : null}
                                                                <button
                                                                    type="button"
                                                                    style={{ backgroundColor: '#0D7A57', color: 'white', border: 'none', padding: '6px 12px', borderRadius: '8px', fontSize: '0.75rem', fontWeight: '800', cursor: 'pointer' }}
                                                                >
                                                                    Seleccionar →
                                                                </button>
                                                            </div>
                                                        </div>
                                                    );
                                                })
                                            )}
                                        </div>
                                    </>
                                ) : (
                                    <>
                                        {/* Step 2: Double Confirmation Screen (SDD v1.9.351 Escenario 368: Compact Above-the-Fold) */}
                                        <div style={{ backgroundColor: '#FEF3C7', padding: '0.7rem 1rem', borderRadius: '12px', border: '1px solid #FCD34D' }}>
                                            <p style={{ margin: 0, fontSize: '0.9rem', fontWeight: '800', color: '#92400E', lineHeight: '1.35', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                                                <AlertTriangle size={17} strokeWidth={2.5} style={{ color: '#D97706', flexShrink: 0, marginTop: '1px' }} />
                                                <span><span style={{ textDecoration: 'underline' }}>{profile?.contact_name || (profile as unknown as { email?: string })?.email?.split('@')[0] || currentUser?.email?.split('@')[0] || 'Operador'}</span>, ¿estás seguro de que deseas reasignar este pedido a otro cliente?</span>
                                            </p>
                                            <p style={{ margin: '4px 0 0', fontSize: '0.74rem', color: '#B45309', lineHeight: '1.25' }}>
                                                Esta acción cambiará la titularidad comercial, los datos fiscales y la dirección de entrega asignada a este pedido, y quedará registrada de forma inmutable en el historial de auditoría.
                                            </p>
                                        </div>

                                        {/* Comparison Origin -> Destination */}
                                        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto 1fr', gap: '0.6rem', alignItems: 'center' }}>
                                            {/* Origen */}
                                            {(() => {
                                                const isOrigB2B = selectedOrder.type?.startsWith('b2b') || selectedOrder.profiles?.role === 'b2b_client';
                                                return (
                                                    <div style={{ backgroundColor: '#F8FAFC', padding: '0.75rem 0.85rem', borderRadius: '10px', border: '1px solid #E2E8F0' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                                                            <div style={{ fontSize: '0.65rem', fontWeight: '800', color: '#EF4444', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Origen (Actual)</div>
                                                            <span style={{ fontSize: '0.6rem', fontWeight: '800', padding: '1px 5px', borderRadius: '4px', backgroundColor: isOrigB2B ? '#EEF2FF' : '#FCE7F3', color: isOrigB2B ? '#4F46E5' : '#BE185D', border: `1px solid ${isOrigB2B ? '#E0E7FF' : '#FBCFE8'}`, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                {isOrigB2B ? <><Building2 size={10} style={{ flexShrink: 0 }} /> Institucional</> : <><Home size={10} style={{ flexShrink: 0 }} /> Hogar</>}
                                                            </span>
                                                        </div>
                                                        <div style={{ fontWeight: '800', color: '#334155', fontSize: '0.82rem', marginTop: '3px', lineHeight: '1.25' }}>
                                                            {selectedOrder.customer_name}
                                                        </div>
                                                        <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '2px' }}>
                                                            {selectedOrder.customer_nit ? `NIT: ${selectedOrder.customer_nit}` : selectedOrder.customer_phone ? `Tel: ${selectedOrder.customer_phone}` : 'Doc: N/A'}
                                                        </div>
                                                        <div style={{ fontSize: '0.7rem', color: '#64748B', marginTop: '2px' }}>
                                                            {selectedOrder.shipping_address || 'Sin dirección'}
                                                        </div>
                                                    </div>
                                                );
                                            })()}

                                            <div style={{ display: 'flex', justifyContent: 'center', color: '#0D7A57' }}>
                                                <ArrowRight size={20} strokeWidth={2.5} />
                                            </div>

                                            {/* Destino */}
                                            {(() => {
                                                const isNewB2C = reassignSelectedClient.role === 'b2c_client' || (reassignSelectedClient.role === 'client' && !reassignSelectedClient.is_corporate_parent && !reassignSelectedClient.parent_id);
                                                const destName = isNewB2C ? (reassignSelectedClient.contact_name || reassignSelectedClient.company_name || 'Cliente Hogar') : (reassignSelectedClient.company_name || reassignSelectedClient.contact_name);
                                                const destPhone = reassignSelectedClient.contact_phone || reassignSelectedClient.phone;

                                                return (
                                                    <div style={{ backgroundColor: '#ECFDF5', padding: '0.75rem 0.85rem', borderRadius: '10px', border: '1.5px solid #86EFAC' }}>
                                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
                                                            <div style={{ fontSize: '0.65rem', fontWeight: '800', color: '#065F46', textTransform: 'uppercase', letterSpacing: '0.04em' }}>Destino (Nuevo)</div>
                                                            <span style={{ fontSize: '0.6rem', fontWeight: '800', padding: '1px 5px', borderRadius: '4px', backgroundColor: isNewB2C ? '#FCE7F3' : '#EEF2FF', color: isNewB2C ? '#BE185D' : '#4F46E5', border: `1px solid ${isNewB2C ? '#FBCFE8' : '#E0E7FF'}`, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                                {isNewB2C ? <><Home size={10} style={{ flexShrink: 0 }} /> Hogar</> : <><Building2 size={10} style={{ flexShrink: 0 }} /> Institucional</>}
                                                            </span>
                                                        </div>
                                                        <div style={{ fontWeight: '800', color: '#065F46', fontSize: '0.82rem', marginTop: '3px', lineHeight: '1.25' }}>
                                                            {destName}
                                                        </div>
                                                        <div style={{ fontSize: '0.72rem', color: '#047857', marginTop: '2px' }}>
                                                            {isNewB2C ? (
                                                                <>
                                                                    {destPhone && <span>Tel: {destPhone} • </span>}
                                                                    {reassignSelectedClient.nit ? `Doc: ${reassignSelectedClient.nit}` : 'Sin NIT/Doc'}
                                                                </>
                                                            ) : (
                                                                <>NIT: {reassignSelectedClient.nit || 'N/A'}</>
                                                            )}
                                                        </div>
                                                        <div style={{ fontSize: '0.7rem', color: '#047857', marginTop: '2px' }}>
                                                            {reassignSelectedClient.address || 'Sin dirección registrada'}
                                                        </div>
                                                    </div>
                                                );
                                            })()}
                                        </div>

                                        {/* Reason Input */}
                                        <div>
                                            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#1E293B', marginBottom: '4px' }}>
                                                Motivo o Justificación de la Reasignación <span style={{ color: '#EF4444' }}>*</span>:
                                            </label>
                                            <textarea 
                                                value={reassignReason}
                                                onChange={(e) => setReassignReason(e.target.value)}
                                                rows={2}
                                                autoFocus
                                                placeholder="Ej: Se seleccionó una sucursal equivocada durante la toma de pedido comercial..."
                                                style={{
                                                    width: '100%',
                                                    padding: '8px 10px',
                                                    borderRadius: '10px',
                                                    border: reassignReason.trim().length >= 4 ? '1.5px solid #86EFAC' : '1.5px solid #CBD5E1',
                                                    fontSize: '0.82rem',
                                                    outline: 'none',
                                                    resize: 'none',
                                                    fontWeight: '600'
                                                }}
                                            />
                                        </div>

                                        {/* Security Checkbox */}
                                        <label style={{ display: 'flex', alignItems: 'flex-start', gap: '10px', cursor: 'pointer', padding: '0.65rem 0.85rem', backgroundColor: reassignConfirmedCheck ? '#ECFDF5' : '#FFFBEB', borderRadius: '10px', border: reassignConfirmedCheck ? '1.5px solid #86EFAC' : '1.5px solid #FCD34D' }}>
                                            <input 
                                                type="checkbox"
                                                checked={reassignConfirmedCheck}
                                                onChange={(e) => setReassignConfirmedCheck(e.target.checked)}
                                                style={{ width: '18px', height: '18px', marginTop: '1px', cursor: 'pointer', flexShrink: 0 }}
                                            />
                                            <span style={{ fontSize: '0.76rem', color: '#1E293B', fontWeight: '700', lineHeight: '1.3' }}>
                                                Confirmo bajo mi responsabilidad que he verificado que este pedido debe entregarse al nuevo cliente / sucursal y asumo el registro de auditoría. <span style={{ color: '#EF4444' }}>*</span>
                                            </span>
                                        </label>
                                    </>
                                )}
                            </div>

                            {/* Modal Footer */}
                            <div style={{ padding: '0.85rem 1.5rem', borderTop: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#F8FAFC' }}>
                                {reassignStep === 'confirm' ? (
                                    <>
                                        <button 
                                            type="button"
                                            onClick={() => setReassignStep('search')}
                                            disabled={isReassigning}
                                            style={{ padding: '9px 18px', borderRadius: '10px', border: '1px solid #CBD5E1', backgroundColor: 'white', fontWeight: '700', color: '#475569', cursor: 'pointer', fontSize: '0.85rem' }}
                                        >
                                            ← Cambiar Selección
                                        </button>
                                        <button 
                                            type="button"
                                            onClick={handleExecuteReassignment}
                                            disabled={isReassigning}
                                            style={{
                                                padding: '9px 24px',
                                                borderRadius: '10px',
                                                border: 'none',
                                                backgroundColor: (reassignConfirmedCheck && reassignReason.trim().length >= 4) ? '#0D7A57' : '#64748B',
                                                color: 'white',
                                                fontWeight: '800',
                                                cursor: isReassigning ? 'not-allowed' : 'pointer',
                                                fontSize: '0.85rem',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '6px',
                                                boxShadow: (reassignConfirmedCheck && reassignReason.trim().length >= 4) ? '0 4px 6px -1px rgba(13, 122, 87, 0.3)' : 'none'
                                            }}
                                        >
                                            {isReassigning ? <Loader2 size={16} className="animate-spin" /> : <ShieldCheck size={16} />}
                                            {isReassigning ? 'Reasignando...' : 'Confirmar Reasignación Inmediata'}
                                        </button>
                                    </>
                                ) : (
                                    <div style={{ width: '100%', display: 'flex', justifyContent: 'flex-end' }}>
                                        <button 
                                            type="button"
                                            onClick={() => setIsReassignModalOpen(false)}
                                            style={{ padding: '9px 20px', borderRadius: '10px', border: '1px solid #CBD5E1', backgroundColor: 'white', fontWeight: '700', color: '#64748B', cursor: 'pointer', fontSize: '0.85rem' }}
                                        >
                                            Cancelar
                                        </button>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                )}

                {/* MODAL FORMALIZAR ORDEN DE COMPRA (OC) - SDD §7.5.9 */}
                {showFormalizeOcModal && selectedOrder && (
                    <div style={{
                        position: 'fixed',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        backgroundColor: 'rgba(15, 23, 42, 0.65)',
                        backdropFilter: 'blur(4px)',
                        zIndex: 9999,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1rem'
                    }}>
                        <div style={{
                            backgroundColor: 'white',
                            borderRadius: '16px',
                            maxWidth: '520px',
                            width: '100%',
                            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.3), 0 8px 10px -6px rgba(0, 0, 0, 0.2)',
                            overflow: 'hidden',
                            display: 'flex',
                            flexDirection: 'column'
                        }}>
                            {/* Modal Header */}
                            <div style={{
                                padding: '1.25rem 1.5rem',
                                borderBottom: '1px solid #E2E8F0',
                                backgroundColor: '#F8FAFC',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <div style={{
                                        width: '36px',
                                        height: '36px',
                                        borderRadius: '10px',
                                        backgroundColor: '#ECFDF5',
                                        color: '#065F46',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center'
                                    }}>
                                        <FileText size={20} />
                                    </div>
                                    <div>
                                        <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800', color: '#0F172A' }}>
                                            Formalizar Orden de Compra (OC)
                                        </h3>
                                        <p style={{ margin: 0, fontSize: '0.74rem', color: '#64748B', fontWeight: '600' }}>
                                            Pedido #{getFriendlyOrderId(selectedOrder)} · {selectedOrder.customer_name}
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setShowFormalizeOcModal(false)}
                                    style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#64748B', padding: '4px' }}
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            {/* Modal Body */}
                            <div style={{ padding: '1.25rem 1.5rem', display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                                <div style={{
                                    backgroundColor: '#FEF3C7',
                                    border: '1px solid #FCD34D',
                                    borderRadius: '8px',
                                    padding: '0.75rem',
                                    fontSize: '0.76rem',
                                    color: '#92400E',
                                    lineHeight: 1.4,
                                    fontWeight: '600',
                                    display: 'flex',
                                    alignItems: 'flex-start',
                                    gap: '8px'
                                }}>
                                    <Info size={16} strokeWidth={2.5} style={{ flexShrink: 0, marginTop: '1px', color: '#D97706' }} />
                                    <span><strong>Protocolo Colsubsidio:</strong> Este pedido fue creado provisionalmente con SOLPED. Ingrese el número de Orden de Compra (OC) definitivo expedido por el cliente para formalizarlo y habilitar la radicación de la factura electrónica.</span>
                                </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#1E293B', marginBottom: '6px', textTransform: 'uppercase' }}>
                                        Número de Orden de Compra (OC) <span style={{ color: '#DC2626' }}>*</span>
                                    </label>
                                    <input
                                        type="text"
                                        value={formalizeOcInput}
                                        onChange={(e) => setFormalizeOcInput(e.target.value)}
                                        placeholder="Ej: 4500678912 ó OC-98213"
                                        autoFocus
                                        style={{
                                            width: '100%',
                                            height: '42px',
                                            padding: '0 0.85rem',
                                            borderRadius: '8px',
                                            border: '1.5px solid #0D7A57',
                                            fontSize: '0.95rem',
                                            fontWeight: '700',
                                            outline: 'none',
                                            color: '#0F172A',
                                            boxSizing: 'border-box'
                                        }}
                                    />
                                </div>
                            </div>

                            {/* Modal Footer */}
                            <div style={{
                                padding: '1rem 1.5rem',
                                borderTop: '1px solid #E2E8F0',
                                backgroundColor: '#F8FAFC',
                                display: 'flex',
                                justifyContent: 'flex-end',
                                gap: '10px'
                            }}>
                                <button
                                    type="button"
                                    onClick={() => setShowFormalizeOcModal(false)}
                                    disabled={isSavingFormalizeOc}
                                    style={{
                                        padding: '8px 16px',
                                        borderRadius: '8px',
                                        border: '1px solid #CBD5E1',
                                        backgroundColor: 'white',
                                        fontWeight: '700',
                                        color: '#64748B',
                                        cursor: 'pointer',
                                        fontSize: '0.82rem'
                                    }}
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="button"
                                    onClick={handleSaveFormalizeOc}
                                    disabled={isSavingFormalizeOc || !formalizeOcInput.trim()}
                                    style={{
                                        padding: '8px 20px',
                                        borderRadius: '8px',
                                        border: 'none',
                                        backgroundColor: formalizeOcInput.trim() ? '#0D7A57' : '#94A3B8',
                                        color: 'white',
                                        fontWeight: '800',
                                        cursor: formalizeOcInput.trim() && !isSavingFormalizeOc ? 'pointer' : 'not-allowed',
                                        fontSize: '0.82rem',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        boxShadow: formalizeOcInput.trim() ? '0 2px 6px rgba(13, 122, 87, 0.3)' : 'none'
                                    }}
                                >
                                    {isSavingFormalizeOc ? <Loader2 size={15} className="animate-spin" /> : <CheckCircle2 size={15} />}
                                    {isSavingFormalizeOc ? 'Guardando...' : 'Confirmar y Formalizar OC'}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* MODAL GESTIÓN DE REPOSICIÓN EN GARANTÍA ($0 COP) - SDD Escenario 263 */}
                {isReplacementModalOpen && selectedOrder && (
                    <div style={{
                        position: 'fixed',
                        top: 0,
                        left: 0,
                        right: 0,
                        bottom: 0,
                        backgroundColor: 'rgba(15, 23, 42, 0.65)',
                        backdropFilter: 'blur(4px)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        zIndex: 9999,
                        padding: '1.5rem'
                    }} onClick={() => !isSavingReplacement && setIsReplacementModalOpen(false)}>
                        <div style={{
                            backgroundColor: 'white',
                            borderRadius: '16px',
                            width: '100%',
                            maxWidth: '750px',
                            maxHeight: '90vh',
                            display: 'flex',
                            flexDirection: 'column',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                            overflow: 'hidden'
                        }} onClick={e => e.stopPropagation()}>
                            {/* Modal Header */}
                            <div style={{
                                padding: '1.25rem 1.5rem',
                                borderBottom: '1px solid #E2E8F0',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                background: 'linear-gradient(to right, #EEF2FF, #FFFFFF)'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                    <div style={{
                                        width: '36px',
                                        height: '36px',
                                        borderRadius: '10px',
                                        backgroundColor: '#E0E7FF',
                                        color: '#4338CA',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center'
                                    }}>
                                        <RotateCcw size={20} strokeWidth={2.5} />
                                    </div>
                                    <div>
                                        <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: '900', color: '#1E1B4B' }}>
                                            Marcar Pedido como Reposición en Garantía
                                        </h3>
                                        <p style={{ margin: '2px 0 0 0', fontSize: '0.78rem', color: '#64748B', fontWeight: '500' }}>
                                            Cliente: <strong style={{ color: '#0F172A' }}>{selectedOrder.customer_name}</strong> • Pedido Actual: <strong>#{getFriendlyOrderId(selectedOrder)}</strong>
                                        </p>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => !isSavingReplacement && setIsReplacementModalOpen(false)}
                                    disabled={isSavingReplacement}
                                    style={{
                                        background: '#F1F5F9',
                                        border: 'none',
                                        width: '32px',
                                        height: '32px',
                                        borderRadius: '8px',
                                        cursor: isSavingReplacement ? 'not-allowed' : 'pointer',
                                        color: '#64748B',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center'
                                    }}
                                >
                                    <X size={16} strokeWidth={2.2} />
                                </button>
                            </div>

                            {/* Modal Body */}
                            <div style={{ padding: '1.5rem', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                                <div style={{
                                    padding: '12px 14px',
                                    borderRadius: '10px',
                                    backgroundColor: '#FEF3C7',
                                    border: '1.5px solid #FCD34D',
                                    color: '#92400E',
                                    fontSize: '0.8rem',
                                    lineHeight: '1.4',
                                    display: 'flex',
                                    alignItems: 'flex-start',
                                    gap: '10px'
                                }}>
                                    <AlertTriangle size={18} strokeWidth={2.5} style={{ flexShrink: 0, marginTop: '2px', color: '#B45309' }} />
                                    <div>
                                        <strong>Doctrina de Garantía $0 COP (§7.5.8):</strong>
                                        Al confirmar, todos los ítems de este pedido pasarán a <strong>costo $0 COP</strong>. El pedido se despachará bajo Remisión Oficial de Garantía estampada con la leyenda <em>"NO COBRAR AL CLIENTE"</em>.
                                    </div>
                                </div>

                                {/* Paso 1: Seleccionar pedido previo */}
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: '800', color: '#334155', marginBottom: '8px' }}>
                                        1. Vincular Pedido Original Afectado (Últimos pedidos del cliente):
                                    </label>

                                    {loadingPastOrders ? (
                                        <div style={{ padding: '1.25rem 1.5rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '8px' }}>
                                            <Loader2 size={18} className="animate-spin" /> Consultando historial del cliente...
                                        </div>
                                    ) : pastOrdersList.length === 0 ? (
                                        <div style={{ padding: '1.25rem', backgroundColor: '#F8FAFC', borderRadius: '10px', border: '1px dashed #CBD5E1', textAlign: 'center', color: '#64748B', fontSize: '0.82rem' }}>
                                            No se encontraron pedidos previos registrados para este cliente. Utilice la opción de excepción más abajo.
                                        </div>
                                    ) : (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                            {pastOrdersList.map(po => {
                                                const isSelected = selectedParentOrder?.id === po.id;
                                                const poSeq = po.sequence_id || po.consecutive_id || getFriendlyOrderId(po);
                                                const poDate = po.delivery_date || po.created_at?.split('T')[0];
                                                const poItems = po.order_items || [];
                                                
                                                const currentProductIds = new Set((orderItems || []).map(i => i.product_id || i.products?.id));
                                                const matchingItems = poItems.filter(i => currentProductIds.has(i.product_id || i.products?.id));

                                                return (
                                                    <div 
                                                        key={po.id}
                                                        onClick={() => {
                                                            if (noPriorOrderException) setNoPriorOrderException(false);
                                                            setSelectedParentOrder(isSelected ? null : po);
                                                        }}
                                                        style={{
                                                            padding: '10px 14px',
                                                            borderRadius: '10px',
                                                            border: isSelected ? '2px solid #4F46E5' : '1px solid #E2E8F0',
                                                            backgroundColor: isSelected ? '#EEF2FF' : 'white',
                                                            cursor: 'pointer',
                                                            transition: 'all 0.15s'
                                                        }}
                                                    >
                                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                                <input 
                                                                    type="radio" 
                                                                    checked={isSelected} 
                                                                    onChange={() => {}} 
                                                                    style={{ accentColor: '#4F46E5', cursor: 'pointer' }}
                                                                />
                                                                <span style={{ fontWeight: '800', color: '#1E293B', fontSize: '0.88rem' }}>
                                                                    Pedido #{poSeq}
                                                                </span>
                                                                <span style={{ fontSize: '0.74rem', color: '#64748B' }}>
                                                                    • {poDate}
                                                                </span>
                                                                <span style={{ fontSize: '0.72rem', backgroundColor: '#F1F5F9', color: '#475569', padding: '1px 6px', borderRadius: '4px', fontWeight: '700' }}>
                                                                    {po.status}
                                                                </span>
                                                            </div>
                                                            <div style={{ fontWeight: '800', color: '#0F172A', fontSize: '0.85rem' }}>
                                                                ${Number(po.total || 0).toLocaleString('es-CO')}
                                                            </div>
                                                        </div>

                                                        {/* Productos del pedido previo */}
                                                        <div style={{ marginLeft: '22px', fontSize: '0.75rem', color: '#475569', display: 'flex', flexWrap: 'wrap', gap: '6px', marginTop: '6px' }}>
                                                            {poItems.map(pi => {
                                                                const isMatch = currentProductIds.has(pi.product_id || pi.products?.id);
                                                                const pName = pi.nickname || pi.products?.name || 'Ítem';
                                                                return (
                                                                    <span 
                                                                        key={pi.id} 
                                                                        style={{
                                                                            padding: '2px 6px',
                                                                            borderRadius: '4px',
                                                                            backgroundColor: isMatch ? '#DCFCE7' : '#F8FAFC',
                                                                            color: isMatch ? '#166534' : '#64748B',
                                                                            border: isMatch ? '1px solid #86EFAC' : '1px solid #E2E8F0',
                                                                            fontWeight: isMatch ? '800' : '500',
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                            gap: '3px'
                                                                        }}
                                                                        title={isMatch ? '¡Coincide con un ítem a reponer!' : ''}
                                                                    >
                                                                        {isMatch && <CheckCircle2 size={10} />}
                                                                        {pName} ({pi.quantity} {pi.unit || pi.products?.unit_of_measure})
                                                                    </span>
                                                                );
                                                            })}
                                                        </div>
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>

                                {/* Paso 2: Excepción sin pedido previo */}
                                <div style={{
                                    padding: '12px 14px',
                                    borderRadius: '10px',
                                    backgroundColor: '#F8FAFC',
                                    border: '1px solid #E2E8F0',
                                    display: 'flex',
                                    flexDirection: 'column',
                                    gap: '8px'
                                }}>
                                    <label style={{ display: 'flex', alignItems: 'center', gap: '8px', cursor: 'pointer', fontSize: '0.82rem', fontWeight: '800', color: '#334155' }}>
                                        <input 
                                            type="checkbox"
                                            checked={noPriorOrderException}
                                            onChange={(e) => {
                                                setNoPriorOrderException(e.target.checked);
                                                if (e.target.checked) setSelectedParentOrder(null);
                                            }}
                                            style={{ accentColor: '#D97706', width: '16px', height: '16px', cursor: 'pointer' }}
                                        />
                                        <span>Excepción: No existe pedido previo en sistema (Venta telefónica histórica o acuerdo directo)</span>
                                    </label>

                                    {noPriorOrderException && (
                                        <div>
                                            <textarea
                                                value={replacementReason}
                                                onChange={(e) => setReplacementReason(e.target.value)}
                                                placeholder="Indique la justificación obligatoria (ej: Reclamo telefónico por calidad del lote de ayer sin registro en sistema)..."
                                                rows={2}
                                                style={{
                                                    width: '100%',
                                                    padding: '8px 10px',
                                                    borderRadius: '8px',
                                                    border: '1.5px solid #F59E0B',
                                                    fontSize: '0.82rem',
                                                    outline: 'none',
                                                    boxSizing: 'border-box',
                                                    color: '#0F172A',
                                                    backgroundColor: 'white'
                                                }}
                                            />
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Modal Footer */}
                            <div style={{
                                padding: '1rem 1.5rem',
                                borderTop: '1px solid #E2E8F0',
                                backgroundColor: '#F8FAFC',
                                display: 'flex',
                                justifyContent: 'flex-end',
                                gap: '10px'
                            }}>
                                <button
                                    type="button"
                                    onClick={() => setIsReplacementModalOpen(false)}
                                    disabled={isSavingReplacement}
                                    style={{
                                        padding: '8px 16px',
                                        borderRadius: '8px',
                                        border: '1px solid #CBD5E1',
                                        backgroundColor: 'white',
                                        fontWeight: '700',
                                        color: '#64748B',
                                        cursor: 'pointer',
                                        fontSize: '0.82rem'
                                    }}
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="button"
                                    onClick={handleConfirmReplacement}
                                    disabled={isSavingReplacement || (!selectedParentOrder && (!noPriorOrderException || replacementReason.trim().length < 5))}
                                    style={{
                                        padding: '8px 20px',
                                        borderRadius: '8px',
                                        border: 'none',
                                        backgroundColor: (selectedParentOrder || (noPriorOrderException && replacementReason.trim().length >= 5)) ? '#4F46E5' : '#94A3B8',
                                        color: 'white',
                                        fontWeight: '800',
                                        cursor: (selectedParentOrder || (noPriorOrderException && replacementReason.trim().length >= 5)) && !isSavingReplacement ? 'pointer' : 'not-allowed',
                                        fontSize: '0.82rem',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        boxShadow: (selectedParentOrder || (noPriorOrderException && replacementReason.trim().length >= 5)) ? '0 2px 6px rgba(79, 70, 229, 0.3)' : 'none'
                                    }}
                                >
                                    {isSavingReplacement ? <Loader2 size={15} className="animate-spin" /> : <RotateCcw size={15} />}
                                    {isSavingReplacement ? 'Formalizando...' : 'Confirmar Reposición ($0 COP)'}
                                </button>
                            </div>
                        </div>
                    </div>
                )}

                {/* Modal de Cancelación Tipificada con Doble Confirmación (Escenario 672) */}
                {showCancelOrderModal && selectedOrder && (() => {
                    const friendlyCancelId = getFriendlyOrderId(selectedOrder);
                    const hasSplitSibling =
                        (splitChildrenByParentId.get(String(selectedOrder.id)) || []).length > 0 ||
                        Boolean(splitParentByOrderId.get(String(selectedOrder.id)));
                    const cancelInputState = validateOrderCancellationInput({
                        reasonCode: cancelReasonCode,
                        note: cancelNote,
                        confirmed: cancelConfirmedCheck,
                    });

                    return (
                        <div
                            onClick={() => { if (!isCancellingOrder) setShowCancelOrderModal(false); }}
                            style={{
                                position: 'fixed',
                                inset: 0,
                                backgroundColor: 'rgba(15, 23, 42, 0.72)',
                                backdropFilter: 'blur(4px)',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                padding: '16px',
                                zIndex: 10050,
                            }}
                        >
                            <div
                                role="dialog"
                                aria-modal="true"
                                aria-labelledby="cancel-order-modal-title"
                                onClick={(e) => e.stopPropagation()}
                                style={{
                                    width: '100%',
                                    maxWidth: '520px',
                                    backgroundColor: '#FFFFFF',
                                    borderRadius: '18px',
                                    border: '2px solid #FCA5A5',
                                    boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.45)',
                                    overflow: 'hidden',
                                }}
                            >
                                <div style={{ background: 'linear-gradient(135deg, #FEF2F2 0%, #FEE2E2 100%)', padding: '16px 20px', borderBottom: '1px solid #FECACA', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '12px' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                        <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#DC2626', color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                            <XCircle size={20} />
                                        </div>
                                        <div>
                                            <div style={{ fontSize: '0.68rem', fontWeight: '800', color: '#991B1B', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                                                Cancelación Lógica Tipificada
                                            </div>
                                            <h3 id="cancel-order-modal-title" style={{ margin: 0, fontSize: '1.05rem', fontWeight: '900', color: '#0F172A' }}>
                                                Cancelar Pedido #{friendlyCancelId}
                                            </h3>
                                        </div>
                                    </div>
                                    <button
                                        type="button"
                                        disabled={isCancellingOrder}
                                        onClick={() => setShowCancelOrderModal(false)}
                                        style={{ background: '#FFFFFF', border: '1px solid #FECACA', width: '30px', height: '30px', borderRadius: '8px', cursor: 'pointer', color: '#991B1B', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
                                    >
                                        <X size={16} />
                                    </button>
                                </div>

                                <div style={{ padding: '18px 20px', display: 'flex', flexDirection: 'column', gap: '14px' }}>
                                    <div style={{ backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '12px', padding: '10px 14px', fontSize: '0.8rem', display: 'flex', flexDirection: 'column', gap: '4px' }}>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                            <span style={{ fontWeight: '900', color: '#0F172A' }}>{selectedOrder.customer_name}</span>
                                            <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '0.66rem', fontWeight: '900', backgroundColor: '#FEF3C7', color: '#92400E' }}>
                                                POR PROCESAR
                                            </span>
                                        </div>
                                        <div style={{ display: 'flex', justifyContent: 'space-between', color: '#475569', fontSize: '0.76rem', fontWeight: '600' }}>
                                            <span>Entrega: {selectedOrder.delivery_date}</span>
                                            <span style={{ fontWeight: '900', color: '#059669' }}>{formatMoney(selectedOrder.total)}</span>
                                        </div>
                                    </div>

                                    {hasSplitSibling && (
                                        <div style={{ backgroundColor: '#FFFBEB', border: '1px solid #FCD34D', borderRadius: '10px', padding: '10px 12px', fontSize: '0.76rem', fontWeight: '700', color: '#92400E', display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                                            <AlertTriangle size={16} color="#D97706" style={{ flexShrink: 0, marginTop: '1px' }} />
                                            <span>
                                                Este pedido tiene un pedido hermano vinculado (Split Acuerdo / Remisión $0). El pedido hermano permanecerá activo salvo que lo canceles aparte.
                                            </span>
                                        </div>
                                    )}

                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', marginBottom: '5px' }}>
                                            Tipificación de Cancelación <span style={{ color: '#DC2626' }}>*</span>
                                        </label>
                                        <select
                                            value={cancelReasonCode}
                                            onChange={(e) => {
                                                setCancelReasonCode(e.target.value);
                                                setCancelOrderError(null);
                                            }}
                                            disabled={isCancellingOrder}
                                            style={{
                                                width: '100%',
                                                padding: '9px 12px',
                                                borderRadius: '10px',
                                                border: cancelReasonCode ? '1.5px solid #0D7A57' : '1.5px solid #CBD5E1',
                                                fontSize: '0.84rem',
                                                fontWeight: '700',
                                                color: '#0F172A',
                                                backgroundColor: '#FFFFFF',
                                                outline: 'none',
                                                cursor: 'pointer',
                                            }}
                                        >
                                            <option value="">-- Selecciona la causal de cancelación --</option>
                                            {ORDER_CANCELLATION_REASONS.map((r) => (
                                                <option key={r.code} value={r.code}>
                                                    {r.label}
                                                </option>
                                            ))}
                                        </select>
                                    </div>

                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: '#334155', marginBottom: '5px' }}>
                                            Observación {cancelReasonCode === 'otro' ? <span style={{ color: '#DC2626' }}>* (mín. 8 caracteres)</span> : '(Opcional)'}
                                        </label>
                                        <textarea
                                            rows={3}
                                            value={cancelNote}
                                            onChange={(e) => {
                                                setCancelNote(e.target.value);
                                                setCancelOrderError(null);
                                            }}
                                            disabled={isCancellingOrder}
                                            placeholder={cancelReasonCode === 'otro' ? 'Describe el motivo exacto de la cancelación...' : 'Ej: Cliente confirmó cancelación por WhatsApp a las 7:15 AM...'}
                                            maxLength={500}
                                            style={{
                                                width: '100%',
                                                padding: '9px 12px',
                                                borderRadius: '10px',
                                                border: '1px solid #CBD5E1',
                                                fontSize: '0.82rem',
                                                fontFamily: 'inherit',
                                                resize: 'vertical',
                                                outline: 'none',
                                            }}
                                        />
                                    </div>

                                    <label style={{
                                        display: 'flex',
                                        alignItems: 'flex-start',
                                        gap: '10px',
                                        cursor: isCancellingOrder ? 'not-allowed' : 'pointer',
                                        padding: '10px 12px',
                                        backgroundColor: cancelConfirmedCheck ? '#FEF2F2' : '#FFFBEB',
                                        borderRadius: '10px',
                                        border: cancelConfirmedCheck ? '1.5px solid #FCA5A5' : '1.5px solid #FCD34D',
                                    }}>
                                        <input
                                            type="checkbox"
                                            checked={cancelConfirmedCheck}
                                            disabled={isCancellingOrder}
                                            onChange={(e) => {
                                                setCancelConfirmedCheck(e.target.checked);
                                                setCancelOrderError(null);
                                            }}
                                            style={{ width: '18px', height: '18px', marginTop: '1px', cursor: 'pointer', flexShrink: 0, accentColor: '#DC2626' }}
                                        />
                                        <span style={{ fontSize: '0.76rem', color: '#1E293B', fontWeight: '700', lineHeight: 1.35 }}>
                                            Confirmo cancelar definitivamente el pedido <strong>#{friendlyCancelId}</strong> de <strong>{selectedOrder.customer_name}</strong>. Esta acción cierra el pedido (sin edición posterior) y queda registrada en auditoría. <span style={{ color: '#DC2626' }}>*</span>
                                        </span>
                                    </label>

                                    {cancelOrderError && (
                                        <div style={{ backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', color: '#991B1B', padding: '8px 12px', borderRadius: '8px', fontSize: '0.78rem', fontWeight: '700' }}>
                                            {cancelOrderError}
                                        </div>
                                    )}
                                </div>

                                <div style={{ padding: '12px 20px', borderTop: '1px solid #E2E8F0', backgroundColor: '#F8FAFC', display: 'flex', justifyContent: 'flex-end', gap: '10px' }}>
                                    <button
                                        type="button"
                                        disabled={isCancellingOrder}
                                        onClick={() => setShowCancelOrderModal(false)}
                                        style={{ padding: '8px 16px', borderRadius: '10px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#475569', fontWeight: '700', fontSize: '0.82rem', cursor: 'pointer' }}
                                    >
                                        Volver
                                    </button>
                                    <button
                                        type="button"
                                        disabled={!cancelInputState.ok || isCancellingOrder}
                                        onClick={handleConfirmCancelOrder}
                                        style={{
                                            padding: '8px 18px',
                                            borderRadius: '10px',
                                            border: 'none',
                                            backgroundColor: cancelInputState.ok ? '#DC2626' : '#CBD5E1',
                                            color: '#FFFFFF',
                                            fontWeight: '800',
                                            fontSize: '0.82rem',
                                            cursor: cancelInputState.ok && !isCancellingOrder ? 'pointer' : 'not-allowed',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '6px',
                                        }}
                                    >
                                        {isCancellingOrder ? <Loader2 size={15} className="animate-spin" /> : <XCircle size={15} />}
                                        <span>{isCancellingOrder ? 'Cancelando...' : 'Confirmar Cancelación'}</span>
                                    </button>
                                </div>
                            </div>
                        </div>
                    );
                })()}
                    </>
                ) : activeTab === 'emails' ? (
                    <div style={{ marginTop: '0.35rem' }}>
                        <EmailDraftsModule onDraftsChange={(count) => setPendingEmailCount(count)} topOffset={85 + dockHeight} />
                    </div>
                ) : (
                    <div style={{ marginTop: '0.35rem' }}>
                        <EmailOutboxModule onOutboxChange={(count) => setSentEmailCount(count)} topOffset={85 + dockHeight} />
                    </div>
                )}
            </div>
            <OrdersAiCopilot
                targetDate={selectedDate && /^\d{4}-\d{2}-\d{2}$/.test(selectedDate) ? selectedDate : getTomorrowDateStr()}
            />
        </div>
    );
}

function KPICard({ title, value, icon, color, subtitle, onClick, active = false }: { title: string, value: React.ReactNode, icon: any, color: string, subtitle: string, onClick?: () => void, active?: boolean }) {
    return (
        <div
            role={onClick ? 'button' : undefined}
            tabIndex={onClick ? 0 : undefined}
            onClick={onClick}
            onKeyDown={onClick ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onClick(); } } : undefined}
            style={{
                backgroundColor: active ? `${color}0D` : THEME.colors.surface,
                padding: '0.75rem 0.95rem',
                borderRadius: THEME.radius.lg,
                boxShadow: THEME.shadow.sm,
                display: 'flex',
                alignItems: 'center',
                gap: '0.8rem',
                border: active ? `1.5px solid ${color}` : `1px solid ${THEME.colors.border}`,
                transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)',
                cursor: onClick ? 'pointer' : 'default'
            }}
            onMouseEnter={(e) => {
                if (!onClick) return;
                e.currentTarget.style.transform = 'translateY(-1px)';
                e.currentTarget.style.boxShadow = THEME.shadow.lg;
            }}
            onMouseLeave={(e) => {
                if (!onClick) return;
                e.currentTarget.style.transform = 'translateY(0)';
                e.currentTarget.style.boxShadow = THEME.shadow.sm;
            }}
        >
            <div style={{ backgroundColor: `${color}15`, width: '38px', height: '38px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: color, flexShrink: 0 }}>
                {icon}
            </div>
            <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: '0.62rem', color: THEME.colors.textSecondary, fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.05em' }}>{title}</div>
                <div style={{ fontSize: '1.18rem', fontWeight: '800', color: THEME.colors.textMain, margin: '1px 0', lineHeight: 1.1 }}>{value}</div>
                <div style={{ fontSize: '0.64rem', color: active ? color : '#64748B', fontWeight: '700', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{subtitle}</div>
            </div>
        </div>
    );
}

function OrderCard({ order, isSelected, onToggleSelect, onClick, duplicateInfo, onPrintRemission, splitChildren, splitParent, onCheckSplitSibling }: any) {
    const isB2B = order.type?.startsWith('b2b') || order.profiles?.role === 'b2b_client';
    const friendlyId = getFriendlyOrderId(order);
    const isSameDay = Boolean(order.is_same_day || order.logistics_data?.is_same_day || order.admin_notes?.includes('SAME-DAY'));
    const isSameDayActive = isSameDay && !['delivered', 'cancelled'].includes(order.status);

    return (
        <div 
            onClick={onClick}
            style={{
                borderRadius: '16px',
                border: duplicateInfo ? '2px solid #F87171' : isSameDayActive ? '2px solid #F59E0B' : '1px solid #E5E7EB',
                borderLeft: duplicateInfo ? '8px solid #DC2626' : isSameDayActive ? '8px solid #D97706' : !order.isComplete ? '4px solid #F43F5E' : '1px solid #E5E7EB',
                boxShadow: duplicateInfo ? '0 6px 20px rgba(220, 38, 38, 0.16)' : isSameDayActive ? '0 6px 20px rgba(245, 158, 11, 0.25)' : isSelected ? '0 0 0 2px #6366F1' : '0 2px 8px rgba(0,0,0,0.04)',
                cursor: 'pointer',
                position: 'relative',
                transition: 'all 0.2s',
                opacity: order.isComplete ? 1 : 0.8,
                backgroundColor: duplicateInfo ? '#FEF2F2' : isSameDayActive ? '#FFFBEB' : !order.isComplete ? '#FFF1F2' : 'white',
                overflow: 'hidden',
                display: 'flex',
                flexDirection: 'column'
            }}
            onMouseEnter={(e) => e.currentTarget.style.transform = 'translateY(-2px)'}
            onMouseLeave={(e) => e.currentTarget.style.transform = 'translateY(0)'}
        >
            {/* Banner de Prioridad Máxima: Pedido Express Extemporáneo Same-Day */}
            {isSameDayActive && !duplicateInfo && (
                <div style={{
                    backgroundColor: '#D97706',
                    color: '#FFFFFF',
                    padding: '8px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '0.74rem',
                    fontWeight: '900',
                    letterSpacing: '0.02em',
                    boxShadow: '0 2px 6px rgba(217, 119, 6, 0.25)'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Zap size={15} strokeWidth={2.8} />
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Zap size={14} /> PEDIDO EXPRESS EXTEMPORÁNEO (SAME-DAY)</span>
                    </div>
                    <span style={{
                        backgroundColor: '#FFFFFF',
                        color: '#92400E',
                        padding: '2px 8px',
                        borderRadius: '6px',
                        fontSize: '0.68rem',
                        fontWeight: '900'
                    }}>
                        DESPACHO PRIORITARIO
                    </span>
                </div>
            )}

            {/* Si es duplicado, banner superior de alto impacto rojo */}
            {duplicateInfo && (
                <div style={{
                    backgroundColor: '#DC2626',
                    color: '#FFFFFF',
                    padding: '8px 14px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    fontSize: '0.74rem',
                    fontWeight: '900',
                    letterSpacing: '0.02em',
                    boxShadow: '0 2px 6px rgba(220, 38, 38, 0.25)'
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <AlertTriangle size={15} strokeWidth={2.8} />
                        <span>NOVEDAD: PEDIDO DUPLICADO</span>
                    </div>
                    <span style={{
                        backgroundColor: '#FFFFFF',
                        color: '#991B1B',
                        padding: '2px 8px',
                        borderRadius: '6px',
                        fontSize: '0.7rem',
                        fontWeight: '900'
                    }}>
                        Coincide con #{duplicateInfo.otherFriendlyIds.join(', #')}
                    </span>
                </div>
            )}

            <div style={{ padding: '1.2rem', flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '0.9rem' }}>
                        <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <div style={{ fontWeight: '900', fontSize: '0.95rem', color: duplicateInfo ? '#991B1B' : '#111827' }}>{friendlyId}</div>
                                {order.created_at && (
                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                                        <span style={{ fontSize: '0.68rem', color: '#475569', fontWeight: '700', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', padding: '1px 6px', borderRadius: '5px', letterSpacing: '0.01em', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                            <Clock size={10} style={{ color: '#0D7A57' }} />
                                            {formatCreatedAt(order.created_at)}
                                        </span>
                                        {(() => {
                                            const audit = getOrderLastAudit(order);
                                            if (!audit) return null;
                                            return (
                                                <span 
                                                    title={audit.full}
                                                    style={{ fontSize: '0.62rem', color: audit.type === 'reassign' ? '#92400E' : '#1D4ED8', fontWeight: '800', backgroundColor: audit.type === 'reassign' ? '#FEF3C7' : '#EFF6FF', border: `1px solid ${audit.type === 'reassign' ? '#FCD34D' : '#BFDBFE'}`, padding: '1px 5px', borderRadius: '5px', whiteSpace: 'nowrap' }}
                                                >
                                                    <Edit3 size={13} style={{ display: 'inline', marginRight: '4px' }} /> {audit.label}
                                                </span>
                                            );
                                        })()}
                                    </div>
                                )}
                            </div>
                            <div style={{ fontSize: '0.7rem', fontWeight: '900', color: isB2B ? '#6366F1' : '#EC4899', marginTop: '3px', display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                                <span>{isB2B ? 'CORPORATIVO' : 'CONSUMIDOR'}</span>
                                {getChannelBadge(order.origin_source)}
                                {(() => {
                                    const rep = getOrderReplacementInfo(order);
                                    if (!rep.isReplacement && !rep.childReplacementSequenceId) return null;
                                    if (rep.isReplacement) {
                                        return (
                                            <span 
                                                title={rep.parentSequenceId ? `Pedido Hijo de Reposición vinculado al Pedido Padre #${rep.parentSequenceId}` : 'Reposición de Garantía por Calidad ($0 COP)'}
                                                style={{
                                                    backgroundColor: '#EEF2FF',
                                                    color: '#4338CA',
                                                    border: '1.2px solid #818CF8',
                                                    borderRadius: '5px',
                                                    padding: '1px 6px',
                                                    fontSize: '0.66rem',
                                                    fontWeight: '900',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '3px',
                                                    boxShadow: '0 1px 2px rgba(67, 56, 202, 0.12)'
                                                }}
                                            >
                                                <RotateCcw size={10} strokeWidth={2.8} />
                                                <span>PEDIDO HIJO {rep.parentSequenceId ? `DE #${rep.parentSequenceId}` : '($0)'}</span>
                                            </span>
                                        );
                                    }
                                    return (
                                        <span 
                                            title={`Pedido Padre con Reposición Física D+1 en Pedido Hijo #${rep.childReplacementSequenceId}`}
                                            style={{
                                                backgroundColor: '#ECFDF5',
                                                color: '#047857',
                                                border: '1.2px solid #6EE7B7',
                                                borderRadius: '5px',
                                                padding: '1px 6px',
                                                fontSize: '0.66rem',
                                                fontWeight: '900',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '3px',
                                                boxShadow: '0 1px 2px rgba(4, 120, 87, 0.12)'
                                            }}
                                        >
                                            <RotateCcw size={10} strokeWidth={2.8} />
                                            <span>TIENE HIJO #{rep.childReplacementSequenceId}</span>
                                        </span>
                                    );
                                })()}
                                {(() => {
                                    const sChildren = Array.isArray(splitChildren) ? splitChildren : [];
                                    if (sChildren.length === 0 && !splitParent) return null;
                                    if (splitParent) {
                                        const pLabel = splitParent.sequence_id ? `#${splitParent.sequence_id}` : `#${String(splitParent.id).slice(0, 8)}`;
                                        return (
                                            <span
                                                title={`Remisión $0 fuera de acuerdo vinculada al Pedido Padre ${pLabel}`}
                                                style={{
                                                    backgroundColor: '#FFFBEB',
                                                    color: '#B45309',
                                                    border: '1.2px solid #FCD34D',
                                                    borderRadius: '5px',
                                                    padding: '1px 6px',
                                                    fontSize: '0.66rem',
                                                    fontWeight: '900',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '3px',
                                                }}
                                            >
                                                <Link2 size={10} strokeWidth={2.5} />
                                                <span>HIJO $0 DE {pLabel}</span>
                                            </span>
                                        );
                                    }
                                    const cLabels = sChildren.map((c: any) => (c.sequence_id ? `#${c.sequence_id}` : `#${String(c.id).slice(0, 8)}`)).join(', ');
                                    return (
                                        <span
                                            title={`Incluye Remisión $0 hermana fuera de acuerdo (${cLabels})`}
                                            style={{
                                                backgroundColor: '#FEF3C7',
                                                color: '#92400E',
                                                border: '1.2px solid #F59E0B',
                                                borderRadius: '5px',
                                                padding: '1px 6px',
                                                fontSize: '0.66rem',
                                                fontWeight: '900',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '3px',
                                            }}
                                        >
                                            <Link2 size={10} strokeWidth={2.5} />
                                            <span>INCLUYE REM. $0 ({cLabels})</span>
                                        </span>
                                    );
                                })()}
                                {order.logistics_data?.requires_remission_reprint === true && order.status !== 'cancelled' && (
                                    <a
                                        href={`/admin/orders/contingency-print?mode=remissions&orderIds=${order.id}&useLiveNet=1`}
                                        target="_blank"
                                        rel="noreferrer"
                                        onClick={(e) => e.stopPropagation()}
                                        title="Este pedido fue editado después de imprimir la remisión. Haz clic para reimprimir la versión actualizada."
                                        style={{
                                            backgroundColor: '#FEF2F2',
                                            color: '#B91C1C',
                                            border: '1.4px solid #EF4444',
                                            borderRadius: '5px',
                                            padding: '1px 6px',
                                            fontSize: '0.66rem',
                                            fontWeight: '900',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '3px',
                                            textDecoration: 'none',
                                        }}
                                    >
                                        <AlertTriangle size={10} strokeWidth={2.5} />
                                        <span>REIMPRIMIR REMISIÓN</span>
                                    </a>
                                )}
                                {(() => {
                                    const proc = getOrderProcurementReferences(order);
                                    if (proc.status === 'none') return null;
                                    return (
                                        <span 
                                            title={proc.status === 'oc_formalizada' ? (proc.solpedNumber ? `OC: ${proc.purchaseOrderNumber} (SOLPED: ${proc.solpedNumber})` : `OC: ${proc.purchaseOrderNumber}`) : `SOLPED: ${proc.solpedNumber} (Pendiente OC)`}
                                            style={{
                                                backgroundColor: proc.status === 'oc_formalizada' ? '#ECFDF5' : '#FEF3C7',
                                                color: proc.status === 'oc_formalizada' ? '#065F46' : '#92400E',
                                                border: proc.status === 'oc_formalizada' ? '1.2px solid #34D399' : '1.2px solid #F59E0B',
                                                borderRadius: '5px',
                                                padding: '1px 6px',
                                                fontSize: '0.66rem',
                                                fontWeight: '900',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '3px',
                                                boxShadow: proc.status === 'oc_formalizada' ? '0 1px 2px rgba(6, 95, 70, 0.12)' : '0 1px 2px rgba(217, 119, 6, 0.12)'
                                            }}
                                        >
                                            <FileText size={10} strokeWidth={2.8} />
                                            <span>{proc.status === 'oc_formalizada' ? `OC: ${proc.purchaseOrderNumber}` : `SOLPED: ${proc.solpedNumber}`}</span>
                                        </span>
                                    );
                                })()}
                                {Array.isArray(order.warehouse_spaces) && order.warehouse_spaces.length > 0 && (
                                    <span
                                        style={{
                                            backgroundColor: '#E0F2FE',
                                            color: '#0369A1',
                                            border: '1.2px solid #BAE6FD',
                                            borderRadius: '5px',
                                            padding: '1px 6px',
                                            fontSize: '0.66rem',
                                            fontWeight: '900',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '3px'
                                        }}
                                        title={`Espacio físico de alistamiento: ${formatSpaceLabel(order.warehouse_spaces)}`}
                                    >
                                        <Layers size={10} strokeWidth={2.4} />
                                        <span>Espacio {formatSpaceLabel(order.warehouse_spaces)}</span>
                                    </span>
                                )}
                                {duplicateInfo && (
                                    <span style={{
                                        backgroundColor: '#DC2626',
                                        color: '#FFFFFF',
                                        border: '1px solid #B91C1C',
                                        borderRadius: '5px',
                                        padding: '2px 8px',
                                        fontSize: '0.67rem',
                                        fontWeight: '900',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        boxShadow: '0 1px 3px rgba(220, 38, 38, 0.3)'
                                    }} title={duplicateInfo.alertMessage}>
                                        <AlertTriangle size={10} strokeWidth={2.8} style={{ color: '#FFFFFF' }} />
                                        <span>DUPLICADO #{duplicateInfo.otherFriendlyIds.join(', #')}</span>
                                    </span>
                                )}
                            </div>
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: '3px' }}>
                            <div style={{
                                padding: '4px 10px', borderRadius: '20px', fontSize: '0.65rem', fontWeight: '900',
                                backgroundColor: order.status === 'cancelled' ? '#FEF2F2' : order.status === 'pending_approval' ? '#FEF3C7' : '#DCFCE7',
                                color: order.status === 'cancelled' ? '#991B1B' : order.status === 'pending_approval' ? '#92400E' : '#15803D',
                                border: order.status === 'cancelled' ? '1px solid #FCA5A5' : 'none',
                                height: 'fit-content'
                            }}>
                                {getStatusLabel(order.status)}
                            </div>
                            {order.status === 'cancelled' && (() => {
                                const cInfo = extractOrderCancellationInfo(order.logistics_data);
                                if (!cInfo) return null;
                                return (
                                    <span style={{ fontSize: '0.60rem', fontWeight: '800', color: '#B91C1C' }} title={cInfo.reason_label}>
                                        {cInfo.short_label || cInfo.reason_label}
                                    </span>
                                );
                            })()}
                        </div>
                    </div>

                    <div style={{ marginBottom: '1rem' }}>
                        <div style={{ fontWeight: '800', fontSize: '0.95rem', color: '#111827' }}>{order.customer_name}</div>
                        <div style={{ fontSize: '0.8rem', color: '#6B7280', marginTop: '4px' }}>{order.shipping_address?.slice(0, 45)}...</div>
                        {duplicateInfo && (
                            <div style={{
                                marginTop: '6px',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                backgroundColor: '#FEE2E2',
                                border: '1.5px solid #F87171',
                                borderRadius: '6px',
                                padding: '3px 8px',
                                fontSize: '0.68rem',
                                fontWeight: '800',
                                color: '#991B1B'
                            }} title={duplicateInfo.alertMessage}>
                                <AlertTriangle size={11} strokeWidth={2.6} style={{ color: '#DC2626' }} />
                                <span>{duplicateInfo.groupKey.startsWith('oc_') ? 'MISMA OC Y FECHA' : 'MISMA SEDE Y FECHA DE ENTREGA'}</span>
                            </div>
                        )}
                    </div>
                </div>

                <div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #F3F4F6', paddingTop: '0.8rem' }}>
                        <div style={{ fontSize: '0.85rem', fontWeight: '900', color: '#10B981' }}>{formatMoney(order.total)}</div>
                        <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#94A3B8' }}>{formatNumber(order.total_weight_kg, 1)} kg</div>
                    </div>
                    {isSameDay && order.status !== 'cancelled' && (
                        <div style={{ marginTop: '0.6rem', borderTop: '1px dashed #FDE68A', paddingTop: '0.5rem', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px' }}>
                            <span style={{ fontSize: '0.65rem', fontWeight: '800', color: '#B45309', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                <Zap size={11} /> Desacoplado de ruta masiva
                            </span>
                            <a
                                href={`/admin/orders/contingency-print?mode=remissions&orderIds=${order.id}${order?.logistics_data?.requires_remission_reprint ? '&useLiveNet=1' : ''}`}
                                target="_blank"
                                rel="noreferrer"
                                onClick={(e) => {
                                    e.stopPropagation();
                                    if (
                                        onPrintRemission &&
                                        shouldPromptDeliveryDateRatificationOnPrint(order?.delivery_date, undefined, order)
                                    ) {
                                        e.preventDefault();
                                        onPrintRemission(order);
                                        return;
                                    }
                                    if (onCheckSplitSibling && !onCheckSplitSibling()) {
                                        e.preventDefault();
                                    }
                                }}
                                style={{
                                    backgroundColor: '#F59E0B',
                                    color: '#FFFFFF',
                                    padding: '4px 8px',
                                    borderRadius: '6px',
                                    fontSize: '0.68rem',
                                    fontWeight: '900',
                                    textDecoration: 'none',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    boxShadow: '0 2px 4px rgba(245, 158, 11, 0.2)'
                                }}
                                title="Imprimir exclusivamente la remisión oficial de este pedido express"
                            >
                                <Printer size={11} strokeWidth={2.5} /> Imprimir Remisión
                            </a>
                        </div>
                    )}
                </div>
            </div>

            {['pending_approval', 'pending', 'recibido'].includes(order.status) ? (
                <div 
                    onClick={(e) => { e.stopPropagation(); onToggleSelect(); }}
                    style={{
                        position: 'absolute', top: duplicateInfo ? '46px' : '12px', right: '12px',
                        width: '24px', height: '24px', borderRadius: '50%',
                        border: '2px solid #CBD5E1', display: 'flex', alignItems: 'center', justifyContent: 'center',
                        backgroundColor: isSelected ? THEME.colors.primary : 'white',
                        color: 'white', fontSize: '0.8rem', cursor: 'pointer',
                        boxShadow: isSelected ? '0 2px 5px rgba(13, 122, 87, 0.3)' : 'none',
                        zIndex: 10
                    }}
                >
                    {isSelected && <Check size={14} strokeWidth={3} color="#FFFFFF" />}
                </div>
            ) : (
                <div 
                    title={order.status === 'cancelled' ? 'Pedido cancelado (solo lectura)' : 'Pedido ya procesado en logística (Bloqueado)'}
                    style={{
                        position: 'absolute', top: duplicateInfo ? '46px' : '12px', right: '12px',
                        width: '24px', height: '24px', borderRadius: '50%',
                        backgroundColor: '#F1F5F9', border: '1px solid #CBD5E1', display: 'flex', alignItems: 'center', justifyContent: 'center',
                        color: '#94A3B8',
                        zIndex: 10
                    }}
                >
                    <Lock size={12} strokeWidth={2.2} />
                </div>
            )}
        </div>
    );
}

export default function OrderLoadingPage() {
    return (
        <Suspense fallback={
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', backgroundColor: '#F8FAFC' }}>
                <div style={{ color: '#0D7A57', fontWeight: '700', fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <div style={{ width: '18px', height: '18px', border: '3px solid #0D7A57', borderTopColor: 'transparent', borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />
                    Cargando módulo de pedidos...
                </div>
            </div>
        }>
            <OrderLoadingContent />
        </Suspense>
    );
}
