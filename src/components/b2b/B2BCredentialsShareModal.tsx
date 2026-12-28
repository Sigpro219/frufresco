'use client';

import { useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
    Check,
    Copy,
    KeyRound,
    MessageCircle,
    QrCode,
    ShieldCheck,
    Smartphone,
    X,
} from 'lucide-react';
import { THEME } from '@/lib/adminTheme';
import {
    B2BInvitePayload,
    buildB2BWelcomeMessage,
    buildB2BWhatsAppUrl,
    formatColombianWhatsAppNumber,
    resolveB2BPortalUrl,
} from '@/lib/b2b/b2bInviteMessage';

interface B2BCredentialsShareModalProps {
    payload: B2BInvitePayload | null;
    onClose: () => void;
}

export default function B2BCredentialsShareModal({ payload, onClose }: B2BCredentialsShareModalProps) {
    const [phoneInput, setPhoneInput] = useState('');
    const [copiedField, setCopiedField] = useState<'password' | 'message' | null>(null);

    useEffect(() => {
        if (!payload) {
            setPhoneInput('');
            setCopiedField(null);
            return;
        }
        setPhoneInput(String(payload.phone || '').trim());
        setCopiedField(null);
    }, [payload]);

    useEffect(() => {
        if (!payload) return;
        const onKeyDown = (ev: KeyboardEvent) => {
            if (ev.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', onKeyDown);
        return () => document.removeEventListener('keydown', onKeyDown);
    }, [payload, onClose]);

    const portalUrl = useMemo(() => resolveB2BPortalUrl(payload?.portalUrl), [payload?.portalUrl]);
    const welcomeMessage = useMemo(() => (payload ? buildB2BWelcomeMessage(payload) : ''), [payload]);
    const waUrl = useMemo(() => buildB2BWhatsAppUrl(phoneInput, welcomeMessage), [phoneInput, welcomeMessage]);
    const normalizedWa = useMemo(() => formatColombianWhatsAppNumber(phoneInput), [phoneInput]);

    if (!payload) return null;

    const showTempPassword = payload.mode !== 'linked_existing' && Boolean(payload.temporaryPassword);
    const titleText =
        payload.mode === 'password_reset'
            ? 'Contraseña Temporal Lista para Enviar'
            : payload.mode === 'linked_existing'
                ? 'Sede Vinculada al Usuario Existente'
                : 'Acceso B2B Creado — Listo para Enviar';

    const handleCopy = async (text: string, field: 'password' | 'message') => {
        try {
            await navigator.clipboard.writeText(text);
            setCopiedField(field);
            setTimeout(() => setCopiedField((prev) => (prev === field ? null : prev)), 2200);
        } catch {
            // Clipboard unavailable in non-HTTPS contexts; user can still copy manually
        }
    };

    return (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="b2b-share-modal-title"
            style={{
                position: 'fixed',
                inset: 0,
                background: 'rgba(8, 28, 21, 0.64)',
                backdropFilter: 'blur(4px)',
                zIndex: 130,
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '1rem',
            }}
            onClick={(ev) => {
                if (ev.target === ev.currentTarget) onClose();
            }}
        >
            <div
                style={{
                    background: '#FFFFFF',
                    borderRadius: '20px',
                    width: '100%',
                    maxWidth: '720px',
                    maxHeight: '92vh',
                    overflowY: 'auto',
                    boxShadow: '0 24px 60px rgba(8, 28, 21, 0.28)',
                    border: `1px solid ${THEME.colors.border}`,
                    padding: '1.5rem',
                }}
            >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '1rem', marginBottom: '1.1rem' }}>
                    <div>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', padding: '0.25rem 0.65rem', borderRadius: '999px', background: '#ECFDF5', color: '#065F46', fontSize: '0.72rem', fontWeight: 800, marginBottom: '0.45rem' }}>
                            <ShieldCheck size={14} /> {payload.b2bRole === 'corporate_admin' ? 'Superadmin Matriz (Solo Lectura)' : 'Admin Sucursal (Compra)'}
                        </span>
                        <h3 id="b2b-share-modal-title" style={{ margin: 0, fontSize: '1.15rem', fontWeight: 900, color: '#081C15' }}>
                            {titleText}
                        </h3>
                        <p style={{ margin: '0.25rem 0 0', fontSize: '0.84rem', color: '#475569' }}>
                            {payload.companyName} {payload.contactName ? `· Contacto: ${payload.contactName}` : ''}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Cerrar modal de entrega de credenciales"
                        style={{ background: '#F1F5F9', border: 'none', borderRadius: '10px', padding: '0.45rem', cursor: 'pointer', color: '#334155' }}
                    >
                        <X size={18} />
                    </button>
                </div>

                <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.35fr) minmax(200px, 0.85fr)', gap: '1rem', marginBottom: '1rem' }}>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                        <div style={{ background: '#F8FAFC', border: `1px solid ${THEME.colors.border}`, borderRadius: '14px', padding: '0.9rem' }}>
                            <div style={{ fontSize: '0.72rem', fontWeight: 800, color: '#64748B', textTransform: 'uppercase', letterSpacing: '0.04em', marginBottom: '0.4rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                <KeyRound size={13} /> Credenciales de Ingreso
                            </div>
                            <div style={{ fontSize: '0.84rem', color: '#0F172A', marginBottom: showTempPassword ? '0.45rem' : 0 }}>
                                <strong>Usuario:</strong> {payload.email}
                            </div>
                            {showTempPassword ? (
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', background: '#FFFFFF', border: '1px solid #CBD5E1', borderRadius: '10px', padding: '0.5rem 0.7rem' }}>
                                    <div style={{ fontSize: '0.84rem', color: '#0F172A', wordBreak: 'break-all' }}>
                                        <strong>Clave temporal:</strong> <code>{payload.temporaryPassword}</code>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => handleCopy(payload.temporaryPassword || '', 'password')}
                                        style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', padding: '0.32rem 0.6rem', borderRadius: '8px', border: `1px solid ${THEME.colors.border}`, background: copiedField === 'password' ? '#ECFDF5' : '#F8FAFC', color: copiedField === 'password' ? '#065F46' : '#0F172A', fontSize: '0.74rem', fontWeight: 700, cursor: 'pointer', flexShrink: 0 }}
                                    >
                                        {copiedField === 'password' ? <Check size={13} /> : <Copy size={13} />}
                                        {copiedField === 'password' ? 'Copiada' : 'Copiar clave'}
                                    </button>
                                </div>
                            ) : payload.mode === 'linked_existing' ? (
                                <div style={{ fontSize: '0.79rem', color: '#065F46', background: '#ECFDF5', borderRadius: '10px', padding: '0.55rem 0.7rem', marginTop: '0.45rem', fontWeight: 600 }}>
                                    Este usuario ya existía en FruFresco: conserva su contraseña actual y podrá elegir esta sede al ingresar.
                                </div>
                            ) : null}
                        </div>

                        <div>
                            <label htmlFor="b2b-wa-phone" style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.78rem', fontWeight: 800, color: '#334155', marginBottom: '0.3rem' }}>
                                <Smartphone size={14} /> WhatsApp del contacto (Colombia)
                            </label>
                            <input
                                id="b2b-wa-phone"
                                type="text"
                                value={phoneInput}
                                onChange={(e) => setPhoneInput(e.target.value)}
                                placeholder="Ej: 3123778571"
                                style={{ width: '100%', padding: '0.55rem 0.75rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, fontSize: '0.84rem' }}
                            />
                            <div style={{ fontSize: '0.72rem', color: normalizedWa ? '#065F46' : '#64748B', marginTop: '0.25rem' }}>
                                {normalizedWa
                                    ? `Se abrirá chat directo con +${normalizedWa}`
                                    : 'Sin teléfono colombiano válido: WhatsApp te dejará elegir el contacto manualmente.'}
                            </div>
                        </div>
                    </div>

                    <div style={{ background: '#FAF9F6', border: `1px solid ${THEME.colors.border}`, borderRadius: '14px', padding: '0.9rem', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', fontSize: '0.74rem', fontWeight: 800, color: '#081C15', marginBottom: '0.6rem' }}>
                            <QrCode size={14} /> QR Portal Institucional
                        </div>
                        <div style={{ background: '#FFFFFF', padding: '10px', borderRadius: '12px', border: '1px solid #E2E8F0' }}>
                            <QRCodeSVG value={portalUrl} size={140} level="M" />
                        </div>
                        <div style={{ fontSize: '0.72rem', fontWeight: 700, color: '#0D7A57', marginTop: '0.55rem' }}>
                            {portalUrl}
                        </div>
                        <div style={{ fontSize: '0.7rem', color: '#64748B', marginTop: '0.2rem' }}>
                            Escanea para abrir el Portal Institucional (sin secretos embebidos)
                        </div>
                    </div>
                </div>

                <div style={{ marginBottom: '1.1rem' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.35rem' }}>
                        <span style={{ fontSize: '0.78rem', fontWeight: 800, color: '#334155' }}>Vista previa del mensaje</span>
                        <button
                            type="button"
                            onClick={() => handleCopy(welcomeMessage, 'message')}
                            style={{ display: 'inline-flex', alignItems: 'center', gap: '5px', padding: '0.32rem 0.65rem', borderRadius: '8px', border: `1px solid ${THEME.colors.border}`, background: copiedField === 'message' ? '#ECFDF5' : '#FFFFFF', color: copiedField === 'message' ? '#065F46' : '#0F172A', fontSize: '0.75rem', fontWeight: 700, cursor: 'pointer' }}
                        >
                            {copiedField === 'message' ? <Check size={13} /> : <Copy size={13} />}
                            {copiedField === 'message' ? 'Mensaje copiado' : 'Copiar mensaje'}
                        </button>
                    </div>
                    <pre style={{ margin: 0, whiteSpace: 'pre-wrap', fontFamily: 'inherit', fontSize: '0.8rem', lineHeight: 1.45, color: '#1E293B', background: '#F8FAFC', border: `1px solid ${THEME.colors.border}`, borderRadius: '12px', padding: '0.8rem' }}>
                        {welcomeMessage}
                    </pre>
                </div>

                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.65rem', flexWrap: 'wrap' }}>
                    <button
                        type="button"
                        onClick={onClose}
                        style={{ padding: '0.58rem 1rem', borderRadius: '10px', border: `1px solid ${THEME.colors.border}`, background: '#FFFFFF', color: '#334155', fontWeight: 700, fontSize: '0.84rem', cursor: 'pointer' }}
                    >
                        Listo / Cerrar
                    </button>
                    <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', padding: '0.58rem 1.15rem', borderRadius: '10px', background: '#0D7A57', color: '#FFFFFF', fontWeight: 800, fontSize: '0.84rem', textDecoration: 'none' }}
                    >
                        <MessageCircle size={16} /> Enviar por WhatsApp
                    </a>
                </div>
            </div>
        </div>
    );
}
