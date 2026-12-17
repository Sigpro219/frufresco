'use client';

import { supabase } from '@/lib/supabase';
import Link from 'next/link';
import React, { useState, useEffect, useMemo } from 'react';
import { Trash2, Inbox, Plus, ChevronRight, ChevronDown, ChevronUp, FileText, Search, X, Filter, Handshake, Calendar, Building2, CheckCircle2, AlertCircle, Loader2, RefreshCw, Copy, ArrowUpDown, ArrowUp, ArrowDown, Clock, GitBranch, Edit3, User, Bot, Wrench } from 'lucide-react';
import { THEME, formatMoney } from '@/lib/adminTheme';
import {
    checkClientAgreementConflicts,
    formatAgreementConflictPrompt,
    cleanupConflictingAgreementsForClients
} from '@/lib/commercial/agreementConflictGuard';
import { addBogotaDays, formatBogotaDate, getBogotaDateString } from '@/lib/dateUtils';
import { evaluateAgreementEffectiveWindow } from '@/lib/commercial/agreementEffectiveGuard';
import { PostCutoffExceptionModal } from '@/components/admin/commercial/PostCutoffExceptionModal';
import { consumeSystemExceptionClient } from '@/lib/audit/exceptionClient';

const getBogotaDateStr = (d: Date = new Date()): string => getBogotaDateString(d);

export default function QuotesListPage({ embedded = false }: { embedded?: boolean } = {}) {
    const [quotes, setQuotes] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [filterStatus, setFilterStatus] = useState<string>('all');
    const [sortField, setSortField] = useState<'quote_number' | 'created_at' | 'client_name' | 'model_snapshot_name' | 'total_amount' | 'status'>('created_at');
    const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
    const [collapsedThreads, setCollapsedThreads] = useState<Record<string, boolean>>({});
    const [threadSkuDiffs, setThreadSkuDiffs] = useState<Record<string, Array<{
        productId: string;
        name: string;
        basePrice: number;
        baseMargin: number;
        currentPrice: number;
        currentMargin: number;
        diffPrice: number;
    }>>>({});

    const toggleThreadExpand = (rootId: string) => {
        setCollapsedThreads(prev => ({ ...prev, [rootId]: !prev[rootId] }));
    };

    const handleSort = (field: 'quote_number' | 'created_at' | 'client_name' | 'model_snapshot_name' | 'total_amount' | 'status') => {
        if (sortField === field) {
            setSortDir(prev => (prev === 'asc' ? 'desc' : 'asc'));
        } else {
            setSortField(field);
            setSortDir(field === 'created_at' || field === 'total_amount' || field === 'quote_number' ? 'desc' : 'asc');
        }
    };

    // Estado para aprobación ágil directa a Acuerdo Comercial (Escenario 269 SDD)
    const [quoteToApprove, setQuoteToApprove] = useState<any | null>(null);
    const [approving, setApproving] = useState(false);
    const [approvalStartDate, setApprovalStartDate] = useState(() => getBogotaDateStr());
    const [approvalValidUntil, setApprovalValidUntil] = useState(() => {
        const d = new Date();
        d.setDate(d.getDate() + 30);
        return getBogotaDateStr(d);
    });
    const [presetDays, setPresetDays] = useState<number>(30);
    const [postCutoffModal, setPostCutoffModal] = useState<{
        isOpen: boolean;
        targetSummary: string;
        startDate: string;
        formattedTime: string;
        resolve: ((res: { proceed: boolean; exceptionId?: string | null; scheduleTomorrowDate?: string }) => void) | null;
    }>({
        isOpen: false,
        targetSummary: '',
        startDate: '',
        formattedTime: '',
        resolve: null,
    });
    const requestPostCutoffException = (params: {
        targetSummary: string;
        startDate: string;
        formattedTime: string;
    }) =>
        new Promise<{ proceed: boolean; exceptionId?: string | null; scheduleTomorrowDate?: string }>((resolve) => {
            setPostCutoffModal({ isOpen: true, ...params, resolve });
        });

    const handleOpenApproveModal = (quote: any) => {
        setQuoteToApprove(quote);
        const today = new Date();
        const start = getBogotaDateStr(today);
        setApprovalStartDate(start);
        const until = new Date(today);
        until.setDate(until.getDate() + 30);
        setApprovalValidUntil(getBogotaDateStr(until));
        setPresetDays(30);
    };

    const handleApplyPreset = (days: number) => {
        setPresetDays(days);
        setApprovalValidUntil(addBogotaDays(approvalStartDate || getBogotaDateString(), days));
    };

    const handleConfirmApprove = async () => {
        if (!quoteToApprove) return;
        setApproving(true);
        try {
            const today = new Date();
            const day = String(today.getDate()).padStart(2, '0');
            const month = String(today.getMonth() + 1).padStart(2, '0');
            const yr = String(today.getFullYear()).slice(-2);
            const clientName = quoteToApprove.client_name || quoteToApprove.profiles?.company_name || 'Cliente';
            const snapshotName = `${clientName} - Acuerdo ${day}-${month}-${yr}`;

            let effectiveStartDate = approvalStartDate || getBogotaDateString();
            const effectiveEval = evaluateAgreementEffectiveWindow(effectiveStartDate);
            let approvedExceptionId: string | null = null;
            if (effectiveEval.requiresPostCutoffWarning) {
                const gate = await requestPostCutoffException({
                    targetSummary: snapshotName,
                    startDate: effectiveStartDate,
                    formattedTime: effectiveEval.formattedTime,
                });
                if (!gate.proceed) {
                    setApproving(false);
                    return;
                }
                if (gate.scheduleTomorrowDate) {
                    effectiveStartDate = gate.scheduleTomorrowDate;
                    setApprovalStartDate(gate.scheduleTomorrowDate);
                } else {
                    approvedExceptionId = gate.exceptionId || null;
                }
            }

            // Portero Único de Conflictos + Limpieza Atómica Cross-Canal (Escenario 480)
            if (quoteToApprove.client_id) {
                const { conflicts } = await checkClientAgreementConflicts(supabase, [quoteToApprove.client_id], { excludeQuoteId: quoteToApprove.id });
                if (conflicts.length > 0 && !window.confirm(formatAgreementConflictPrompt(conflicts, snapshotName))) {
                    setApproving(false);
                    return;
                }
                await cleanupConflictingAgreementsForClients(supabase, [quoteToApprove.client_id], { keepQuoteId: quoteToApprove.id });
            }

            if (approvedExceptionId) {
                const consumed = await consumeSystemExceptionClient({
                    exceptionId: approvedExceptionId,
                    ruleCode: 'AGREEMENT_POST_1PM_CUTOFF',
                    targetEntityId: quoteToApprove.client_id || quoteToApprove.id,
                });
                if (!consumed.ok) {
                    throw new Error(consumed.error || 'No se pudo validar el permiso especial.');
                }
            }

            const { data: authData } = await supabase.auth.getUser();
            const actorId = authData?.user?.id || null;
            const actorName =
                (authData?.user?.user_metadata as any)?.contact_name ||
                (authData?.user?.user_metadata as any)?.full_name ||
                authData?.user?.email ||
                'Usuario Admin';

            const { error: updErr } = await supabase
                .from('quotes')
                .update({
                    status: 'agreement',
                    model_snapshot_name: snapshotName,
                    start_date: effectiveStartDate,
                    valid_until: approvalValidUntil,
                    updated_by: actorId,
                    updated_by_name: actorName
                })
                .eq('id', quoteToApprove.id);

            if (updErr) throw updErr;

            try {
                await supabase.from('agreement_audit_logs').insert({
                    agreement_id: quoteToApprove.id,
                    action: 'ACTIVATE_commercial_agreement',
                    details: {
                        source: 'QUOTES_GALLERY_DIRECT_APPROVAL',
                        valid_until: approvalValidUntil,
                        start_date: approvalStartDate
                    }
                });
            } catch (auditErr) {
                console.warn('Notice: Could not log agreement activation:', auditErr);
            }

            alert(`¡Acuerdo Comercial activado exitosamente para ${clientName}! Precios congelados hasta el ${formatBogotaDate(approvalValidUntil)}.`);
            setQuoteToApprove(null);
            fetchQuotes(true);
        } catch (err: any) {
            console.error('Error aprobando acuerdo:', err);
            alert('Error al congelar acuerdo comercial: ' + (err.message || err));
        } finally {
            setApproving(false);
        }
    };

    const fetchQuotes = async (showSpinner = false) => {
        if (showSpinner) setLoading(true);
        try {
            const { data, error } = await supabase
                .from('quotes')
                .select('*, profiles:client_id(role, company_name, contact_name), leads:lead_id(company_name, contact_name, business_type, business_size)')
                .not('status', 'in', '("agreement","template","template_archived")')
                .order('created_at', { ascending: false });

            if (data) {
                setQuotes(data);
                // Identificar cadenas multi-versión para calcular ajustes de precio/utilidad (v1 -> vN)
                const byId = new Map<string, any>(data.map((q: any) => [q.id, q]));
                const getRootId = (q: any): string => {
                    let curr = q;
                    const visited = new Set<string>();
                    while (curr?.parent_quote_id && !visited.has(curr.id)) {
                        visited.add(curr.id);
                        const parent = byId.get(curr.parent_quote_id);
                        if (parent) curr = parent;
                        else return curr.parent_quote_id;
                    }
                    return curr?.id || q.id;
                };
                const groups = new Map<string, any[]>();
                data.forEach((q: any) => {
                    const rId = getRootId(q);
                    if (!groups.has(rId)) groups.set(rId, []);
                    groups.get(rId)!.push(q);
                });

                const multiGroups: Array<{ rootId: string; baseId: string; headId: string }> = [];
                groups.forEach((g, rId) => {
                    if (g.length > 1) {
                        const sorted = [...g].sort((a, b) => (Number(a.version || 1) - Number(b.version || 1)) || (new Date(a.created_at).getTime() - new Date(b.created_at).getTime()));
                        multiGroups.push({ rootId: rId, baseId: sorted[0].id, headId: sorted[sorted.length - 1].id });
                    }
                });

                if (multiGroups.length > 0) {
                    const diffsRecord: Record<string, any[]> = {};
                    await Promise.all(multiGroups.map(async ({ rootId, baseId, headId }) => {
                        const [{ data: baseItems }, { data: headItems }] = await Promise.all([
                            supabase.from('quote_items').select('product_id, product_name, unit_price, margin_percent').eq('quote_id', baseId),
                            supabase.from('quote_items').select('product_id, product_name, unit_price, margin_percent').eq('quote_id', headId)
                        ]);
                        if (baseItems && headItems) {
                            const baseMap = new Map<string, any>(baseItems.map((it: any) => [it.product_id, it]));
                            const changed: any[] = [];
                            headItems.forEach((curr: any) => {
                                const b = baseMap.get(curr.product_id);
                                if (!b) return;
                                const bPrice = Number(b.unit_price || 0);
                                const cPrice = Number(curr.unit_price || 0);
                                const bMargin = Number(b.margin_percent || 0);
                                const cMargin = Number(curr.margin_percent || 0);
                                if (Math.abs(cPrice - bPrice) >= 1 || (cPrice > 0 && Math.abs(cMargin - bMargin) >= 0.1)) {
                                    changed.push({
                                        productId: curr.product_id,
                                        name: curr.product_name || b.product_name || 'Producto',
                                        basePrice: bPrice,
                                        baseMargin: Math.round(bMargin * 10) / 10,
                                        currentPrice: cPrice,
                                        currentMargin: Math.round(cMargin * 10) / 10,
                                        diffPrice: cPrice - bPrice
                                    });
                                }
                            });
                            diffsRecord[rootId] = changed;
                        }
                    }));
                    setThreadSkuDiffs(diffsRecord);
                }
            }
        } catch (err) {
            console.error('Error fetching quotes:', err);
        } finally {
            if (showSpinner) setLoading(false);
        }
    };

    const renderClientTypeBadge = (quote: any) => {
        if (quote.lead_id || quote.leads) {
            const bType = quote.leads?.business_type;
            return (
                <div style={{ marginTop: '3px' }}>
                    <span style={{ 
                        fontSize: '0.68rem', 
                        backgroundColor: '#DCFCE7', 
                        color: '#15803D', 
                        padding: '2px 6px', 
                        borderRadius: '4px', 
                        fontWeight: '800',
                        display: 'inline-block' 
                    }}>
                        Prospecto (Lead){bType ? ` • ${bType}` : ''}
                    </span>
                </div>
            );
        }
        
        if (quote.profiles?.role === 'b2c_client') {
            return (
                <div style={{ marginTop: '3px' }}>
                    <span style={{ 
                        fontSize: '0.68rem', 
                        backgroundColor: '#ECFDF5', 
                        color: '#047857', 
                        padding: '2px 6px', 
                        borderRadius: '4px', 
                        fontWeight: '800',
                        display: 'inline-block' 
                    }}>
                        Cliente Hogar
                    </span>
                </div>
            );
        }
        
        if (quote.profiles?.role === 'b2b_client' || quote.client_id) {
            return (
                <div style={{ marginTop: '3px' }}>
                    <span style={{ 
                        fontSize: '0.68rem', 
                        backgroundColor: '#E0F2FE', 
                        color: '#0369A1', 
                        padding: '2px 6px', 
                        borderRadius: '4px', 
                        fontWeight: '800',
                        display: 'inline-block' 
                    }}>
                        Cliente Institucional
                    </span>
                </div>
            );
        }

        return (
            <div style={{ marginTop: '3px' }}>
                <span style={{ 
                    fontSize: '0.68rem', 
                    backgroundColor: '#F1F5F9', 
                    color: '#64748B', 
                    padding: '2px 6px', 
                    borderRadius: '4px', 
                    fontWeight: '800',
                    display: 'inline-block' 
                }}>
                    Cliente Manual
                </span>
            </div>
        );
    };

    useEffect(() => {
        // Carga inicial con indicador de carga
        fetchQuotes(true);

        // 1. Suscripción en Tiempo Real (Supabase Realtime)
        const channel = supabase
            .channel('realtime_admin_quotes_list')
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'quotes' },
                () => {
                    fetchQuotes(false);
                }
            )
            .on(
                'postgres_changes',
                { event: '*', schema: 'public', table: 'leads' },
                () => {
                    fetchQuotes(false);
                }
            )
            .subscribe();

        // 2. Heartbeat de sincronización silenciosa en segundo plano (cada 30s)
        const pollingInterval = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            fetchQuotes(false);
        }, 30000);

        return () => {
            supabase.removeChannel(channel);
            clearInterval(pollingInterval);
        };
    }, []);

    const handleDelete = async (id: string, quoteNumber: string) => {
        const formattedNum = quoteNumber ? formatQuoteNumber(Number(quoteNumber)) : '#' + quoteNumber;
        if (!window.confirm(`¿Estás seguro de ELIMINAR permanentemente la cotización ${formattedNum}?`)) return;

        try {
            const { error } = await supabase.from('quotes').delete().eq('id', id);
            if (error) throw error;
            
            setQuotes(prev => prev.filter(q => q.id !== id));
            alert('Cotización eliminada correctamente');
        } catch (err: any) {
            console.error('Error deleting quote:', err);
            alert('Error al eliminar: ' + err.message);
        }
    };

    const formatDate = (dateString: string) => {
        return formatBogotaDate(dateString, {
            year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'
        });
    };

    const getEffectiveStatus = (quote: any): string => {
        if (!quote) return 'draft';
        const raw = quote.status || 'draft';
        if (raw === 'expired' || raw === 'superseded' || raw === 'rejected' || raw === 'agreement' || raw === 'converted') {
            return raw;
        }
        // Si tiene valid_until explícito en el pasado, pasa a expired
        if (quote.valid_until) {
            const end = new Date(quote.valid_until.split('T')[0] + 'T23:59:59');
            if (end < new Date()) return 'expired';
        }
        return raw;
    };

    const isHistoricalAgreement = (quote: any): boolean => {
        if (!quote) return false;
        const eff = getEffectiveStatus(quote);
        if (eff !== 'expired' && eff !== 'superseded') return false;
        const snap = (quote.model_snapshot_name || '').toLowerCase();
        return !quote.model_id && (snap.includes('acuerdo') || snap.includes('convenio') || /\d{2}-\d{2}-\d{2}/.test(snap));
    };

    const formatQuoteNumber = (seq: number, status?: string, dateStr?: string, quote?: any) => {
        const date = dateStr ? new Date(dateStr) : new Date();
        const day = String(date.getDate()).padStart(2, '0');
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const paddedSeq = String(seq).padStart(4, '0');
        const prefix = (status === 'agreement' || (quote && isHistoricalAgreement(quote))) ? 'ACI' : 'COT';
        return `${prefix} ${day}${month} ${paddedSeq}`;
    };

    const getStatusBadge = (status: string, quote?: any) => {
        const eff = quote ? getEffectiveStatus(quote) : status;
        const wasAgreement = quote ? isHistoricalAgreement(quote) : false;
        switch (eff) {
            case 'draft':
                return <span style={{ backgroundColor: '#F3F4F6', color: '#4B5563', border: '1px solid #E5E7EB', padding: '0.25rem 0.65rem', borderRadius: '6px', fontSize: '0.74rem', fontWeight: '700', display: 'inline-block', whiteSpace: 'nowrap' }}>Borrador</span>;
            case 'sent':
                return <span style={{ backgroundColor: '#DBEAFE', color: '#1E40AF', border: '1px solid #BFDBFE', padding: '0.25rem 0.65rem', borderRadius: '6px', fontSize: '0.74rem', fontWeight: '700', display: 'inline-block', whiteSpace: 'nowrap' }}>Enviada</span>;
            case 'accepted':
                return <span style={{ backgroundColor: '#D1FAE5', color: '#065F46', border: '1px solid #A7F3D0', padding: '0.25rem 0.65rem', borderRadius: '6px', fontSize: '0.74rem', fontWeight: '700', display: 'inline-block', whiteSpace: 'nowrap' }}>Aceptada</span>;
            case 'expired':
                return <span style={{ backgroundColor: '#FEF3C7', color: '#B45309', border: '1px solid #FDE68A', padding: '0.25rem 0.65rem', borderRadius: '6px', fontSize: '0.74rem', fontWeight: '700', display: 'inline-block', whiteSpace: 'nowrap' }}>{wasAgreement ? 'Acuerdo Vencido' : 'Vencida (8d)'}</span>;
            case 'superseded':
                return <span style={{ backgroundColor: '#F1F5F9', color: '#475569', border: '1px solid #CBD5E1', padding: '0.25rem 0.65rem', borderRadius: '6px', fontSize: '0.74rem', fontWeight: '700', display: 'inline-block', whiteSpace: 'nowrap' }}>{wasAgreement ? 'Acuerdo Reemplazado' : 'Reemplazada'}</span>;
            case 'converted':
                return <span style={{ backgroundColor: '#ECFDF5', color: '#047857', border: '1px solid #10B981', padding: '0.25rem 0.65rem', borderRadius: '6px', fontSize: '0.74rem', fontWeight: '700', display: 'inline-block', whiteSpace: 'nowrap' }}>Pedido Creado</span>;
            case 'agreement':
                return <span style={{ backgroundColor: '#EFF6FF', color: '#1D4ED8', border: '1px solid #3B82F6', padding: '0.25rem 0.65rem', borderRadius: '6px', fontSize: '0.74rem', fontWeight: '700', display: 'inline-block', whiteSpace: 'nowrap' }}>Acuerdo Comercial</span>;
            case 'rejected':
                return <span style={{ backgroundColor: '#FEE2E2', color: '#991B1B', border: '1px solid #FECACA', padding: '0.25rem 0.65rem', borderRadius: '6px', fontSize: '0.74rem', fontWeight: '700', display: 'inline-block', whiteSpace: 'nowrap' }}>Rechazada</span>;
            default:
                return <span style={{ backgroundColor: '#F1F5F9', color: '#64748B', padding: '0.25rem 0.65rem', borderRadius: '6px', fontSize: '0.74rem', fontWeight: '700', display: 'inline-block', whiteSpace: 'nowrap' }}>{eff}</span>;
        }
    };

    const filteredQuotes = useMemo(() => {
        const term = searchTerm.toLowerCase().trim();
        const matchesTerm = (q: any) => !term ||
            (q.client_name && q.client_name.toLowerCase().includes(term)) ||
            (q.quote_number && String(q.quote_number).toLowerCase().includes(term)) ||
            (q.quote_number && formatQuoteNumber(q.quote_number, q.status, q.created_at, q).toLowerCase().includes(term)) ||
            (q.model_snapshot_name && q.model_snapshot_name.toLowerCase().includes(term)) ||
            (q.created_by_name && q.created_by_name.toLowerCase().includes(term));

        // Si el usuario filtra explícitamente 'Reemplazadas', mostrar los registros históricos individuales
        if (filterStatus === 'superseded') {
            return quotes.filter(q => getEffectiveStatus(q) === 'superseded' && matchesTerm(q)).map(q => ({
                ...q,
                _threadRootId: q.id,
                _threadVersions: [q],
                _baseQuote: q
            }));
        }

        // Agrupación Canónica por Hilo de Negociación (Una Sola Cotización con Versiones v1 -> v2 -> v3)
        const byId = new Map<string, any>(quotes.map(q => [q.id, q]));
        const getRootId = (q: any): string => {
            let curr = q;
            const visited = new Set<string>();
            while (curr?.parent_quote_id && !visited.has(curr.id)) {
                visited.add(curr.id);
                const parent = byId.get(curr.parent_quote_id);
                if (parent) curr = parent;
                else return curr.parent_quote_id;
            }
            return curr?.id || q.id;
        };

        const threadMap = new Map<string, any[]>();
        quotes.forEach(q => {
            const rId = getRootId(q);
            if (!threadMap.has(rId)) threadMap.set(rId, []);
            threadMap.get(rId)!.push(q);
        });

        const unifiedRows: any[] = [];
        threadMap.forEach((group, rId) => {
            const sorted = [...group].sort((a, b) =>
                (Number(a.version || 1) - Number(b.version || 1)) ||
                (new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
            );
            const baseQuote = sorted[0];
            const headQuote = sorted[sorted.length - 1];
            const effStatus = getEffectiveStatus(headQuote);
            const statusMatch = filterStatus === 'all' || effStatus === filterStatus;
            const searchMatch = sorted.some(matchesTerm);
            if (statusMatch && searchMatch) {
                unifiedRows.push({
                    ...headQuote,
                    model_snapshot_name: (headQuote.model_snapshot_name && headQuote.model_snapshot_name !== 'General institucional dinámico') ? headQuote.model_snapshot_name : (baseQuote.model_snapshot_name || headQuote.model_snapshot_name),
                    _threadRootId: rId,
                    _threadVersions: sorted,
                    _baseQuote: baseQuote
                });
            }
        });
        return unifiedRows;
    }, [quotes, searchTerm, filterStatus]);

    return (
        <main style={{ minHeight: embedded ? 'auto' : '100vh', backgroundColor: THEME.colors.background, fontFamily: THEME.typography?.fontFamilyMain || 'var(--font-outfit), sans-serif' }}>
            <div style={{ maxWidth: '1600px', margin: '0 auto', padding: embedded ? '1.5rem 2rem 3rem 2rem' : '2rem' }}>
                {!embedded && (
                    <div style={{ marginBottom: '1rem' }}>
                        <Link href="/admin/commercial" style={{ textDecoration: 'none', color: THEME.colors.textSecondary, fontWeight: '600', fontSize: '0.85rem' }}>
                            ← Volver al Panel
                        </Link>
                    </div>
                )}

                {/* HEADER TITLE */}
                <div style={{ marginBottom: '1.25rem' }}>
                    <h1 style={{ fontSize: '2rem', fontWeight: '900', color: THEME.colors.textMain, margin: 0, letterSpacing: '-0.025em' }}>Historial de Cotizaciones</h1>
                    <p style={{ margin: '0.3rem 0 0 0', color: THEME.colors.textSecondary, fontSize: '0.9rem' }}>
                        Gestiona, edita e imprime las propuestas comerciales y acuerdos vigentes.
                    </p>
                </div>

                {/* BARRA FLOTANTE STICKY DE ACCIONES Y BÚSQUEDA (ESTÁNDAR CLIENTSMODULE) */}
                <div style={{ 
                    display: 'flex', 
                    gap: '0.8rem', 
                    alignItems: 'center', 
                    marginBottom: '1.2rem',
                    backgroundColor: 'rgba(255, 255, 255, 0.95)',
                    backdropFilter: 'blur(12px)',
                    padding: '0.65rem 1.2rem',
                    borderRadius: '20px',
                    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.07), 0 1px 3px rgba(0, 0, 0, 0.05)',
                    border: '1px solid #E2E8F0',
                    position: 'sticky',
                    top: embedded ? '142px' : '85px',
                    zIndex: 70,
                    transition: 'all 0.2s ease-in-out',
                    flexWrap: 'wrap'
                }}>
                    {/* BOTÓN NUEVA COTIZACIÓN */}
                    <Link href="/admin/commercial/quotes/create" style={{ textDecoration: 'none' }}>
                        <button 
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
                                transition: 'all 0.2s'
                            }}
                            onMouseEnter={e => e.currentTarget.style.backgroundColor = THEME.colors.primaryHover}
                            onMouseLeave={e => e.currentTarget.style.backgroundColor = THEME.colors.primary}
                        >
                            <Plus size={16} strokeWidth={2} /> Nueva Cotización
                        </button>
                    </Link>

                    {/* BUSCADOR */}
                    <div style={{ flex: 1, minWidth: '240px', position: 'relative' }}>
                        <Search size={16} style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', color: '#94A3B8' }} />
                        <input 
                            type="text"
                            value={searchTerm}
                            onChange={e => setSearchTerm(e.target.value)}
                            placeholder="Buscar por cliente, ID o modelo..."
                            style={{ 
                                width: '100%', 
                                height: '40px', 
                                paddingLeft: '38px', 
                                paddingRight: searchTerm ? '32px' : '12px', 
                                borderRadius: '10px', 
                                border: '1px solid #E2E8F0',
                                backgroundColor: '#F8FAFC',
                                fontSize: '0.85rem',
                                color: THEME.colors.textMain,
                                outline: 'none',
                                transition: 'all 0.2s'
                            }}
                            onFocus={e => {
                                e.currentTarget.style.borderColor = THEME.colors.primary;
                                e.currentTarget.style.backgroundColor = 'white';
                            }}
                            onBlur={e => {
                                e.currentTarget.style.borderColor = '#E2E8F0';
                                e.currentTarget.style.backgroundColor = '#F8FAFC';
                            }}
                        />
                        {searchTerm && (
                            <button 
                                onClick={() => setSearchTerm('')} 
                                style={{ 
                                    position: 'absolute', 
                                    right: '10px', 
                                    top: '50%', 
                                    transform: 'translateY(-50%)', 
                                    background: 'none', 
                                    border: 'none', 
                                    cursor: 'pointer', 
                                    color: '#94A3B8' 
                                }}
                            >
                                <X size={14} />
                            </button>
                        )}
                    </div>

                    {/* FILTROS RÁPIDOS DE ESTADO CANÓNICOS (Escenario 275 SDD) */}
                    <div style={{ display: 'flex', gap: '4px', backgroundColor: '#F1F5F9', padding: '3px', borderRadius: '10px', height: '40px', alignItems: 'center', flexWrap: 'wrap' }}>
                        {[
                            { id: 'all', label: `Todas (${quotes.length})` },
                            { id: 'draft', label: `Borrador (${quotes.filter(q => getEffectiveStatus(q) === 'draft').length})` },
                            { id: 'sent', label: `Enviadas (${quotes.filter(q => getEffectiveStatus(q) === 'sent').length})` },
                            { id: 'expired', label: `Vencidas (${quotes.filter(q => getEffectiveStatus(q) === 'expired').length})` },
                            { id: 'superseded', label: `Reemplazadas (${quotes.filter(q => getEffectiveStatus(q) === 'superseded').length})` },
                            { id: 'rejected', label: `Rechazadas (${quotes.filter(q => getEffectiveStatus(q) === 'rejected').length})` }
                        ].map(f => (
                            <button
                                key={f.id}
                                onClick={() => setFilterStatus(f.id)}
                                style={{
                                    padding: '0.35rem 0.75rem',
                                    borderRadius: '7px',
                                    border: 'none',
                                    backgroundColor: filterStatus === f.id ? 'white' : 'transparent',
                                    color: filterStatus === f.id ? THEME.colors.primary : '#64748B',
                                    fontWeight: filterStatus === f.id ? '800' : '600',
                                    fontSize: '0.75rem',
                                    cursor: 'pointer',
                                    boxShadow: filterStatus === f.id ? '0 2px 4px rgba(0,0,0,0.08)' : 'none',
                                    transition: 'all 0.15s'
                                }}
                            >
                                {f.label}
                            </button>
                        ))}
                    </div>
                </div>

                <div style={{ backgroundColor: THEME.colors.surface, borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, boxShadow: THEME.shadow.sm, position: 'relative' }}>
                    {loading ? (
                        <div style={{ padding: '3rem', textAlign: 'center', color: THEME.colors.textSecondary, fontWeight: '500' }}>Cargando...</div>
                    ) : quotes.length === 0 ? (
                        <div style={{ padding: '4rem', textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center' }}>
                            <div style={{ 
                                backgroundColor: THEME.colors.primaryLight, 
                                width: '64px', 
                                height: '64px', 
                                borderRadius: '50%', 
                                display: 'flex', 
                                alignItems: 'center', 
                                justifyContent: 'center',
                                margin: '0 auto 1rem',
                                color: THEME.colors.primary
                            }}>
                                <FileText size={32} />
                            </div>
                            <h3 style={{ margin: '0 0 0.5rem 0', color: THEME.colors.textMain, fontSize: '1.2rem', fontWeight: '800' }}>No hay cotizaciones aún</h3>
                            <p style={{ color: THEME.colors.textSecondary, margin: '0 0 1.5rem 0', fontSize: '0.9rem', maxWidth: '400px', lineHeight: '1.5' }}>
                                Crea tu primera cotización institucional para empezar a generar acuerdos de precios con tus clientes.
                            </p>
                            <Link href="/admin/commercial/quotes/create" style={{ textDecoration: 'none' }}>
                                <button style={{
                                    backgroundColor: THEME.colors.primary,
                                    color: 'white',
                                    border: 'none',
                                    padding: '0.65rem 1.25rem',
                                    borderRadius: THEME.radius.md,
                                    fontWeight: '800',
                                    fontSize: '0.85rem',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    boxShadow: THEME.shadow.sm
                                }}>
                                    <Plus size={16} strokeWidth={2.5} /> Crear Primera Cotización
                                </button>
                            </Link>
                        </div>
                    ) : filteredQuotes.length === 0 ? (
                        <div style={{ padding: '3rem', textAlign: 'center', color: THEME.colors.textSecondary }}>
                            <Filter size={32} style={{ margin: '0 auto 0.5rem', opacity: 0.5 }} />
                            <p style={{ fontWeight: 'bold', margin: '0 0 4px 0', color: THEME.colors.textMain }}>No se encontraron cotizaciones</p>
                            <p style={{ fontSize: '0.85rem', margin: 0 }}>Prueba con otros términos de búsqueda o cambia el filtro de estado.</p>
                        </div>
                    ) : (
                        <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, textAlign: 'left' }}>
                            <thead style={{ backgroundColor: '#F9FAFB' }}>
                                <tr style={{ backgroundColor: '#F9FAFB' }}>
                                    {[
                                        { field: 'quote_number' as const, label: 'ID', align: 'left' as const, first: true },
                                        { field: 'created_at' as const, label: 'Fecha', align: 'left' as const },
                                        { field: 'client_name' as const, label: 'Cliente', align: 'left' as const },
                                        { field: 'model_snapshot_name' as const, label: 'Modelo', align: 'left' as const },
                                        { field: 'total_amount' as const, label: 'Total', align: 'right' as const },
                                        { field: 'status' as const, label: 'Estado', align: 'left' as const },
                                    ].map(col => {
                                        const isActive = sortField === col.field;
                                        return (
                                            <th
                                                key={col.field}
                                                onClick={() => handleSort(col.field)}
                                                style={{
                                                    backgroundColor: '#F9FAFB',
                                                    borderBottom: `1.5px solid ${THEME.colors.border}`,
                                                    padding: '0.85rem 1.25rem',
                                                    textAlign: col.align,
                                                    position: 'sticky',
                                                    top: embedded ? '203px' : '146px',
                                                    zIndex: 60,
                                                    cursor: 'pointer',
                                                    userSelect: 'none',
                                                    ...(col.first ? { borderTopLeftRadius: THEME.radius.lg } : {}),
                                                    ...THEME.typography?.tableHeader
                                                }}
                                            >
                                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', justifyContent: col.align === 'right' ? 'flex-end' : 'flex-start' }}>
                                                    <span style={{ color: isActive ? THEME.colors.primary : undefined }}>{col.label}</span>
                                                    <span style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        justifyContent: 'center',
                                                        width: '20px',
                                                        height: '20px',
                                                        borderRadius: '5px',
                                                        backgroundColor: isActive ? '#DCFCE7' : '#EEF2F6',
                                                        color: isActive ? THEME.colors.primary : '#64748B',
                                                        border: isActive ? '1px solid #86EFAC' : '1px solid #E2E8F0',
                                                        transition: 'all 0.15s ease'
                                                    }}>
                                                        {isActive ? (
                                                            sortDir === 'asc' ? <ArrowUp size={12} strokeWidth={2.5} /> : <ArrowDown size={12} strokeWidth={2.5} />
                                                        ) : (
                                                            <ArrowUpDown size={12} strokeWidth={2} />
                                                        )}
                                                    </span>
                                                </div>
                                            </th>
                                        );
                                    })}





                                    <th style={{ backgroundColor: '#F9FAFB', borderBottom: `1.5px solid ${THEME.colors.border}`, padding: '0.85rem 1.25rem', textAlign: 'right', position: 'sticky', top: embedded ? '203px' : '146px', zIndex: 60, borderTopRightRadius: THEME.radius.lg }}></th>
                                </tr>
                            </thead>
                                <tbody>
                                {[...filteredQuotes].sort((a, b) => {
                                    let cmp = 0;
                                    if (sortField === 'quote_number') cmp = Number(a.quote_number || 0) - Number(b.quote_number || 0);
                                    else if (sortField === 'created_at') cmp = new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
                                    else if (sortField === 'client_name') cmp = String(a.client_name || '').localeCompare(String(b.client_name || ''), 'es', { sensitivity: 'base' });
                                    else if (sortField === 'model_snapshot_name') cmp = String(a.model_snapshot_name || '').localeCompare(String(b.model_snapshot_name || ''), 'es', { sensitivity: 'base' });
                                    else if (sortField === 'total_amount') cmp = Number(a.total_amount || a.total || 0) - Number(b.total_amount || b.total || 0);
                                    else if (sortField === 'status') cmp = getEffectiveStatus(a).localeCompare(getEffectiveStatus(b), 'es', { sensitivity: 'base' });
                                    return sortDir === 'asc' ? cmp : -cmp;
                                }).map(quote => {
                                    const threadVersions: any[] = quote._threadVersions || [quote];
                                    const isMultiVersion = threadVersions.length > 1;
                                    const rootId = quote._threadRootId || quote.id;
                                    const isExpanded = isMultiVersion && !collapsedThreads[rootId];
                                    const baseQuote = quote._baseQuote || threadVersions[0];
                                    const skuDiffs = threadSkuDiffs[rootId] || [];
                                    const totalDelta = isMultiVersion ? (Number(quote.total_amount || 0) - Number(baseQuote?.total_amount || 0)) : 0;
                                    const currentVerNum = quote.version || threadVersions.length;

                                    return (
                                        <React.Fragment key={quote.id}>
                                            <tr 
                                                style={{ 
                                                    borderBottom: isExpanded ? 'none' : `1px solid ${THEME.colors.border}`, 
                                                    transition: 'background 0.2s ease',
                                                    backgroundColor: isMultiVersion ? '#FAFBFF' : 'transparent'
                                                }}
                                                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = isMultiVersion ? '#F3F5FF' : '#F8FAF9'}
                                                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = isMultiVersion ? '#FAFBFF' : 'transparent'}
                                            >
                                                <td style={{ padding: '0.75rem 1.25rem', whiteSpace: 'nowrap', borderBottom: isExpanded ? 'none' : `1px solid ${THEME.colors.border}`, borderLeft: isMultiVersion ? '4px solid #4F46E5' : undefined }}>
                                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px' }}>
                                                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                                            <span style={{ 
                                                                fontFamily: 'monospace', 
                                                                fontSize: '0.75rem', 
                                                                backgroundColor: '#F1F5F9', 
                                                                padding: '4px 8px', 
                                                                borderRadius: '6px', 
                                                                fontWeight: 'bold', 
                                                                color: '#475569',
                                                                border: '1px solid #E2E8F0'
                                                            }}>
                                                                {quote.quote_number ? formatQuoteNumber(quote.quote_number, quote.status, quote.created_at, quote) : '---'}
                                                            </span>
                                                            {isMultiVersion && (
                                                                <span style={{
                                                                    fontSize: '0.68rem',
                                                                    fontWeight: 800,
                                                                    backgroundColor: '#EEF2FF',
                                                                    color: '#4338CA',
                                                                    border: '1px solid #C7D2FE',
                                                                    padding: '2px 7px',
                                                                    borderRadius: '999px',
                                                                    letterSpacing: '0.02em'
                                                                }}>
                                                                    v{currentVerNum} · Vigente
                                                                </span>
                                                            )}
                                                        </div>
                                                        {isMultiVersion && (
                                                            <button
                                                                type="button"
                                                                onClick={() => toggleThreadExpand(rootId)}
                                                                style={{
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    gap: '4px',
                                                                    fontSize: '0.68rem',
                                                                    fontWeight: 700,
                                                                    color: '#4F46E5',
                                                                    backgroundColor: '#FFFFFF',
                                                                    border: '1px solid #C7D2FE',
                                                                    borderRadius: '6px',
                                                                    padding: '2px 7px',
                                                                    cursor: 'pointer'
                                                                }}
                                                            >
                                                                <GitBranch size={11} />
                                                                <span>Ciclo: v1 → v{currentVerNum} ({threadVersions.length} vers.)</span>
                                                                {isExpanded ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                                <td style={{ padding: '0.75rem 1.25rem', color: THEME.colors.textSecondary, fontSize: '0.85rem', borderBottom: isExpanded ? 'none' : `1px solid ${THEME.colors.border}` }}>
                                                    <div>{formatDate(quote.created_at)}</div>
                                                    <div style={{ marginTop: '4px' }}>
                                                        {quote.created_by_name === 'Sistema automático' ? (
                                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.68rem', fontWeight: 700, color: '#4338CA', backgroundColor: '#EEF2FF', border: '1px solid #C7D2FE', padding: '1px 6px', borderRadius: '5px', whiteSpace: 'nowrap' }}>
                                                                <Bot size={11} /> Sistema automático
                                                            </span>
                                                        ) : quote.created_by_name ? (
                                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.68rem', fontWeight: 700, color: '#065F46', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', padding: '1px 6px', borderRadius: '5px', whiteSpace: 'nowrap' }}>
                                                                <User size={11} /> {quote.created_by_name}
                                                            </span>
                                                        ) : (
                                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.68rem', fontWeight: 600, color: '#64748B', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', padding: '1px 6px', borderRadius: '5px', whiteSpace: 'nowrap' }}>
                                                                <User size={11} /> Histórico (sin autor)
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td style={{ padding: '0.75rem 1.25rem', verticalAlign: 'middle', borderBottom: isExpanded ? 'none' : `1px solid ${THEME.colors.border}` }}>
                                                    <div style={{ fontWeight: 'bold', color: THEME.colors.textMain, fontSize: '0.9rem' }}>
                                                        {quote.client_name}
                                                    </div>
                                                    {renderClientTypeBadge(quote)}
                                                </td>
                                                <td style={{ padding: '0.75rem 1.25rem', color: THEME.colors.textSecondary, fontSize: '0.85rem', verticalAlign: 'middle', borderBottom: isExpanded ? 'none' : `1px solid ${THEME.colors.border}` }}>
                                                    <div style={{ fontWeight: 600, color: '#334155' }}>
                                                        {quote.model_snapshot_name || '---'}
                                                    </div>
                                                    {isMultiVersion && skuDiffs.length > 0 && (
                                                        <div style={{
                                                            marginTop: '4px',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '4px',
                                                            fontSize: '0.68rem',
                                                            fontWeight: 700,
                                                            color: '#0D7A57',
                                                            backgroundColor: '#ECFDF5',
                                                            border: '1px solid #A7F3D0',
                                                            padding: '2px 7px',
                                                            borderRadius: '6px'
                                                        }}>
                                                            <Wrench size={11} />
                                                            <span>{skuDiffs.length} {skuDiffs.length === 1 ? 'precio ajustado' : 'precios ajustados'} vs. v1 Base</span>
                                                        </div>
                                                    )}
                                                </td>
                                                <td style={{ padding: '0.75rem 1.25rem', fontWeight: 'bold', color: THEME.colors.primary, fontSize: '0.92rem', verticalAlign: 'middle', textAlign: 'right', fontFamily: 'monospace', borderBottom: isExpanded ? 'none' : `1px solid ${THEME.colors.border}` }}>
                                                    <div>{formatMoney(quote.total_amount || quote.total || 0)}</div>
                                                    {isMultiVersion && totalDelta !== 0 && (
                                                        <div style={{
                                                            fontSize: '0.68rem',
                                                            fontWeight: 700,
                                                            color: totalDelta < 0 ? '#0369A1' : '#B45309',
                                                            marginTop: '2px'
                                                        }}>
                                                            {totalDelta < 0 ? '↘ -' : '↗ +'}{formatMoney(Math.abs(totalDelta))} vs. v1
                                                        </div>
                                                    )}
                                                </td>
                                                <td style={{ padding: '0.75rem 1.25rem', verticalAlign: 'middle', borderBottom: isExpanded ? 'none' : `1px solid ${THEME.colors.border}` }}>
                                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px' }}>
                                                        {getStatusBadge(quote.status, quote)}
                                                        {isMultiVersion && (
                                                            <span style={{ fontSize: '0.66rem', fontWeight: 700, color: '#4F46E5' }}>
                                                                Negociación v{currentVerNum} → Por Congelar
                                                            </span>
                                                        )}
                                                    </div>
                                                </td>
                                                <td style={{ padding: '0.75rem 1.25rem', textAlign: 'right', verticalAlign: 'middle', borderBottom: isExpanded ? 'none' : `1px solid ${THEME.colors.border}` }}>
                                                    <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '0.5rem' }}>
                                                        <Link href={`/admin/commercial/quotes/${quote.id}/print`} target="_blank" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
                                                            <button 
                                                                title="Descargar PDF / Imprimir"
                                                                style={{ 
                                                                    height: '32px',
                                                                    boxSizing: 'border-box',
                                                                    border: '1px solid transparent',
                                                                    backgroundColor: '#EFF6FF',
                                                                    color: '#1D4ED8',
                                                                    padding: '0 0.75rem',
                                                                    borderRadius: THEME.radius.sm,
                                                                    cursor: 'pointer', 
                                                                    fontWeight: '700',
                                                                    fontSize: '0.75rem',
                                                                    display: 'inline-flex',
                                                                    alignItems: 'center',
                                                                    justifyContent: 'center',
                                                                    gap: '4px',
                                                                    transition: 'all 0.2s'
                                                                }}
                                                                onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#DBEAFE'; }}
                                                                onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#EFF6FF'; }}
                                                            >
                                                                <FileText size={12} strokeWidth={2} /> PDF
                                                            </button>
                                                        </Link>
                                                        {(() => {
                                                            const eff = getEffectiveStatus(quote);
                                                            if (eff === 'sent' || eff === 'draft' || eff === 'accepted') {
                                                                return (
                                                                    <button 
                                                                        onClick={() => handleOpenApproveModal(quote)}
                                                                        title="Aprobar propuesta vigente y congelar acuerdo de precios"
                                                                        style={{ 
                                                                            height: '32px',
                                                                            boxSizing: 'border-box',
                                                                            border: '1px solid #A7F3D0',
                                                                            backgroundColor: '#ECFDF5',
                                                                            color: '#047857',
                                                                            padding: '0 0.75rem',
                                                                            borderRadius: THEME.radius.sm,
                                                                            cursor: 'pointer', 
                                                                            fontWeight: '700',
                                                                            fontSize: '0.75rem',
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                            justifyContent: 'center',
                                                                            gap: '4px',
                                                                            transition: 'all 0.2s'
                                                                        }}
                                                                        onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#D1FAE5'; }}
                                                                        onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#ECFDF5'; }}
                                                                    >
                                                                        <Handshake size={13} strokeWidth={2} /> Aprobar y Congelar
                                                                    </button>
                                                                );
                                                            }
                                                            if (eff === 'expired') {
                                                                return (
                                                                    <Link href={`/admin/commercial/quotes/create?duplicate_from=${quote.id}`} style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
                                                                        <button 
                                                                            title="Recotizar canasta actualizando a costos vivos de hoy"
                                                                            style={{ 
                                                                                height: '32px',
                                                                                boxSizing: 'border-box',
                                                                                border: '1px solid #FDE68A',
                                                                                backgroundColor: '#FFFBEB',
                                                                                color: '#B45309',
                                                                                padding: '0 0.75rem',
                                                                                borderRadius: THEME.radius.sm,
                                                                                cursor: 'pointer', 
                                                                                fontWeight: '700',
                                                                                fontSize: '0.75rem',
                                                                                display: 'inline-flex',
                                                                                alignItems: 'center',
                                                                                justifyContent: 'center',
                                                                                gap: '4px',
                                                                                transition: 'all 0.2s'
                                                                            }}
                                                                            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#FEF3C7'; }}
                                                                            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#FFFBEB'; }}
                                                                        >
                                                                            <RefreshCw size={12} strokeWidth={2} /> Recotizar Hoy
                                                                        </button>
                                                                    </Link>
                                                                );
                                                            }
                                                            if (eff === 'superseded' || eff === 'rejected') {
                                                                return (
                                                                    <Link href={`/admin/commercial/quotes/create?duplicate_from=${quote.id}`} style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
                                                                        <button 
                                                                            title="Duplicar como nueva cotización con precios actualizados"
                                                                            style={{ 
                                                                                height: '32px',
                                                                                boxSizing: 'border-box',
                                                                                border: '1px solid #CBD5E1',
                                                                                backgroundColor: '#F8FAFC',
                                                                                color: '#475569',
                                                                                padding: '0 0.75rem',
                                                                                borderRadius: THEME.radius.sm,
                                                                                cursor: 'pointer', 
                                                                                fontWeight: '700',
                                                                                fontSize: '0.75rem',
                                                                                display: 'inline-flex',
                                                                                alignItems: 'center',
                                                                                justifyContent: 'center',
                                                                                gap: '4px',
                                                                                transition: 'all 0.2s'
                                                                            }}
                                                                            onMouseEnter={(e) => { e.currentTarget.style.backgroundColor = '#F1F5F9'; }}
                                                                            onMouseLeave={(e) => { e.currentTarget.style.backgroundColor = '#F8FAFC'; }}
                                                                        >
                                                                            <Copy size={12} strokeWidth={2} /> Duplicar
                                                                        </button>
                                                                    </Link>
                                                                );
                                                            }
                                                            return null;
                                                        })()}
                                                        <Link href={`/admin/commercial/quotes/${quote.id}`} style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
                                                            <button style={{ 
                                                                height: '32px',
                                                                boxSizing: 'border-box',
                                                                border: `1px solid ${THEME.colors.borderActive}`,
                                                                backgroundColor: 'white',
                                                                color: THEME.colors.textSecondary,
                                                                padding: '0 0.75rem',
                                                                borderRadius: THEME.radius.sm,
                                                                cursor: 'pointer', 
                                                                fontWeight: '600',
                                                                fontSize: '0.75rem',
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                justifyContent: 'center',
                                                                gap: '4px',
                                                                transition: 'all 0.2s'
                                                            }}>
                                                                Ver Detalle <ChevronRight size={12} strokeWidth={1.5} />
                                                            </button>
                                                        </Link>
                                                        <button 
                                                            onClick={() => handleDelete(quote.id, quote.quote_number)}
                                                            style={{ 
                                                                height: '32px',
                                                                width: '32px',
                                                                boxSizing: 'border-box',
                                                                color: '#EF4444', 
                                                                backgroundColor: 'white', 
                                                                border: `1px solid ${THEME.colors.border}`, 
                                                                cursor: 'pointer', 
                                                                padding: 0, 
                                                                borderRadius: THEME.radius.sm, 
                                                                display: 'inline-flex', 
                                                                alignItems: 'center', 
                                                                justifyContent: 'center',
                                                                transition: 'all 0.2s' 
                                                            }}
                                                            onMouseEnter={(e) => {
                                                                e.currentTarget.style.backgroundColor = '#FEE2E2';
                                                                e.currentTarget.style.borderColor = '#EF4444';
                                                            }}
                                                            onMouseLeave={(e) => {
                                                                e.currentTarget.style.backgroundColor = 'white';
                                                                e.currentTarget.style.borderColor = THEME.colors.border;
                                                            }}
                                                            title="Eliminar permanentemente"
                                                        >
                                                            <Trash2 size={14} strokeWidth={1.5} />
                                                        </button>
                                                    </div>
                                                </td>
                                            </tr>

                                            {/* SUB-FILA CONECTADA: LÍNEA DE TIEMPO DEL CICLO DE VIDA DE LA COTIZACIÓN (v1 -> v2 -> v3 -> ACUERDO) */}
                                            {isMultiVersion && isExpanded && (
                                                <tr>
                                                    <td colSpan={7} style={{
                                                        padding: '0.6rem 1.25rem 1.15rem 1.5rem',
                                                        backgroundColor: '#F8FAFC',
                                                        borderLeft: '4px solid #4F46E5',
                                                        borderBottom: `1.5px solid ${THEME.colors.border}`
                                                    }}>
                                                        <div style={{
                                                            backgroundColor: '#FFFFFF',
                                                            border: '1px solid #E2E8F0',
                                                            borderRadius: '12px',
                                                            padding: '0.9rem 1.15rem',
                                                            boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)'
                                                        }}>
                                                            {/* Cabecera del Hilo Evolutivo */}
                                                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', marginBottom: '0.75rem' }}>
                                                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                                                    <span style={{
                                                                        fontSize: '0.68rem',
                                                                        fontWeight: 900,
                                                                        textTransform: 'uppercase',
                                                                        letterSpacing: '0.05em',
                                                                        color: '#4338CA',
                                                                        backgroundColor: '#EEF2FF',
                                                                        padding: '3px 8px',
                                                                        borderRadius: '6px',
                                                                        border: '1px solid #C7D2FE'
                                                                    }}>
                                                                        Ciclo de Vida · 1 Sola Cotización en Negociación
                                                                    </span>
                                                                    <span style={{ fontSize: '0.76rem', color: '#475569', fontWeight: 600 }}>
                                                                        Base estática inicial (<strong>v1</strong>) → Ajustes de precio solicitados → Conversión a <strong>Acuerdo Aplicado</strong>
                                                                    </span>
                                                                </div>
                                                                <Link href={`/admin/commercial/quotes/create?duplicate_from=${quote.id}`} style={{ textDecoration: 'none' }}>
                                                                    <button
                                                                        type="button"
                                                                        style={{
                                                                            fontSize: '0.72rem',
                                                                            fontWeight: 700,
                                                                            color: '#4338CA',
                                                                            backgroundColor: '#EEF2FF',
                                                                            border: '1px solid #C7D2FE',
                                                                            borderRadius: '6px',
                                                                            padding: '4px 10px',
                                                                            cursor: 'pointer',
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                            gap: '5px'
                                                                        }}
                                                                    >
                                                                        <Edit3 size={11} /> + Nuevo Ajuste de Precios (Crear v{currentVerNum + 1})
                                                                    </button>
                                                                </Link>
                                                            </div>

                                                            {/* Stepper Horizontal de Versiones (v1 -> v2 -> v3 -> Meta Acuerdo) */}
                                                            <div style={{ display: 'flex', alignItems: 'stretch', gap: '8px', flexWrap: 'wrap' }}>
                                                                {threadVersions.map((ver: any, idx: number) => {
                                                                    const isFirst = idx === 0;
                                                                    const isLatest = idx === threadVersions.length - 1;
                                                                    const verNum = ver.version || (idx + 1);
                                                                    const verTime = new Date(ver.created_at).toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' });
                                                                    const prevVer = idx > 0 ? threadVersions[idx - 1] : null;
                                                                    const stepDelta = prevVer ? (Number(ver.total_amount || 0) - Number(prevVer.total_amount || 0)) : 0;

                                                                    return (
                                                                        <React.Fragment key={ver.id}>
                                                                            <div style={{
                                                                                flex: '1 1 210px',
                                                                                backgroundColor: isLatest ? '#F0FDF4' : '#F8FAFC',
                                                                                border: isLatest ? '1.5px solid #10B981' : '1px solid #E2E8F0',
                                                                                borderRadius: '10px',
                                                                                padding: '0.65rem 0.85rem',
                                                                                display: 'flex',
                                                                                flexDirection: 'column',
                                                                                justifyContent: 'space-between',
                                                                                gap: '6px'
                                                                            }}>
                                                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}>
                                                                                    <span style={{
                                                                                        fontSize: '0.7rem',
                                                                                        fontWeight: 800,
                                                                                        color: isLatest ? '#065F46' : '#334155',
                                                                                        backgroundColor: isLatest ? '#D1FAE5' : '#E2E8F0',
                                                                                        padding: '2px 7px',
                                                                                        borderRadius: '5px'
                                                                                    }}>
                                                                                        {isFirst ? `v${verNum} · Base Estática` : isLatest ? `v${verNum} · Ajuste Vigente` : `v${verNum} · Revisión`}
                                                                                    </span>
                                                                                    <span style={{ fontSize: '0.68rem', color: '#64748B', fontFamily: 'monospace', fontWeight: 700 }}>
                                                                                        {formatQuoteNumber(ver.quote_number, ver.status, ver.created_at, ver)} · {verTime}
                                                                                    </span>
                                                                                </div>
                                                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline' }}>
                                                                                    <div style={{ fontSize: '0.88rem', fontWeight: 800, color: isLatest ? '#0D7A57' : '#475569', fontFamily: 'monospace' }}>
                                                                                        {formatMoney(ver.total_amount || 0)}
                                                                                        {stepDelta !== 0 && (
                                                                                            <span style={{ fontSize: '0.68rem', marginLeft: '6px', color: stepDelta < 0 ? '#0369A1' : '#B45309' }}>
                                                                                                ({stepDelta < 0 ? '-' : '+'}{formatMoney(Math.abs(stepDelta))})
                                                                                            </span>
                                                                                        )}
                                                                                    </div>
                                                                                    <div style={{ display: 'inline-flex', gap: '6px' }}>
                                                                                        <Link href={`/admin/commercial/quotes/${ver.id}/print`} target="_blank" style={{ fontSize: '0.68rem', fontWeight: 700, color: '#2563EB', textDecoration: 'none' }}>PDF</Link>
                                                                                        <span style={{ color: '#CBD5E1', fontSize: '0.68rem' }}>|</span>
                                                                                        <Link href={`/admin/commercial/quotes/${ver.id}`} style={{ fontSize: '0.68rem', fontWeight: 700, color: '#475569', textDecoration: 'none' }}>Ver v{verNum}</Link>
                                                                                    </div>
                                                                                </div>
                                                                                <div style={{ fontSize: '0.68rem', color: isLatest ? '#047857' : '#64748B', fontWeight: 600 }}>
                                                                                    {isFirst
                                                                                        ? 'Precios y utilidad base inicial del modelo'
                                                                                        : isLatest && skuDiffs.length > 0
                                                                                            ? `${skuDiffs.length} ${skuDiffs.length === 1 ? 'producto ajustado' : 'productos ajustados'} sobre la base`
                                                                                            : 'Iteración intermedia reemplazada'}
                                                                                    {' · '}
                                                                                    <span style={{ color: '#475569' }}>
                                                                                        {ver.created_by_name || 'Histórico'}
                                                                                    </span>
                                                                                </div>
                                                                            </div>
                                                                            <div style={{ display: 'flex', alignItems: 'center', color: '#94A3B8', fontWeight: 900, fontSize: '0.9rem' }}>→</div>
                                                                        </React.Fragment>
                                                                    );
                                                                })}

                                                                {/* Paso Final del Ciclo: Acuerdo Aplicado */}
                                                                <div style={{
                                                                    flex: '1 1 200px',
                                                                    backgroundColor: '#F8FAFC',
                                                                    border: '1.5px dashed #10B981',
                                                                    borderRadius: '10px',
                                                                    padding: '0.65rem 0.85rem',
                                                                    display: 'flex',
                                                                    flexDirection: 'column',
                                                                    justifyContent: 'space-between',
                                                                    gap: '6px'
                                                                }}>
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                                        <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#047857', backgroundColor: '#ECFDF5', padding: '2px 7px', borderRadius: '5px', border: '1px solid #A7F3D0' }}>
                                                                            Meta · Acuerdo Aplicado
                                                                        </span>
                                                                        <span style={{ fontSize: '0.66rem', color: '#059669', fontWeight: 700 }}>Paso Final</span>
                                                                    </div>
                                                                    <div style={{ fontSize: '0.72rem', color: '#334155', fontWeight: 600 }}>
                                                                        Congela los precios de <strong>v{currentVerNum}</strong> para pedidos del cliente.
                                                                    </div>
                                                                    <button
                                                                        type="button"
                                                                        onClick={() => handleOpenApproveModal(quote)}
                                                                        style={{
                                                                            backgroundColor: '#0D7A57',
                                                                            color: 'white',
                                                                            border: 'none',
                                                                            borderRadius: '6px',
                                                                            padding: '5px 10px',
                                                                            fontSize: '0.72rem',
                                                                            fontWeight: 800,
                                                                            cursor: 'pointer',
                                                                            display: 'inline-flex',
                                                                            alignItems: 'center',
                                                                            justifyContent: 'center',
                                                                            gap: '5px'
                                                                        }}
                                                                    >
                                                                        <Handshake size={12} /> Convertir v{currentVerNum} en Acuerdo
                                                                    </button>
                                                                </div>
                                                            </div>

                                                            {/* Desglose de SKUs Ajustados respecto a la v1 Base */}
                                                            {skuDiffs.length > 0 && (
                                                                <div style={{
                                                                    marginTop: '0.75rem',
                                                                    paddingTop: '0.65rem',
                                                                    borderTop: '1px solid #F1F5F9',
                                                                    display: 'flex',
                                                                    alignItems: 'center',
                                                                    gap: '8px',
                                                                    flexWrap: 'wrap'
                                                                }}>
                                                                    <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#475569', textTransform: 'uppercase' }}>
                                                                        Ajustes aplicados (v1 → v{currentVerNum}):
                                                                    </span>
                                                                    {skuDiffs.map(d => (
                                                                        <div
                                                                            key={d.productId}
                                                                            style={{
                                                                                display: 'inline-flex',
                                                                                alignItems: 'center',
                                                                                gap: '6px',
                                                                                backgroundColor: '#F8FAFC',
                                                                                border: '1px solid #CBD5E1',
                                                                                borderRadius: '7px',
                                                                                padding: '3px 9px',
                                                                                fontSize: '0.73rem'
                                                                            }}
                                                                        >
                                                                            <strong style={{ color: '#0F172A' }}>{d.name}:</strong>
                                                                            <span style={{ color: '#64748B', textDecoration: 'line-through', fontFamily: 'monospace' }}>
                                                                                {formatMoney(d.basePrice)} ({d.baseMargin}%)
                                                                            </span>
                                                                            <span style={{ color: '#94A3B8' }}>→</span>
                                                                            <strong style={{ color: '#0D7A57', fontFamily: 'monospace' }}>
                                                                                {formatMoney(d.currentPrice)} ({d.currentMargin}%)
                                                                            </strong>
                                                                            <span style={{
                                                                                fontSize: '0.66rem',
                                                                                fontWeight: 800,
                                                                                backgroundColor: d.diffPrice < 0 ? '#E0F2FE' : '#FEF3C7',
                                                                                color: d.diffPrice < 0 ? '#0369A1' : '#B45309',
                                                                                padding: '1px 5px',
                                                                                borderRadius: '4px'
                                                                            }}>
                                                                                {d.diffPrice < 0 ? '-' : '+'}{formatMoney(Math.abs(d.diffPrice))}
                                                                            </span>
                                                                        </div>
                                                                    ))}
                                                                </div>
                                                            )}
                                                        </div>
                                                    </td>
                                                </tr>
                                            )}
                                        </React.Fragment>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}
                </div>
            </div>
            {/* MODAL DE APROBACIÓN Y CONGELAMIENTO RÁPIDO DE ACUERDO (CANAL 2 SDD) */}
            {quoteToApprove && (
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
                    padding: '1rem'
                }}>
                    <div style={{
                        backgroundColor: 'white',
                        borderRadius: '16px',
                        maxWidth: '540px',
                        width: '100%',
                        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                        border: '1px solid #E2E8F0',
                        overflow: 'hidden'
                    }}>
                        {/* Cabecera */}
                        <div style={{
                            padding: '1.25rem 1.5rem',
                            borderBottom: '1px solid #E2E8F0',
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            backgroundColor: '#F8FAFC'
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div style={{
                                    backgroundColor: '#ECFDF5',
                                    color: '#0D7A57',
                                    width: '38px',
                                    height: '38px',
                                    borderRadius: '10px',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center'
                                }}>
                                    <Handshake size={20} strokeWidth={2.2} />
                                </div>
                                <div>
                                    <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: '#0F172A' }}>
                                        Aprobar y Congelar Acuerdo de Precios
                                    </h3>
                                    <p style={{ margin: '2px 0 0', fontSize: '0.75rem', color: '#64748B' }}>
                                        Cotización {quoteToApprove.quote_number ? formatQuoteNumber(quoteToApprove.quote_number, quoteToApprove.status, quoteToApprove.created_at) : '---'}
                                    </p>
                                </div>
                            </div>
                            <button
                                onClick={() => setQuoteToApprove(null)}
                                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#94A3B8', padding: '4px' }}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Contenido */}
                        <div style={{ padding: '1.5rem' }}>
                            {/* Tarjeta de Cliente */}
                            <div style={{
                                backgroundColor: quoteToApprove.client_id ? '#F0FDF4' : '#FFFBEB',
                                border: `1px solid ${quoteToApprove.client_id ? '#86EFAC' : '#FCD34D'}`,
                                borderRadius: '10px',
                                padding: '1rem',
                                marginBottom: '1.25rem',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '12px'
                            }}>
                                <Building2 size={22} color={quoteToApprove.client_id ? '#166534' : '#B45309'} />
                                <div>
                                    <div style={{ fontSize: '0.92rem', fontWeight: 800, color: quoteToApprove.client_id ? '#166534' : '#92400E' }}>
                                        {quoteToApprove.client_name || quoteToApprove.profiles?.company_name || 'Cliente B2B'}
                                    </div>
                                    <div style={{ fontSize: '0.74rem', color: quoteToApprove.client_id ? '#15803D' : '#B45309', marginTop: '2px' }}>
                                        {quoteToApprove.client_id
                                            ? 'Cliente institucional formalizado. Se congelarán las tarifas vigentes.'
                                            : 'Prospecto comercial. Si requiere registrar RUT o dirección completa, ingresa a Ver Detalle.'}
                                    </div>
                                </div>
                            </div>

                            {/* Fechas de Vigencia */}
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                                <div>
                                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: 700, color: '#334155', marginBottom: '6px' }}>
                                        Presets de Vigencia Rápida
                                    </label>
                                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: '6px' }}>
                                        {[15, 30, 60, 90].map(days => (
                                            <button
                                                key={days}
                                                type="button"
                                                onClick={() => handleApplyPreset(days)}
                                                style={{
                                                    padding: '6px 8px',
                                                    borderRadius: '8px',
                                                    border: presetDays === days ? '1.5px solid #0D7A57' : '1px solid #CBD5E1',
                                                    backgroundColor: presetDays === days ? '#ECFDF5' : '#FFFFFF',
                                                    color: presetDays === days ? '#065F46' : '#64748B',
                                                    fontSize: '0.75rem',
                                                    fontWeight: '700',
                                                    cursor: 'pointer',
                                                    transition: 'all 0.15s'
                                                }}
                                            >
                                                {days === 30 ? '1 mes' : days === 60 ? '2 meses' : days === 90 ? '3 meses' : `${days} días`}
                                            </button>
                                        ))}
                                    </div>
                                </div>

                                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#64748B', marginBottom: '4px' }}>
                                            Fecha de Inicio
                                        </label>
                                        <input
                                            type="date"
                                            value={approvalStartDate}
                                            onChange={e => setApprovalStartDate(e.target.value)}
                                            style={{
                                                width: '100%',
                                                padding: '8px 10px',
                                                borderRadius: '8px',
                                                border: '1px solid #CBD5E1',
                                                fontSize: '0.8rem',
                                                color: '#1E293B',
                                                outline: 'none',
                                                boxSizing: 'border-box'
                                            }}
                                        />
                                        <div style={{ fontSize: '0.67rem', color: '#64748B', marginTop: '4px', fontWeight: 600 }}>
                                            Desde las 00:00 h (Inmediato si es hoy)
                                        </div>
                                    </div>
                                    <div>
                                        <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: 700, color: '#64748B', marginBottom: '4px' }}>
                                            Fecha de Vencimiento
                                        </label>
                                        <input
                                            type="date"
                                            value={approvalValidUntil}
                                            onChange={e => {
                                                setApprovalValidUntil(e.target.value);
                                                setPresetDays(0);
                                            }}
                                            style={{
                                                width: '100%',
                                                padding: '8px 10px',
                                                borderRadius: '8px',
                                                border: '1px solid #CBD5E1',
                                                fontSize: '0.8rem',
                                                color: '#1E293B',
                                                outline: 'none',
                                                boxSizing: 'border-box'
                                            }}
                                        />
                                        <div style={{ fontSize: '0.67rem', color: '#64748B', marginTop: '4px', fontWeight: 600 }}>
                                            Hasta las 23:59 h (Día completo incluido)
                                        </div>
                                    </div>
                                </div>

                                {/* Guía Visual de Entrada en Vigencia y Horario para el Operador */}
                                {(() => {
                                    const todayStr = getBogotaDateStr();
                                    const isImmediate = !approvalStartDate || approvalStartDate <= todayStr;
                                    const startFormatted = approvalStartDate
                                        ? formatBogotaDate(approvalStartDate, { day: '2-digit', month: 'short', year: 'numeric' })
                                        : 'Hoy';
                                    const endFormatted = approvalValidUntil
                                        ? formatBogotaDate(approvalValidUntil, { day: '2-digit', month: 'short', year: 'numeric' })
                                        : '---';

                                    return (
                                        <div style={{
                                            backgroundColor: isImmediate ? '#ECFDF5' : '#EFF6FF',
                                            border: `1px solid ${isImmediate ? '#A7F3D0' : '#BFDBFE'}`,
                                            borderRadius: '10px',
                                            padding: '10px 12px',
                                            marginTop: '2px',
                                            display: 'flex',
                                            alignItems: 'flex-start',
                                            gap: '10px'
                                        }}>
                                            <Clock size={16} color={isImmediate ? '#0D7A57' : '#1D4ED8'} style={{ marginTop: '2px', flexShrink: 0 }} />
                                            <div style={{ fontSize: '0.73rem', lineHeight: 1.45, color: isImmediate ? '#065F46' : '#1E3A8A' }}>
                                                <div style={{ fontWeight: 800, marginBottom: '2px' }}>
                                                    {isImmediate
                                                        ? 'Activación inmediata en tiempo real'
                                                        : `Activación programada para el ${startFormatted} a las 00:00 h`}
                                                </div>
                                                <div>
                                                    {isImmediate ? (
                                                        <>
                                                            Al confirmar, las tarifas congeladas entran en vigencia <strong>en este mismo instante</strong> (cubriendo todo el día desde las <strong>00:00 h</strong>) y regirán hasta el <strong>{endFormatted} a las 23:59 h</strong>. Cualquier pedido montado a partir de ahora tomará estos precios y reemplazará el acuerdo anterior.
                                                        </>
                                                    ) : (
                                                        <>
                                                            El acuerdo se activará automáticamente el <strong>{startFormatted} a las 00:00 h (medianoche)</strong> y regirá hasta el <strong>{endFormatted} a las 23:59 h</strong> para los pedidos dentro de ese rango de fechas.
                                                        </>
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    );
                                })()}
                            </div>
                        </div>

                        {/* Botonera de Acciones */}
                        <div style={{
                            padding: '1rem 1.5rem',
                            borderTop: '1px solid #E2E8F0',
                            backgroundColor: '#F8FAFC',
                            display: 'flex',
                            justifyContent: 'flex-end',
                            gap: '8px'
                        }}>
                            <button
                                type="button"
                                onClick={() => setQuoteToApprove(null)}
                                style={{
                                    padding: '8px 14px',
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: 'white',
                                    color: '#475569',
                                    fontSize: '0.8rem',
                                    fontWeight: '600',
                                    cursor: 'pointer'
                                }}
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                onClick={handleConfirmApprove}
                                disabled={approving}
                                style={{
                                    padding: '8px 18px',
                                    borderRadius: '8px',
                                    border: 'none',
                                    backgroundColor: '#0D7A57',
                                    color: 'white',
                                    fontSize: '0.8rem',
                                    fontWeight: '700',
                                    cursor: approving ? 'not-allowed' : 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    boxShadow: '0 2px 6px rgba(13, 122, 87, 0.25)'
                                }}
                            >
                                {approving ? <Loader2 size={14} className="animate-spin" /> : <Handshake size={14} />}
                                Confirmar y Congelar Acuerdo
                            </button>
                        </div>
                    </div>
                </div>
            )}
            <PostCutoffExceptionModal
                isOpen={postCutoffModal.isOpen}
                targetEntityType="quote"
                targetEntityId={quoteToApprove?.client_id || quoteToApprove?.id || null}
                targetSummary={postCutoffModal.targetSummary}
                startDate={postCutoffModal.startDate}
                formattedTime={postCutoffModal.formattedTime}
                onClose={() => {
                    const res = postCutoffModal.resolve;
                    setPostCutoffModal((prev) => ({ ...prev, isOpen: false, resolve: null }));
                    if (res) res({ proceed: false });
                }}
                onScheduleTomorrow={(tomorrowDate) => {
                    const res = postCutoffModal.resolve;
                    setPostCutoffModal((prev) => ({ ...prev, isOpen: false, resolve: null }));
                    if (res) res({ proceed: true, scheduleTomorrowDate: tomorrowDate });
                }}
                onProceedWithException={(exceptionId) => {
                    const res = postCutoffModal.resolve;
                    setPostCutoffModal((prev) => ({ ...prev, isOpen: false, resolve: null }));
                    if (res) res({ proceed: true, exceptionId });
                }}
            />
        </main>
    );
}
