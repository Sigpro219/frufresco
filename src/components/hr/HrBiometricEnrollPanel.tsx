'use client';

import React, { useState, useRef, useEffect, useCallback } from 'react';
import { Camera, Printer, ShieldCheck, ShieldOff, RefreshCw } from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { capturePortraitWebpBase64, loadBiometriaHumanModel } from '@/lib/hr/biometriaClientModel';
import {
    buildBiometricConsent1581PrintHtml,
    openGoldenPrintWindow,
    type CompanyLetterhead,
} from '@/lib/hr/hrGoldenPrint';

interface Props {
    collaboratorId: string;
    collab: any;
    documents: any[];
    canOperate: boolean;
    onReload: () => Promise<void>;
    onNotify: (msg: string, type?: 'success' | 'error' | 'warning') => void;
}

export default function HrBiometricEnrollPanel({
    collaboratorId,
    collab,
    documents,
    canOperate,
    onReload,
    onNotify,
}: Props) {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const streamRef = useRef<MediaStream | null>(null);
    const humanRef = useRef<any>(null);
    const mountedRef = useRef(true);

    const [cameraOn, setCameraOn] = useState(false);
    const [busy, setBusy] = useState(false);
    const [company, setCompany] = useState<CompanyLetterhead>({
        name: 'INVESTMENTS CORTES SAS',
        nit: '901393217-5',
        phone: '313 398 9069',
    });

    const hasConsent = documents.some(
        (d) => d.doc_type === 'biometric_consent_1581' && d.is_current !== false
    );

    const stopCamera = useCallback(() => {
        if (streamRef.current) {
            streamRef.current.getTracks().forEach((t) => t.stop());
            streamRef.current = null;
        }
        if (videoRef.current) {
            videoRef.current.srcObject = null;
        }
        setCameraOn(false);
    }, []);

    useEffect(() => {
        let alive = true;
        supabase.auth.getSession().then(async ({ data }) => {
            const token = data?.session?.access_token;
            if (!token || !alive) return;
            const res = await fetch('/api/hr/settings', { headers: { Authorization: `Bearer ${token}` } });
            const json = await res.json().catch(() => null);
            if (!alive || !json?.success || !Array.isArray(json.settings)) return;
            const m = new Map<string, string>(json.settings.map((r: any) => [r.key, String(r.value || '')]));
            setCompany({
                name: m.get('hr_payroll_company_name') || 'INVESTMENTS CORTES SAS',
                nit: m.get('hr_payroll_company_nit') || '901393217-5',
                phone: m.get('hr_payroll_company_phone') || '313 398 9069',
                address: m.get('hr_payroll_company_address') || '',
                logoUrl: m.get('hr_payroll_company_logo_url') || '',
            });
        }).catch(() => {});
        const onVisibilityChange = () => {
            const v = videoRef.current;
            if (!v || !streamRef.current) return;
            if (document.hidden) v.pause();
            else v.play().catch(() => {});
        };
        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => {
            alive = false;
            mountedRef.current = false;
            document.removeEventListener('visibilitychange', onVisibilityChange);
            stopCamera();
        };
    }, [stopCamera]);

    const handlePrintConsent = () => {
        const html = buildBiometricConsent1581PrintHtml(
            company,
            {
                contact_name: collab?.contact_name || 'Colaborador',
                document_id: collab?.document_id || null,
                document_type: collab?.document_type || 'CC',
            },
            getBogotaDateString(),
            typeof window !== 'undefined' ? window.location.origin : ''
        );
        openGoldenPrintWindow(html);
    };

    const handleStartCamera = async () => {
        if (!hasConsent) {
            onNotify('Archiva primero el Consentimiento Ley 1581 firmado antes de enrolar rostro.', 'warning');
            return;
        }
        setBusy(true);
        try {
            if (!navigator.mediaDevices?.getUserMedia) {
                throw new Error('Este navegador no expone cámara para enrolamiento.');
            }
            const stream = await navigator.mediaDevices.getUserMedia({
                video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 } },
                audio: false,
            });
            if (!mountedRef.current) {
                stream.getTracks().forEach((t) => t.stop());
                return;
            }
            streamRef.current = stream;
            if (videoRef.current) {
                videoRef.current.srcObject = stream;
                await videoRef.current.play();
            }
            if (!mountedRef.current) {
                stopCamera();
                return;
            }
            setCameraOn(true);
            if (!humanRef.current) {
                const loaded = await loadBiometriaHumanModel();
                if (!mountedRef.current) {
                    stopCamera();
                    return;
                }
                humanRef.current = loaded;
            }
            onNotify('Cámara y modelo facial listos. Centra el rostro y pulsa Capturar.', 'success');
        } catch (err: any) {
            stopCamera();
            onNotify(err?.message || 'No se pudo iniciar cámara o modelo biométrico.', 'error');
        } finally {
            setBusy(false);
        }
    };

    const handleCaptureEnroll = async () => {
        if (!videoRef.current || !humanRef.current) return;
        setBusy(true);
        try {
            const det = await humanRef.current.detect(videoRef.current);
            const face = det?.face?.[0];
            const rawEmbedding: number[] = Array.isArray(face?.embedding)
                ? face.embedding
                : face?.embedding
                    ? Array.from(face.embedding)
                    : [];
            if (![128, 512, 1024].includes(rawEmbedding.length)) {
                throw new Error('No se detectó un vector facial válido (128/512/1024 dims). Reintenta con mejor iluminación.');
            }
            const portraitWebpBase64 = capturePortraitWebpBase64(videoRef.current, canvasRef.current);
            const token = (await supabase.auth.getSession()).data.session?.access_token || '';
            const res = await fetch('/api/hr/biometrics/enroll', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
                body: JSON.stringify({
                    collaborator_id: collaboratorId,
                    model_version: String(humanRef.current?.version || 'human-v3'),
                    embedding: rawEmbedding.map((n) => Number(n)),
                    ...(portraitWebpBase64 ? { portrait_webp_base64: portraitWebpBase64 } : {}),
                }),
            });
            const json = await res.json();
            if (!res.ok || !json.success) {
                throw new Error(json.error || 'Error guardando plantilla biométrica.');
            }
            stopCamera();
            onNotify('Rostro enrolado correctamente (Ley 1581 verificada).', 'success');
            await onReload();
        } catch (err: any) {
            onNotify(err?.message || 'Error en captura biométrica.', 'error');
        } finally {
            setBusy(false);
        }
    };

    const handleRevoke = async () => {
        setBusy(true);
        try {
            const token = (await supabase.auth.getSession()).data.session?.access_token || '';
            const res = await fetch(`/api/hr/biometrics/enroll?collaboratorId=${collaboratorId}`, {
                method: 'DELETE',
                headers: { Authorization: `Bearer ${token}` },
            });
            const json = await res.json();
            if (!res.ok || !json.success) throw new Error(json.error || 'Error revocando biometría.');
            stopCamera();
            onNotify('Plantilla biométrica revocada.', 'success');
            await onReload();
        } catch (err: any) {
            onNotify(err?.message || 'Error revocando biometría.', 'error');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div style={{ border: '1px solid #CBD5E1', borderRadius: '10px', padding: '0.85rem', backgroundColor: '#F8FAFC', display: 'flex', flexDirection: 'column', gap: '0.6rem' }}>
            <canvas ref={canvasRef} style={{ display: 'none' }} />
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {collab?.biometric_enabled ? <ShieldCheck size={15} color="#0D7A57" /> : <ShieldOff size={15} color="#64748B" />}
                    Biometría Facial & Ley 1581/2012
                </div>
                <span style={{ padding: '2px 8px', borderRadius: '999px', fontSize: '0.68rem', fontWeight: 800, backgroundColor: hasConsent ? '#ECFDF5' : '#FEF3C7', color: hasConsent ? '#065F46' : '#92400E' }}>
                    {hasConsent ? 'Consentimiento Archivado' : 'Falta Consentimiento Firmado'}
                </span>
            </div>

            <div style={{ display: 'flex', gap: '6px', flexWrap: 'wrap' }}>
                <button
                    type="button"
                    onClick={handlePrintConsent}
                    style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '6px 10px', borderRadius: '7px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#0F172A', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                >
                    <Printer size={13} /> Imprimir Consentimiento 1581
                </button>
                {canOperate && !cameraOn && (
                    <button
                        type="button"
                        disabled={busy || !hasConsent}
                        onClick={() => void handleStartCamera()}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '6px 10px', borderRadius: '7px', border: 'none', backgroundColor: hasConsent ? '#0D7A57' : '#94A3B8', color: '#FFFFFF', fontSize: '0.75rem', fontWeight: 700, cursor: hasConsent ? 'pointer' : 'not-allowed' }}
                    >
                        <Camera size={13} /> {busy ? 'Cargando...' : 'Enrolar Rostro'}
                    </button>
                )}
                {canOperate && collab?.biometric_enabled && (
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleRevoke()}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '6px 10px', borderRadius: '7px', border: '1px solid #FECACA', backgroundColor: '#FEF2F2', color: '#DC2626', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                    >
                        <ShieldOff size={13} /> Revocar Biometría
                    </button>
                )}
            </div>

            <div style={{ display: cameraOn ? 'flex' : 'none', flexDirection: 'column', gap: '6px', alignItems: 'flex-start' }}>
                <video
                    ref={videoRef}
                    muted
                    playsInline
                    style={{ width: '260px', height: '195px', objectFit: 'cover', borderRadius: '8px', border: '2px solid #0D7A57', backgroundColor: '#0F172A' }}
                />
                <div style={{ display: 'flex', gap: '6px' }}>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleCaptureEnroll()}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '6px 12px', borderRadius: '7px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontSize: '0.75rem', fontWeight: 800, cursor: 'pointer' }}
                    >
                        <RefreshCw size={13} /> {busy ? 'Procesando...' : 'Capturar y Enrolar'}
                    </button>
                    <button
                        type="button"
                        onClick={stopCamera}
                        style={{ padding: '6px 10px', borderRadius: '7px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#475569', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                    >
                        Cancelar
                    </button>
                </div>
            </div>
        </div>
    );
}
