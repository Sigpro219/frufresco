'use client';

import { useState, useEffect, useMemo } from 'react';
import { getBogotaDateString, getBogotaDayRangeUtcIso, addBogotaDays } from '@/lib/dateUtils';
import { 
    Wallet, 
    Plus, 
    ArrowUpRight, 
    ArrowDownLeft, 
    Search, 
    Calendar,
    Banknote,
    CheckCircle2, 
    Clock, 
    AlertCircle, 
    ChevronRight, 
    TrendingUp, 
    Building2, 
    Receipt,
    Coins,
    Loader2,
    X,
    ArrowRight,
    Lock,
    ShieldAlert,
    ShieldCheck,
    FileText,
    ExternalLink,
    Truck,
    Info,
    Check,
    Tag,
    Scale,
    AlertTriangle
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import Link from 'next/link';
import { THEME, formatNumber, formatMoney } from '@/lib/adminTheme';
import { cleanHumanResolutionNotes, parseRcaFromRecord } from '@/lib/rcaTaxonomy';
import {
    CashBudgetStatus,
    SublistAssignmentMap,
    isActiveCashBudgetStatus,
    parseAppSettingJson,
} from '@/lib/procurement/doubleEntryCashEngine';

interface BuyerOption {
    id: string;
    contact_name: string | null;
    company_name: string | null;
    email: string | null;
    role: string | null;
    isProfile?: boolean;
    sublists?: string[];
}

interface BudgetRecord {
    id: string;
    amount: number;
    target_date: string;
    status: CashBudgetStatus;
    notes: string | null;
    created_at: string;
    authorized_by: string | null;
    buyer_id?: string | null;
    buyer_name?: string | null;
    rollover_in_amount?: number | null;
    rollover_streak_days?: number | null;
    accepted_at?: string | null;
    dispute_note?: string | null;
    declared_return_amount?: number | null;
    declared_rollover_amount?: number | null;
    closed_verified_at?: string | null;
    closed_verified_by?: string | null;
}

export interface ProviderClaimRecord {
    id: string;
    source?: 'pqr' | 'purchase';
    pqrId: string;
    subject: string;
    description: string;
    primaryPhotoUrl: string | null;
    createdAt: string;
    resolvedAt: string;
    orderSequence: number | string;
    clientName: string;
    productName: string;
    quantityReturned: number;
    unit: string;
    coqAmount: number;
    rcaCategoryL1: string;
    rcaSubtypeL2: string;
    auditorName: string;
    qcJustification: string;
    isSettled: boolean;
    settlementData?: {
        settledAt: string;
        settledBy: string;
        purchaseRef: string;
        notes: string;
    } | null;
}

function extractBudgetHumanNote(notes: string | null): string {
    if (!notes) return '';
    const trimmed = notes.trim();
    if (!trimmed) return '';
    if (trimmed.startsWith('{')) {
        try {
            const parsed = JSON.parse(trimmed);
            if (typeof parsed?.text === 'string') return parsed.text.trim();
            return '';
        } catch {
            return notes;
        }
    }
    return notes;
}

export default function TreasuryPage() {
    const [mounted, setMounted] = useState(false);
    const [activeTab, setActiveTab] = useState<'budgets' | 'claims'>('budgets');

    // Budgets State
    const [budgets, setBudgets] = useState<BudgetRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [showModal, setShowModal] = useState(false);
    const [searchQuery, setSearchQuery] = useState('');
    const [budgetDatePreset, setBudgetDatePreset] = useState<'all' | 'today' | '7d' | '30d' | 'custom'>('all');
    const [budgetDateFrom, setBudgetDateFrom] = useState('');
    const [budgetDateTo, setBudgetDateTo] = useState('');

    // Operational Metrics from Real DB
    const [todayExecuted, setTodayExecuted] = useState<number>(0);

    // Provider Claims State (Escenario 256)
    const [claims, setClaims] = useState<ProviderClaimRecord[]>([]);
    const [claimsSearchQuery, setClaimsSearchQuery] = useState('');
    const [claimsStatusFilter, setClaimsStatusFilter] = useState<'all' | 'pending' | 'settled'>('all');
    const [claimsOnlyWithBalance, setClaimsOnlyWithBalance] = useState(false);
    const [selectedClaimForSettlement, setSelectedClaimForSettlement] = useState<ProviderClaimRecord | null>(null);
    const [settlementPurchaseRef, setSettlementPurchaseRef] = useState('');
    const [settlementNotes, setSettlementNotes] = useState('');
    const [settlingClaim, setSettlingClaim] = useState(false);
    const [settlementSuccessMsg, setSettlementSuccessMsg] = useState<string | null>(null);

    // Form State for Budgets
    const [buyers, setBuyers] = useState<BuyerOption[]>([]);
    const [selectedBuyerId, setSelectedBuyerId] = useState('');
    const [buyerSearchQuery, setBuyerSearchQuery] = useState('');
    const [showBuyerDropdown, setShowBuyerDropdown] = useState(false);
    const [buyerActiveIdx, setBuyerActiveIdx] = useState(-1);
    const [budgetAmount, setBudgetAmount] = useState('');
    const [budgetDate, setBudgetDate] = useState(getBogotaDateString());
    const [budgetNotes, setBudgetNotes] = useState('');
    const [budgetStatus, setBudgetStatus] = useState<CashBudgetStatus>('pending_acceptance');
    const [modalError, setModalError] = useState<string | null>(null);

    useEffect(() => {
        setMounted(true);
        fetchData();
    }, []);

    const fetchData = async () => {
        try {
            setLoading(true);
            const { startUtcIso: todayIso } = getBogotaDayRangeUtcIso(getBogotaDateString());

            // 1. Fetch budgets, sublist assignments from Transporte & staff (only buyers designated by Camilo)
            const [bRes, settingsRes, profBuyersRes, collabBuyersRes] = await Promise.all([
                supabase
                    .from('cash_budgets')
                    .select('*')
                    .order('target_date', { ascending: false })
                    .order('created_at', { ascending: false }),
                supabase
                    .from('app_settings')
                    .select('value')
                    .eq('key', 'procurement_sublist_assignments')
                    .maybeSingle(),
                supabase
                    .from('profiles')
                    .select('id, contact_name, company_name, email, role')
                    .not('role', 'in', '("b2b_client","b2c_client","client","customer")'),
                supabase
                    .from('collaborators')
                    .select('id, contact_name, role, is_active')
                    .eq('is_active', true)
            ]);

            if (bRes.error) throw bRes.error;
            setBudgets(bRes.data || []);

            const normStaff = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
            const assignmentMap = parseAppSettingJson<SublistAssignmentMap>(settingsRes.data?.value, {});

            const profStaff: BuyerOption[] = (profBuyersRes.data || [])
                .filter((p: any) => !['b2b_client', 'b2c_client', 'client', 'customer'].includes((p.role || '').toLowerCase()))
                .map((p: any) => ({ ...p, isProfile: true }));
            const existingNames = new Set(
                profStaff.map((p) => normStaff(p.contact_name || p.company_name || p.email || ''))
            );
            const collabStaff: BuyerOption[] = (collabBuyersRes.data || [])
                .filter((c: any) => {
                    const nm = normStaff(c.contact_name || '');
                    return nm && !existingNames.has(nm);
                })
                .map((c: any) => ({
                    id: c.id,
                    contact_name: c.contact_name,
                    company_name: null,
                    email: null,
                    role: c.role || 'Colaborador',
                    isProfile: false,
                }));
            const allStaff = [...profStaff, ...collabStaff];

            // Agrupar exclusivamente los funcionarios designados como compradores en Transporte -> Compras & Caja
            const designatedMap = new Map<string, BuyerOption>();
            Object.entries(assignmentMap).forEach(([sublistName, entry]) => {
                if (!entry) return;
                const eId = entry.buyer_id || null;
                const eName = (entry.buyer_name || '').trim();
                if (!eId && (!eName || eName === 'Sin asignar')) return;

                const matchedStaff = allStaff.find(
                    (s) =>
                        (eId && s.id === eId) ||
                        (eName && normStaff(s.contact_name || s.company_name || s.email || '') === normStaff(eName))
                );
                const key = matchedStaff ? matchedStaff.id : (eId || `name:${normStaff(eName)}`);
                if (!designatedMap.has(key)) {
                    designatedMap.set(
                        key,
                        matchedStaff
                            ? { ...matchedStaff, sublists: [sublistName] }
                            : {
                                id: key,
                                contact_name: eName || 'Comprador',
                                company_name: null,
                                email: null,
                                role: 'Comprador',
                                isProfile: Boolean(eId),
                                sublists: [sublistName],
                            }
                    );
                } else {
                    const existing = designatedMap.get(key)!;
                    existing.sublists = [...(existing.sublists || []), sublistName];
                }
            });

            setBuyers(
                Array.from(designatedMap.values()).sort((a, b) =>
                    (a.contact_name || a.company_name || a.email || '').localeCompare(
                        b.contact_name || b.company_name || b.email || '',
                        'es'
                    )
                )
            );

            // 2. Fetch today's executed purchases & expenses to calculate real execution
            const [purchasesRes, expensesRes] = await Promise.all([
                supabase.from('purchases').select('total_cost, voided_at').eq('payment_method', 'cash').gte('created_at', todayIso),
                supabase.from('cash_movements').select('amount').eq('type', 'expense').gte('created_at', todayIso)
            ]);

            let livePurchasesData = purchasesRes.data || [];
            if (purchasesRes.error) {
                const fallbackRes = await supabase.from('purchases').select('total_cost').eq('payment_method', 'cash').gte('created_at', todayIso);
                livePurchasesData = fallbackRes.data || [];
            }

            const sumPurchases = livePurchasesData
                .filter((p: any) => p.voided_at == null)
                .reduce((acc: number, curr: any) => acc + (Number(curr.total_cost) || 0), 0);
            const sumExpenses = (expensesRes.data || []).reduce((acc: number, curr: any) => acc + (Number(curr.amount) || 0), 0);
            setTodayExecuted(sumPurchases + sumExpenses);

            // 3. Fetch Provider Claims (Escenario 256)
            const { data: pqrData, error: pqrErr } = await supabase
                .from('customer_service_pqrs')
                .select(`
                    id, subject, description, primary_photo_url, status, created_at, resolved_at, resolution_notes,
                    orders(id, sequence_id, total, delivery_date, profiles(company_name, contact_name))
                `)
                .ilike('resolution_notes', '%proveedor%')
                .order('resolved_at', { ascending: false });

            if (!pqrErr && pqrData) {
                const parsedClaims: ProviderClaimRecord[] = [];

                pqrData.forEach((p: any) => {
                    const notes = p.resolution_notes || '';
                    const isProveedorImputed = notes.includes('proveedor') || notes.includes('Proveedor (Campo / Origen)');
                    if (!isProveedorImputed) return;

                    const rca = parseRcaFromRecord(p);
                    const qcJustification = cleanHumanResolutionNotes(notes);

                    // Extract Settlement Data
                    let isSettled = false;
                    let settlementData = null;
                    const settleMatch = notes.match(/\[TREASURY_SETTLED:\s*(\{[^\]]+\})\]/i);
                    if (settleMatch) {
                        try {
                            settlementData = JSON.parse(settleMatch[1]);
                            isSettled = true;
                        } catch (e) {
                            isSettled = true;
                        }
                    }

                    // Extract Quantity & Product Name
                    const prodMatch = p.subject?.match(/Reclamo en ([^-]+) -/i);
                    const prodName = prodMatch ? prodMatch[1].trim() : (p.subject || 'Producto agrícola');

                    const qtyMatch = p.description?.match(/Cantidad:\s*(\d+(?:[.,]\d+)?)\s*(?:Kg|kg|und|Und)?/i);
                    const qty = qtyMatch ? parseFloat(qtyMatch[1].replace(',', '.')) : 0;

                    // Extract Amount
                    let coq = 0;
                    if (rca.imputedEntities && rca.imputedEntities.length > 0 && rca.imputedEntities[0].deductionAmount) {
                        coq = Number(rca.imputedEntities[0].deductionAmount) || 0;
                    } else {
                        const amountMatch = notes.match(/deductionAmount":\s*(\d+)/i) || notes.match(/-\s*\$([\d.]+)/);
                        if (amountMatch) {
                            coq = parseInt(amountMatch[1].replace(/\./g, ''), 10) || 0;
                        }
                    }

                    // If zero deduction because of Opción 1, ignore from recovery
                    if (notes.includes('Opción 1') || notes.includes('Cerrado conforme sin impacto económico')) {
                        coq = 0;
                    }

                    const ordObj = Array.isArray(p.orders) ? p.orders[0] : p.orders;
                    const clientProfile = ordObj?.profiles;
                    const clientName = clientProfile?.company_name || clientProfile?.contact_name || 'Cliente Institucional';

                    parsedClaims.push({
                        id: p.id,
                        source: 'pqr',
                        pqrId: p.id.substring(0, 8).toUpperCase(),
                        subject: p.subject || 'Reclamación de Calidad',
                        description: p.description || '',
                        primaryPhotoUrl: p.primary_photo_url || null,
                        createdAt: p.created_at,
                        resolvedAt: p.resolved_at || p.created_at,
                        orderSequence: ordObj?.sequence_id || 'S/N',
                        clientName,
                        productName: prodName,
                        quantityReturned: qty,
                        unit: 'Kg',
                        coqAmount: coq,
                        rcaCategoryL1: rca.categoryL1 || 'defecto_campo',
                        rcaSubtypeL2: rca.subtypeL2 || 'calidad_origen',
                        auditorName: rca.auditedBy || 'Control de Calidad',
                        qcJustification: qcJustification || 'Dictaminado como defecto de cosecha o maduración de origen.',
                        isSettled,
                        settlementData
                    });
                });

                setClaims(parsedClaims);
            }

            // 3b. Fetch [COQ_ESCALADO] cash unreturned purchases from Plaza (/ops/compras Escenario 529)
            const { data: coqPurchases, error: coqErr } = await supabase
                .from('purchases')
                .select(`
                    id, quantity, purchase_unit, total_cost, rejection_reason, created_at, voucher_image_url, notes,
                    product:products(name),
                    provider:providers(name)
                `)
                .ilike('rejection_reason', '%[COQ_ESCALADO]%')
                .is('voided_at', null)
                .order('created_at', { ascending: false });

            if (!coqErr && coqPurchases && coqPurchases.length > 0) {
                const purchaseClaims: ProviderClaimRecord[] = coqPurchases.map((cp: any) => {
                    const reasonStr = cp.rejection_reason || '';
                    let isSettled = false;
                    let settlementData = null;
                    const settleMatch = reasonStr.match(/\[TREASURY_SETTLED:\s*(\{[^\]]+\})\]/i);
                    if (settleMatch) {
                        try {
                            settlementData = JSON.parse(settleMatch[1]);
                            isSettled = true;
                        } catch {
                            isSettled = true;
                        }
                    }
                    const prodObj = Array.isArray(cp.product) ? cp.product[0] : cp.product;
                    const provObj = Array.isArray(cp.provider) ? cp.provider[0] : cp.provider;
                    let buyerName = 'Comprador Plaza';
                    try {
                        const parsedNotes = cp.notes ? JSON.parse(cp.notes) : {};
                        if (parsedNotes?.buyer_name) buyerName = parsedNotes.buyer_name;
                    } catch {
                        // ignore
                    }
                    return {
                        id: cp.id,
                        source: 'purchase',
                        pqrId: `PLAZA-${String(cp.id).substring(0, 6).toUpperCase()}`,
                        subject: `Efectivo no devuelto · ${provObj?.name || 'Proveedor'}`,
                        description: reasonStr.replace(/\[TREASURY_SETTLED:[^\]]+\]/gi, '').trim(),
                        primaryPhotoUrl: cp.voucher_image_url || null,
                        createdAt: cp.created_at,
                        resolvedAt: cp.created_at,
                        orderSequence: 'PLAZA',
                        clientName: provObj?.name || 'Proveedor Plaza',
                        productName: prodObj?.name || 'Producto Plaza',
                        quantityReturned: Number(cp.quantity) || 0,
                        unit: cp.purchase_unit || 'Kg',
                        coqAmount: Number(cp.total_cost) || 0,
                        rcaCategoryL1: 'efectivo_no_devuelto',
                        rcaSubtypeL2: 'cancelacion_vendedor',
                        auditorName: buyerName,
                        qcJustification: 'Compra cancelada en plaza sin devolución de efectivo; pendiente cobro o cruce a proveedor.',
                        isSettled,
                        settlementData,
                    };
                });
                setClaims((prev) => [...purchaseClaims, ...prev]);
            }

        } catch (err: any) {
            console.error('Error fetching treasury data:', err?.message || err);
        } finally {
            setLoading(false);
        }
    };

    // Filtered budgets (por rango de fechas + búsqueda de comprador/notas)
    const filteredBudgets = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        return budgets.filter(b => {
            if (budgetDateFrom && (b.target_date || '') < budgetDateFrom) return false;
            if (budgetDateTo && (b.target_date || '') > budgetDateTo) return false;
            if (!q) return true;
            const dateMatch = (b.target_date || '').includes(q);
            const buyerMatch = (b.buyer_name || '').toLowerCase().includes(q);
            const notesMatch = extractBudgetHumanNote(b.notes).toLowerCase().includes(q);
            const userMatch = (b.authorized_by || '').toLowerCase().includes(q);
            return dateMatch || buyerMatch || notesMatch || userMatch;
        });
    }, [budgets, searchQuery, budgetDateFrom, budgetDateTo]);

    const filteredBudgetsTotal = useMemo(
        () => filteredBudgets.reduce((sum, b) => sum + (Number(b.amount) || 0) + (Number(b.rollover_in_amount) || 0), 0),
        [filteredBudgets]
    );

    // Filtered Provider Claims (Escenario 256) - Pareto ordenado por monto CoQ DESC
    const filteredClaims = useMemo(() => {
        return claims
            .filter(c => {
                if (claimsStatusFilter === 'pending' && c.isSettled) return false;
                if (claimsStatusFilter === 'settled' && !c.isSettled) return false;
                if (claimsOnlyWithBalance && (Number(c.coqAmount) || 0) <= 0) return false;

                if (!claimsSearchQuery.trim()) return true;
                const q = claimsSearchQuery.toLowerCase();
                return (
                    c.productName.toLowerCase().includes(q) ||
                    c.pqrId.toLowerCase().includes(q) ||
                    String(c.orderSequence).includes(q) ||
                    c.clientName.toLowerCase().includes(q) ||
                    c.qcJustification.toLowerCase().includes(q)
                );
            })
            .sort((a, b) => {
                const diff = (Number(b.coqAmount) || 0) - (Number(a.coqAmount) || 0);
                if (diff !== 0) return diff;
                return new Date(b.resolvedAt).getTime() - new Date(a.resolvedAt).getTime();
            });
    }, [claims, claimsSearchQuery, claimsStatusFilter, claimsOnlyWithBalance]);

    // Handle Settlement of Provider Claim
    const handleConfirmSettlement = async () => {
        if (!selectedClaimForSettlement) return;
        if (!settlementPurchaseRef.trim()) {
            alert('Por favor ingresa la Referencia de Compra o Pago en Plaza.');
            return;
        }
        setSettlingClaim(true);
        try {
            if (selectedClaimForSettlement.source === 'purchase') {
                const [{ data: pur }, { data: authData }] = await Promise.all([
                    supabase
                        .from('purchases')
                        .select('rejection_reason')
                        .eq('id', selectedClaimForSettlement.id)
                        .single(),
                    supabase.auth.getUser(),
                ]);

                const actorName =
                    authData?.user?.user_metadata?.contact_name ||
                    authData?.user?.email ||
                    'Tesorería & Compras';

                const oldReason = pur?.rejection_reason || '[COQ_ESCALADO]';
                const settlementPayload = {
                    settledAt: new Date().toISOString(),
                    settledBy: actorName,
                    purchaseRef: settlementPurchaseRef.trim(),
                    notes: settlementNotes.trim() || 'Compensado / cruzado contra liquidación de proveedor.'
                };
                const updatedReason = `${oldReason} [TREASURY_SETTLED: ${JSON.stringify(settlementPayload)}]`;

                const { error: updErr } = await supabase
                    .from('purchases')
                    .update({ rejection_reason: updatedReason })
                    .eq('id', selectedClaimForSettlement.id);
                if (updErr) throw updErr;
            } else {
                const [{ data: pqr }, { data: authData }] = await Promise.all([
                    supabase
                        .from('customer_service_pqrs')
                        .select('resolution_notes')
                        .eq('id', selectedClaimForSettlement.id)
                        .single(),
                    supabase.auth.getUser(),
                ]);

                const actorName =
                    authData?.user?.user_metadata?.contact_name ||
                    authData?.user?.email ||
                    'Tesorería & Compras';

                const oldNotes = pqr?.resolution_notes || '';
                const settlementPayload = {
                    settledAt: new Date().toISOString(),
                    settledBy: actorName,
                    purchaseRef: settlementPurchaseRef.trim(),
                    notes: settlementNotes.trim() || 'Compensado / cruzado contra liquidación de proveedor.'
                };

                const updatedNotes = `${oldNotes}\n\n[TREASURY_SETTLED: ${JSON.stringify(settlementPayload)}]`;

                const { error: updErr } = await supabase
                    .from('customer_service_pqrs')
                    .update({ resolution_notes: updatedNotes })
                    .eq('id', selectedClaimForSettlement.id);

                if (updErr) throw updErr;
            }

            setSettlementSuccessMsg(`Reclamación ${selectedClaimForSettlement.pqrId} cruzada exitosamente.`);
            setSelectedClaimForSettlement(null);
            setSettlementPurchaseRef('');
            setSettlementNotes('');
            await fetchData();
            setTimeout(() => setSettlementSuccessMsg(null), 4000);
        } catch (err: any) {
            alert('Error al asentar compensación: ' + (err?.message || err));
        } finally {
            setSettlingClaim(false);
        }
    };

    const handleCreateBudget = async (e: React.FormEvent) => {
        e.preventDefault();
        setModalError(null);
        if (!selectedBuyerId) {
            setModalError('Selecciona un comprador habilitado desde Transporte → Compras & Caja.');
            return;
        }
        const amountNum = parseFloat(budgetAmount);
        if (isNaN(amountNum) || amountNum <= 0) {
            setModalError('Por favor ingrese un monto válido mayor a 0');
            return;
        }

        try {
            setSubmitting(true);
            const buyerObj = buyers.find((b) => b.id === selectedBuyerId);
            if (!buyerObj) {
                setModalError('El comprador seleccionado no está habilitado en Transporte → Compras & Caja.');
                return;
            }
            const buyerDisplayName = (buyerObj.contact_name || buyerObj.company_name || buyerObj.email || 'Comprador').trim();

            const buyerProfileId = buyerObj.isProfile !== false ? selectedBuyerId : null;
            if (!buyerProfileId) {
                setModalError('Este comprador aún no tiene cuenta activa en onFRU (profiles) para aceptar efectivo en Partida Doble.');
                return;
            }

            let rolloverInAmount = 0;
            let rolloverStreakDays = 0;

            if (buyerProfileId) {
                const lastVerified = budgets.find(
                    (b) => b.buyer_id === buyerProfileId && b.status === 'closed_verified'
                );
                const alreadyLoadedRolloverToday = budgets.some(
                    (b) =>
                        b.buyer_id === buyerProfileId &&
                        b.target_date === budgetDate &&
                        (Number(b.rollover_in_amount) || 0) > 0
                );
                if (
                    lastVerified &&
                    (Number(lastVerified.declared_rollover_amount) || 0) > 0 &&
                    !alreadyLoadedRolloverToday
                ) {
                    rolloverInAmount = Number(lastVerified.declared_rollover_amount) || 0;
                    rolloverStreakDays = (Number(lastVerified.rollover_streak_days) || 0) + 1;
                }
            }

            const notesPayload = selectedBuyerId && buyerDisplayName
                ? JSON.stringify({
                    buyer_id: buyerProfileId,
                    collaborator_id: buyerObj?.isProfile === false ? selectedBuyerId : undefined,
                    buyer_name: buyerDisplayName,
                    text: budgetNotes.trim() || null,
                })
                : (budgetNotes.trim() ? budgetNotes.trim() : null);

            const insertPayload: Record<string, unknown> = {
                amount: amountNum,
                target_date: budgetDate,
                status: selectedBuyerId ? 'pending_acceptance' : budgetStatus,
                notes: notesPayload,
                ...(selectedBuyerId
                    ? {
                        buyer_id: buyerProfileId,
                        buyer_name: buyerDisplayName,
                        rollover_in_amount: rolloverInAmount,
                        rollover_streak_days: rolloverStreakDays,
                    }
                    : {}),
            };

            const { error } = await supabase
                .from('cash_budgets')
                .insert([insertPayload]);

            if (error) throw error;

            setBudgetAmount('');
            setBudgetNotes('');
            setSelectedBuyerId('');
            setShowModal(false);
            await fetchData();
        } catch (err: any) {
            setModalError(err.message || 'Error al crear el presupuesto');
        } finally {
            setSubmitting(false);
        }
    };

    const handleCloseBudget = async (id: string) => {
        if (!confirm('¿Desea cerrar formalmente este presupuesto diario?')) return;
        try {
            const { error } = await supabase.from('cash_budgets').update({ status: 'closed' }).eq('id', id);
            if (error) throw error;
            await fetchData();
        } catch (err: any) {
            alert('Error al cerrar presupuesto: ' + err.message);
        }
    };

    const handleVerifyCloseBudget = async (b: BudgetRecord) => {
        const ret = Number(b.declared_return_amount) || 0;
        const roll = Number(b.declared_rollover_amount) || 0;
        if (
            !confirm(
                `¿Confirmar recepción física del billete y sellar cierre?\n\nComprador: ${b.buyer_name || 'Comprador'}\nDevolución física declarada: ${formatMoney(ret)}\nArrastre para mañana: ${formatMoney(roll)}`
            )
        ) {
            return;
        }
        try {
            const { data: authData } = await supabase.auth.getUser();
            const { error } = await supabase
                .from('cash_budgets')
                .update({
                    status: 'closed_verified',
                    closed_verified_at: new Date().toISOString(),
                    closed_verified_by: authData?.user?.id || null,
                })
                .eq('id', b.id);
            if (error) throw error;
            await fetchData();
        } catch (err: any) {
            alert('Error al verificar cierre: ' + (err?.message || err));
        }
    };

    if (!mounted) return null;

    // Real dynamic calculations
    const todayStr = getBogotaDateString();
    const todayBudgets = budgets.filter(b => b.target_date === todayStr && isActiveCashBudgetStatus(b.status));
    const presupuestoHoy = todayBudgets.reduce((sum, b) => sum + (Number(b.amount) || 0) + (Number(b.rollover_in_amount) || 0), 0);
    const remanentePlaza = presupuestoHoy - todayExecuted;

    const pendientesAutorizar = budgets
        .filter(b => b.status === 'pending' || b.status === 'pending_acceptance')
        .reduce((sum, b) => sum + (Number(b.amount) || 0) + (Number(b.rollover_in_amount) || 0), 0);

    // Provider Claims Metrics (Escenario 256)
    const pendingClaims = claims.filter(c => !c.isSettled);
    const totalPendingClaimsCoQ = pendingClaims.reduce((sum, c) => sum + (Number(c.coqAmount) || 0), 0);
    const countPendingClaims = pendingClaims.length;

    const stats = [
        { 
            label: 'Presupuesto Hoy', 
            value: presupuestoHoy > 0 ? formatMoney(presupuestoHoy) : 'Sin Asignar', 
            icon: <Wallet size={18} strokeWidth={1.5} style={{ color: THEME.colors.primary }} />, 
            color: presupuestoHoy > 0 ? THEME.colors.primary : '#D97706',
            helper: `${todayBudgets.length} asignaciones autorizadas`
        },
        { 
            label: 'Ejecutado en Plaza', 
            value: formatMoney(todayExecuted), 
            icon: <Banknote size={18} strokeWidth={1.5} style={{ color: THEME.colors.textMain }} />, 
            color: THEME.colors.textMain,
            helper: 'Compras Plaza + Gastos Ops'
        },
        { 
            label: 'Saldo Remanente', 
            value: formatMoney(remanentePlaza), 
            icon: <Coins size={18} strokeWidth={1.5} style={{ color: remanentePlaza < 300000 && presupuestoHoy > 0 ? '#DC2626' : '#16A34A' }} />, 
            color: remanentePlaza < 300000 && presupuestoHoy > 0 ? '#DC2626' : '#16A34A',
            helper: remanentePlaza < 300000 && presupuestoHoy > 0 ? 'Liquidez crítica' : 'Fondo disponible'
        },
        { 
            label: 'Bolsas Pendientes', 
            value: formatMoney(pendientesAutorizar), 
            icon: <Clock size={18} strokeWidth={1.5} style={{ color: '#D97706' }} />, 
            color: '#D97706',
            helper: `${budgets.filter(b => b.status === 'pending' || b.status === 'pending_acceptance').length} bolsas por aceptar / aprobar`
        },
        { 
            label: 'Por Cobrar Proveedores (CoQ)', 
            value: formatMoney(totalPendingClaimsCoQ), 
            icon: <ShieldAlert size={18} strokeWidth={1.5} style={{ color: totalPendingClaimsCoQ > 0 ? '#D97706' : THEME.colors.primary }} />, 
            color: totalPendingClaimsCoQ > 0 ? '#D97706' : THEME.colors.primary,
            helper: `${countPendingClaims} casos QC pendientes de cruce`
        }
    ];

    const actionRequiredBudgets = budgets.filter(
        (b) => b.status === 'pending_close' || b.status === 'disputed'
    );

    return (
        <main style={{ minHeight: '100vh', backgroundColor: THEME.colors.background, fontFamily: THEME.typography?.fontFamilyMain || 'var(--font-outfit), sans-serif' }}>
            
            <div style={{ padding: '1.25rem 1.75rem 2.5rem', maxWidth: '1600px', margin: '0 auto' }}>
                
                {/* Sticky Header with Switcher Tabs */}
                <header style={{ position: 'sticky', top: '85px', zIndex: 25, backgroundColor: THEME.colors.background, paddingTop: '0.5rem', paddingBottom: '0.9rem', marginBottom: '1.15rem', borderBottom: `1px solid ${THEME.colors.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '1rem' }}>
                    <div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', color: THEME.colors.textSecondary, fontSize: '0.85rem', fontWeight: '600', marginBottom: '0.5rem' }}>
                            <Link href="/admin/procurement" style={{ color: THEME.colors.textSecondary, textDecoration: 'none' }}>Compras 360</Link>
                            <ChevronRight size={12} strokeWidth={1.5} />
                            <span style={{ color: THEME.colors.primary }}>Tesorería & Presupuestos</span>
                        </div>
                        <h1 style={{ fontSize: '2.1rem', fontWeight: '800', color: THEME.colors.textMain, letterSpacing: '-0.025em', margin: 0 }}>
                            Gestión de <span style={{ color: THEME.colors.primary }}>Tesorería</span>
                        </h1>
                    </div>

                    {/* Middle: Dedicated Navigation Switcher (Escenario 256) */}
                    <div style={{ display: 'flex', backgroundColor: '#E2E8F0', padding: '3px', borderRadius: '10px', gap: '3px' }}>
                        <button
                            type="button"
                            onClick={() => setActiveTab('budgets')}
                            style={{
                                padding: '6px 14px',
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: activeTab === 'budgets' ? 'white' : 'transparent',
                                color: activeTab === 'budgets' ? '#0F172A' : '#64748B',
                                fontWeight: '800',
                                fontSize: '0.80rem',
                                cursor: 'pointer',
                                boxShadow: activeTab === 'budgets' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                transition: 'all 0.15s ease'
                            }}
                        >
                            <Wallet size={15} style={{ color: activeTab === 'budgets' ? THEME.colors.primary : '#64748B' }} />
                            <span>Presupuestos de Plaza</span>
                        </button>

                        <button
                            type="button"
                            onClick={() => setActiveTab('claims')}
                            style={{
                                padding: '6px 14px',
                                borderRadius: '8px',
                                border: 'none',
                                backgroundColor: activeTab === 'claims' ? 'white' : 'transparent',
                                color: activeTab === 'claims' ? '#0F172A' : '#64748B',
                                fontWeight: '800',
                                fontSize: '0.80rem',
                                cursor: 'pointer',
                                boxShadow: activeTab === 'claims' ? '0 1px 3px rgba(0,0,0,0.1)' : 'none',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '6px',
                                transition: 'all 0.15s ease'
                            }}
                        >
                            <ShieldAlert size={15} style={{ color: countPendingClaims > 0 ? '#D97706' : '#64748B' }} />
                            <span>Reclamaciones a Proveedores</span>
                            {countPendingClaims > 0 && (
                                <span style={{
                                    backgroundColor: '#FEF3C7',
                                    color: '#92400E',
                                    border: '1px solid #FDE68A',
                                    padding: '1px 6px',
                                    borderRadius: '99px',
                                    fontSize: '0.66rem',
                                    fontWeight: '900'
                                }}>
                                    {countPendingClaims}
                                </span>
                            )}
                        </button>
                    </div>

                    {/* Actions */}
                    <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center' }}>
                        <Link 
                            href="/admin/procurement/cash"
                            style={{ 
                                padding: '0.65rem 1.15rem', borderRadius: THEME.radius.md, backgroundColor: 'white',
                                color: THEME.colors.textMain, border: `1px solid ${THEME.colors.border}`, fontWeight: '700',
                                textDecoration: 'none', display: 'flex', alignItems: 'center', gap: '0.5rem', fontSize: '0.85rem',
                                boxShadow: THEME.shadow.sm
                            }}
                        >
                            <Coins size={16} strokeWidth={1.5} style={{ color: THEME.colors.primary }} /> Ver Caja Menor
                        </Link>
                        <button 
                            onClick={() => { setModalError(null); setShowModal(true); }}
                            style={{ 
                                padding: '0.65rem 1.25rem', borderRadius: THEME.radius.md, backgroundColor: THEME.colors.primary, 
                                color: 'white', border: 'none', fontWeight: '700', cursor: 'pointer', 
                                display: 'flex', alignItems: 'center', gap: '0.5rem', transition: 'background-color 0.2s',
                                fontSize: '0.88rem', boxShadow: '0 2px 8px rgba(16, 185, 129, 0.2)'
                            }}
                            onMouseOver={e => e.currentTarget.style.backgroundColor = THEME.colors.primaryHover}
                            onMouseOut={e => e.currentTarget.style.backgroundColor = THEME.colors.primary}
                        >
                            <Plus size={16} strokeWidth={2} /> Asignar Presupuesto
                        </button>
                    </div>
                </header>

                {/* Feedback Toast */}
                {settlementSuccessMsg && (
                    <div style={{
                        marginBottom: '1.25rem',
                        padding: '0.75rem 1.25rem',
                        backgroundColor: '#ECFDF5',
                        border: '1px solid #A7F3D0',
                        borderRadius: '10px',
                        color: '#065F46',
                        fontSize: '0.84rem',
                        fontWeight: '700',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '8px',
                        boxShadow: '0 2px 6px rgba(13, 122, 87, 0.1)'
                    }}>
                        <CheckCircle2 size={18} color="#059669" />
                        <span>{settlementSuccessMsg}</span>
                    </div>
                )}

                {/* Banda Financiera Única (Sin truncamiento, tabular-nums) */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.85rem', marginBottom: '1.35rem' }}>
                    {stats.map((stat, i) => (
                        <div key={i} style={{ 
                            backgroundColor: THEME.colors.surface, padding: '1rem 1.15rem', borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.border}`,
                            display: 'flex', alignItems: 'center', gap: '0.85rem', boxShadow: THEME.shadow.sm
                        }}>
                            <div style={{ backgroundColor: THEME.colors.background, width: '40px', height: '40px', borderRadius: THEME.radius.sm, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                                {stat.icon}
                            </div>
                            <div style={{ minWidth: 0 }}>
                                <div style={{ fontSize: '0.68rem', fontWeight: '800', color: THEME.colors.textSecondary, textTransform: 'uppercase', letterSpacing: '0.03em' }}>{stat.label}</div>
                                <div style={{ fontSize: '1.22rem', fontWeight: '800', color: stat.color, margin: '2px 0', fontVariantNumeric: 'tabular-nums' }}>{stat.value}</div>
                                <div style={{ fontSize: '0.70rem', color: THEME.colors.textSecondary, fontWeight: '500' }}>{stat.helper}</div>
                            </div>
                        </div>
                    ))}
                </div>

                {/* TAB 1: Budgets & Plaza Cash Management (100% ancho) */}
                {activeTab === 'budgets' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>

                        {actionRequiredBudgets.length > 0 && (
                            <div style={{
                                padding: '0.85rem 1.15rem',
                                borderRadius: THEME.radius.md,
                                backgroundColor: '#FFFBEB',
                                border: '1px solid #FDE68A',
                                display: 'flex',
                                justifyContent: 'space-between',
                                alignItems: 'center',
                                flexWrap: 'wrap',
                                gap: '0.75rem'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.6rem', color: '#92400E', fontSize: '0.84rem', fontWeight: '800' }}>
                                    <AlertTriangle size={17} color="#D97706" />
                                    <span>
                                        Requiere Acción de Tesorería Hoy: {actionRequiredBudgets.filter(b => b.status === 'pending_close').length} cierres por contar billete y {actionRequiredBudgets.filter(b => b.status === 'disputed').length} diferencias reportadas.
                                    </span>
                                </div>
                            </div>
                        )}

                        <div style={{
                            padding: '0.6rem 1rem',
                            borderRadius: THEME.radius.sm,
                            backgroundColor: '#ECFDF5',
                            border: '1px solid #A7F3D0',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '0.75rem',
                            fontSize: '0.76rem',
                            color: '#065F46'
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', fontWeight: '600' }}>
                                <Banknote size={15} color="#0D7A57" />
                                <span><strong>Circuito de Efectivo & Regla D+0:</strong> Todo presupuesto autorizado habilita la terminal /ops/compras y exige conciliación física al cierre de plaza (05:00 AM).</span>
                            </div>
                            <Link href="/admin/procurement/cash" style={{ color: '#047857', fontWeight: '800', textDecoration: 'none', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                                <span>Ir a Caja Menor & Gastos</span>
                                <ArrowRight size={13} />
                            </Link>
                        </div>
                        
                        {/* Activity List 100% Width */}
                        <div style={{ backgroundColor: THEME.colors.surface, borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.border}`, overflow: 'hidden', boxShadow: THEME.shadow.sm }}>
                            <div style={{ padding: '1.1rem 1.5rem', borderBottom: `1px solid ${THEME.colors.border}`, display: 'flex', flexDirection: 'column', gap: '0.85rem' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.75rem' }}>
                                    <div>
                                        <h2 style={{ fontSize: '1.08rem', fontWeight: '800', color: THEME.colors.textMain, margin: 0 }}>Historial de Presupuestos de Plaza (Partida Doble)</h2>
                                        <p style={{ fontSize: '0.75rem', color: THEME.colors.textSecondary, margin: '2px 0 0 0' }}>Bolsas de efectivo asignadas por comprador con trazabilidad de arrastre y cierre físico.</p>
                                    </div>
                                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '8px', padding: '0.35rem 0.75rem', borderRadius: '99px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', fontSize: '0.76rem', fontWeight: '800', color: '#065F46', fontVariantNumeric: 'tabular-nums' }}>
                                        <span>{filteredBudgets.length} bolsas</span>
                                        <span>·</span>
                                        <span>{formatMoney(filteredBudgetsTotal)}</span>
                                    </div>
                                </div>

                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '0.65rem' }}>
                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                        {([
                                            { id: 'today', label: 'Hoy', from: todayStr, to: todayStr },
                                            { id: '7d', label: '7 días', from: addBogotaDays(todayStr, -6), to: todayStr },
                                            { id: '30d', label: '30 días', from: addBogotaDays(todayStr, -29), to: todayStr },
                                            { id: 'all', label: 'Todo', from: '', to: '' },
                                        ] as const).map((preset) => {
                                            const active = budgetDatePreset === preset.id;
                                            return (
                                                <button
                                                    key={preset.id}
                                                    type="button"
                                                    onClick={() => {
                                                        setBudgetDatePreset(preset.id);
                                                        setBudgetDateFrom(preset.from);
                                                        setBudgetDateTo(preset.to);
                                                    }}
                                                    style={{
                                                        padding: '0.35rem 0.7rem',
                                                        borderRadius: '8px',
                                                        fontSize: '0.74rem',
                                                        fontWeight: '800',
                                                        border: active ? `1.5px solid ${THEME.colors.primary}` : `1px solid ${THEME.colors.border}`,
                                                        backgroundColor: active ? '#ECFDF5' : 'white',
                                                        color: active ? THEME.colors.primary : THEME.colors.textSecondary,
                                                        cursor: 'pointer',
                                                    }}
                                                >
                                                    {preset.label}
                                                </button>
                                            );
                                        })}

                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', marginLeft: '4px' }}>
                                            <span style={{ fontSize: '0.72rem', fontWeight: '700', color: THEME.colors.textSecondary }}>Desde</span>
                                            <input
                                                type="date"
                                                value={budgetDateFrom}
                                                onChange={(e) => {
                                                    setBudgetDatePreset('custom');
                                                    setBudgetDateFrom(e.target.value);
                                                }}
                                                style={{ padding: '0.32rem 0.5rem', borderRadius: '6px', border: `1px solid ${THEME.colors.border}`, backgroundColor: THEME.colors.background, fontSize: '0.76rem', fontWeight: '600', color: THEME.colors.textMain }}
                                            />
                                            <span style={{ fontSize: '0.72rem', fontWeight: '700', color: THEME.colors.textSecondary }}>Hasta</span>
                                            <input
                                                type="date"
                                                value={budgetDateTo}
                                                onChange={(e) => {
                                                    setBudgetDatePreset('custom');
                                                    setBudgetDateTo(e.target.value);
                                                }}
                                                style={{ padding: '0.32rem 0.5rem', borderRadius: '6px', border: `1px solid ${THEME.colors.border}`, backgroundColor: THEME.colors.background, fontSize: '0.76rem', fontWeight: '600', color: THEME.colors.textMain }}
                                            />
                                        </div>
                                    </div>

                                    <div style={{ position: 'relative', minWidth: '280px', flex: '0 1 340px' }}>
                                        <Search size={14} strokeWidth={1.5} style={{ position: 'absolute', left: '0.75rem', top: '50%', transform: 'translateY(-50%)', color: THEME.colors.textSecondary }} />
                                        <input 
                                            placeholder="Buscar por fecha, comprador o notas..." 
                                            value={searchQuery}
                                            onChange={(e) => setSearchQuery(e.target.value)}
                                            style={{ width: '100%', padding: '0.45rem 0.75rem 0.45rem 2rem', borderRadius: THEME.radius.sm, border: `1px solid ${THEME.colors.border}`, backgroundColor: THEME.colors.background, fontSize: '0.82rem', color: THEME.colors.textMain, outline: 'none' }} 
                                        />
                                    </div>
                                </div>
                            </div>

                            {loading ? (
                                <div style={{ padding: '4rem', textAlign: 'center', color: THEME.colors.textSecondary, fontWeight: '500' }}>
                                    <Loader2 className="animate-spin" size={24} style={{ margin: '0 auto 0.5rem auto', color: THEME.colors.primary }} />
                                    Cargando presupuestos de tesorería...
                                </div>
                            ) : filteredBudgets.length === 0 ? (
                                <div style={{ padding: '4rem', textAlign: 'center' }}>
                                    <AlertCircle size={36} strokeWidth={1.5} color={THEME.colors.textSecondary} style={{ margin: '0 auto 1rem auto' }} />
                                    <div style={{ fontSize: '1rem', fontWeight: '700', color: THEME.colors.textMain }}>No hay presupuestos registrados</div>
                                    <div style={{ fontSize: '0.8rem', color: THEME.colors.textSecondary, marginTop: '4px' }}>
                                        Haz clic en "Asignar Presupuesto" para habilitar efectivo a las cuadrillas de plaza.
                                    </div>
                                </div>
                            ) : (
                                <div style={{ overflowX: 'auto', maxHeight: '62vh' }}>
                                <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                    <thead style={{ position: 'sticky', top: 0, zIndex: 5, backgroundColor: THEME.colors.background }}>
                                        <tr style={{ borderBottom: `1px solid ${THEME.colors.border}` }}>
                                            <th style={{ padding: '0.75rem 1.5rem', textAlign: 'left', fontSize: '0.75rem', fontWeight: '700', color: THEME.colors.textSecondary }}>FECHA & COMPRADOR</th>
                                            <th style={{ padding: '0.75rem 1.5rem', textAlign: 'left', fontSize: '0.75rem', fontWeight: '700', color: THEME.colors.textSecondary }}>ESTADO</th>
                                            <th style={{ padding: '0.75rem 1.5rem', textAlign: 'left', fontSize: '0.75rem', fontWeight: '700', color: THEME.colors.textSecondary }}>OBSERVACIONES</th>
                                            <th style={{ padding: '0.75rem 1.5rem', textAlign: 'right', fontSize: '0.75rem', fontWeight: '700', color: THEME.colors.textSecondary }}>MONTO ASIGNADO</th>
                                            <th style={{ padding: '0.75rem 1.5rem', textAlign: 'right', fontSize: '0.75rem', fontWeight: '700', color: THEME.colors.textSecondary }}>ACCIÓN</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {filteredBudgets.map((b) => (
                                            <tr key={b.id} style={{ borderBottom: `1px solid ${THEME.colors.border}`, transition: 'background-color 0.15s' }}>
                                                <td style={{ padding: '1rem 1.5rem', fontSize: '0.88rem', fontWeight: '600', color: THEME.colors.textMain }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
                                                        <Calendar size={14} strokeWidth={1.5} color={THEME.colors.textSecondary} />
                                                        {b.target_date}
                                                    </div>
                                                    {b.buyer_name && (
                                                        <div style={{ fontSize: '0.72rem', color: THEME.colors.primary, fontWeight: '700', marginTop: '2px' }}>
                                                            {b.buyer_name}
                                                            {(Number(b.rollover_in_amount) || 0) > 0 && ` · Arrastre: ${formatMoney(Number(b.rollover_in_amount))}`}
                                                        </div>
                                                    )}
                                                </td>
                                                <td style={{ padding: '1rem 1.5rem' }}>
                                                    {b.status === 'authorized' || b.status === 'accepted' ? (
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.2rem 0.6rem', borderRadius: '9999px', backgroundColor: '#DCFCE7', color: '#15803D', fontSize: '0.72rem', fontWeight: '700' }}>
                                                            <CheckCircle2 size={12} strokeWidth={2} /> {b.status === 'accepted' ? 'Aceptado' : 'Autorizado'}
                                                        </span>
                                                    ) : b.status === 'pending_acceptance' ? (
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.2rem 0.6rem', borderRadius: '9999px', backgroundColor: '#FEF3C7', color: '#B45309', fontSize: '0.72rem', fontWeight: '700' }}>
                                                            <Clock size={12} strokeWidth={2} /> Por Aceptar
                                                        </span>
                                                    ) : b.status === 'pending_close' ? (
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.2rem 0.6rem', borderRadius: '9999px', backgroundColor: '#E0F2FE', color: '#075985', fontSize: '0.72rem', fontWeight: '700' }}>
                                                            <Coins size={12} strokeWidth={2} /> Cierre Declarado
                                                        </span>
                                                    ) : b.status === 'disputed' ? (
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.2rem 0.6rem', borderRadius: '9999px', backgroundColor: '#FEE2E2', color: '#991B1B', fontSize: '0.72rem', fontWeight: '700' }}>
                                                            <AlertCircle size={12} strokeWidth={2} /> Disputado
                                                        </span>
                                                    ) : b.status === 'closed' || b.status === 'closed_verified' ? (
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.2rem 0.6rem', borderRadius: '9999px', backgroundColor: '#F1F5F9', color: '#64748B', fontSize: '0.72rem', fontWeight: '700' }}>
                                                            <Lock size={12} strokeWidth={2} /> {b.status === 'closed_verified' ? 'Verificado' : 'Cerrado'}
                                                        </span>
                                                    ) : (
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '0.35rem', padding: '0.2rem 0.6rem', borderRadius: '9999px', backgroundColor: '#FEF3C7', color: '#B45309', fontSize: '0.72rem', fontWeight: '700' }}>
                                                            <Clock size={12} strokeWidth={2} /> Pendiente
                                                        </span>
                                                    )}
                                                </td>
                                                <td style={{ padding: '1rem 1.5rem', fontSize: '0.8rem', color: THEME.colors.textSecondary, maxWidth: '260px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                    {b.dispute_note
                                                        ? `Disputa: ${b.dispute_note}`
                                                        : b.status === 'pending_close'
                                                            ? `Devuelve: ${formatMoney(Number(b.declared_return_amount) || 0)} · Arrastre: ${formatMoney(Number(b.declared_rollover_amount) || 0)}`
                                                            : (extractBudgetHumanNote(b.notes) || <span style={{ color: '#CBD5E1' }}>Sin notas</span>)}
                                                </td>
                                                <td style={{ padding: '1rem 1.5rem', textAlign: 'right', fontSize: '0.95rem', fontWeight: '800', color: THEME.colors.textMain, fontVariantNumeric: 'tabular-nums' }}>
                                                    {formatMoney(b.amount)}
                                                </td>
                                                <td style={{ padding: '1rem 1.5rem', textAlign: 'right' }}>
                                                    {b.status === 'pending_close' ? (
                                                        <button
                                                            onClick={() => handleVerifyCloseBudget(b)}
                                                            style={{
                                                                padding: '0.35rem 0.75rem',
                                                                fontSize: '0.72rem',
                                                                fontWeight: '800',
                                                                backgroundColor: '#0D7A57',
                                                                color: '#FFFFFF',
                                                                border: 'none',
                                                                borderRadius: THEME.radius.sm,
                                                                cursor: 'pointer'
                                                            }}
                                                            title="Verificar efectivo físico y sellar cierre"
                                                        >
                                                            Verificar Billete y Sellar Cierre
                                                        </button>
                                                    ) : (b.status === 'authorized' || b.status === 'accepted') && (
                                                        <button
                                                            onClick={() => handleCloseBudget(b.id)}
                                                            style={{
                                                                padding: '0.35rem 0.75rem',
                                                                fontSize: '0.72rem',
                                                                fontWeight: '700',
                                                                backgroundColor: '#F8FAFC',
                                                                color: '#475569',
                                                                border: '1px solid #CBD5E1',
                                                                borderRadius: THEME.radius.sm,
                                                                cursor: 'pointer'
                                                            }}
                                                            title="Cerrar bolsa y liquidar"
                                                        >
                                                            Cerrar
                                                        </button>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                                </div>
                            )}
                        </div>
                    </div>
                )}

                {/* TAB 2: Reclamaciones a Proveedores / CoQ Campo (Escenario 256) */}
                {activeTab === 'claims' && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
                        
                        {/* Control Bar: Omnibox & Filters */}
                        <div style={{
                            backgroundColor: 'white',
                            borderRadius: THEME.radius.md,
                            padding: '1rem 1.25rem',
                            border: `1px solid ${THEME.colors.border}`,
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            flexWrap: 'wrap',
                            gap: '1rem',
                            boxShadow: THEME.shadow.sm
                        }}>
                            {/* Filter Pills */}
                            <div style={{ display: 'flex', gap: '6px', alignItems: 'center', flexWrap: 'wrap' }}>
                                <button
                                    type="button"
                                    onClick={() => setClaimsStatusFilter('all')}
                                    style={{
                                        padding: '5px 12px',
                                        borderRadius: '8px',
                                        fontSize: '0.74rem',
                                        fontWeight: '800',
                                        border: claimsStatusFilter === 'all' ? '2px solid #0D7A57' : '1px solid #E2E8F0',
                                        backgroundColor: claimsStatusFilter === 'all' ? '#ECFDF5' : 'white',
                                        color: claimsStatusFilter === 'all' ? '#065F46' : '#64748B',
                                        cursor: 'pointer'
                                    }}
                                >
                                    Todos ({claims.length})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setClaimsStatusFilter('pending')}
                                    style={{
                                        padding: '5px 12px',
                                        borderRadius: '8px',
                                        fontSize: '0.74rem',
                                        fontWeight: '800',
                                        border: claimsStatusFilter === 'pending' ? '2px solid #D97706' : '1px solid #E2E8F0',
                                        backgroundColor: claimsStatusFilter === 'pending' ? '#FEF3C7' : 'white',
                                        color: claimsStatusFilter === 'pending' ? '#92400E' : '#64748B',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px'
                                    }}
                                >
                                    <AlertTriangle size={13} /> Pendientes de Cruce ({countPendingClaims})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setClaimsStatusFilter('settled')}
                                    style={{
                                        padding: '5px 12px',
                                        borderRadius: '8px',
                                        fontSize: '0.74rem',
                                        fontWeight: '800',
                                        border: claimsStatusFilter === 'settled' ? '2px solid #0D7A57' : '1px solid #E2E8F0',
                                        backgroundColor: claimsStatusFilter === 'settled' ? '#F0FDF4' : 'white',
                                        color: claimsStatusFilter === 'settled' ? '#047857' : '#64748B',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px'
                                    }}
                                >
                                    <CheckCircle2 size={13} /> Compensados ({claims.length - countPendingClaims})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setClaimsOnlyWithBalance((v) => !v)}
                                    style={{
                                        padding: '5px 12px',
                                        borderRadius: '8px',
                                        fontSize: '0.74rem',
                                        fontWeight: '800',
                                        border: claimsOnlyWithBalance ? '2px solid #BE123C' : '1px solid #E2E8F0',
                                        backgroundColor: claimsOnlyWithBalance ? '#FFF1F2' : 'white',
                                        color: claimsOnlyWithBalance ? '#BE123C' : '#64748B',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px'
                                    }}
                                >
                                    <Coins size={13} /> Solo con saldo &gt; $0
                                </button>
                            </div>

                            {/* Omnibox search */}
                            <div style={{ position: 'relative', minWidth: '320px', flex: '1', maxWidth: '450px' }}>
                                <Search size={14} style={{ position: 'absolute', left: '10px', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                                <input
                                    type="text"
                                    placeholder="Buscar por producto, folio, pedido, cliente o dictamen..."
                                    value={claimsSearchQuery}
                                    onChange={(e) => setClaimsSearchQuery(e.target.value)}
                                    style={{
                                        width: '100%',
                                        padding: '6px 12px 6px 32px',
                                        borderRadius: '8px',
                                        border: '1px solid #CBD5E1',
                                        fontSize: '0.80rem',
                                        outline: 'none',
                                        backgroundColor: '#F8FAFC'
                                    }}
                                />
                                {claimsSearchQuery && (
                                    <button
                                        type="button"
                                        onClick={() => setClaimsSearchQuery('')}
                                        style={{ position: 'absolute', right: '8px', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', padding: 0 }}
                                    >
                                        <X size={13} />
                                    </button>
                                )}
                            </div>
                        </div>

                        {/* Claims Grid / Gallery */}
                        {loading ? (
                            <div style={{ padding: '4rem', textAlign: 'center', backgroundColor: 'white', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
                                <Loader2 className="animate-spin" size={24} style={{ margin: '0 auto 0.5rem auto', color: THEME.colors.primary }} />
                                <p style={{ fontSize: '0.85rem', color: '#64748B', fontWeight: '600' }}>Cargando expediente de reclamaciones a proveedores...</p>
                            </div>
                        ) : filteredClaims.length === 0 ? (
                            <div style={{ padding: '4rem 2rem', textAlign: 'center', backgroundColor: 'white', borderRadius: '12px', border: '1px dashed #CBD5E1' }}>
                                <ShieldCheck size={40} style={{ margin: '0 auto 0.75rem auto', color: '#10B981' }} />
                                <h3 style={{ fontSize: '1.05rem', fontWeight: '800', color: '#1E293B', margin: '0 0 4px 0' }}>
                                    No hay reclamaciones de calidad pendientes
                                </h3>
                                <p style={{ fontSize: '0.78rem', color: '#64748B', maxWidth: '420px', margin: '0 auto' }}>
                                    Todas las no conformidades con proveedores agrícolas han sido cruzadas o no hay casos activos dictaminados en SAC.
                                </p>
                            </div>
                        ) : (
                            <div style={{ backgroundColor: THEME.colors.surface, borderRadius: THEME.radius.md, border: `1px solid ${THEME.colors.border}`, overflow: 'hidden', boxShadow: THEME.shadow.sm }}>
                                <div style={{ overflowX: 'auto', maxHeight: '62vh' }}>
                                    <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                        <thead style={{ position: 'sticky', top: 0, zIndex: 5, backgroundColor: THEME.colors.background }}>
                                            <tr style={{ borderBottom: `1px solid ${THEME.colors.border}` }}>
                                                <th style={{ padding: '0.75rem 1rem', textAlign: 'left', fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textSecondary, whiteSpace: 'nowrap' }}>RNC / PEDIDO</th>
                                                <th style={{ padding: '0.75rem 1rem', textAlign: 'left', fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textSecondary }}>CLIENTE</th>
                                                <th style={{ padding: '0.75rem 1rem', textAlign: 'left', fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textSecondary }}>PRODUCTO & DICTAMEN QC</th>
                                                <th style={{ padding: '0.75rem 1rem', textAlign: 'left', fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textSecondary, whiteSpace: 'nowrap' }}>AUDITOR</th>
                                                <th style={{ padding: '0.75rem 1rem', textAlign: 'right', fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textSecondary, whiteSpace: 'nowrap' }}>MONTO COQ</th>
                                                <th style={{ padding: '0.75rem 1rem', textAlign: 'left', fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textSecondary, whiteSpace: 'nowrap' }}>ESTADO</th>
                                                <th style={{ padding: '0.75rem 1rem', textAlign: 'right', fontSize: '0.72rem', fontWeight: '800', color: THEME.colors.textSecondary, whiteSpace: 'nowrap' }}>ACCIONES</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {filteredClaims.map((claim) => (
                                                <tr
                                                    key={claim.id}
                                                    style={{
                                                        borderBottom: `1px solid ${THEME.colors.border}`,
                                                        backgroundColor: !claim.isSettled && claim.coqAmount > 0 ? '#FFFDF7' : 'white',
                                                    }}
                                                >
                                                    <td style={{ padding: '0.75rem 1rem', verticalAlign: 'top', whiteSpace: 'nowrap' }}>
                                                        <div style={{ fontSize: '0.78rem', fontWeight: '900', color: '#0F172A' }}>
                                                            RNC #{claim.pqrId}
                                                        </div>
                                                        <div style={{ fontSize: '0.72rem', fontWeight: '600', color: '#64748B' }}>
                                                            Pedido #{claim.orderSequence}
                                                        </div>
                                                    </td>
                                                    <td style={{ padding: '0.75rem 1rem', verticalAlign: 'top', maxWidth: '220px' }}>
                                                        <div style={{ fontSize: '0.78rem', fontWeight: '700', color: '#1E293B', lineHeight: '1.3' }}>
                                                            {claim.clientName}
                                                        </div>
                                                    </td>
                                                    <td style={{ padding: '0.75rem 1rem', verticalAlign: 'top', maxWidth: '420px' }}>
                                                        <div style={{ display: 'flex', alignItems: 'flex-start', gap: '8px' }}>
                                                            {claim.primaryPhotoUrl && (
                                                                <a
                                                                    href={claim.primaryPhotoUrl}
                                                                    target="_blank"
                                                                    rel="noopener noreferrer"
                                                                    style={{ width: '36px', height: '36px', borderRadius: '6px', overflow: 'hidden', border: '1px solid #CBD5E1', flexShrink: 0, display: 'block' }}
                                                                    title="Ver evidencia fotográfica"
                                                                >
                                                                    <img src={claim.primaryPhotoUrl} alt={claim.productName} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                                                                </a>
                                                            )}
                                                            <div style={{ minWidth: 0 }}>
                                                                <div style={{ fontSize: '0.80rem', fontWeight: '800', color: '#0F172A' }}>
                                                                    {claim.productName}
                                                                    {claim.quantityReturned > 0 && (
                                                                        <span style={{ marginLeft: '6px', fontSize: '0.70rem', fontWeight: '700', color: '#0D7A57' }}>
                                                                            ({claim.quantityReturned} {claim.unit})
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                <div
                                                                    title={claim.qcJustification}
                                                                    style={{
                                                                        fontSize: '0.72rem',
                                                                        color: '#475569',
                                                                        lineHeight: '1.35',
                                                                        marginTop: '2px',
                                                                        display: '-webkit-box',
                                                                        WebkitLineClamp: 2,
                                                                        WebkitBoxOrient: 'vertical',
                                                                        overflow: 'hidden',
                                                                    }}
                                                                >
                                                                    {claim.qcJustification}
                                                                </div>
                                                            </div>
                                                        </div>
                                                    </td>
                                                    <td style={{ padding: '0.75rem 1rem', verticalAlign: 'top', fontSize: '0.74rem', fontWeight: '600', color: '#475569', whiteSpace: 'nowrap' }}>
                                                        {claim.auditorName}
                                                    </td>
                                                    <td style={{ padding: '0.75rem 1rem', verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' }}>
                                                        <span style={{ fontSize: '0.88rem', fontWeight: '900', color: claim.coqAmount > 0 ? '#BE123C' : '#64748B' }}>
                                                            {claim.coqAmount > 0 ? formatMoney(claim.coqAmount) : '$0 Exonerado'}
                                                        </span>
                                                    </td>
                                                    <td style={{ padding: '0.75rem 1rem', verticalAlign: 'top' }}>
                                                        {claim.isSettled ? (
                                                            <div>
                                                                <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.68rem', fontWeight: '800', color: '#065F46', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', padding: '2px 8px', borderRadius: '99px' }}>
                                                                    <CheckCircle2 size={11} /> Compensado
                                                                </span>
                                                                {claim.settlementData?.purchaseRef && (
                                                                    <div style={{ fontSize: '0.68rem', color: '#047857', marginTop: '3px', maxWidth: '180px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={claim.settlementData.purchaseRef}>
                                                                        {claim.settlementData.purchaseRef}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.68rem', fontWeight: '800', color: '#92400E', backgroundColor: '#FEF3C7', border: '1px solid #FDE68A', padding: '2px 8px', borderRadius: '99px', whiteSpace: 'nowrap' }}>
                                                                <Clock size={11} /> Pendiente
                                                            </span>
                                                        )}
                                                    </td>
                                                    <td style={{ padding: '0.75rem 1rem', verticalAlign: 'top', textAlign: 'right', whiteSpace: 'nowrap' }}>
                                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                            <Link
                                                                href={`/admin/customer-service/rnc/${claim.id}/print`}
                                                                target="_blank"
                                                                style={{
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '4px',
                                                                    fontSize: '0.72rem',
                                                                    fontWeight: '700',
                                                                    color: '#475569',
                                                                    textDecoration: 'none',
                                                                    padding: '4px 8px',
                                                                    borderRadius: '6px',
                                                                    border: '1px solid #CBD5E1',
                                                                    backgroundColor: 'white'
                                                                }}
                                                                title="Ver Reporte Oficial RNC con firmas"
                                                            >
                                                                <FileText size={12} /> PDF
                                                            </Link>
                                                            {!claim.isSettled && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => {
                                                                        setSelectedClaimForSettlement(claim);
                                                                        setSettlementPurchaseRef('');
                                                                        setSettlementNotes('');
                                                                    }}
                                                                    style={{
                                                                        display: 'inline-flex',
                                                                        alignItems: 'center',
                                                                        gap: '4px',
                                                                        fontSize: '0.72rem',
                                                                        fontWeight: '800',
                                                                        color: 'white',
                                                                        backgroundColor: '#0D7A57',
                                                                        border: 'none',
                                                                        padding: '5px 10px',
                                                                        borderRadius: '6px',
                                                                        cursor: 'pointer'
                                                                    }}
                                                                >
                                                                    <Check size={12} /> Aplicar Cruce
                                                                </button>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}

                    </div>
                )}

                {/* MODAL: REGISTRAR COMPENSACIÓN / CRUCE DE TESORERÍA */}
                {selectedClaimForSettlement && (
                    <div style={{
                        position: 'fixed',
                        inset: 0,
                        backgroundColor: 'rgba(0,0,0,0.6)',
                        zIndex: 9999,
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1rem'
                    }} onClick={() => setSelectedClaimForSettlement(null)}>
                        <div style={{
                            backgroundColor: 'white',
                            borderRadius: '16px',
                            border: '1px solid #CBD5E1',
                            maxWidth: '520px',
                            width: '100%',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
                            overflow: 'hidden'
                        }} onClick={e => e.stopPropagation()}>
                            
                            {/* Modal Header */}
                            <div style={{ padding: '1rem 1.25rem', borderBottom: '1px solid #E2E8F0', backgroundColor: '#F8FAFC', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: '#FEF3C7', border: '1px solid #FDE68A', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                                        <Coins size={16} color="#B45309" />
                                    </div>
                                    <div>
                                        <h3 style={{ margin: 0, fontSize: '0.94rem', fontWeight: '900', color: '#0F172A' }}>
                                            Compensar Novedad con Proveedor
                                        </h3>
                                        <div style={{ fontSize: '0.68rem', color: '#64748B' }}>
                                            RNC #{selectedClaimForSettlement.pqrId} • {selectedClaimForSettlement.productName}
                                        </div>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setSelectedClaimForSettlement(null)}
                                    style={{ background: 'none', border: 'none', cursor: 'pointer', padding: '4px', color: '#64748B' }}
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            {/* Modal Body */}
                            <div style={{ padding: '1.25rem', display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                
                                {/* Recovery Highlight Card */}
                                <div style={{
                                    backgroundColor: '#FEF2F2',
                                    border: '1px solid #FECACA',
                                    borderRadius: '10px',
                                    padding: '0.75rem 1rem',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center'
                                }}>
                                    <div>
                                        <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#991B1B', textTransform: 'uppercase' }}>
                                            Valor a Descontar / Compensar
                                        </span>
                                        <div style={{ fontSize: '0.74rem', color: '#7F1D1D' }}>
                                            {selectedClaimForSettlement.quantityReturned} {selectedClaimForSettlement.unit} de {selectedClaimForSettlement.productName}
                                        </div>
                                    </div>
                                    <div style={{ fontSize: '1.35rem', fontWeight: '900', color: '#991B1B' }}>
                                        {formatMoney(selectedClaimForSettlement.coqAmount)}
                                    </div>
                                </div>

                                {/* Form Fields */}
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: '800', color: '#334155', marginBottom: '4px' }}>
                                        Referencia de Compra / Pago en Plaza *
                                    </label>
                                    <input
                                        type="text"
                                        placeholder="Ej: Compra Plaza #1042 / Camión Don Pedro / Planilla 20-Oct"
                                        value={settlementPurchaseRef}
                                        onChange={e => setSettlementPurchaseRef(e.target.value)}
                                        style={{
                                            width: '100%',
                                            padding: '8px 10px',
                                            borderRadius: '8px',
                                            border: '1px solid #CBD5E1',
                                            fontSize: '0.80rem',
                                            outline: 'none',
                                            backgroundColor: '#F8FAFC'
                                        }}
                                    />
                                    <span style={{ fontSize: '0.65rem', color: '#64748B', display: 'block', marginTop: '2px' }}>
                                        Indica en qué compra o liquidación de Corabastos se dedujo este saldo.
                                    </span>
                                </div>

                                <div>
                                    <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: '800', color: '#334155', marginBottom: '4px' }}>
                                        Observaciones de Tesorería & Finanzas
                                    </label>
                                    <textarea
                                        rows={3}
                                        placeholder="Ej: Se descontaron $192.000 COP directamente de la pesada final de cebolla. Proveedor enterado y de acuerdo con el RNC."
                                        value={settlementNotes}
                                        onChange={e => setSettlementNotes(e.target.value)}
                                        style={{
                                            width: '100%',
                                            padding: '8px 10px',
                                            borderRadius: '8px',
                                            border: '1px solid #CBD5E1',
                                            fontSize: '0.80rem',
                                            outline: 'none',
                                            resize: 'none',
                                            backgroundColor: '#F8FAFC'
                                        }}
                                    />
                                </div>
                            </div>

                            {/* Modal Footer */}
                            <div style={{ padding: '0.75rem 1.25rem', borderTop: '1px solid #E2E8F0', backgroundColor: '#F8FAFC', display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                                <button
                                    type="button"
                                    onClick={() => setSelectedClaimForSettlement(null)}
                                    style={{
                                        padding: '0.5rem 1rem',
                                        backgroundColor: 'white',
                                        border: '1px solid #CBD5E1',
                                        borderRadius: '8px',
                                        fontSize: '0.78rem',
                                        fontWeight: '700',
                                        color: '#475569',
                                        cursor: 'pointer'
                                    }}
                                >
                                    Cancelar
                                </button>
                                <button
                                    type="button"
                                    onClick={handleConfirmSettlement}
                                    disabled={settlingClaim}
                                    style={{
                                        padding: '0.5rem 1.25rem',
                                        backgroundColor: '#0D7A57',
                                        border: 'none',
                                        borderRadius: '8px',
                                        fontSize: '0.78rem',
                                        fontWeight: '800',
                                        color: 'white',
                                        cursor: settlingClaim ? 'not-allowed' : 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '6px',
                                        boxShadow: '0 2px 4px rgba(13, 122, 87, 0.25)'
                                    }}
                                >
                                    {settlingClaim ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                                    <span>Confirmar y Asentar Cruce</span>
                                </button>
                            </div>

                        </div>
                    </div>
                )}

                {/* MODAL: ASIGNAR PRESUPUESTO (PARTIDA DOBLE - SOLO COMPRADORES DE TRANSPORTE) */}
                {showModal && (
                    <div
                        style={{
                            position: 'fixed',
                            inset: 0,
                            backgroundColor: 'rgba(15, 23, 42, 0.58)',
                            backdropFilter: 'blur(3px)',
                            zIndex: 1000,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '1rem',
                        }}
                        onClick={() => setShowModal(false)}
                    >
                        <div
                            style={{
                                backgroundColor: THEME.colors.surface,
                                width: '100%',
                                maxWidth: '580px',
                                borderRadius: '16px',
                                boxShadow: '0 25px 50px -12px rgba(15, 23, 42, 0.35)',
                                border: `1px solid ${THEME.colors.border}`,
                                overflow: 'visible',
                            }}
                            onClick={(e) => e.stopPropagation()}
                        >
                            {/* Modal Header */}
                            <div
                                style={{
                                    padding: '1.1rem 1.5rem',
                                    borderBottom: `1px solid ${THEME.colors.border}`,
                                    backgroundColor: '#F8FAFC',
                                    borderTopLeftRadius: '16px',
                                    borderTopRightRadius: '16px',
                                    display: 'flex',
                                    justifyContent: 'space-between',
                                    alignItems: 'center',
                                }}
                            >
                                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                                    <div
                                        style={{
                                            width: '36px',
                                            height: '36px',
                                            borderRadius: '10px',
                                            backgroundColor: '#ECFDF5',
                                            border: '1px solid #A7F3D0',
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                        }}
                                    >
                                        <Wallet size={18} style={{ color: THEME.colors.primary }} />
                                    </div>
                                    <div>
                                        <h3 style={{ fontSize: '1.05rem', fontWeight: '800', color: THEME.colors.textMain, margin: 0 }}>
                                            Asignar Efectivo a Comprador
                                        </h3>
                                        <div style={{ fontSize: '0.72rem', color: THEME.colors.textSecondary }}>
                                            Partida doble · Solo compradores designados en Transporte
                                        </div>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setShowModal(false)}
                                    style={{ background: 'none', border: 'none', color: THEME.colors.textSecondary, cursor: 'pointer', padding: '0.25rem' }}
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            <form onSubmit={handleCreateBudget} style={{ padding: '1.35rem 1.5rem' }}>
                                {modalError && (
                                    <div style={{ padding: '0.75rem 1rem', backgroundColor: '#FEF2F2', border: '1px solid #FCA5A5', borderRadius: THEME.radius.sm, color: '#DC2626', fontSize: '0.82rem', marginBottom: '1rem', fontWeight: '600' }}>
                                        {modalError}
                                    </div>
                                )}

                                {buyers.length === 0 ? (
                                    <div
                                        style={{
                                            padding: '1rem',
                                            borderRadius: '10px',
                                            backgroundColor: '#FFFBEB',
                                            border: '1px solid #FDE68A',
                                            color: '#92400E',
                                            fontSize: '0.82rem',
                                            marginBottom: '1.25rem',
                                        }}
                                    >
                                        <div style={{ fontWeight: '800', marginBottom: '4px' }}>
                                            No hay compradores asignados todavía
                                        </div>
                                        <div style={{ marginBottom: '0.65rem' }}>
                                            Primero designa quién compra cada lista en <strong>Transporte → Compras & Caja</strong> para habilitar entregas de efectivo.
                                        </div>
                                        <Link
                                            href="/admin/transport?tab=procurement_cash"
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                                padding: '0.45rem 0.85rem',
                                                borderRadius: '8px',
                                                backgroundColor: THEME.colors.primary,
                                                color: 'white',
                                                fontWeight: '700',
                                                fontSize: '0.78rem',
                                                textDecoration: 'none',
                                            }}
                                        >
                                            <ExternalLink size={13} /> Ir a Transporte → Compras & Caja
                                        </Link>
                                    </div>
                                ) : (
                                    <div style={{ marginBottom: '1.15rem', position: 'relative' }}>
                                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: THEME.colors.textMain, marginBottom: '0.4rem' }}>
                                            Comprador Habilitado *
                                        </label>
                                        {(() => {
                                            const selectedBuyerObj = buyers.find((b) => b.id === selectedBuyerId) || null;
                                            const selectedLabel = selectedBuyerObj
                                                ? `${(selectedBuyerObj.contact_name || selectedBuyerObj.company_name || selectedBuyerObj.email || 'Comprador').trim()} (${selectedBuyerObj.role || 'Comprador'})`
                                                : '';
                                            const norm = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
                                            const filteredBuyers = buyers.filter((b) => {
                                                const q = norm(buyerSearchQuery);
                                                if (!q) return true;
                                                const hay = norm(`${b.contact_name || ''} ${b.company_name || ''} ${b.email || ''} ${b.role || ''} ${(b.sublists || []).join(' ')}`);
                                                return hay.includes(q);
                                            });
                                            return (
                                                <div style={{ position: 'relative' }}>
                                                    <Search size={15} style={{ position: 'absolute', left: '0.85rem', top: '50%', transform: 'translateY(-50%)', color: THEME.colors.textSecondary, pointerEvents: 'none' }} />
                                                    <input
                                                        type="text"
                                                        value={showBuyerDropdown ? buyerSearchQuery : selectedLabel}
                                                        placeholder="Buscar comprador o sublista..."
                                                        onFocus={() => {
                                                            setBuyerSearchQuery('');
                                                            setShowBuyerDropdown(true);
                                                            setBuyerActiveIdx(0);
                                                        }}
                                                        onBlur={() => setTimeout(() => {
                                                            setShowBuyerDropdown(false);
                                                            setBuyerActiveIdx(-1);
                                                        }, 180)}
                                                        onChange={(e) => {
                                                            setBuyerSearchQuery(e.target.value);
                                                            setShowBuyerDropdown(true);
                                                            setBuyerActiveIdx(0);
                                                        }}
                                                        onKeyDown={(e) => {
                                                            if (!showBuyerDropdown) {
                                                                if (e.key === 'ArrowDown') {
                                                                    setShowBuyerDropdown(true);
                                                                    setBuyerActiveIdx(0);
                                                                }
                                                                return;
                                                            }
                                                            if (filteredBuyers.length === 0) return;
                                                            if (e.key === 'ArrowDown') {
                                                                e.preventDefault();
                                                                setBuyerActiveIdx((prev) => (prev + 1) % filteredBuyers.length);
                                                            } else if (e.key === 'ArrowUp') {
                                                                e.preventDefault();
                                                                setBuyerActiveIdx((prev) => (prev - 1 + filteredBuyers.length) % filteredBuyers.length);
                                                            } else if (e.key === 'Enter' && buyerActiveIdx >= 0 && filteredBuyers[buyerActiveIdx]) {
                                                                e.preventDefault();
                                                                setSelectedBuyerId(filteredBuyers[buyerActiveIdx].id);
                                                                setBuyerSearchQuery('');
                                                                setBudgetStatus('pending_acceptance');
                                                                setShowBuyerDropdown(false);
                                                            } else if (e.key === 'Escape') {
                                                                setShowBuyerDropdown(false);
                                                            }
                                                        }}
                                                        style={{
                                                            width: '100%',
                                                            padding: '0.72rem 2.2rem 0.72rem 2.3rem',
                                                            borderRadius: '10px',
                                                            border: `1.5px solid ${showBuyerDropdown ? THEME.colors.primary : THEME.colors.border}`,
                                                            backgroundColor: 'white',
                                                            fontSize: '0.88rem',
                                                            color: THEME.colors.textMain,
                                                            outline: 'none',
                                                            fontWeight: '600',
                                                        }}
                                                    />
                                                    {selectedBuyerId && (
                                                        <button
                                                            type="button"
                                                            onMouseDown={(e) => {
                                                                e.preventDefault();
                                                                setSelectedBuyerId('');
                                                                setBuyerSearchQuery('');
                                                                setShowBuyerDropdown(false);
                                                            }}
                                                            style={{ position: 'absolute', right: '0.65rem', top: '50%', transform: 'translateY(-50%)', background: 'none', border: 'none', cursor: 'pointer', color: THEME.colors.textSecondary }}
                                                            title="Limpiar comprador"
                                                        >
                                                            <X size={15} />
                                                        </button>
                                                    )}
                                                    {showBuyerDropdown && (
                                                        <div style={{ position: 'absolute', top: 'calc(100% + 4px)', left: 0, right: 0, backgroundColor: 'white', border: `1px solid ${THEME.colors.border}`, borderRadius: '10px', boxShadow: '0 12px 28px rgba(15, 23, 42, 0.16)', zIndex: 60, maxHeight: '230px', overflowY: 'auto' }}>
                                                            {filteredBuyers.length === 0 ? (
                                                                <div style={{ padding: '0.75rem 0.9rem', fontSize: '0.8rem', color: THEME.colors.textSecondary }}>
                                                                    Ningún comprador habilitado coincide con "{buyerSearchQuery}".
                                                                </div>
                                                            ) : (
                                                                filteredBuyers.map((b, idx) => (
                                                                    <div
                                                                        key={b.id}
                                                                        onMouseDown={(e) => {
                                                                            e.preventDefault();
                                                                            setSelectedBuyerId(b.id);
                                                                            setBuyerSearchQuery('');
                                                                            setBudgetStatus('pending_acceptance');
                                                                            setShowBuyerDropdown(false);
                                                                        }}
                                                                        style={{
                                                                            padding: '0.65rem 0.9rem',
                                                                            fontSize: '0.84rem',
                                                                            cursor: 'pointer',
                                                                            backgroundColor: b.id === selectedBuyerId ? '#ECFDF5' : buyerActiveIdx === idx ? '#F8FAFC' : 'white',
                                                                            fontWeight: b.id === selectedBuyerId ? '800' : '600',
                                                                            color: THEME.colors.textMain,
                                                                            borderBottom: '1px solid #F1F5F9',
                                                                        }}
                                                                    >
                                                                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                                                            <span>{(b.contact_name || b.company_name || b.email || 'Comprador').trim()}</span>
                                                                            {b.isProfile === false && (
                                                                                <span style={{ fontSize: '0.66rem', fontWeight: '700', padding: '1px 6px', borderRadius: '99px', backgroundColor: '#FEF3C7', color: '#92400E' }}>
                                                                                    Sin cuenta onFRU
                                                                                </span>
                                                                            )}
                                                                        </div>
                                                                        {b.sublists && b.sublists.length > 0 && (
                                                                            <div style={{ fontSize: '0.7rem', color: '#047857', fontWeight: '700', marginTop: '2px' }}>
                                                                                Listas: {b.sublists.join(' · ')}
                                                                            </div>
                                                                        )}
                                                                    </div>
                                                                ))
                                                            )}
                                                        </div>
                                                    )}
                                                </div>
                                            );
                                        })()}
                                    </div>
                                )}

                                {(() => {
                                    const selectedBuyerObj = buyers.find((b) => b.id === selectedBuyerId);
                                    if (!selectedBuyerObj) return null;
                                    const buyerProfileId = selectedBuyerObj.isProfile !== false ? selectedBuyerId : null;
                                    const lastVerified = buyerProfileId
                                        ? budgets.find((b) => b.buyer_id === buyerProfileId && b.status === 'closed_verified')
                                        : null;
                                    const alreadyLoadedToday = buyerProfileId
                                        ? budgets.some((b) => b.buyer_id === buyerProfileId && b.target_date === budgetDate && (Number(b.rollover_in_amount) || 0) > 0)
                                        : false;
                                    const previewRollover =
                                        lastVerified && (Number(lastVerified.declared_rollover_amount) || 0) > 0 && !alreadyLoadedToday
                                            ? Number(lastVerified.declared_rollover_amount) || 0
                                            : 0;
                                    const previewDelivered = parseFloat(budgetAmount) || 0;
                                    return (
                                        <div
                                            style={{
                                                marginBottom: '1.1rem',
                                                padding: '0.75rem 0.95rem',
                                                borderRadius: '10px',
                                                backgroundColor: '#F0FDF4',
                                                border: '1px solid #BBF7D0',
                                                display: 'flex',
                                                justifyContent: 'space-between',
                                                alignItems: 'center',
                                                flexWrap: 'wrap',
                                                gap: '0.5rem',
                                                fontSize: '0.78rem',
                                                color: '#065F46',
                                            }}
                                        >
                                            <div>
                                                Arrastre previo: <strong>{formatMoney(previewRollover)}</strong> + Entrega hoy: <strong>{formatMoney(previewDelivered)}</strong>
                                            </div>
                                            <div style={{ fontWeight: '900', fontSize: '0.86rem', fontVariantNumeric: 'tabular-nums' }}>
                                                Saldo inicial: {formatMoney(previewRollover + previewDelivered)}
                                            </div>
                                        </div>
                                    );
                                })()}

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.9rem', marginBottom: '1.1rem' }}>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: THEME.colors.textMain, marginBottom: '0.4rem' }}>
                                            Monto a Entregar (COP) *
                                        </label>
                                        <div style={{ position: 'relative' }}>
                                            <span style={{ position: 'absolute', left: '0.9rem', top: '50%', transform: 'translateY(-50%)', fontWeight: '700', color: THEME.colors.textSecondary }}>$</span>
                                            <input
                                                type="number"
                                                step="1000"
                                                required
                                                placeholder="Ej: 5000000"
                                                value={budgetAmount}
                                                onChange={(e) => setBudgetAmount(e.target.value)}
                                                style={{ width: '100%', padding: '0.7rem 0.9rem 0.7rem 2rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, backgroundColor: THEME.colors.background, fontSize: '0.98rem', fontWeight: '800', color: THEME.colors.textMain, outline: 'none', fontVariantNumeric: 'tabular-nums' }}
                                            />
                                        </div>
                                    </div>

                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: THEME.colors.textMain, marginBottom: '0.4rem' }}>
                                            Fecha Operativa *
                                        </label>
                                        <input
                                            type="date"
                                            required
                                            value={budgetDate}
                                            onChange={(e) => setBudgetDate(e.target.value)}
                                            style={{ width: '100%', padding: '0.7rem 0.9rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, backgroundColor: THEME.colors.background, fontSize: '0.88rem', fontWeight: '700', color: THEME.colors.textMain, outline: 'none' }}
                                        />
                                    </div>
                                </div>

                                <div style={{ marginBottom: '1.25rem' }}>
                                    <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '800', color: THEME.colors.textMain, marginBottom: '0.4rem' }}>
                                        Observaciones de Asignación
                                    </label>
                                    <textarea
                                        rows={2}
                                        placeholder="Ej: Entrega en efectivo madrugada Corabastos"
                                        value={budgetNotes}
                                        onChange={(e) => setBudgetNotes(e.target.value)}
                                        style={{ width: '100%', padding: '0.7rem 0.9rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, backgroundColor: THEME.colors.background, fontSize: '0.85rem', color: THEME.colors.textMain, outline: 'none', resize: 'none' }}
                                    />
                                </div>

                                <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'space-between', alignItems: 'center', paddingTop: '0.85rem', borderTop: `1px solid ${THEME.colors.border}` }}>
                                    <span style={{ fontSize: '0.72rem', color: THEME.colors.textSecondary, fontWeight: '600' }}>
                                        Se crea en estado: <strong>Por Aceptar (Partida Doble)</strong>
                                    </span>
                                    <div style={{ display: 'flex', gap: '0.65rem' }}>
                                        <button
                                            type="button"
                                            onClick={() => setShowModal(false)}
                                            style={{ padding: '0.65rem 1.15rem', borderRadius: '10px', backgroundColor: 'transparent', color: THEME.colors.textSecondary, border: `1px solid ${THEME.colors.border}`, fontWeight: '700', cursor: 'pointer', fontSize: '0.85rem' }}
                                        >
                                            Cancelar
                                        </button>
                                        <button
                                            type="submit"
                                            disabled={submitting || buyers.length === 0}
                                            style={{ padding: '0.65rem 1.35rem', borderRadius: '10px', backgroundColor: THEME.colors.primary, color: 'white', border: 'none', fontWeight: '800', cursor: submitting || buyers.length === 0 ? 'not-allowed' : 'pointer', opacity: buyers.length === 0 ? 0.5 : 1, fontSize: '0.85rem', display: 'flex', alignItems: 'center', gap: '0.45rem' }}
                                        >
                                            {submitting ? <Loader2 size={16} className="animate-spin" /> : <Plus size={16} />}
                                            Entregar Efectivo
                                        </button>
                                    </div>
                                </div>
                            </form>

                        </div>
                    </div>
                )}

            </div>
        </main>
    );
}
