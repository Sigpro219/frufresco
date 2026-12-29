'use client';

import { useRef, useEffect, useState, useMemo, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/authContext';
import { supabase } from '@/lib/supabase';
import { isAbortError } from '@/lib/errorUtils';
import {
    calculateStandardMinDeliveryDate,
    isValidDeliveryDate,
    parseStoreVacationConfig,
    resolveEffectiveStoreStatus,
    StoreVacationConfig,
} from '@/lib/colombianHolidays';
import { parseB2BCutoffHour } from '@/lib/b2b/b2bSelfServiceEditGuard';
import type { B2BClientBillingMeta } from '@/lib/b2b/b2bAgreementUtils';
import type { B2BCrateBranchSummary, B2BCratePendingPickup } from '@/lib/b2b/b2bCratesUtils';
import {
    DEFAULT_B2B_CONSUMPTION_KPIS,
    type B2BConsumptionBranchSummary,
    type B2BConsumptionCategorySummary,
    type B2BConsumptionDocScope,
    type B2BConsumptionGranularity,
    type B2BConsumptionHistoryPoint,
    type B2BConsumptionKpis,
    type B2BConsumptionParetoItem,
    type B2BConsumptionTimeRange,
    type B2BCratesInfo,
} from '@/lib/b2b/b2bDashboardTypes';
import {
    DEFAULT_B2B_INVOICES_FACETS,
    DEFAULT_B2B_INVOICES_QUERY,
    DEFAULT_B2B_INVOICES_SUMMARY,
    type B2BInvoiceListRow,
    type B2BInvoicesFacetTelemetry,
    type B2BInvoicesQueryParams,
    type B2BInvoicesSummaryKpis,
} from '@/lib/b2b/b2bInvoiceStatus';

export type B2BTab = 'order' | 'invoices' | 'consumption' | 'agreements' | 'crates';

export function useB2BDashboardData() {
    const { user, profile, loading: authLoading } = useAuth();
    const router = useRouter();

    const isMounted = useRef(true);
    useEffect(() => {
        isMounted.current = true;
        return () => { isMounted.current = false; };
    }, []);

    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState<B2BTab>('order');
    const [deliveryDate, setDeliveryDate] = useState('');
    const [minDeliveryDate, setMinDeliveryDate] = useState('');
    const [storeStatus, setStoreStatus] = useState<'open' | 'vacation_preorder' | 'closed'>('open');
    const [vacationConfig, setVacationConfig] = useState<StoreVacationConfig | null>(null);
    const [allowSundays, setAllowSundays] = useState<boolean>(false);
    const [allowHolidays, setAllowHolidays] = useState<boolean>(false);
    const [cutoffEnabled, setCutoffEnabled] = useState<boolean>(true);
    const [cutoffHour, setCutoffHour] = useState<number>(17);

    const [simulatedClientId, setSimulatedClientId] = useState<string>('');
    const [simulatedProfiles, setSimulatedProfiles] = useState<any[]>([]);
    const [isStaffInspector, setIsStaffInspector] = useState<boolean>(false);
    const [b2bMemberships, setB2bMemberships] = useState<any[]>([]);
    const [b2bContextLoaded, setB2bContextLoaded] = useState<boolean>(false);
    const [selectedBranchId, setSelectedBranchId] = useState<string>('');

    const [agreementPricesMap, setAgreementPricesMap] = useState<Record<string, number>>({});
    const [isUnpricedNoAgreement, setIsUnpricedNoAgreement] = useState<boolean>(false);
    const [historicalOrders, setHistoricalOrders] = useState<any[]>([]);
    const [selectedHistoricalOrderId, setSelectedHistoricalOrderId] = useState<string>('');
    const [initialCartSeed, setInitialCartSeed] = useState<{
        order: any | null;
        pricesMap: Record<string, number>;
        fallbackProducts: any[];
    } | null>(null);

    const [invoices, setInvoices] = useState<B2BInvoiceListRow[]>([]);
    const [invoicesTotalCount, setInvoicesTotalCount] = useState(0);
    const [invoicesHasMore, setInvoicesHasMore] = useState(false);
    const [invoicesSummary, setInvoicesSummary] = useState<B2BInvoicesSummaryKpis>(DEFAULT_B2B_INVOICES_SUMMARY);
    const [invoicesFacets, setInvoicesFacets] = useState<B2BInvoicesFacetTelemetry>(DEFAULT_B2B_INVOICES_FACETS);
    const [invoicesIsMultiBranchScope, setInvoicesIsMultiBranchScope] = useState(false);
    const [invoicesQuery, setInvoicesQuery] = useState<B2BInvoicesQueryParams>(DEFAULT_B2B_INVOICES_QUERY);
    const [isLoadingInvoices, setIsLoadingInvoices] = useState(false);
    const [isLoadingInvoiceDetail, setIsLoadingInvoiceDetail] = useState(false);
    const [invoicesCacheVersion, setInvoicesCacheVersion] = useState(0);

    const lastRawScarcityRef = useRef<string | null>(null);
    const lastRawSettingsSnapshotRef = useRef<string | null>(null);
    const invoicesListCacheRef = useRef<Map<string, { ts: number; data: any }>>(new Map());
    const invoiceDetailCacheRef = useRef<Map<string, { ts: number; data: any }>>(new Map());
    const consumptionCacheRef = useRef<Map<string, { ts: number; data: any }>>(new Map());
    const agreementsCacheRef = useRef<Map<string, { ts: number; data: any }>>(new Map());
    const cratesCacheRef = useRef<Map<string, { ts: number; data: any }>>(new Map());

    const [consumptionData, setConsumptionData] = useState<B2BConsumptionParetoItem[]>([]);
    const [isLoadingConsumption, setIsLoadingConsumption] = useState(false);
    const [consumptionHistory, setConsumptionHistory] = useState<B2BConsumptionHistoryPoint[]>([]);
    const [consumptionGranularity, setConsumptionGranularity] = useState<B2BConsumptionGranularity>('week');
    const [consumptionDateRange, setConsumptionDateRange] = useState<{ from: string | null; to: string | null }>({
        from: null,
        to: null,
    });
    const [consumptionByCategory, setConsumptionByCategory] = useState<B2BConsumptionCategorySummary[]>([]);
    const [consumptionByBranch, setConsumptionByBranch] = useState<B2BConsumptionBranchSummary[]>([]);
    const [consumptionIsMultiBranchScope, setConsumptionIsMultiBranchScope] = useState(false);
    const [consumptionError, setConsumptionError] = useState<string | null>(null);
    const [consumptionKpis, setConsumptionKpis] = useState<B2BConsumptionKpis>(DEFAULT_B2B_CONSUMPTION_KPIS);
    const [consumptionTimeRange, setConsumptionTimeRange] = useState<B2BConsumptionTimeRange>('3months');
    const [consumptionDocScope, setConsumptionDocScope] = useState<B2BConsumptionDocScope>('remissioned');

    const [agreements, setAgreements] = useState<any[]>([]);
    const [isLoadingAgreements, setIsLoadingAgreements] = useState(false);
    const [agreementsError, setAgreementsError] = useState<string | null>(null);
    const [agreementTodayBogota, setAgreementTodayBogota] = useState<string>('');
    const [agreementIsMaster, setAgreementIsMaster] = useState<boolean>(false);
    const [agreementBillingMeta, setAgreementBillingMeta] = useState<B2BClientBillingMeta | null>(null);
    const [agreementsCacheVersion, setAgreementsCacheVersion] = useState(0);
    const [agreementSearchTerm, setAgreementSearchTerm] = useState<string>('');

    const [cratesInfo, setCratesInfo] = useState<B2BCratesInfo>({ crateBalance: 0, needsCrates: false });
    const [crateMovements, setCrateMovements] = useState<any[]>([]);
    const [isLoadingCrateMovements, setIsLoadingCrateMovements] = useState(false);
    const [cratesError, setCratesError] = useState<string | null>(null);
    const [cratesIsMultiBranchScope, setCratesIsMultiBranchScope] = useState<boolean>(false);
    const [cratesByBranch, setCratesByBranch] = useState<B2BCrateBranchSummary[]>([]);
    const [cratesPendingPickups, setCratesPendingPickups] = useState<B2BCratePendingPickup[]>([]);
    const [cratesHasMore, setCratesHasMore] = useState<boolean>(false);
    const [cratesCacheVersion, setCratesCacheVersion] = useState(0);
    const [isPickupModalOpen, setIsPickupModalOpen] = useState(false);
    const [isSubmittingPickup, setIsSubmittingPickup] = useState(false);

    const [scarcityLockedMap, setScarcityLockedMap] = useState<
        Record<string, { id: string; sku: string; name: string; disabledAt: string; message: string; disabledBy: string }>
    >({});

    const activeMembership = useMemo(() => {
        if (!b2bMemberships || b2bMemberships.length === 0) return null;
        return b2bMemberships.find((m: any) => m.profile_id === simulatedClientId) || b2bMemberships[0];
    }, [b2bMemberships, simulatedClientId]);

    const activeProfile = useMemo(() => {
        if (isStaffInspector) {
            const selected = simulatedProfiles.find((p) => p.id === simulatedClientId) || null;
            if (!selected) return null;
            const parentCompanyName =
                selected.parent_id && selected.parent_id !== selected.id
                    ? (simulatedProfiles.find((p) => p.id === selected.parent_id)?.company_name || null)
                    : null;
            return {
                ...selected,
                parent_company_name: parentCompanyName,
            };
        }
        if (activeMembership) {
            return {
                ...profile,
                id: activeMembership.profile_id,
                company_name: activeMembership.company_name,
                contact_name: activeMembership.contact_name ?? profile?.contact_name ?? null,
                nit: activeMembership.nit,
                is_corporate_parent: activeMembership.is_corporate_parent,
                parent_id: activeMembership.parent_id,
                parent_company_name: activeMembership.parent_company_name ?? null,
            };
        }
        return profile;
    }, [isStaffInspector, simulatedProfiles, simulatedClientId, activeMembership, profile]);

    const canOrder = useMemo(() => {
        if (isStaffInspector) return false;
        if (activeMembership) return Boolean(activeMembership.can_order);
        return profile?.role === 'b2b_client';
    }, [isStaffInspector, activeMembership, profile?.role]);

    const getAuthHeaders = useCallback(async (): Promise<Record<string, string>> => {
        const { data: { session } } = await supabase.auth.getSession();
        const token = session?.access_token;
        return token ? { Authorization: `Bearer ${token}` } : {};
    }, []);

    useEffect(() => {
        if (!user) return;
        let cancelled = false;
        setB2bContextLoaded(false);
        const loadB2BContext = async () => {
            try {
                const headers = await getAuthHeaders();
                const res = await fetch('/api/b2b/memberships?me=true', { headers });
                if (!res.ok || cancelled) return;
                const json = await res.json();
                if (cancelled || !isMounted.current) return;

                const staffFlag = Boolean(json.isStaffInspector);
                const memberships: any[] = Array.isArray(json.memberships) ? json.memberships : [];
                setIsStaffInspector(staffFlag);
                setB2bMemberships(memberships);

                if (staffFlag) {
                    const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
                    const inspectId = params?.get('inspectClientId') || '';
                    const clientsRes = await fetch('/api/b2b/memberships', { headers });
                    if (clientsRes.ok && isMounted.current) {
                        const clientsJson = await clientsRes.json();
                        const realClients: any[] = clientsJson.clients || [];
                        setSimulatedProfiles(realClients);
                        if (inspectId) {
                            setSimulatedClientId(inspectId);
                        } else if (realClients.length > 0 && !simulatedClientId) {
                            setSimulatedClientId(realClients[0].id);
                        }
                    }
                } else if (memberships.length > 0) {
                    setSimulatedClientId(memberships[0].profile_id);
                }
            } catch (e) {
                console.warn('Error cargando contexto B2B:', e);
            } finally {
                if (!cancelled && isMounted.current) {
                    setB2bContextLoaded(true);
                }
            }
        };
        loadB2BContext();
        return () => { cancelled = true; };
    }, [user?.id]);

    useEffect(() => {
        if (b2bContextLoaded && !isStaffInspector && b2bMemberships.length === 0 && profile && profile.role !== 'b2b_client') {
            router.push('/');
        }
    }, [b2bContextLoaded, isStaffInspector, b2bMemberships.length, profile, router]);

    useEffect(() => {
        if (!authLoading && !user) {
            console.log('Acceso no autorizado: redirigiendo a login');
            router.push('/login?redirect=/b2b/dashboard');
        }
    }, [authLoading, user, router]);

    useEffect(() => {
        const controller = new AbortController();

        const calculateTime = async (signal?: AbortSignal) => {
            if (typeof document !== 'undefined' && document.hidden) return;
            try {
                const { data: settingsData } = await supabase
                    .from('app_settings')
                    .select('key, value')
                    .in('key', [
                        'enable_cutoff_rules',
                        'cutoff_hour_public',
                        'allow_sunday_deliveries',
                        'allow_holiday_deliveries',
                        'store_status',
                        'store_vacation_config',
                        'scarcity_locked_skus',
                    ])
                    .abortSignal(signal as any);

                if (!isMounted.current || !settingsData) return;

                const rawSnapshot = JSON.stringify(
                    [...settingsData]
                        .sort((a, b) => String(a.key).localeCompare(String(b.key)))
                        .map((s) => [s.key, s.value ?? null])
                );
                if (rawSnapshot === lastRawSettingsSnapshotRef.current) {
                    return;
                }
                lastRawSettingsSnapshotRef.current = rawSnapshot;

                try {
                    const rawScarcity = settingsData.find((s) => s.key === 'scarcity_locked_skus')?.value ?? null;
                    if (rawScarcity !== lastRawScarcityRef.current) {
                        lastRawScarcityRef.current = rawScarcity;
                        setScarcityLockedMap(rawScarcity ? JSON.parse(rawScarcity) : {});
                    }
                } catch (scarcityErr) {
                    console.error('Error parsing scarcity_locked_skus in b2b dashboard:', scarcityErr);
                }

                const nextCutoffEnabled = settingsData?.find((s) => s.key === 'enable_cutoff_rules')?.value !== 'false';
                const cutoffHourRaw = settingsData?.find((s) => s.key === 'cutoff_hour_public')?.value;
                const nextCutoffHour = parseB2BCutoffHour(cutoffHourRaw);
                const sundaysAllowed = settingsData?.find((s) => s.key === 'allow_sunday_deliveries')?.value === 'true';
                const holidaysAllowed = settingsData?.find((s) => s.key === 'allow_holiday_deliveries')?.value === 'true';
                const rawStatus = settingsData?.find((s) => s.key === 'store_status')?.value;
                const parsedVac = parseStoreVacationConfig(settingsData?.find((s) => s.key === 'store_vacation_config')?.value);

                setCutoffEnabled(nextCutoffEnabled);
                setCutoffHour(nextCutoffHour);
                setAllowSundays(sundaysAllowed);
                setAllowHolidays(holidaysAllowed);
                setVacationConfig(parsedVac);
                const { effectiveStatus } = resolveEffectiveStoreStatus(rawStatus, parsedVac);
                setStoreStatus(effectiveStatus);

                const minDateStr = calculateStandardMinDeliveryDate(
                    nextCutoffEnabled,
                    nextCutoffHour,
                    sundaysAllowed,
                    holidaysAllowed,
                    parsedVac
                );

                if (isMounted.current) {
                    setMinDeliveryDate(minDateStr);
                    setDeliveryDate((prev) =>
                        !prev || prev < minDateStr || !isValidDeliveryDate(prev, sundaysAllowed, holidaysAllowed, parsedVac).valid
                            ? minDateStr
                            : prev
                    );
                }
            } catch (err) {
                if (isAbortError(err)) return;
                console.error('Error calculating time:', err);
            }
        };

        calculateTime(controller.signal);
        const timer = setInterval(() => calculateTime(controller.signal), 60000);
        return () => {
            clearInterval(timer);
            controller.abort();
        };
    }, []);

    useEffect(() => {
        const controller = new AbortController();

        const fetchInitialOrdersAndAgreement = async () => {
            if (!user || !b2bContextLoaded) return;

            try {
                const targetProfileId = activeProfile?.id || user.id;
                const authHeaders = await getAuthHeaders();
                const branchQuery = selectedBranchId ? `&branchId=${encodeURIComponent(selectedBranchId)}` : '';

                const fetchPricing = async () => {
                    let pricesMap: Record<string, number> = {};
                    let noAgreementFlag = false;
                    if (targetProfileId) {
                        try {
                            const res = await fetch(
                                `/api/orders/resolve-agreement-pricing?client_id=${encodeURIComponent(targetProfileId)}&client_type=B2B`,
                                { headers: authHeaders, signal: controller.signal }
                            );
                            if (res.ok) {
                                const json = await res.json();
                                pricesMap = json.contractPrices || {};
                                noAgreementFlag = Boolean(json.isUnpricedNoAgreement);
                            } else {
                                const fallbackRes = await fetch(
                                    `/api/b2b/agreements?clientId=${encodeURIComponent(targetProfileId)}${branchQuery}`,
                                    { headers: authHeaders, signal: controller.signal }
                                );
                                if (fallbackRes.ok) {
                                    const fbJson = await fallbackRes.json();
                                    pricesMap = fbJson.pricesMap || {};
                                }
                            }
                        } catch (e) {
                            if (isAbortError(e)) return { pricesMap, noAgreementFlag };
                            console.warn('API agreement fetch error:', e);
                        }
                    }
                    if (!controller.signal.aborted && isMounted.current) {
                        setAgreementPricesMap(pricesMap);
                        setIsUnpricedNoAgreement(noAgreementFlag);
                    }
                    return { pricesMap, noAgreementFlag };
                };

                const fetchOrders = async () => {
                    let recentOrders: any[] = [];
                    if (targetProfileId) {
                        try {
                            const res = await fetch(
                                `/api/b2b/orders?clientId=${encodeURIComponent(targetProfileId)}${branchQuery}`,
                                { headers: authHeaders, signal: controller.signal }
                            );
                            if (res.ok) {
                                const json = await res.json();
                                recentOrders = json.orders || [];
                            }
                        } catch (e) {
                            if (isAbortError(e)) return [];
                            console.warn('API orders fetch error:', e);
                        }
                    }
                    return recentOrders;
                };

                const [{ pricesMap }, recentOrders] = await Promise.all([fetchPricing(), fetchOrders()]);
                if (controller.signal.aborted || !isMounted.current) return;

                const firstActiveOrder =
                    recentOrders && recentOrders.length > 0
                        ? recentOrders.find((o: any) => String(o?.status || '').toLowerCase() !== 'cancelled')
                        : undefined;

                if (isMounted.current) {
                    setHistoricalOrders(Array.isArray(recentOrders) ? recentOrders : []);
                }

                if (firstActiveOrder && isMounted.current) {
                    setSelectedHistoricalOrderId(firstActiveOrder.id);
                    setInitialCartSeed({ order: firstActiveOrder, pricesMap, fallbackProducts: [] });
                } else {
                    if (isMounted.current) {
                        setSelectedHistoricalOrderId('');
                    }
                    const { data: topProducts } = await supabase
                        .from('products')
                        .select('id, name, name_en, unit_of_measure, image_url')
                        .eq('is_active', true)
                        .limit(10);

                    if (topProducts && isMounted.current) {
                        setInitialCartSeed({ order: null, pricesMap, fallbackProducts: topProducts });
                    }
                }

                if (isMounted.current) setLoading(false);
            } catch (err) {
                if (isAbortError(err)) return;
                console.error('Error fetching initial orders:', err);
                if (isMounted.current) setLoading(false);
            }
        };

        fetchInitialOrdersAndAgreement();
        return () => controller.abort();
    }, [user, activeProfile?.id, b2bContextLoaded]);

    useEffect(() => {
        setInvoicesQuery((prev) => (prev.page === 1 ? prev : { ...prev, page: 1 }));
    }, [activeProfile?.id, selectedBranchId]);

    const invalidateInvoicesCache = useCallback(() => {
        invoicesListCacheRef.current.clear();
        invoiceDetailCacheRef.current.clear();
        setInvoicesCacheVersion((v) => v + 1);
    }, []);

    const fetchInvoiceDetail = useCallback(
        async (orderId: string, options?: { forceRefresh?: boolean }): Promise<any | null> => {
            const targetProfileId = activeProfile?.id || user?.id;
            if (!targetProfileId || !orderId) return null;

            const cacheKey = `${targetProfileId}|${selectedBranchId || ''}|${orderId}`;
            if (!options?.forceRefresh) {
                const cached = invoiceDetailCacheRef.current.get(cacheKey);
                if (cached && Date.now() - cached.ts < 60_000) {
                    return cached.data;
                }
            }

            setIsLoadingInvoiceDetail(true);
            try {
                const authHeaders = await getAuthHeaders();
                const branchQuery = selectedBranchId ? `&branchId=${encodeURIComponent(selectedBranchId)}` : '';
                const res = await fetch(
                    `/api/b2b/invoices/${encodeURIComponent(orderId)}?clientId=${encodeURIComponent(targetProfileId)}${branchQuery}`,
                    { headers: authHeaders }
                );
                if (!res.ok) return null;
                const json = await res.json();
                const detail = json.invoice || null;
                if (detail) {
                    invoiceDetailCacheRef.current.set(cacheKey, { ts: Date.now(), data: detail });
                }
                return detail;
            } catch (err) {
                console.error('Error fetching invoice detail:', err);
                return null;
            } finally {
                if (isMounted.current) setIsLoadingInvoiceDetail(false);
            }
        },
        [activeProfile?.id, user?.id, selectedBranchId, getAuthHeaders]
    );

    const prefetchInvoiceDetail = useCallback(
        (orderId: string) => {
            const targetProfileId = activeProfile?.id || user?.id;
            if (!targetProfileId || !orderId) return;
            const cacheKey = `${targetProfileId}|${selectedBranchId || ''}|${orderId}`;
            const cached = invoiceDetailCacheRef.current.get(cacheKey);
            if (cached && Date.now() - cached.ts < 60_000) return;

            void (async () => {
                try {
                    const authHeaders = await getAuthHeaders();
                    const branchQuery = selectedBranchId ? `&branchId=${encodeURIComponent(selectedBranchId)}` : '';
                    const res = await fetch(
                        `/api/b2b/invoices/${encodeURIComponent(orderId)}?clientId=${encodeURIComponent(targetProfileId)}${branchQuery}`,
                        { headers: authHeaders }
                    );
                    if (!res.ok) return;
                    const json = await res.json();
                    if (json.invoice) {
                        invoiceDetailCacheRef.current.set(cacheKey, { ts: Date.now(), data: json.invoice });
                    }
                } catch {
                    // Prefetch silencioso
                }
            })();
        },
        [activeProfile?.id, user?.id, selectedBranchId, getAuthHeaders]
    );

    const exportAllFilteredInvoices = useCallback(async (): Promise<B2BInvoiceListRow[]> => {
        if (!invoicesHasMore && invoicesQuery.page === 1) {
            return invoices;
        }
        const targetProfileId = activeProfile?.id || user?.id;
        if (!targetProfileId) return invoices;

        const params = new URLSearchParams({
            clientId: targetProfileId,
            export: 'all',
        });
        if (selectedBranchId) params.set('branchId', selectedBranchId);
        if (invoicesQuery.q.trim()) params.set('q', invoicesQuery.q.trim());
        if (invoicesQuery.docType && invoicesQuery.docType !== 'all') params.set('docType', invoicesQuery.docType);
        if (invoicesQuery.from) params.set('from', invoicesQuery.from);
        if (invoicesQuery.to) params.set('to', invoicesQuery.to);
        if (invoicesQuery.sortBy && invoicesQuery.sortDir) {
            params.set('sortBy', invoicesQuery.sortBy);
            params.set('sortDir', invoicesQuery.sortDir);
        }

        try {
            const authHeaders = await getAuthHeaders();
            const res = await fetch(`/api/b2b/invoices?${params.toString()}`, { headers: authHeaders });
            if (!res.ok) return invoices;
            const json = await res.json();
            return Array.isArray(json.invoices) ? json.invoices : invoices;
        } catch (err) {
            console.error('Error exporting all B2B invoices:', err);
            return invoices;
        }
    }, [
        invoicesHasMore,
        invoicesQuery.page,
        invoicesQuery.q,
        invoicesQuery.docType,
        invoicesQuery.from,
        invoicesQuery.to,
        invoicesQuery.sortBy,
        invoicesQuery.sortDir,
        invoices,
        activeProfile?.id,
        user?.id,
        selectedBranchId,
        getAuthHeaders,
    ]);

    useEffect(() => {
        if (activeTab !== 'invoices') return;
        const targetProfileId = activeProfile?.id || user?.id;
        if (!targetProfileId) {
            setIsLoadingInvoices(false);
            return;
        }

        const params = new URLSearchParams({
            clientId: targetProfileId,
            page: String(invoicesQuery.page),
            pageSize: String(invoicesQuery.pageSize),
        });
        if (selectedBranchId) params.set('branchId', selectedBranchId);
        if (invoicesQuery.q.trim()) params.set('q', invoicesQuery.q.trim());
        if (invoicesQuery.docType && invoicesQuery.docType !== 'all') params.set('docType', invoicesQuery.docType);
        if (invoicesQuery.from) params.set('from', invoicesQuery.from);
        if (invoicesQuery.to) params.set('to', invoicesQuery.to);
        if (invoicesQuery.sortBy && invoicesQuery.sortDir) {
            params.set('sortBy', invoicesQuery.sortBy);
            params.set('sortDir', invoicesQuery.sortDir);
        }

        const queryKey = `${params.toString()}|v=${invoicesCacheVersion}`;
        const cached = invoicesListCacheRef.current.get(queryKey);
        if (cached && Date.now() - cached.ts < 60_000) {
            setInvoices(cached.data.invoices || []);
            setInvoicesTotalCount(Number(cached.data.totalCount || 0));
            setInvoicesHasMore(Boolean(cached.data.hasMore));
            setInvoicesSummary(cached.data.summary || DEFAULT_B2B_INVOICES_SUMMARY);
            setInvoicesFacets(cached.data.facets || DEFAULT_B2B_INVOICES_FACETS);
            setInvoicesIsMultiBranchScope(Boolean(cached.data.isMultiBranchScope));
            setIsLoadingInvoices(false);
            return;
        }

        const controller = new AbortController();
        const fetchInvoices = async () => {
            setIsLoadingInvoices(true);
            try {
                const authHeaders = await getAuthHeaders();
                const res = await fetch(`/api/b2b/invoices?${params.toString()}`, {
                    headers: authHeaders,
                    signal: controller.signal,
                });
                if (controller.signal.aborted || !isMounted.current) return;
                if (res.ok) {
                    const json = await res.json();
                    invoicesListCacheRef.current.set(queryKey, { ts: Date.now(), data: json });
                    setInvoices(json.invoices || []);
                    setInvoicesTotalCount(Number(json.totalCount || 0));
                    setInvoicesHasMore(Boolean(json.hasMore));
                    setInvoicesSummary(json.summary || DEFAULT_B2B_INVOICES_SUMMARY);
                    setInvoicesFacets(json.facets || DEFAULT_B2B_INVOICES_FACETS);
                    setInvoicesIsMultiBranchScope(Boolean(json.isMultiBranchScope));
                } else {
                    setInvoices([]);
                    setInvoicesTotalCount(0);
                    setInvoicesHasMore(false);
                    setInvoicesSummary(DEFAULT_B2B_INVOICES_SUMMARY);
                    setInvoicesFacets(DEFAULT_B2B_INVOICES_FACETS);
                }
            } catch (err) {
                if (isAbortError(err)) return;
                console.error('Error fetching invoices:', err);
            } finally {
                if (!controller.signal.aborted && isMounted.current) {
                    setIsLoadingInvoices(false);
                }
            }
        };
        fetchInvoices();
        return () => controller.abort();
    }, [
        activeTab,
        activeProfile?.id,
        user?.id,
        selectedBranchId,
        invoicesQuery,
        invoicesCacheVersion,
        getAuthHeaders,
    ]);

    useEffect(() => {
        if (activeTab !== 'consumption' || !b2bContextLoaded) return;
        const targetProfileId = activeProfile?.id || user?.id;
        if (!targetProfileId) return;

        const cacheKey = `${targetProfileId}|${selectedBranchId || ''}|${consumptionTimeRange}|${consumptionDocScope}`;
        const cached = consumptionCacheRef.current.get(cacheKey);
        if (cached && Date.now() - cached.ts < 60_000) {
            const json = cached.data;
            setConsumptionHistory(json.history || []);
            setConsumptionData(json.paretoProducts || json.topProducts || []);
            setConsumptionGranularity(json.granularity || 'day');
            setConsumptionDateRange(json.dateRange || { from: null, to: null });
            setConsumptionByCategory(json.byCategory || []);
            setConsumptionByBranch(json.byBranch || []);
            setConsumptionIsMultiBranchScope(Boolean(json.isMultiBranchScope));
            setConsumptionKpis(json.kpis || DEFAULT_B2B_CONSUMPTION_KPIS);
            setConsumptionError(null);
            setIsLoadingConsumption(false);
            return;
        }

        const controller = new AbortController();
        const fetchConsumption = async () => {
            setIsLoadingConsumption(true);
            setConsumptionError(null);
            try {
                const authHeaders = await getAuthHeaders();
                const branchQuery = selectedBranchId ? `&branchId=${encodeURIComponent(selectedBranchId)}` : '';
                const res = await fetch(
                    `/api/b2b/consumption?clientId=${encodeURIComponent(targetProfileId)}&timeRange=${consumptionTimeRange}&docScope=${consumptionDocScope}${branchQuery}`,
                    { headers: authHeaders, signal: controller.signal }
                );
                if (controller.signal.aborted || !isMounted.current) return;
                if (res.ok) {
                    const json = await res.json();
                    consumptionCacheRef.current.set(cacheKey, { ts: Date.now(), data: json });
                    setConsumptionHistory(json.history || []);
                    setConsumptionData(json.paretoProducts || json.topProducts || []);
                    setConsumptionGranularity(json.granularity || 'day');
                    setConsumptionDateRange(json.dateRange || { from: null, to: null });
                    setConsumptionByCategory(json.byCategory || []);
                    setConsumptionByBranch(json.byBranch || []);
                    setConsumptionIsMultiBranchScope(Boolean(json.isMultiBranchScope));
                    setConsumptionKpis(json.kpis || DEFAULT_B2B_CONSUMPTION_KPIS);
                } else {
                    const errJson = await res.json().catch(() => ({}));
                    setConsumptionError(errJson.error || 'No fue posible cargar el análisis de consumo.');
                }
            } catch (err: any) {
                if (isAbortError(err)) return;
                console.error('Error fetching consumption:', err);
                if (isMounted.current) {
                    setConsumptionError(err?.message || 'Error de red cargando consumo.');
                }
            } finally {
                if (!controller.signal.aborted && isMounted.current) {
                    setIsLoadingConsumption(false);
                }
            }
        };
        fetchConsumption();
        return () => controller.abort();
    }, [
        activeTab,
        b2bContextLoaded,
        activeProfile?.id,
        user?.id,
        consumptionTimeRange,
        consumptionDocScope,
        selectedBranchId,
        getAuthHeaders,
    ]);

    const retryAgreements = useCallback(() => {
        agreementsCacheRef.current.clear();
        setAgreementsCacheVersion((v) => v + 1);
    }, []);

    const retryCrates = useCallback(() => {
        cratesCacheRef.current.clear();
        setCratesCacheVersion((v) => v + 1);
    }, []);

    useEffect(() => {
        if (activeTab !== 'agreements' || !b2bContextLoaded) return;
        const targetProfileId = activeProfile?.id || user?.id;
        if (!targetProfileId) return;

        const cacheKey = `${targetProfileId}|${selectedBranchId || ''}`;
        const cached = agreementsCacheRef.current.get(cacheKey);
        if (cached && Date.now() - cached.ts < 60_000) {
            const json = cached.data;
            setAgreements(json.agreements || []);
            setAgreementTodayBogota(json.todayBogota || '');
            setAgreementIsMaster(Boolean(json.isMasterAgreement));
            setAgreementBillingMeta(json.clientBillingMeta || null);
            setAgreementsError(null);
            setIsLoadingAgreements(false);
            return;
        }

        const controller = new AbortController();
        setAgreements([]);
        setAgreementsError(null);

        const fetchAgreements = async () => {
            setIsLoadingAgreements(true);
            try {
                const authHeaders = await getAuthHeaders();
                const branchQuery = selectedBranchId ? `&branchId=${encodeURIComponent(selectedBranchId)}` : '';
                const res = await fetch(
                    `/api/b2b/agreements?clientId=${encodeURIComponent(targetProfileId)}${branchQuery}`,
                    { headers: authHeaders, signal: controller.signal }
                );
                if (controller.signal.aborted || !isMounted.current) return;

                if (res.ok) {
                    const json = await res.json();
                    agreementsCacheRef.current.set(cacheKey, { ts: Date.now(), data: json });
                    setAgreements(json.agreements || []);
                    setAgreementTodayBogota(json.todayBogota || '');
                    setAgreementIsMaster(Boolean(json.isMasterAgreement));
                    setAgreementBillingMeta(json.clientBillingMeta || null);
                    setAgreementsError(null);
                } else {
                    const errJson = await res.json().catch(() => ({}));
                    setAgreements([]);
                    setAgreementsError(errJson.error || 'No fue posible consultar el acuerdo comercial.');
                }
            } catch (err: any) {
                if (isAbortError(err)) return;
                console.warn('[agreements] API error:', err);
                if (isMounted.current) {
                    setAgreements([]);
                    setAgreementsError(err?.message || 'Error de red consultando el acuerdo comercial.');
                }
            } finally {
                if (!controller.signal.aborted && isMounted.current) {
                    setIsLoadingAgreements(false);
                }
            }
        };
        fetchAgreements();
        return () => controller.abort();
    }, [activeTab, b2bContextLoaded, activeProfile?.id, user?.id, selectedBranchId, agreementsCacheVersion, getAuthHeaders]);

    useEffect(() => {
        if (activeTab !== 'crates' || !b2bContextLoaded) return;
        const targetProfileId = activeProfile?.id || user?.id;
        if (!targetProfileId) return;

        const cacheKey = `${targetProfileId}|${selectedBranchId || ''}`;
        const cached = cratesCacheRef.current.get(cacheKey);
        if (cached && Date.now() - cached.ts < 60_000) {
            const json = cached.data;
            setCrateMovements(json.movements || []);
            setCratesInfo({
                crateBalance: Number(json.crateBalance || 0),
                needsCrates: Boolean(json.needsCrates),
            });
            setCratesIsMultiBranchScope(Boolean(json.isMultiBranchScope));
            setCratesByBranch(Array.isArray(json.byBranch) ? json.byBranch : []);
            setCratesPendingPickups(Array.isArray(json.pendingPickups) ? json.pendingPickups : []);
            setCratesHasMore(Boolean(json.hasMore));
            setCratesError(null);
            setIsLoadingCrateMovements(false);
            return;
        }

        const controller = new AbortController();
        setCrateMovements([]);
        setCratesInfo({ crateBalance: 0, needsCrates: false });
        setCratesByBranch([]);
        setCratesPendingPickups([]);
        setCratesHasMore(false);
        setCratesError(null);

        const fetchCrateMovements = async () => {
            setIsLoadingCrateMovements(true);
            try {
                const authHeaders = await getAuthHeaders();
                const branchQuery = selectedBranchId ? `&branchId=${encodeURIComponent(selectedBranchId)}` : '';
                const res = await fetch(
                    `/api/b2b/crates?clientId=${encodeURIComponent(targetProfileId)}${branchQuery}`,
                    { headers: authHeaders, signal: controller.signal }
                );
                if (controller.signal.aborted || !isMounted.current) return;

                if (res.ok) {
                    const json = await res.json();
                    cratesCacheRef.current.set(cacheKey, { ts: Date.now(), data: json });
                    setCrateMovements(json.movements || []);
                    setCratesInfo({
                        crateBalance: Number(json.crateBalance || 0),
                        needsCrates: Boolean(json.needsCrates),
                    });
                    setCratesIsMultiBranchScope(Boolean(json.isMultiBranchScope));
                    setCratesByBranch(Array.isArray(json.byBranch) ? json.byBranch : []);
                    setCratesPendingPickups(Array.isArray(json.pendingPickups) ? json.pendingPickups : []);
                    setCratesHasMore(Boolean(json.hasMore));
                    setCratesError(null);
                } else {
                    const errJson = await res.json().catch(() => ({}));
                    setCratesError(errJson.error || 'No fue posible consultar el historial de canastillas.');
                }
            } catch (err: any) {
                if (isAbortError(err)) return;
                console.error('Error en fetchCrateMovements:', err);
                if (isMounted.current) {
                    setCratesError(err?.message || 'Error de red consultando canastillas.');
                }
            } finally {
                if (!controller.signal.aborted && isMounted.current) {
                    setIsLoadingCrateMovements(false);
                }
            }
        };
        fetchCrateMovements();
        return () => controller.abort();
    }, [activeTab, b2bContextLoaded, activeProfile?.id, user?.id, selectedBranchId, cratesCacheVersion, getAuthHeaders]);

    const onSubmitCratePickup = useCallback(
        async (payload: { quantity: number; notes: string; branchId?: string }) => {
            setIsSubmittingPickup(true);
            try {
                const clientId = activeProfile?.id || user?.id;
                if (!clientId) {
                    throw new Error('No se pudo identificar el perfil del cliente.');
                }
                const authHeaders = await getAuthHeaders();
                const effectiveBranchId = payload.branchId || selectedBranchId || undefined;

                const res = await fetch('/api/b2b/crates/pickup', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        ...authHeaders,
                    },
                    body: JSON.stringify({
                        clientId,
                        ...(effectiveBranchId ? { branchId: effectiveBranchId } : {}),
                        quantity: Number(payload.quantity),
                        notes: payload.notes,
                    }),
                });

                const json = await res.json().catch(() => ({}));
                if (!res.ok) {
                    throw new Error(json.error || 'No se pudo radicar la solicitud de recogida.');
                }

                (window as any).showToast?.(
                    `Solicitud radicada con éxito. Programaremos la recolección de las ${payload.quantity} canastillas en tu próximo despacho.`,
                    'success'
                );
                setIsPickupModalOpen(false);
                cratesCacheRef.current.clear();
                setCratesCacheVersion((v) => v + 1);
            } catch (err: any) {
                console.error('Error enviando solicitud de recogida:', err);
                (window as any).showToast?.('Error al radicar solicitud: ' + (err.message || 'Intente nuevamente'), 'error');
            } finally {
                if (isMounted.current) {
                    setIsSubmittingPickup(false);
                }
            }
        },
        [activeProfile?.id, user?.id, selectedBranchId, getAuthHeaders]
    );

    const refreshHistoricalOrders = useCallback(async () => {
        const targetProfileId = activeProfile?.id || user?.id;
        if (!targetProfileId) return;
        try {
            const authHeaders = await getAuthHeaders();
            const branchQuery = selectedBranchId ? `&branchId=${encodeURIComponent(selectedBranchId)}` : '';
            const res = await fetch(
                `/api/b2b/orders?clientId=${encodeURIComponent(targetProfileId)}${branchQuery}`,
                { headers: authHeaders }
            );
            if (!res.ok || !isMounted.current) return;
            const json = await res.json();
            const list = Array.isArray(json.orders) ? json.orders : [];
            setHistoricalOrders(list);
        } catch (err) {
            console.warn('Error refreshing B2B historical orders:', err);
        }
    }, [activeProfile?.id, user?.id, selectedBranchId, getAuthHeaders]);

    return {
        user,
        profile,
        authLoading,
        loading,
        activeTab,
        setActiveTab,
        deliveryDate,
        setDeliveryDate,
        minDeliveryDate,
        storeStatus,
        vacationConfig,
        allowSundays,
        allowHolidays,
        cutoffEnabled,
        cutoffHour,
        simulatedClientId,
        setSimulatedClientId,
        simulatedProfiles,
        isStaffInspector,
        b2bMemberships,
        selectedBranchId,
        setSelectedBranchId,
        activeMembership,
        activeProfile,
        canOrder,
        getAuthHeaders,
        agreementPricesMap,
        isUnpricedNoAgreement,
        historicalOrders,
        selectedHistoricalOrderId,
        setSelectedHistoricalOrderId,
        initialCartSeed,
        refreshHistoricalOrders,
        invoices,
        invoicesTotalCount,
        invoicesHasMore,
        invoicesSummary,
        invoicesFacets,
        invoicesIsMultiBranchScope,
        invoicesQuery,
        setInvoicesQuery,
        isLoadingInvoices,
        isLoadingInvoiceDetail,
        fetchInvoiceDetail,
        prefetchInvoiceDetail,
        invalidateInvoicesCache,
        exportAllFilteredInvoices,
        consumptionData,
        isLoadingConsumption,
        consumptionHistory,
        consumptionGranularity,
        consumptionDateRange,
        consumptionByCategory,
        consumptionByBranch,
        consumptionIsMultiBranchScope,
        consumptionError,
        consumptionKpis,
        consumptionTimeRange,
        setConsumptionTimeRange,
        consumptionDocScope,
        setConsumptionDocScope,
        agreements,
        isLoadingAgreements,
        agreementsError,
        retryAgreements,
        agreementTodayBogota,
        agreementIsMaster,
        agreementBillingMeta,
        agreementSearchTerm,
        setAgreementSearchTerm,
        cratesInfo,
        crateMovements,
        isLoadingCrateMovements,
        cratesError,
        retryCrates,
        cratesIsMultiBranchScope,
        cratesByBranch,
        cratesPendingPickups,
        cratesHasMore,
        isPickupModalOpen,
        setIsPickupModalOpen,
        isSubmittingPickup,
        onSubmitCratePickup,
        scarcityLockedMap,
    };
}
