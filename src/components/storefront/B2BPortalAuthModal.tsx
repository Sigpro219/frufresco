'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
    AlertCircle, ArrowRight, Building2, CheckCircle2, Clock,
    Eye, EyeOff, FileCheck2, Loader2, Lock, Mail,
    ShieldCheck, Truck, UserPlus, X,
} from 'lucide-react';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/lib/authContext';
import { mapRecoveryErrorMessage, performOtpPasswordReset } from '@/lib/authRecovery';
import {
    B2BRecoverySubView,
    B2BRequestAccessSubView,
    modalFieldStyle,
} from './B2BPortalAuthSubViews';

const REMEMBERED_EMAIL_KEY = 'frufresco_b2b_remembered_email';

type ModalView = 'login' | 'force_password_change' | 'recovery' | 'request_access';

interface B2BPortalAuthModalProps {
    isOpen: boolean;
    onClose: () => void;
    locale?: 'es' | 'en';
}

export default function B2BPortalAuthModal({ isOpen, onClose }: B2BPortalAuthModalProps) {
    const router = useRouter();
    const { signIn, refreshAuthSession } = useAuth();

    const [mounted, setMounted] = useState(false);
    const [view, setView] = useState<ModalView>('login');

    const [email, setEmail] = useState('');
    const [rememberedEmail, setRememberedEmail] = useState<string | null>(null);
    const [password, setPassword] = useState('');
    const [showPassword, setShowPassword] = useState(false);
    const [loginLoading, setLoginLoading] = useState(false);
    const [loginError, setLoginError] = useState('');

    const [newPassword, setNewPassword] = useState('');
    const [confirmPassword, setConfirmPassword] = useState('');
    const [showNewPassword, setShowNewPassword] = useState(false);
    const [forceLoading, setForceLoading] = useState(false);
    const [forceError, setForceError] = useState('');

    const [recoveryStep, setRecoveryStep] = useState<'email' | 'otp' | 'success'>('email');
    const [recoveryEmail, setRecoveryEmail] = useState('');
    const [otpCode, setOtpCode] = useState('');
    const [recoveryNewPassword, setRecoveryNewPassword] = useState('');
    const [recoveryConfirmPassword, setRecoveryConfirmPassword] = useState('');
    const [showRecoveryPassword, setShowRecoveryPassword] = useState(false);
    const [recoveryLoading, setRecoveryLoading] = useState(false);
    const [recoveryError, setRecoveryError] = useState('');
    const [recoveryInfo, setRecoveryInfo] = useState('');
    const [resendCooldown, setResendCooldown] = useState(0);

    const [reqName, setReqName] = useState('');
    const [reqCompanyHint, setReqCompanyHint] = useState('');
    const [reqEmail, setReqEmail] = useState('');
    const [reqPhone, setReqPhone] = useState('');
    const [reqWebsite, setReqWebsite] = useState('');
    const [reqLoading, setReqLoading] = useState(false);
    const [reqError, setReqError] = useState('');
    const [reqSuccessMessage, setReqSuccessMessage] = useState('');

    useEffect(() => {
        setMounted(true);
    }, []);

    useEffect(() => {
        if (!isOpen) return;
        setView('login');
        setPassword('');
        setShowPassword(false);
        setLoginError('');
        setNewPassword('');
        setConfirmPassword('');
        setShowNewPassword(false);
        setForceError('');
        setRecoveryStep('email');
        setOtpCode('');
        setRecoveryNewPassword('');
        setRecoveryConfirmPassword('');
        setShowRecoveryPassword(false);
        setRecoveryError('');
        setRecoveryInfo('');
        setReqWebsite('');
        setReqError('');
        setReqSuccessMessage('');
        try {
            const saved = localStorage.getItem(REMEMBERED_EMAIL_KEY);
            if (saved && saved.includes('@')) {
                setRememberedEmail(saved);
                setEmail(saved);
                setRecoveryEmail(saved);
            }
        } catch {
            // ignore storage access issues
        }
    }, [isOpen]);

    useEffect(() => {
        if (!isOpen) return;
        const onKeyDown = (ev: KeyboardEvent) => {
            if (ev.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isOpen, onClose]);

    useEffect(() => {
        if (resendCooldown <= 0) return;
        const timer = setInterval(() => {
            setResendCooldown((prev) => (prev > 0 ? prev - 1 : 0));
        }, 1000);
        return () => clearInterval(timer);
    }, [resendCooldown]);

    if (!mounted || !isOpen) return null;

    const clearRememberedEmail = () => {
        try {
            localStorage.removeItem(REMEMBERED_EMAIL_KEY);
        } catch {
            // ignore
        }
        setRememberedEmail(null);
        setEmail('');
        setPassword('');
    };

    const handleLoginSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setLoginError('');
        setLoginLoading(true);

        const cleanEmail = email.trim().toLowerCase();
        try {
            const res = await signIn(cleanEmail, password);
            if (res.error) {
                setLoginError('Correo o contraseña incorrectos. Verifica tus datos o recupera tu acceso.');
                return;
            }
            try {
                localStorage.setItem(REMEMBERED_EMAIL_KEY, cleanEmail);
            } catch {
                // ignore
            }
            if (res.needsPasswordChange) {
                setView('force_password_change');
                return;
            }
            onClose();
            router.push('/b2b/dashboard');
        } catch (err: any) {
            setLoginError(err?.message || 'Error al iniciar sesión.');
        } finally {
            setLoginLoading(false);
        }
    };

    const handleForcePasswordSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setForceError('');

        if (newPassword.length < 6) {
            setForceError('La nueva contraseña debe tener al menos 6 caracteres.');
            return;
        }
        if (newPassword !== confirmPassword) {
            setForceError('Las contraseñas ingresadas no coinciden.');
            return;
        }

        setForceLoading(true);
        try {
            const { data: { session } } = await supabase.auth.getSession();
            const token = session?.access_token;

            const res = await fetch('/api/auth/update-password', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({ password: newPassword }),
            });
            const json = await res.json().catch(() => ({}));

            if (!res.ok || !json.success) {
                setForceError(json.error || 'No se pudo actualizar tu contraseña. Intenta nuevamente.');
                return;
            }

            await refreshAuthSession();
            onClose();
            router.push('/b2b/dashboard');
        } catch (err: any) {
            setForceError(err?.message || 'Error inesperado al actualizar la contraseña.');
        } finally {
            setForceLoading(false);
        }
    };

    const sendOtpCode = async (targetEmail: string) => {
        const cleanEmail = targetEmail.trim().toLowerCase();
        if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
            setRecoveryError('Ingresa un correo electrónico válido.');
            return;
        }

        setRecoveryLoading(true);
        setRecoveryError('');
        setRecoveryInfo('');
        try {
            const { error } = await supabase.auth.resetPasswordForEmail(cleanEmail);
            if (error) {
                setRecoveryError(mapRecoveryErrorMessage(error));
                return;
            }
            setRecoveryEmail(cleanEmail);
            setRecoveryStep('otp');
            setResendCooldown(60);
            setRecoveryInfo(`Enviamos un código de 6 dígitos a ${cleanEmail}.`);
        } catch (err: any) {
            setRecoveryError(mapRecoveryErrorMessage(err));
        } finally {
            setRecoveryLoading(false);
        }
    };

    const handleVerifyOtpSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setRecoveryError('');
        setRecoveryInfo('');
        setRecoveryLoading(true);

        try {
            const result = await performOtpPasswordReset({
                supabaseClient: supabase,
                email: recoveryEmail,
                otpCode,
                newPassword: recoveryNewPassword,
                confirmPassword: recoveryConfirmPassword,
            });

            if (!result.success) {
                setRecoveryError(result.error || 'No se pudo verificar el código.');
                return;
            }

            const { data: { session } } = await supabase.auth.getSession();
            const token = session?.access_token;
            const syncRes = await fetch('/api/auth/update-password', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(token ? { Authorization: `Bearer ${token}` } : {}),
                },
                body: JSON.stringify({ password: recoveryNewPassword.trim() }),
            });
            if (!syncRes.ok) {
                const syncJson = await syncRes.json().catch(() => ({}));
                console.warn('Refuerzo server update-password tras OTP:', syncJson?.error || syncRes.status);
            }
            await refreshAuthSession();

            setRecoveryStep('success');
            setEmail(recoveryEmail);
            try {
                localStorage.setItem(REMEMBERED_EMAIL_KEY, recoveryEmail);
                setRememberedEmail(recoveryEmail);
            } catch {
                // ignore
            }
        } catch (err: any) {
            setRecoveryError(mapRecoveryErrorMessage(err));
        } finally {
            setRecoveryLoading(false);
        }
    };

    const handleRequestAccessSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        setReqError('');
        setReqLoading(true);
        try {
            const res = await fetch('/api/b2b/access-requests', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    name: reqName,
                    companyHint: reqCompanyHint,
                    email: reqEmail,
                    phone: reqPhone,
                    website: reqWebsite,
                }),
            });
            const json = await res.json().catch(() => ({}));
            if (!res.ok) {
                setReqError(json.error || 'No pudimos procesar tu solicitud. Revisa los datos ingresados.');
                return;
            }
            setReqSuccessMessage(
                json.message ||
                    'Recibimos tu solicitud. Nuestro equipo comercial validará tus datos y te enviará tus credenciales de acceso.'
            );
            setReqName('');
            setReqCompanyHint('');
            setReqEmail('');
            setReqPhone('');
        } catch {
            setReqError('Error de conexión al enviar la solicitud.');
        } finally {
            setReqLoading(false);
        }
    };

    const modalNode = (
        <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="b2b-portal-modal-title"
            onClick={(e) => {
                if (e.target === e.currentTarget) onClose();
            }}
            style={{
                position: 'fixed',
                inset: 0,
                zIndex: 9999,
                backgroundColor: 'rgba(5, 22, 16, 0.72)',
                backdropFilter: 'blur(6px)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                padding: '16px',
                overflowY: 'auto',
            }}
        >
            <div className="b2b-modal-shell">
                <div className="b2b-modal-story">
                    <div>
                        <div style={{ display: 'inline-flex', alignItems: 'center', gap: '7px', padding: '5px 12px', borderRadius: '9999px', backgroundColor: 'rgba(245, 158, 11, 0.14)', border: '1px solid rgba(245, 158, 11, 0.38)', color: '#FDE68A', fontSize: '0.75rem', fontWeight: 700, letterSpacing: '0.03em' }}>
                            <Building2 size={14} aria-hidden="true" />
                            <span>PORTAL INSTITUCIONAL B2B</span>
                        </div>
                        <h2
                            id="b2b-portal-modal-title"
                            style={{ margin: '16px 0 10px', fontFamily: 'var(--font-outfit), sans-serif', fontWeight: 800, fontSize: 'clamp(1.45rem, 2.2vw, 1.95rem)', lineHeight: 1.12, letterSpacing: '-0.02em', color: '#FFFFFF' }}
                        >
                            Tu cosecha institucional, a precio congelado.
                        </h2>
                        <p style={{ margin: 0, color: '#D1FAE5', fontSize: '0.9rem', lineHeight: 1.55 }}>
                            Gestiona pedidos por sede, consulta acuerdos vigentes y descarga tus facturas DIAN sin llamadas ni intermediarios.
                        </p>
                    </div>

                    <div className="b2b-modal-pillars">
                        <div className="b2b-pillar-row">
                            <FileCheck2 size={17} color="#F59E0B" aria-hidden="true" />
                            <div>
                                <div style={{ fontWeight: 700, fontSize: '0.84rem', color: '#FFFFFF' }}>Acuerdos 15–30 días</div>
                                <div style={{ fontSize: '0.76rem', color: '#A7F3D0' }}>Tarifa pactada con trazabilidad exacta</div>
                            </div>
                        </div>
                        <div className="b2b-pillar-row">
                            <Truck size={17} color="#6EE7B7" aria-hidden="true" />
                            <div>
                                <div style={{ fontWeight: 700, fontSize: '0.84rem', color: '#FFFFFF' }}>Rutas AM multisede</div>
                                <div style={{ fontSize: '0.76rem', color: '#A7F3D0', fontVariantNumeric: 'tabular-nums' }}>Despachos 5:30 a. m. en Bogotá y Sabana</div>
                            </div>
                        </div>
                        <div className="b2b-pillar-row">
                            <Clock size={17} color="#6EE7B7" aria-hidden="true" />
                            <div>
                                <div style={{ fontWeight: 700, fontSize: '0.84rem', color: '#FFFFFF' }}>Autogestión 24/7</div>
                                <div style={{ fontSize: '0.76rem', color: '#A7F3D0' }}>Canastillas, novedades y recompra en 1 clic</div>
                            </div>
                        </div>
                    </div>

                    <div style={{ fontSize: '0.75rem', color: '#A7F3D0', borderTop: '1px solid rgba(255,255,255,0.12)', paddingTop: '12px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <ShieldCheck size={14} color="#6EE7B7" aria-hidden="true" />
                        <span>Acceso cifrado por sede y rol corporativo</span>
                    </div>
                </div>

                <div className="b2b-modal-form-pane">
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Cerrar modal"
                        style={{ position: 'absolute', top: '14px', right: '14px', width: '36px', height: '36px', borderRadius: '9999px', border: '1px solid rgba(8, 28, 21, 0.12)', backgroundColor: '#FFFFFF', color: '#081C15', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
                    >
                        <X size={18} />
                    </button>

                    {view === 'login' && (
                        <form onSubmit={handleLoginSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                            <div>
                                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0D7A57', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                                    Ingreso Corporativo
                                </span>
                                <h3 style={{ margin: '4px 0 4px', fontFamily: 'var(--font-outfit), sans-serif', fontWeight: 800, fontSize: '1.35rem', color: '#081C15' }}>
                                    {rememberedEmail ? '¡Qué bueno verte de nuevo!' : 'Inicia sesión en tu cuenta'}
                                </h3>
                                <p style={{ margin: 0, fontSize: '0.84rem', color: '#475569' }}>
                                    Ingresa con el correo autorizado de tu restaurante, hotel o casino.
                                </p>
                            </div>

                            {rememberedEmail && (
                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', padding: '8px 12px', borderRadius: '10px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', fontSize: '0.8rem' }}>
                                    <span style={{ color: '#065F46', fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                        Recordado: {rememberedEmail}
                                    </span>
                                    <button type="button" onClick={clearRememberedEmail} style={{ border: 'none', background: 'transparent', color: '#0D7A57', fontWeight: 800, fontSize: '0.76rem', cursor: 'pointer', whiteSpace: 'nowrap', textDecoration: 'underline' }}>
                                        ¿No eres tú? Cambiar correo
                                    </button>
                                </div>
                            )}

                            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 700, color: '#081C15' }}>
                                <span>Correo corporativo</span>
                                <div style={{ position: 'relative' }}>
                                    <Mail size={16} color="#64748B" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                                    <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="compras@tuempresa.com" style={{ ...modalFieldStyle, paddingLeft: '38px' }} />
                                </div>
                            </label>

                            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 700, color: '#081C15' }}>
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span>Contraseña</span>
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setRecoveryEmail(email || rememberedEmail || '');
                                            setRecoveryStep('email');
                                            setRecoveryError('');
                                            setRecoveryInfo('');
                                            setView('recovery');
                                        }}
                                        style={{ border: 'none', background: 'transparent', color: '#0D7A57', fontWeight: 700, fontSize: '0.78rem', cursor: 'pointer' }}
                                    >
                                        ¿Olvidaste tu contraseña?
                                    </button>
                                </div>
                                <div style={{ position: 'relative' }}>
                                    <Lock size={16} color="#64748B" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                                    <input type={showPassword ? 'text' : 'password'} required value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" style={{ ...modalFieldStyle, paddingLeft: '38px', paddingRight: '42px' }} />
                                    <button type="button" onClick={() => setShowPassword((v) => !v)} aria-label={showPassword ? 'Ocultar contraseña' : 'Ver contraseña'} style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', color: '#64748B', cursor: 'pointer', padding: '4px' }}>
                                        {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                    </button>
                                </div>
                            </label>

                            {loginError && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 12px', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '0.82rem', fontWeight: 600 }}>
                                    <AlertCircle size={16} style={{ flexShrink: 0 }} />
                                    <span>{loginError}</span>
                                </div>
                            )}

                            <button type="submit" disabled={loginLoading} style={{ minHeight: '46px', borderRadius: '12px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, fontSize: '0.94rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: loginLoading ? 'wait' : 'pointer', boxShadow: '0 8px 20px -6px rgba(13, 122, 87, 0.45)' }}>
                                {loginLoading ? <Loader2 size={17} className="animate-spin" /> : <ArrowRight size={17} />}
                                <span>{loginLoading ? 'Verificando acceso...' : 'Entrar al Portal B2B'}</span>
                            </button>

                            <div style={{ borderTop: '1px solid rgba(8, 28, 21, 0.1)', paddingTop: '14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                <button type="button" onClick={() => { setReqError(''); setReqSuccessMessage(''); setView('request_access'); }} style={{ width: '100%', minHeight: '42px', borderRadius: '11px', border: '1px solid rgba(13, 122, 87, 0.35)', backgroundColor: '#FFFFFF', color: '#0D7A57', fontWeight: 800, fontSize: '0.84rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '7px', cursor: 'pointer' }}>
                                    <UserPlus size={16} aria-hidden="true" />
                                    <span>¿Eres cliente, pero no tienes usuario?</span>
                                </button>
                                <div style={{ textAlign: 'center', fontSize: '0.8rem', color: '#475569' }}>
                                    ¿Aún no eres cliente?{' '}
                                    <Link href="/b2b/register" onClick={onClose} style={{ color: '#081C15', fontWeight: 800, textDecoration: 'underline' }}>
                                        Cotizar cuenta B2B
                                    </Link>
                                </div>
                            </div>
                        </form>
                    )}

                    {view === 'force_password_change' && (
                        <form onSubmit={handleForcePasswordSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
                            <div>
                                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#B45309', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                                    Primer Ingreso Seguro
                                </span>
                                <h3 style={{ margin: '4px 0 4px', fontFamily: 'var(--font-outfit), sans-serif', fontWeight: 800, fontSize: '1.3rem', color: '#081C15' }}>
                                    Define tu contraseña personal
                                </h3>
                                <p style={{ margin: 0, fontSize: '0.84rem', color: '#475569' }}>
                                    Por seguridad, actualiza tu clave temporal antes de entrar al tablero de pedidos.
                                </p>
                            </div>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 700, color: '#081C15' }}>
                                <span>Nueva contraseña (mín. 6 caracteres)</span>
                                <div style={{ position: 'relative' }}>
                                    <input type={showNewPassword ? 'text' : 'password'} required minLength={6} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="Mínimo 6 caracteres" style={{ ...modalFieldStyle, paddingRight: '42px' }} />
                                    <button type="button" onClick={() => setShowNewPassword((v) => !v)} style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', color: '#64748B', cursor: 'pointer' }}>
                                        {showNewPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                                    </button>
                                </div>
                            </label>
                            <label style={{ display: 'flex', flexDirection: 'column', gap: '5px', fontSize: '0.82rem', fontWeight: 700, color: '#081C15' }}>
                                <span>Confirmar nueva contraseña</span>
                                <input type={showNewPassword ? 'text' : 'password'} required minLength={6} value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="Repite tu contraseña" style={modalFieldStyle} />
                            </label>
                            {forceError && (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '10px 12px', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '0.82rem', fontWeight: 600 }}>
                                    <AlertCircle size={16} style={{ flexShrink: 0 }} />
                                    <span>{forceError}</span>
                                </div>
                            )}
                            <button type="submit" disabled={forceLoading} style={{ minHeight: '46px', borderRadius: '12px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, fontSize: '0.92rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer' }}>
                                {forceLoading ? <Loader2 size={17} className="animate-spin" /> : <CheckCircle2 size={17} />}
                                <span>{forceLoading ? 'Guardando clave...' : 'Guardar y entrar al portal'}</span>
                            </button>
                        </form>
                    )}

                    {view === 'recovery' && (
                        <B2BRecoverySubView
                            step={recoveryStep} email={recoveryEmail} setEmail={setRecoveryEmail}
                            otpCode={otpCode} setOtpCode={setOtpCode} newPassword={recoveryNewPassword}
                            setNewPassword={setRecoveryNewPassword} confirmPassword={recoveryConfirmPassword}
                            setConfirmPassword={setRecoveryConfirmPassword} showPassword={showRecoveryPassword}
                            setShowPassword={setShowRecoveryPassword} loading={recoveryLoading}
                            error={recoveryError} info={recoveryInfo} resendCooldown={resendCooldown}
                            onBack={() => setView('login')} onSendOtp={sendOtpCode}
                            onVerifyOtp={handleVerifyOtpSubmit} onSuccessLogin={() => { setPassword(''); setView('login'); }}
                        />
                    )}

                    {view === 'request_access' && (
                        <B2BRequestAccessSubView
                            name={reqName} setName={setReqName} companyHint={reqCompanyHint}
                            setCompanyHint={setReqCompanyHint} email={reqEmail} setEmail={setReqEmail}
                            phone={reqPhone} setPhone={setReqPhone} website={reqWebsite}
                            setWebsite={setReqWebsite} loading={reqLoading} error={reqError}
                            successMessage={reqSuccessMessage} onBack={() => setView('login')}
                            onClose={onClose} onSubmit={handleRequestAccessSubmit}
                        />
                    )}
                </div>
            </div>

            <style jsx>{`
                .b2b-modal-shell { width: 100%; max-width: 880px; display: grid; grid-template-columns: 42% 58%; border-radius: 24px; overflow: hidden; background: #FAF9F6; box-shadow: 0 30px 60px -15px rgba(5, 22, 16, 0.55); border: 1px solid rgba(255, 255, 255, 0.14); }
                .b2b-modal-story { background: radial-gradient(circle at 15% 15%, rgba(16, 185, 129, 0.22) 0%, rgba(8, 28, 21, 0) 50%), linear-gradient(155deg, #051610 0%, #081C15 60%, #0D3527 100%); color: #FFFFFF; padding: 28px 26px; display: flex; flex-direction: column; justify-content: space-between; gap: 20px; }
                .b2b-modal-pillars { display: flex; flex-direction: column; gap: 12px; }
                .b2b-pillar-row { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 12px; background: rgba(255, 255, 255, 0.06); border: 1px solid rgba(255, 255, 255, 0.09); }
                .b2b-modal-form-pane { position: relative; background: #FAF9F6; padding: 32px 30px; display: flex; flex-direction: column; justify-content: center; }
                @media (max-width: 768px) {
                    .b2b-modal-shell { grid-template-columns: 1fr; max-height: 92vh; overflow-y: auto; border-radius: 20px; }
                    .b2b-modal-story { padding: 20px 18px; gap: 12px; }
                    .b2b-modal-pillars { display: none; }
                    .b2b-modal-form-pane { padding: 22px 18px 24px; }
                }
            `}</style>
        </div>
    );

    return createPortal(modalNode, document.body);
}
