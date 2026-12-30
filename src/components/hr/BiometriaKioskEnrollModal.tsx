'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { Camera, CheckCircle2, Eye, EyeOff, Lock, Search, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import { evaluateLivenessScores, extractValidEmbedding } from '@/lib/hr/biometricsHelpers';
import { capturePortraitWebpBase64 } from '@/lib/hr/biometriaClientModel';

interface BiometriaKioskEnrollModalProps {
    open: boolean;
    onClose: () => void;
    videoRef: React.RefObject<HTMLVideoElement | null>;
    canvasRef: React.RefObject<HTMLCanvasElement | null>;
    humanRef: React.MutableRefObject<any>;
    cameraReady: boolean;
    modelReady: boolean;
    onEnrolled: () => Promise<void>;
}

interface CandidateItem {
    collaborator_id: string;
    contact_name: string;
    has_consent_1581: boolean;
    biometric_enabled: boolean;
    has_active_template: boolean;
    enrolled_at: string | null;
}

function createEphemeralSupabaseClient(): SupabaseClient {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL || '';
    const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || '';
    if (!url || !anonKey) {
        throw new Error('Servicio de autenticación no disponible en esta estación.');
    }
    return createClient(url, anonKey, {
        auth: {
            persistSession: false,
            autoRefreshToken: false,
            detectSessionInUrl: false,
            storageKey: 'hr-kiosk-ephemeral',
        },
    });
}

export default function BiometriaKioskEnrollModal({
    open,
    onClose,
    videoRef,
    canvasRef,
    humanRef,
    cameraReady,
    modelReady,
    onEnrolled,
}: BiometriaKioskEnrollModalProps) {
    const clientRef = useRef<SupabaseClient | null>(null);
    const onCloseRef = useRef(onClose);
    onCloseRef.current = onClose;
    const openRef = useRef(open);
    openRef.current = open;
    const loginSeqRef = useRef(0);

    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [accessToken, setAccessToken] = useState<string | null>(null);
    const [candidates, setCandidates] = useState<CandidateItem[]>([]);
    const [search, setSearch] = useState('');
    const [selectedId, setSelectedId] = useState<string>('');
    const [busy, setBusy] = useState(false);
    const [statusMsg, setStatusMsg] = useState<{ tone: 'error' | 'success' | 'info'; text: string } | null>(null);

    const clearEphemeralSession = useCallback(async () => {
        loginSeqRef.current += 1;
        const cli = clientRef.current;
        clientRef.current = null;
        setAccessToken(null);
        setCandidates([]);
        setSelectedId('');
        setEmail('');
        setPassword('');
        setSearch('');
        if (cli) {
            await cli.auth.signOut({ scope: 'local' }).catch(() => {});
        }
    }, []);

    const handleClose = useCallback(() => {
        setStatusMsg(null);
        void clearEphemeralSession();
        onCloseRef.current();
    }, [clearEphemeralSession]);

    useEffect(() => {
        if (!open) {
            void clearEphemeralSession();
        }
    }, [open, clearEphemeralSession]);

    useEffect(() => {
        if (!open) return;
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape') handleClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
        };
    }, [open, handleClose]);

    useEffect(() => {
        return () => {
            void clearEphemeralSession();
        };
    }, [clearEphemeralSession]);

    const fetchCandidates = useCallback(async (token: string) => {
        const res = await fetch('/api/hr/biometrics/enroll', {
            headers: { Authorization: `Bearer ${token}` },
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok || !json?.success || !Array.isArray(json.candidates)) {
            throw new Error(json?.error || `Error ${res.status} validando acceso RH.`);
        }
        setCandidates(json.candidates);
    }, []);

    const handleHrLogin = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy || !email.trim() || !password) return;
        const seq = ++loginSeqRef.current;
        setBusy(true);
        setStatusMsg(null);
        let cli: SupabaseClient | null = null;
        try {
            cli = createEphemeralSupabaseClient();
            const { data, error } = await cli.auth.signInWithPassword({ email: email.trim(), password });
            if (error || !data?.session?.access_token) {
                throw new Error(error?.message || 'Credenciales inválidas.');
            }
            const token = data.session.access_token;
            await fetchCandidates(token);
            if (!openRef.current || loginSeqRef.current !== seq) {
                await cli.auth.signOut({ scope: 'local' }).catch(() => {});
                return;
            }
            clientRef.current = cli;
            setAccessToken(token);
            setPassword('');
            setStatusMsg({ tone: 'info', text: 'Sesión RH efímera activa. Selecciona al colaborador.' });
        } catch (err: any) {
            if (cli) await cli.auth.signOut({ scope: 'local' }).catch(() => {});
            clientRef.current = null;
            setAccessToken(null);
            setStatusMsg({ tone: 'error', text: err?.message || 'Acceso denegado para enrolamiento.' });
        } finally {
            setBusy(false);
        }
    };

    const handleCaptureEnroll = async () => {
        if (busy || !accessToken || !selectedId) return;
        if (!cameraReady || !modelReady || !videoRef.current || !humanRef.current) {
            setStatusMsg({ tone: 'error', text: 'Esperando cámara y motor facial...' });
            return;
        }
        setBusy(true);
        setStatusMsg(null);
        try {
            const det = await humanRef.current.detect(videoRef.current);
            const faces = Array.isArray(det?.face) ? det.face : [];
            if (faces.length === 0) throw new Error('No se detectó rostro frente a la cámara.');
            if (faces.length > 1) throw new Error('Solo debe haber una persona frente a la cámara.');
            const face = faces[0];
            const liveness = evaluateLivenessScores(face?.real, face?.live);
            if (!liveness.ok) {
                throw new Error('Antisuplantación insuficiente. Acércate a la luz y mira de frente.');
            }
            const embedding = extractValidEmbedding(face?.embedding);
            if (!embedding) {
                throw new Error('No se obtuvo un vector facial válido (128/512/1024 dims). Reintenta.');
            }
            const portraitWebpBase64 = capturePortraitWebpBase64(videoRef.current, canvasRef.current);
            const res = await fetch('/api/hr/biometrics/enroll', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${accessToken}`,
                },
                body: JSON.stringify({
                    collaborator_id: selectedId,
                    model_version: String(humanRef.current?.version || 'human-v3'),
                    embedding,
                    ...(portraitWebpBase64 ? { portrait_webp_base64: portraitWebpBase64 } : {}),
                }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok || !json?.success) {
                throw new Error(json?.error || 'Error guardando plantilla biométrica.');
            }
            await fetchCandidates(accessToken);
            await onEnrolled();
            setStatusMsg({ tone: 'success', text: 'Rostro enrolado en estación correctamente (Ley 1581 OK).' });
        } catch (err: any) {
            setStatusMsg({ tone: 'error', text: err?.message || 'Error en captura biométrica.' });
        } finally {
            setBusy(false);
        }
    };

    if (!open) return null;

    const filtered = candidates.filter((c) =>
        c.contact_name.toLowerCase().includes(search.trim().toLowerCase())
    );
    const selectedCandidate = candidates.find((c) => c.collaborator_id === selectedId) || null;
    const canCapture = Boolean(accessToken && selectedCandidate?.has_consent_1581 && cameraReady && modelReady && !busy);

    return (
        <div role="dialog" aria-modal="true" aria-labelledby="enroll-modal-title" style={{ position: 'fixed', inset: 0, zIndex: 60, backgroundColor: 'rgba(2, 44, 34, 0.88)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0.75rem' }}>
            <div style={{ width: '100%', maxWidth: '430px', maxHeight: '90dvh', overflowY: 'auto', backgroundColor: '#FFFFFF', color: '#0F172A', borderRadius: '14px', border: '2px solid #10B981', padding: '1rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div id="enroll-modal-title" style={{ fontWeight: 900, fontSize: '0.94rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <Lock size={16} color="#0D7A57" /> Registro Facial en Estación (RH)
                    </div>
                    <button
                        type="button"
                        onClick={handleClose}
                        aria-label="Cerrar modal de enrolamiento"
                        style={{ minHeight: '44px', border: '1px solid #CBD5E1', backgroundColor: '#F8FAFC', borderRadius: '8px', padding: '6px 12px', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '4px', fontSize: '0.78rem', fontWeight: 700, color: '#0F172A' }}
                    >
                        <X size={14} /> Cerrar
                    </button>
                </div>

                {statusMsg && (
                    <div style={{ padding: '8px 10px', borderRadius: '8px', fontSize: '0.76rem', fontWeight: 700, backgroundColor: statusMsg.tone === 'error' ? '#FEF2F2' : statusMsg.tone === 'success' ? '#ECFDF5' : '#EFF6FF', color: statusMsg.tone === 'error' ? '#B91C1C' : statusMsg.tone === 'success' ? '#065F46' : '#1E40AF', border: `1px solid ${statusMsg.tone === 'error' ? '#FECACA' : statusMsg.tone === 'success' ? '#A7F3D0' : '#BFDBFE'}` }}>
                        {statusMsg.text}
                    </div>
                )}

                {!accessToken ? (
                    <form onSubmit={handleHrLogin} style={{ display: 'flex', flexDirection: 'column', gap: '0.65rem' }}>
                        <div style={{ fontSize: '0.78rem', color: '#334155', lineHeight: 1.4 }}>
                            Ingresa con tu cuenta de Jefe o Auxiliar de Talento Humano. La sesión se cierra automáticamente al salir.
                        </div>
                        <div>
                            <label htmlFor="enroll-rh-email" style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, color: '#0F172A', marginBottom: '4px' }}>Correo de Talento Humano</label>
                            <input id="enroll-rh-email" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nombre@frufresco.com" style={{ width: '100%', minHeight: '44px', padding: '10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.85rem', boxSizing: 'border-box' }} />
                        </div>
                        <div>
                            <label htmlFor="enroll-rh-password" style={{ display: 'block', fontSize: '0.74rem', fontWeight: 700, color: '#0F172A', marginBottom: '4px' }}>Contraseña</label>
                            <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                                <input id="enroll-rh-password" type={showPassword ? 'text' : 'password'} required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Ingresa tu contraseña" style={{ width: '100%', minHeight: '44px', padding: '10px 44px 10px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.85rem', boxSizing: 'border-box' }} />
                                <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} style={{ position: 'absolute', right: '2px', minWidth: '44px', minHeight: '44px', border: 'none', background: 'transparent', color: '#334155', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', justifyContent: 'center' }}>
                                    {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                </button>
                            </div>
                        </div>
                        <button type="submit" disabled={busy} style={{ minHeight: '44px', padding: '10px', borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, fontSize: '0.85rem', cursor: 'pointer' }}>
                            {busy ? 'Validando...' : 'Ingresar como Talento Humano'}
                        </button>
                    </form>
                ) : (
                    <>
                        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                            <Search size={14} color="#64748B" style={{ position: 'absolute', left: '10px' }} />
                            <input type="text" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar colaborador..." style={{ width: '100%', padding: '8px 10px 8px 30px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.82rem' }} />
                        </div>

                        <div style={{ maxHeight: '210px', overflowY: 'auto', border: '1px solid #E2E8F0', borderRadius: '8px', display: 'flex', flexDirection: 'column' }}>
                            {filtered.map((c) => {
                                const isSelected = c.collaborator_id === selectedId;
                                return (
                                    <button
                                        key={c.collaborator_id}
                                        type="button"
                                        disabled={!c.has_consent_1581}
                                        onClick={() => setSelectedId(c.collaborator_id)}
                                        style={{ textAlign: 'left', padding: '8px 10px', border: 'none', borderBottom: '1px solid #F1F5F9', backgroundColor: isSelected ? '#ECFDF5' : c.has_consent_1581 ? '#FFFFFF' : '#F8FAFC', opacity: c.has_consent_1581 ? 1 : 0.6, cursor: c.has_consent_1581 ? 'pointer' : 'not-allowed', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '6px' }}
                                    >
                                        <div>
                                            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#0F172A' }}>{c.contact_name}</div>
                                            {!c.has_consent_1581 && (
                                                <div style={{ fontSize: '0.68rem', color: '#B45309' }}>Archiva primero el Consentimiento 1581 en /admin/hr</div>
                                            )}
                                        </div>
                                        <div style={{ display: 'flex', gap: '4px', flexShrink: 0 }}>
                                            <span style={{ fontSize: '0.66rem', fontWeight: 800, padding: '2px 6px', borderRadius: '999px', backgroundColor: c.has_consent_1581 ? '#ECFDF5' : '#FEF3C7', color: c.has_consent_1581 ? '#065F46' : '#92400E', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                                {c.has_consent_1581 ? <ShieldCheck size={10} /> : <ShieldAlert size={10} />}
                                                {c.has_consent_1581 ? 'Listo 1581' : 'Falta 1581'}
                                            </span>
                                            <span style={{ fontSize: '0.66rem', fontWeight: 800, padding: '2px 6px', borderRadius: '999px', backgroundColor: c.has_active_template ? '#EFF6FF' : '#F1F5F9', color: c.has_active_template ? '#1D4ED8' : '#475569' }}>
                                                {c.has_active_template ? 'Enrolado' : 'Pendiente'}
                                            </span>
                                        </div>
                                    </button>
                                );
                            })}
                        </div>

                        {(!cameraReady || !modelReady) && (
                            <div style={{ fontSize: '0.74rem', color: '#B45309', fontWeight: 700 }}>
                                Esperando cámara y motor facial...
                            </div>
                        )}

                        <button
                            type="button"
                            disabled={!canCapture}
                            onClick={() => void handleCaptureEnroll()}
                            style={{ minHeight: '44px', padding: '11px', borderRadius: '10px', border: 'none', backgroundColor: canCapture ? '#0D7A57' : '#94A3B8', color: '#FFFFFF', fontWeight: 800, fontSize: '0.86rem', cursor: canCapture ? 'pointer' : 'not-allowed', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}
                        >
                            {busy ? <CheckCircle2 size={16} /> : <Camera size={16} />}
                            {busy ? 'Procesando...' : 'Capturar y Enrolar Aquí'}
                        </button>
                    </>
                )}
            </div>
        </div>
    );
}
