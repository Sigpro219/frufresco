'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import {
    evaluateFaceMatch,
    evaluateLivenessScores,
    extractValidEmbedding,
    type BiometricRosterItem,
} from '@/lib/hr/biometricsHelpers';
import { getBogotaDateString } from '@/lib/dateUtils';
import { formatPunchTypeLabel } from '@/lib/hr/hrUiLabels';
import { idbAddPunch, idbListPunches, idbRemovePunch, type PunchType, type QueuedPunch } from '@/lib/hr/biometriaOfflineQueue';

const VALID_PUNCH_TYPES = new Set<string>(['clock_in', 'lunch_out', 'lunch_in', 'clock_out', 'break_out', 'break_in']);
import { captureVideoWebpBase64, loadBiometriaHumanModel } from '@/lib/hr/biometriaClientModel';
import BiometriaKioskHeader from '@/components/hr/BiometriaKioskHeader';
import BiometriaKioskViewport from '@/components/hr/BiometriaKioskViewport';
import BiometriaKioskActionDock from '@/components/hr/BiometriaKioskActionDock';
import BiometriaKioskEnrollModal from '@/components/hr/BiometriaKioskEnrollModal';

const BIOMETRIA_KIOSK_CSS = `
.bio-kiosk-shell {
  width: 100%;
  max-width: 480px;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 0.75rem 0.9rem;
  box-sizing: border-box;
}
.bio-kiosk-grid {
  flex: 1 1 auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.bio-kiosk-viewport {
  min-height: 380px;
}
@media (min-width: 860px) {
  .bio-kiosk-shell {
    max-width: 1080px;
    padding: 1.25rem 1.5rem;
    gap: 14px;
  }
  .bio-kiosk-grid {
    display: grid;
    grid-template-columns: minmax(0, 1.65fr) minmax(300px, 1fr);
    gap: 18px;
    align-items: stretch;
  }
  .bio-kiosk-viewport {
    min-height: 520px;
  }
}
`;

export default function BiometriaKioskPage() {
    const videoRef = useRef<HTMLVideoElement | null>(null);
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const humanRef = useRef<any>(null);
    const bannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const flushingRef = useRef<boolean>(false);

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
    const [offlineRejectedCount, setOfflineRejectedCount] = useState(0);
    const [fallbackCode, setFallbackCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [banner, setBanner] = useState<{
        tone: 'green' | 'amber' | 'red';
        title: string;
        detail: string;
        avatarUrl?: string | null;
    } | null>(null);

    const showFeedback = useCallback((tone: 'green' | 'amber' | 'red', title: string, detail: string, avatarUrl?: string | null) => {
        if (bannerTimerRef.current) clearTimeout(bannerTimerRef.current);
        setBanner({ tone, title, detail, avatarUrl: avatarUrl || null });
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

    const safeQueuePunch = useCallback(async (queued: QueuedPunch, title: string, detail: string): Promise<boolean> => {
        try {
            await idbAddPunch(queued);
            await refreshQueueCount();
            showFeedback('amber', title, detail, '/avatars/neutral_01.jpg');
            return true;
        } catch {
            showFeedback('red', 'Cola local llena', 'Libere almacenamiento del equipo y reintente la marcación.');
            return false;
        }
    }, [refreshQueueCount, showFeedback]);

    const flushOfflineQueue = useCallback(async (token: string) => {
        if (!navigator.onLine || !token.trim() || flushingRef.current) return;
        flushingRef.current = true;
        try {
            const items = await idbListPunches().catch(() => []);
            let rejectedCount = 0;
            for (const item of items) {
                try {
                    const res = await sendPunchToServer(item, token);
                    if (res.ok) {
                        await idbRemovePunch(item.client_event_id);
                    } else if (res.status >= 500 || res.status === 429) {
                        break;
                    } else if (res.status === 401 || res.status === 403) {
                        showFeedback('amber', 'Código de estación inválido', 'Actualice el código desde Talento Humano para sincronizar la cola.');
                        break;
                    } else if (res.status === 400 || res.status === 404 || res.status === 409 || res.status === 422) {
                        await idbRemovePunch(item.client_event_id);
                        rejectedCount += 1;
                    }
                } catch {
                    break;
                }
            }
            if (rejectedCount > 0) setOfflineRejectedCount((prev) => prev + rejectedCount);
            await refreshQueueCount();
        } finally {
            flushingRef.current = false;
        }
    }, [refreshQueueCount, sendPunchToServer, showFeedback]);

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
            if (navigator.onLine) {
                void flushOfflineQueue(saved);
            }
        }
        if ('serviceWorker' in navigator) {
            navigator.serviceWorker.register('/display/biometria/sw.js', { scope: '/display/biometria' }).catch(() => {});
        }
        if (navigator.storage?.persist) {
            void navigator.storage.persist().catch(() => {});
        }
        setOnline(navigator.onLine);
        void refreshQueueCount();

        let cancelled = false;
        let wakeRequesting = false;
        let wakeSentinel: WakeLockSentinel | null = null;
        const requestWakeLock = async () => {
            if (cancelled || wakeRequesting || wakeSentinel || document.visibilityState !== 'visible') return;
            const wl = (navigator as Navigator & { wakeLock?: { request: (type: 'screen') => Promise<WakeLockSentinel> } }).wakeLock;
            if (!wl) return;
            wakeRequesting = true;
            try {
                const sentinel = await wl.request('screen');
                if (cancelled) { void sentinel.release().catch(() => {}); return; }
                wakeSentinel = sentinel;
                sentinel.addEventListener('release', () => { if (wakeSentinel === sentinel) wakeSentinel = null; });
            } catch {
                // Degradación silenciosa: el SO puede usar "Permanecer activa mientras carga" / Fully Kiosk
            } finally {
                wakeRequesting = false;
            }
        };
        const onVisibilityChange = () => { if (document.visibilityState === 'visible') void requestWakeLock(); };
        void requestWakeLock();
        document.addEventListener('visibilitychange', onVisibilityChange);

        const onOnline = () => {
            setOnline(true);
            const t = (localStorage.getItem('frufresco_bio_kiosk_token') || '').trim();
            if (t) { void flushOfflineQueue(t); void loadRoster(t); }
        };
        const onOffline = () => setOnline(false);
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', onOffline);
        return () => {
            cancelled = true;
            document.removeEventListener('visibilitychange', onVisibilityChange);
            if (wakeSentinel) {
                void wakeSentinel.release().catch(() => {});
                wakeSentinel = null;
            }
            window.removeEventListener('online', onOnline);
            window.removeEventListener('offline', onOffline);
            if (bannerTimerRef.current) {
                clearTimeout(bannerTimerRef.current);
                bannerTimerRef.current = null;
            }
        };
    }, [flushOfflineQueue, loadRoster, refreshQueueCount]);

    useEffect(() => {
        let stream: MediaStream | null = null;
        let cancelled = false;
        (async () => {
            try {
                const acquired = await navigator.mediaDevices.getUserMedia({
                    video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 800 } },
                    audio: false,
                });
                if (cancelled) {
                    acquired.getTracks().forEach((t) => t.stop());
                    return;
                }
                stream = acquired;
                if (videoRef.current) {
                    videoRef.current.srcObject = acquired;
                    await videoRef.current.play();
                    const track = acquired.getVideoTracks()[0];
                    const hasFrames = Boolean(track && track.readyState === 'live' && videoRef.current.videoWidth > 0);
                    setCameraReady(hasFrames);
                }
            } catch {
                if (!cancelled) setCameraReady(false);
            }
        })();

        const onVisibilityChange = () => {
            const v = videoRef.current;
            if (!v || !stream) return;
            if (document.hidden) {
                v.pause();
            } else {
                v.play().catch(() => {});
            }
        };
        document.addEventListener('visibilitychange', onVisibilityChange);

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
            document.removeEventListener('visibilitychange', onVisibilityChange);
            if (stream) {
                stream.getTracks().forEach((t) => t.stop());
                stream = null;
            }
        };
    }, []);

    const captureWebpEvidence = (): string | undefined => captureVideoWebpBase64(videoRef.current, canvasRef.current);

    const submitPunch = async (queued: QueuedPunch): Promise<boolean> => {
        if (!navigator.onLine) {
            return safeQueuePunch(queued, 'Guardado sin internet', 'Se sincronizará automáticamente al volver la conexión.');
        }
        if (flushingRef.current || queueCount > 0) {
            const ok = await safeQueuePunch(queued, 'En cola de sincronización', 'Esperando confirmación de marcaciones previas en orden.');
            if (ok && kioskToken.trim()) void flushOfflineQueue(kioskToken.trim());
            return ok;
        }
        let res: { ok: boolean; status: number; data: any };
        try {
            res = await sendPunchToServer(queued, kioskToken.trim());
        } catch {
            return safeQueuePunch(queued, 'Guardado sin internet', 'Sin conexión al servidor; encolado localmente.');
        }
        if (res.ok) {
            const status = res.data?.punch?.verification_status;
            const colName = res.data?.collaborator_name || 'Colaborador';
            const avatarUrl = typeof res.data?.avatar_url === 'string' ? res.data.avatar_url : '/avatars/neutral_01.jpg';
            if (status === 'pending_review') {
                showFeedback('amber', `${colName} — Pendiente Revisión`, res.data?.message || 'Marcación registrada para validación de TH.', avatarUrl);
            } else {
                showFeedback('green', `${colName} — Registrado`, `${formatPunchTypeLabel(queued.punch_type)} (${getBogotaDateString()})`, avatarUrl);
            }
            return true;
        }
        if (res.status === 409) {
            if (res.data?.code === 'INVALID_PUNCH_SEQUENCE') {
                showFeedback('amber', 'Secuencia no permitida', res.data?.error || 'Seleccione el tipo de marcación correcto.');
                const nextAllowed = Array.isArray(res.data?.allowed_next) ? res.data.allowed_next : [];
                if (nextAllowed.length === 1 && VALID_PUNCH_TYPES.has(String(nextAllowed[0]))) setPunchType(nextAllowed[0] as PunchType);
            } else {
                showFeedback('amber', 'Antirrebote Activo', res.data?.error || 'Espere 2 minutos antes de volver a marcar.');
            }
            return false;
        }
        if (res.status >= 500 || res.status === 429) {
            return safeQueuePunch(queued, 'Guardado en cola local', 'Servicio temporalmente ocupado; se sincronizará automáticamente.');
        }
        showFeedback('red', 'No Registrado', res.data?.error || 'Error validando marcación.');
        return false;
    };

    const handleFacePunch = async () => {
        if (busy) return;
        if (!humanRef.current || !videoRef.current || !modelReady) {
            showFeedback('amber', 'Motor Facial Cargando', 'Use el respaldo QR/Cédula si necesita marcar de inmediato.');
            return;
        }
        if (roster.length === 0) {
            showFeedback('red', 'Sin Rostros Enrolados', 'Sincronice el directorio biométrico o use respaldo QR/Cédula.');
            return;
        }
        setBusy(true);
        try {
            const result = await humanRef.current.detect(videoRef.current);
            const faces = Array.isArray(result?.face) ? result.face : [];
            if (faces.length === 0) {
                showFeedback('red', 'Rostro No Detectado', 'Retire gorra, cofia y tapabocas, y ubíquese dentro del óvalo.');
                return;
            }
            if (faces.length > 1) {
                showFeedback('amber', 'Múltiples Rostros', 'Solo debe haber una persona frente a la cámara.');
                return;
            }
            const face = faces[0];
            const embedding = extractValidEmbedding(face?.embedding);
            if (!embedding) {
                showFeedback('red', 'Rostro No Detectado', 'Ubique su rostro dentro del óvalo con buena luz.');
                return;
            }
            const liveness = evaluateLivenessScores(face?.real, face?.live);
            if (!liveness.ok) {
                showFeedback('red', 'Alerta Antisuplantación', 'No se permite foto o pantalla. Use rostro en vivo.');
                return;
            }
            const outcome = evaluateFaceMatch(embedding, roster);
            if (outcome.status === 'ambiguous') {
                showFeedback('amber', 'Lectura Ambigua', 'Retire gorra/cofia, acérquese a la luz o use respaldo QR / Cédula.');
                return;
            }
            if (outcome.status === 'no_match') {
                showFeedback('red', 'Rostro No Reconocido', 'Retire gorra, cofia y tapabocas, mire de frente o use QR / Cédula.');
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

    const saveToken = (): boolean => {
        const clean = kioskToken.trim();
        if (!clean) {
            showFeedback('amber', 'Código requerido', 'Pegue el código de la estación antes de activar.');
            return false;
        }
        setKioskToken(clean);
        localStorage.setItem('frufresco_bio_kiosk_token', clean);
        setTokenSaved(true);
        void loadRoster(clean);
        void flushOfflineQueue(clean);
        return true;
    };

    return (
        <div style={{ minHeight: '100dvh', width: '100%', backgroundColor: '#022C22', color: '#FFFFFF', display: 'flex', justifyContent: 'center', position: 'relative' }}>
            <style dangerouslySetInnerHTML={{ __html: BIOMETRIA_KIOSK_CSS }} />
            <div className="bio-kiosk-shell">
                {banner && (
                    <div
                        style={{ position: 'fixed', inset: 0, zIndex: 50, backgroundColor: banner.tone === 'green' ? 'rgba(6, 95, 70, 0.96)' : banner.tone === 'amber' ? 'rgba(180, 83, 9, 0.96)' : 'rgba(153, 27, 27, 0.96)', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', padding: '2rem', textAlign: 'center' }}
                        onClick={() => setBanner(null)}
                    >
                        {banner.avatarUrl ? (
                            <img src={banner.avatarUrl} alt="Colaborador" style={{ width: '48px', height: '48px', borderRadius: '999px', objectFit: 'cover', border: '2px solid #A7F3D0', marginBottom: '0.6rem' }} />
                        ) : null}
                        {banner.tone === 'green' && <CheckCircle2 size={64} />}
                        {banner.tone === 'amber' && <AlertTriangle size={64} />}
                        {banner.tone === 'red' && <XCircle size={64} />}
                        <h2 style={{ fontSize: '1.5rem', fontWeight: 900, margin: '0.9rem 0 0.4rem 0' }}>{banner.title}</h2>
                        <p style={{ fontSize: '1rem', fontWeight: 600, margin: 0 }}>{banner.detail}</p>
                    </div>
                )}

                <BiometriaKioskHeader
                    rosterCount={roster.length}
                    modelReady={modelReady}
                    online={online}
                    queueCount={queueCount}
                    onOpenEnroll={() => setShowEnrollModal(true)}
                    onToggleTokenConfig={() => setShowTokenConfig((v) => !v)}
                />

                {offlineRejectedCount > 0 && (
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', backgroundColor: '#78350F', border: '1px solid #F59E0B', color: '#FEF3C7', borderRadius: '10px', padding: '6px 12px', fontSize: '0.75rem', fontWeight: 700 }}>
                        <span>{offlineRejectedCount} marcación(es) en cola sin red fueron rechazadas por secuencia o estado y requieren regularización en RH.</span>
                        <button type="button" onClick={() => setOfflineRejectedCount(0)} style={{ border: 'none', background: 'transparent', color: '#FDE68A', fontWeight: 900, cursor: 'pointer' }}>Cerrar</button>
                    </div>
                )}

                <div className="bio-kiosk-grid">
                    <BiometriaKioskViewport videoRef={videoRef} canvasRef={canvasRef} cameraReady={cameraReady} />

                    <BiometriaKioskActionDock
                        punchType={punchType}
                        onSelectPunchType={setPunchType}
                        showFallback={showFallback}
                        onToggleFallback={setShowFallback}
                        fallbackCode={fallbackCode}
                        onChangeFallbackCode={setFallbackCode}
                        onSubmitFallback={handleFallbackPunch}
                        onFacePunch={() => void handleFacePunch()}
                        busy={busy}
                        queueCount={queueCount}
                        onFlushQueue={() => void flushOfflineQueue(kioskToken)}
                        showTokenCard={!tokenSaved || showTokenConfig}
                        kioskToken={kioskToken}
                        onChangeKioskToken={setKioskToken}
                        onSaveToken={() => { if (saveToken()) setShowTokenConfig(false); }}
                    />
                </div>

                <BiometriaKioskEnrollModal
                    open={showEnrollModal}
                    onClose={handleCloseEnrollModal}
                    videoRef={videoRef}
                    canvasRef={canvasRef}
                    humanRef={humanRef}
                    cameraReady={cameraReady}
                    modelReady={modelReady}
                    onEnrolled={handleEnrolledRefresh}
                />
            </div>
        </div>
    );
}
