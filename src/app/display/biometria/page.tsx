'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Camera, QrCode, Wifi, WifiOff, CheckCircle2, AlertTriangle, XCircle, KeyRound, RefreshCw, UserCheck, UserPlus, Settings } from 'lucide-react';
import {
    evaluateFaceMatch,
    evaluateLivenessScores,
    extractValidEmbedding,
    type BiometricRosterItem,
} from '@/lib/hr/biometricsHelpers';
import { getBogotaDateString } from '@/lib/dateUtils';
import { idbAddPunch, idbListPunches, idbRemovePunch, type PunchType, type QueuedPunch } from '@/lib/hr/biometriaOfflineQueue';
import { captureVideoWebpBase64, loadBiometriaHumanModel } from '@/lib/hr/biometriaClientModel';
import BiometriaKioskViewport from '@/components/hr/BiometriaKioskViewport';
import BiometriaKioskEnrollModal from '@/components/hr/BiometriaKioskEnrollModal';

const PUNCH_LABELS: Array<{ id: PunchType; label: string }> = [
    { id: 'clock_in', label: 'Entrada' },
    { id: 'lunch_out', label: 'Sal. Almuerzo' },
    { id: 'lunch_in', label: 'Ent. Almuerzo' },
    { id: 'clock_out', label: 'Salida' },
    { id: 'break_out', label: 'Sal. Break' },
    { id: 'break_in', label: 'Ent. Break' },
];

export default function BiometriaKioskPage() {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const humanRef = useRef<any>(null);
    const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const [kioskToken, setKioskToken] = useState<string>('');
    const [tokenSaved, setTokenSaved] = useState(false);
    const [roster, setRoster] = useState<BiometricRosterItem[]>([]);
    const [punchType, setPunchType] = useState<PunchType>('clock_in');
    const [online, setOnline] = useState(true);
    const [queueCount, setQueueCount] = useState(0);
    const [modelReady, setModelReady] = useState(false);
    const [cameraReady, setCameraReady] = useState(false);
    const [showFallback, setShowFallback] = useState(false);
    const [showEnrollModal, setShowEnrollModal] = useState(false);
    const [showTokenConfig, setShowTokenConfig] = useState(false);
    const [fallbackCode, setFallbackCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [banner, setBanner] = useState<{
        tone: 'green' | 'amber' | 'red';
        title: string;
        detail: string;
    } | null>(null);

    const showFeedback = useCallback((tone: 'green' | 'amber' | 'red', title: string, detail: string) => {
        if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
        setBanner({ tone, title, detail });
        bannerTimerRef.current = setTimeout(() => {
            setBanner(null);
        }, 4000);
    }, []);

    const refreshQueueCount = useCallback(async () => {
        try {
            const items = await idbListPunches();
            setQueueCount(items.length);
        } catch {
            // ignore
        }
    }, []);

    const sendPunchToServer = useCallback(async (payload: QueuedPunch, token: string): Promise<{ ok: boolean; status: number; data: any }> => {
        const res = await fetch('/api/hr/biometrics/punch', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { 'X-Biometrics-Kiosk-Token': token } : {}),
            },
            body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        return { ok: res.ok, status: res.status, data };
    }, []);

    const flushOfflineQueue = useCallback(async (token: string) => {
        if (!navigator.onLine) return;
        const items = await idbListPunches().catch(() => []);
        for (const item of items) {
            try {
                const res = await sendPunchToServer(item, token);
                if (res.ok || res.status === 409 || res.status === 422 || res.status === 404) {
                    await idbRemovePunch(item.client_event_id);
                }
            } catch {
                break;
            }
        }
        await refreshQueueCount();
    }, [refreshQueueCount, sendPunchToServer]);

    const loadRoster = useCallback(async (token: string) => {
        try {
            const res = await fetch('/api/hr/biometrics/roster', {
                headers: token ? { 'X-Biometrics-Kiosk-Token': token } : {},
            });
            const data = await res.json();
            if (res.ok && Array.isArray(data?.roster)) {
                setRoster(data.roster);
                localStorage.setItem('frufresco_bio_roster_cache', JSON.stringify(data.roster));
            }
        } catch {
            const cached = localStorage.getItem('frufresco_bio_roster_cache');
            if (cached) {
                try { setRoster(JSON.parse(cached)); } catch { /* ignore */ }
            }
        }
    }, []);

    useEffect(() => {
        const saved = localStorage.getItem('frufresco_bio_kiosk_token') || '';
        if (saved) {
            setKioskToken(saved);
            setTokenSaved(true);
            void loadRoster(saved);
        }
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/display/biometria/sw.js', { scope: '/display/biometria/' }).catch(() => {});
        }
        setOnline(navigator.onLine);
        void refreshQueueCount();

        const onOnline = () => {
            setOnline(true);
            const t = localStorage.getItem('frufresco_bio_kiosk_token') || '';
            void flushOfflineQueue(t);
            void loadRoster(t);
        };
        const onOffline = () => setOnline(false);
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', onOffline);
        return () => {
            window.removeEventListener('online', onOnline);
            window.removeEventListener('offline', onOffline);
        };
    }, [flushOfflineQueue, loadRoster, refreshQueueCount]);

    useEffect(() => {
        let stream: MediaStream | null = null;
        let cancelled = false;
        (async () => {
            try {
                stream = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 800 } },
                    audio: false,
                });
                if (!cancelled && videoRef.current) {
                    videoRef.current.srcObject = stream;
                    await videoRef.current.play();
                    const track = stream.getVideoTracks()[0];
                    const hasFrames = Boolean(track && track.readyState === 'live' && videoRef.current.videoWidth > 0);
                    setCameraReady(hasFrames);
                }
            } catch {
                setCameraReady(false);
            }
        })();

        (async () => {
            try {
                const human = await loadBiometriaHumanModel();
                if (!cancelled) {
                    humanRef.current = human;
                    setModelReady(true);
                }
            } catch {
                if (!cancelled) setModelReady(false);
            }
        })();

        return () => {
            cancelled = true;
            if (stream) {
                stream.getTracks().forEach((t) => t.stop());
            }
        };
    }, []);

    const captureWebpEvidence = (): string | undefined => captureVideoWebpBase64(videoRef.current, canvasRef.current);

    const submitPunch = async (queued: QueuedPunch): Promise<boolean> => {
        if (!navigator.onLine) {
            await idbAddPunch(queued);
            await refreshQueueCount();
            showFeedback('amber', 'Guardado sin internet', 'Se sincronizará automáticamente al volver la conexión.');
            return true;
        }
        try {
            const res = await sendPunchToServer(queued, kioskToken);
            if (res.ok) {
                const status = res.data?.punch?.verification_status;
                const colName = res.data?.collaborator_name || 'Colaborador';
                if (status === 'pending_review') {
                    showFeedback('amber', `${colName} — Pendiente Revisión`, res.data?.message || 'Marcación registrada para validación de TH.');
                } else {
                    showFeedback('green', `${colName} — Registrado`, `${PUNCH_LABELS.find((p) => p.id === queued.punch_type)?.label || queued.punch_type} (${getBogotaDateString()})`);
                }
                return true;
            }
            if (res.status === 409) {
                if (res.data?.code === 'INVALID_PUNCH_SEQUENCE') {
                    showFeedback('amber', 'Secuencia no permitida', res.data?.error || 'Selecciona el tipo de marcación correcto.');
                    const nextAllowed = Array.isArray(res.data?.allowed_next) ? res.data.allowed_next : [];
                    if (nextAllowed.length === 1 && PUNCH_LABELS.some((p) => p.id === nextAllowed[0])) {
                        setPunchType(nextAllowed[0]);
                    }
                } else {
                    showFeedback('amber', 'Antirrebote Activo', res.data?.error || 'Espera 2 minutos antes de volver a marcar.');
                }
                return false;
            }
            showFeedback('red', 'No Registrado', res.data?.error || 'Error validando marcación.');
            return false;
        } catch {
            await idbAddPunch(queued);
            await refreshQueueCount();
            showFeedback('amber', 'Guardado sin internet', 'Sin conexión al servidor; encolado localmente.');
            return true;
        }
    };

    const handleFacePunch = async () => {
        if (busy) return;
        if (!humanRef.current || !videoRef.current || !modelReady) {
            showFeedback('amber', 'Motor Facial Cargando', 'Usa el respaldo QR/Cédula si necesitas marcar de inmediato.');
            return;
        }
        if (roster.length === 0) {
            showFeedback('red', 'Sin Rostros Enrolados', 'Sincroniza el directorio biométrico o usa respaldo QR/Cédula.');
            return;
        }
        setBusy(true);
        try {
            const result = await humanRef.current.detect(videoRef.current);
            const faces = Array.isArray(result?.face) ? result.face : [];
            if (faces.length === 0) {
                showFeedback('red', 'Rostro No Detectado', 'Retira gorra, cofia y tapabocas, y ubícate dentro del óvalo.');
                return;
            }
            if (faces.length > 1) {
                showFeedback('amber', 'Múltiples Rostros', 'Solo debe haber una persona frente a la cámara.');
                return;
            }
            const face = faces[0];
            const embedding = extractValidEmbedding(face?.embedding);
            if (!embedding) {
                showFeedback('red', 'Rostro No Detectado', 'Ubica tu rostro dentro del óvalo con buena luz.');
                return;
            }
            const liveness = evaluateLivenessScores(face?.real, face?.live);
            if (!liveness.ok) {
                showFeedback('red', 'Alerta Antisuplantación', 'No se permite foto o pantalla. Usa rostro en vivo.');
                return;
            }
            const outcome = evaluateFaceMatch(embedding, roster);
            if (outcome.status === 'ambiguous') {
                showFeedback('amber', 'Lectura Ambigua', 'Retira gorra/cofia, acércate a la luz o usa respaldo QR / Cédula.');
                return;
            }
            if (outcome.status === 'no_match') {
                showFeedback('red', 'Rostro No Reconocido', 'Retira gorra, cofia y tapabocas, mira de frente o usa QR / Cédula.');
                return;
            }
            await submitPunch({
                client_event_id: crypto.randomUUID(),
                collaborator_id: outcome.collaborator.collaborator_id,
                punch_type: punchType,
                captured_at_client: new Date().toISOString(),
                method: 'face_liveness',
                match_score: outcome.score,
                liveness_score: liveness.score,
                evidence_webp_base64: captureWebpEvidence(),
            });
        } finally {
            setBusy(false);
        }
    };

    const handleFallbackPunch = async (e: React.FormEvent) => {
        e.preventDefault();
        if (busy || !fallbackCode.trim()) return;
        setBusy(true);
        try {
            const code = fallbackCode.trim();
            const method = /^\d{5,15}$/.test(code) ? 'doc_fallback' : 'qr_fallback';
            const ok = await submitPunch({
                client_event_id: crypto.randomUUID(),
                fallback_code: code,
                punch_type: punchType,
                captured_at_client: new Date().toISOString(),
                method,
                evidence_webp_base64: captureWebpEvidence(),
            });
            if (ok) {
                setFallbackCode('');
                setShowFallback(false);
            }
        } finally {
            setBusy(false);
        }
    };

    const handleCloseEnrollModal = useCallback(() => setShowEnrollModal(false), []);
    const handleEnrolledRefresh = useCallback(async () => {
        await loadRoster(kioskToken);
    }, [kioskToken, loadRoster]);

    const saveToken = () => {
        const clean = kioskToken.trim();
        localStorage.setItem('frufresco_bio_kiosk_token', clean);
        setTokenSaved(Boolean(clean));
        void loadRoster(clean);
    };

    return (
        <div style={{ minHeight: '100dvh', maxWidth: '480px', margin: '0 auto', backgroundColor: '#064E3B', color: '#FFFFFF', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '0.85rem', boxSizing: 'border-box', position: 'relative' }}>
            {banner && (
                <div
                    style={{ position: 'fixed', inset: 0, zIndex: 50, backgroundColor: banner.tone === 'green' ? 'rgba(6, 95, 70, 0.96)' : banner.tone === 'amber' ? 'rgba(180, 83, 9, 0.96)' : 'rgba(153, 27, 27, 0.96)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2rem', textAlign: 'center' }}
                    onClick={() => setBanner(null)}
                >
                    {banner.tone === 'green' && <CheckCircle2 size={72} />}
                    {banner.tone === 'amber' && <AlertTriangle size={72} />}
                    {banner.tone === 'red' && <XCircle size={72} />}
                    <h2 style={{ fontSize: '1.5rem', fontWeight: 900, margin: '1rem 0 0.5rem 0' }}>{banner.title}</h2>
                    <p style={{ fontSize: '1rem', fontWeight: 600, margin: 0 }}>{banner.detail}</p>
                </div>
            )}

            <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                <div>
                    <div style={{ fontSize: '0.72rem', fontWeight: 800, letterSpacing: '0.06em', color: '#A7F3D0' }}>
                        FRUFRESCO • KIOSCO BIOMÉTRICO
                    </div>
                    <div style={{ fontSize: '0.78rem', fontWeight: 600, color: '#D1FAE5' }}>
                        Rostros activos: {roster.length} • {modelReady ? 'IA Lista' : 'Cargando IA...'}
                    </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
                    <button
                        type="button"
                        onClick={() => setShowEnrollModal(true)}
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', minHeight: '44px', backgroundColor: '#065F46', color: '#FFFFFF', border: '1px solid #34D399', borderRadius: '999px', padding: '6px 12px', fontSize: '0.74rem', fontWeight: 800, cursor: 'pointer', whiteSpace: 'nowrap' }}
                    >
                        <UserPlus size={14} /> Enrolar RH
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowTokenConfig((v) => !v)}
                        aria-label="Configurar estación"
                        title="Configurar código de estación"
                        style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', minWidth: '44px', minHeight: '44px', backgroundColor: '#065F46', color: '#FFFFFF', border: '1px solid #34D399', borderRadius: '999px', cursor: 'pointer' }}
                    >
                        <Settings size={15} />
                    </button>
                    {queueCount > 0 && (
                        <button
                            type="button"
                            onClick={() => void flushOfflineQueue(kioskToken)}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', minHeight: '36px', backgroundColor: '#F59E0B', color: '#0F172A', border: 'none', borderRadius: '999px', padding: '4px 10px', fontSize: '0.72rem', fontWeight: 800, cursor: 'pointer' }}
                        >
                            <RefreshCw size={12} /> Cola: {queueCount}
                        </button>
                    )}
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: online ? '#047857' : '#B45309', color: '#FFFFFF', padding: '5px 10px', borderRadius: '999px', fontSize: '0.72rem', fontWeight: 800 }}>
                        {online ? <Wifi size={12} /> : <WifiOff size={12} />}
                        {online ? 'En línea' : 'Sin internet'}
                    </span>
                </div>
            </header>

            {(!tokenSaved || showTokenConfig) && (
                <div style={{ backgroundColor: '#065F46', border: '1px solid #34D399', borderRadius: '10px', padding: '0.75rem', marginTop: '0.5rem' }}>
                    <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#FFFFFF', marginBottom: '6px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <KeyRound size={14} /> Código de estación
                    </div>
                    <div style={{ display: 'flex', gap: '6px' }}>
                        <input
                            type="password"
                            value={kioskToken}
                            onChange={(e) => setKioskToken(e.target.value)}
                            placeholder="Pega el código de la estación..."
                            style={{ flex: 1, minHeight: '44px', padding: '6px 10px', borderRadius: '6px', border: 'none', color: '#0F172A', fontSize: '0.82rem' }}
                        />
                        <button
                            type="button"
                            onClick={() => { saveToken(); setShowTokenConfig(false); }}
                            style={{ minHeight: '44px', backgroundColor: '#10B981', color: '#022C22', fontWeight: 800, border: 'none', borderRadius: '6px', padding: '6px 14px', cursor: 'pointer', fontSize: '0.8rem' }}
                        >
                            Activar
                        </button>
                    </div>
                </div>
            )}

            <BiometriaKioskViewport videoRef={videoRef} canvasRef={canvasRef} cameraReady={cameraReady} />

            <BiometriaKioskEnrollModal
                open={showEnrollModal}
                onClose={handleCloseEnrollModal}
                videoRef={videoRef}
                humanRef={humanRef}
                cameraReady={cameraReady}
                modelReady={modelReady}
                onEnrolled={handleEnrolledRefresh}
            />

            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '10px', marginBottom: '0.75rem' }}>
                {PUNCH_LABELS.map((p) => (
                    <button
                        key={p.id}
                        type="button"
                        onClick={() => setPunchType(p.id)}
                        style={{
                            minHeight: '48px',
                            padding: '8px 6px',
                            borderRadius: '10px',
                            border: punchType === p.id ? '2px solid #A7F3D0' : '1px solid #047857',
                            backgroundColor: punchType === p.id ? '#10B981' : '#065F46',
                            color: punchType === p.id ? '#022C22' : '#FFFFFF',
                            fontWeight: 800,
                            fontSize: '0.78rem',
                            cursor: 'pointer',
                        }}
                    >
                        {p.label}
                    </button>
                ))}
            </div>

            {showFallback ? (
                <form onSubmit={handleFallbackPunch} style={{ display: 'flex', gap: '6px' }}>
                    <input
                        type="text"
                        value={fallbackCode}
                        onChange={(e) => setFallbackCode(e.target.value)}
                        placeholder="Escanea QR o digita Cédula..."
                        autoFocus
                        style={{ flex: 1, padding: '12px', borderRadius: '10px', border: 'none', fontSize: '0.92rem', color: '#0F172A', fontWeight: 700 }}
                    />
                    <button
                        type="submit"
                        disabled={busy}
                        style={{ backgroundColor: '#F59E0B', color: '#0F172A', border: 'none', borderRadius: '10px', padding: '0 16px', fontWeight: 900, cursor: 'pointer' }}
                    >
                        Marcar
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowFallback(false)}
                        style={{ backgroundColor: '#065F46', color: '#FFFFFF', border: '1px solid #34D399', borderRadius: '10px', padding: '0 12px', fontWeight: 700, cursor: 'pointer' }}
                    >
                        Volver
                    </button>
                </form>
            ) : (
                <div style={{ display: 'flex', gap: '8px' }}>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleFacePunch()}
                        style={{
                            flex: 1,
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '8px',
                            padding: '14px',
                            borderRadius: '12px',
                            border: 'none',
                            backgroundColor: '#10B981',
                            color: '#022C22',
                            fontWeight: 900,
                            fontSize: '1rem',
                            cursor: 'pointer',
                        }}
                    >
                        {busy ? <UserCheck size={20} /> : <Camera size={20} />}
                        {busy ? 'Validando...' : 'Marcar con Rostro'}
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowFallback(true)}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            gap: '6px',
                            padding: '14px',
                            borderRadius: '12px',
                            border: '1px solid #34D399',
                            backgroundColor: '#065F46',
                            color: '#FFFFFF',
                            fontWeight: 800,
                            fontSize: '0.82rem',
                            cursor: 'pointer',
                        }}
                    >
                        <QrCode size={18} /> QR / CC
                    </button>
                </div>
            )}
        </div>
    );
}
