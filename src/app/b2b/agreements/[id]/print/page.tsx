'use client';

import React, { Suspense, useState, useEffect, useCallback } from 'react';
import { useParams, useSearchParams } from 'next/navigation';
import { Printer, X } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/authContext';
import { OfficialAgreementDocument } from '@/components/print';
import type { B2BClientBillingMeta } from '@/lib/b2b/b2bAgreementUtils';

function PrintAgreementContent() {
    const params = useParams();
    const searchParams = useSearchParams();
    const { loading: authLoading } = useAuth();

    const agreementId = params?.id ? String(params.id) : '';
    const clientId = searchParams?.get('clientId') || '';
    const branchId = searchParams?.get('branchId') || '';

    const [agreement, setAgreement] = useState<any>(null);
    const [clientProfile, setClientProfile] = useState<any>(null);
    const [todayBogota, setTodayBogota] = useState<string>('');
    const [isMasterAgreement, setIsMasterAgreement] = useState<boolean>(false);
    const [clientBillingMeta, setClientBillingMeta] = useState<B2BClientBillingMeta | null>(null);
    const [loading, setLoading] = useState(true);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [assetsReady, setAssetsReady] = useState(false);

    const loadAgreementData = useCallback(
        async (signal: AbortSignal) => {
            if (!agreementId) return;
            setLoading(true);
            setErrorMsg(null);
            try {
                const { data: { session } } = await supabase.auth.getSession();
                const token = session?.access_token;

                const qs = new URLSearchParams();
                if (clientId) qs.set('clientId', clientId);
                if (branchId) qs.set('branchId', branchId);
                const queryString = qs.toString();

                const res = await fetch(
                    `/api/b2b/agreements/${encodeURIComponent(agreementId)}${queryString ? `?${queryString}` : ''}`,
                    {
                        headers: token ? { Authorization: `Bearer ${token}` } : {},
                        signal,
                    }
                );
                const json = await res.json().catch(() => ({}));

                if (!res.ok) {
                    throw new Error(json.error || 'No tienes autorización para ver este acuerdo comercial.');
                }
                if (signal.aborted) return;

                const mergedAgreement = json.agreement
                    ? { ...json.agreement, quote_items: Array.isArray(json.items) ? json.items : [] }
                    : null;

                setAgreement(mergedAgreement);
                setClientProfile(json.clientProfile || null);
                setTodayBogota(json.todayBogota || '');
                setIsMasterAgreement(Boolean(json.isMasterAgreement));
                setClientBillingMeta(json.clientBillingMeta || null);

                const logoReadyPromise = new Promise<void>((resolve) => {
                    const img = new Image();
                    img.onload = () => resolve();
                    img.onerror = () => resolve();
                    img.src = '/logo-investments-symbol.png';
                });
                const fontsPromise =
                    typeof document !== 'undefined' && document.fonts?.ready
                        ? document.fonts.ready.catch(() => undefined)
                        : Promise.resolve();

                await Promise.all([logoReadyPromise, fontsPromise]);
                if (!signal.aborted) {
                    setAssetsReady(true);
                }
            } catch (err: any) {
                if (signal.aborted || err?.name === 'AbortError') return;
                console.error('Error cargando documento de acuerdo:', err);
                setErrorMsg(err.message || 'No se pudo cargar el documento del acuerdo comercial.');
                setAssetsReady(true);
            } finally {
                if (!signal.aborted) {
                    setLoading(false);
                }
            }
        },
        [agreementId, clientId, branchId]
    );

    useEffect(() => {
        if (authLoading || !agreementId) return;
        const controller = new AbortController();
        loadAgreementData(controller.signal);
        return () => controller.abort();
    }, [authLoading, agreementId, loadAgreementData]);

    useEffect(() => {
        if (!loading && !errorMsg && agreement && assetsReady) {
            const refCode = agreement.quote_number
                ? `ACU-${agreement.quote_number}`
                : `ACU-${String(agreement.id).substring(0, 8).toUpperCase()}`;
            document.title = `Acuerdo Comercial - ${clientProfile?.company_name || agreement.client_name || refCode}`;
            const timer = setTimeout(() => {
                window.print();
            }, 150);
            return () => clearTimeout(timer);
        }
    }, [loading, errorMsg, agreement, assetsReady, clientProfile]);

    if (loading) {
        return (
            <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', fontFamily: 'system-ui, sans-serif', color: '#475569', fontWeight: 600 }}>
                Generando Documento Formal de Acuerdo Comercial...
            </div>
        );
    }

    if (errorMsg || !agreement) {
        return (
            <div style={{ padding: '2rem', textAlign: 'center', fontFamily: 'system-ui, sans-serif', color: '#B91C1C', fontWeight: 700 }}>
                {errorMsg || 'Error: No se pudo cargar el documento del acuerdo comercial.'}
            </div>
        );
    }

    return (
        <div className="print-agreement-page">
            <style
                dangerouslySetInnerHTML={{
                    __html: `
                    @media print {
                        .no-print { display: none !important; }
                    }
                `,
                }}
            />
            <div
                className="no-print"
                style={{
                    position: 'sticky',
                    top: 0,
                    zIndex: 50,
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    padding: '0.75rem 1.5rem',
                    backgroundColor: '#0F172A',
                    color: '#FFFFFF',
                }}
            >
                <span style={{ fontWeight: 800, fontSize: '0.9rem' }}>
                    Acuerdo Comercial Institucional
                </span>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem' }}>
                    <button
                        type="button"
                        onClick={() => window.print()}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            backgroundColor: '#0D7A57',
                            color: '#FFFFFF',
                            border: 'none',
                            padding: '0.45rem 0.9rem',
                            borderRadius: '8px',
                            fontWeight: 800,
                            fontSize: '0.82rem',
                            cursor: 'pointer',
                        }}
                    >
                        <Printer size={15} /> Imprimir / PDF
                    </button>
                    <button
                        type="button"
                        onClick={() => window.close()}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '6px',
                            backgroundColor: 'rgba(255,255,255,0.12)',
                            color: '#FFFFFF',
                            border: 'none',
                            padding: '0.45rem 0.85rem',
                            borderRadius: '8px',
                            fontWeight: 700,
                            fontSize: '0.82rem',
                            cursor: 'pointer',
                        }}
                    >
                        <X size={15} /> Cerrar
                    </button>
                </div>
            </div>

            <div style={{ maxWidth: '920px', margin: '0 auto', padding: '1rem' }}>
                <OfficialAgreementDocument
                    agreement={agreement}
                    clientProfile={clientProfile}
                    todayBogota={todayBogota}
                    isMasterAgreement={isMasterAgreement}
                    clientBillingMeta={clientBillingMeta}
                />
            </div>
        </div>
    );
}

export default function PrintAgreementPage() {
    return (
        <Suspense
            fallback={
                <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', minHeight: '100vh', fontFamily: 'system-ui, sans-serif', color: '#475569' }}>
                    Cargando acuerdo comercial...
                </div>
            }
        >
            <PrintAgreementContent />
        </Suspense>
    );
}
