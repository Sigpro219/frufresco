'use client';

import React from 'react';
import {
    ArrowLeft,
    Building2,
    CheckCircle2,
    Eye,
    EyeOff,
    KeyRound,
    Loader2,
    Mail,
    Phone,
    User,
    UserPlus,
} from 'lucide-react';

export const modalFieldStyle: React.CSSProperties = {
    width: '100%',
    padding: '11px 13px',
    borderRadius: '11px',
    border: '1px solid rgba(8, 28, 21, 0.16)',
    backgroundColor: '#FFFFFF',
    color: '#081C15',
    fontSize: '0.92rem',
    outline: 'none',
    boxSizing: 'border-box',
    minHeight: '44px',
};

interface RecoverySubViewProps {
    step: 'email' | 'otp' | 'success';
    email: string;
    setEmail: (v: string) => void;
    otpCode: string;
    setOtpCode: (v: string) => void;
    newPassword: string;
    setNewPassword: (v: string) => void;
    confirmPassword: string;
    setConfirmPassword: (v: string) => void;
    showPassword: boolean;
    setShowPassword: React.Dispatch<React.SetStateAction<boolean>>;
    loading: boolean;
    error: string;
    info: string;
    resendCooldown: number;
    onBack: () => void;
    onSendOtp: (email: string) => void;
    onVerifyOtp: (e: React.FormEvent) => void;
    onSuccessLogin: () => void;
}

export function B2BRecoverySubView({
    step,
    email,
    setEmail,
    otpCode,
    setOtpCode,
    newPassword,
    setNewPassword,
    confirmPassword,
    setConfirmPassword,
    showPassword,
    setShowPassword,
    loading,
    error,
    info,
    resendCooldown,
    onBack,
    onSendOtp,
    onVerifyOtp,
    onSuccessLogin,
}: RecoverySubViewProps) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '14px' }}>
            <button
                type="button"
                onClick={onBack}
                style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: '5px', border: 'none', background: 'transparent', color: '#475569', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', padding: 0 }}
            >
                <ArrowLeft size={14} /> Volver al ingreso
            </button>

            <div>
                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0D7A57', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                    Recuperación con Código OTP
                </span>
                <h3 style={{ margin: '4px 0 4px', fontFamily: 'var(--font-outfit), sans-serif', fontWeight: 800, fontSize: '1.3rem', color: '#081C15' }}>
                    Restablece tu contraseña
                </h3>
            </div>

            {step === 'email' && (
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        onSendOtp(email);
                    }}
                    style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}
                >
                    <p style={{ margin: 0, fontSize: '0.84rem', color: '#475569' }}>
                        Te enviaremos un código numérico de 6 dígitos a tu correo registrado.
                    </p>
                    <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="compras@tuempresa.com"
                        style={modalFieldStyle}
                    />
                    {error && (
                        <div style={{ padding: '10px 12px', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '0.82rem', fontWeight: 600 }}>
                            {error}
                        </div>
                    )}
                    <button
                        type="submit"
                        disabled={loading}
                        style={{ minHeight: '44px', borderRadius: '12px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, fontSize: '0.9rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer' }}
                    >
                        {loading ? <Loader2 size={16} className="animate-spin" /> : <KeyRound size={16} />}
                        <span>Enviar código de verificación</span>
                    </button>
                </form>
            )}

            {step === 'otp' && (
                <form onSubmit={onVerifyOtp} style={{ display: 'flex', flexDirection: 'column', gap: '11px' }}>
                    {info && (
                        <div style={{ padding: '9px 12px', borderRadius: '10px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', color: '#065F46', fontSize: '0.8rem', fontWeight: 600 }}>
                            {info}
                        </div>
                    )}
                    <input
                        type="text"
                        required
                        inputMode="numeric"
                        maxLength={8}
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value)}
                        placeholder="Código de 6 dígitos"
                        style={{ ...modalFieldStyle, fontVariantNumeric: 'tabular-nums', letterSpacing: '0.18em', fontWeight: 800, textAlign: 'center' }}
                    />
                    <div style={{ position: 'relative' }}>
                        <input
                            type={showPassword ? 'text' : 'password'}
                            required
                            minLength={6}
                            value={newPassword}
                            onChange={(e) => setNewPassword(e.target.value)}
                            placeholder="Nueva contraseña (mín. 6)"
                            style={{ ...modalFieldStyle, paddingRight: '42px' }}
                        />
                        <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            style={{ position: 'absolute', right: '10px', top: '50%', transform: 'translateY(-50%)', border: 'none', background: 'transparent', color: '#64748B', cursor: 'pointer' }}
                        >
                            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                        </button>
                    </div>
                    <input
                        type={showPassword ? 'text' : 'password'}
                        required
                        minLength={6}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        placeholder="Confirmar nueva contraseña"
                        style={modalFieldStyle}
                    />
                    {error && (
                        <div style={{ padding: '10px 12px', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '0.82rem', fontWeight: 600 }}>
                            {error}
                        </div>
                    )}
                    <button
                        type="submit"
                        disabled={loading}
                        style={{ minHeight: '44px', borderRadius: '12px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, fontSize: '0.9rem', cursor: 'pointer' }}
                    >
                        {loading ? 'Verificando...' : 'Confirmar y cambiar contraseña'}
                    </button>
                    <button
                        type="button"
                        disabled={resendCooldown > 0 || loading}
                        onClick={() => onSendOtp(email)}
                        style={{ border: 'none', background: 'transparent', color: resendCooldown > 0 ? '#94A3B8' : '#0D7A57', fontWeight: 700, fontSize: '0.78rem', cursor: resendCooldown > 0 ? 'default' : 'pointer' }}
                    >
                        {resendCooldown > 0 ? `Reenviar código en ${resendCooldown}s` : 'Reenviar código OTP'}
                    </button>
                </form>
            )}

            {step === 'success' && (
                <div style={{ padding: '16px', borderRadius: '14px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <CheckCircle2 size={28} color="#0D7A57" />
                    <div style={{ fontWeight: 800, color: '#065F46', fontSize: '0.98rem' }}>¡Contraseña actualizada con éxito!</div>
                    <div style={{ fontSize: '0.82rem', color: '#047857' }}>Ya puedes ingresar con tu nueva clave al Portal Institucional.</div>
                    <button
                        type="button"
                        onClick={onSuccessLogin}
                        style={{ minHeight: '42px', borderRadius: '10px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, cursor: 'pointer' }}
                    >
                        Ir a Iniciar Sesión
                    </button>
                </div>
            )}
        </div>
    );
}

interface RequestAccessSubViewProps {
    name: string;
    setName: (v: string) => void;
    companyHint: string;
    setCompanyHint: (v: string) => void;
    email: string;
    setEmail: (v: string) => void;
    phone: string;
    setPhone: (v: string) => void;
    website: string;
    setWebsite: (v: string) => void;
    loading: boolean;
    error: string;
    successMessage: string;
    onBack: () => void;
    onClose: () => void;
    onSubmit: (e: React.FormEvent) => void;
}

export function B2BRequestAccessSubView({
    name,
    setName,
    companyHint,
    setCompanyHint,
    email,
    setEmail,
    phone,
    setPhone,
    website,
    setWebsite,
    loading,
    error,
    successMessage,
    onBack,
    onClose,
    onSubmit,
}: RequestAccessSubViewProps) {
    return (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
            <button
                type="button"
                onClick={onBack}
                style={{ alignSelf: 'flex-start', display: 'inline-flex', alignItems: 'center', gap: '5px', border: 'none', background: 'transparent', color: '#475569', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer', padding: 0 }}
            >
                <ArrowLeft size={14} /> Volver al ingreso
            </button>

            <div>
                <span style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0D7A57', letterSpacing: '0.04em', textTransform: 'uppercase' }}>
                    Activación de Usuario Existente
                </span>
                <h3 style={{ margin: '4px 0 4px', fontFamily: 'var(--font-outfit), sans-serif', fontWeight: 800, fontSize: '1.28rem', color: '#081C15' }}>
                    Solicita tu usuario del Portal
                </h3>
                <p style={{ margin: 0, fontSize: '0.82rem', color: '#475569' }}>
                    Si ya compras con FruFresco, validaremos tus datos con nuestro equipo comercial para activar tu acceso.
                </p>
            </div>

            {successMessage ? (
                <div style={{ padding: '16px', borderRadius: '14px', backgroundColor: '#ECFDF5', border: '1px solid #A7F3D0', display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <CheckCircle2 size={28} color="#0D7A57" />
                    <div style={{ fontWeight: 800, color: '#065F46', fontSize: '0.95rem' }}>Solicitud registrada</div>
                    <p style={{ margin: 0, fontSize: '0.83rem', color: '#047857', lineHeight: 1.45 }}>{successMessage}</p>
                    <button
                        type="button"
                        onClick={onClose}
                        style={{ minHeight: '42px', borderRadius: '10px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, cursor: 'pointer' }}
                    >
                        Entendido
                    </button>
                </div>
            ) : (
                <form onSubmit={onSubmit} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                    <input
                        type="text"
                        name="website"
                        tabIndex={-1}
                        autoComplete="off"
                        value={website}
                        onChange={(e) => setWebsite(e.target.value)}
                        style={{ position: 'absolute', left: '-9999px', opacity: 0, pointerEvents: 'none', height: 0, width: 0 }}
                        aria-hidden="true"
                    />

                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.8rem', fontWeight: 700, color: '#081C15' }}>
                        <span>Nombre completo *</span>
                        <div style={{ position: 'relative' }}>
                            <User size={15} color="#64748B" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                            <input type="text" required value={name} onChange={(e) => setName(e.target.value)} placeholder="Ej. Laura Gómez" style={{ ...modalFieldStyle, paddingLeft: '36px' }} />
                        </div>
                    </label>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.8rem', fontWeight: 700, color: '#081C15' }}>
                        <span>Empresa o sede (opcional)</span>
                        <div style={{ position: 'relative' }}>
                            <Building2 size={15} color="#64748B" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                            <input type="text" value={companyHint} onChange={(e) => setCompanyHint(e.target.value)} placeholder="Ej. Hotel Parque 93" style={{ ...modalFieldStyle, paddingLeft: '36px' }} />
                        </div>
                    </label>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.8rem', fontWeight: 700, color: '#081C15' }}>
                        <span>Correo electrónico *</span>
                        <div style={{ position: 'relative' }}>
                            <Mail size={15} color="#64748B" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                            <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="compras@empresa.com" style={{ ...modalFieldStyle, paddingLeft: '36px' }} />
                        </div>
                    </label>

                    <label style={{ display: 'flex', flexDirection: 'column', gap: '4px', fontSize: '0.8rem', fontWeight: 700, color: '#081C15' }}>
                        <span>Teléfono o WhatsApp *</span>
                        <div style={{ position: 'relative' }}>
                            <Phone size={15} color="#64748B" style={{ position: 'absolute', left: '12px', top: '50%', transform: 'translateY(-50%)', pointerEvents: 'none' }} />
                            <input type="tel" required value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="310 555 1234" style={{ ...modalFieldStyle, paddingLeft: '36px' }} />
                        </div>
                    </label>

                    {error && (
                        <div style={{ padding: '9px 12px', borderRadius: '10px', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', color: '#991B1B', fontSize: '0.8rem', fontWeight: 600 }}>
                            {error}
                        </div>
                    )}

                    <button
                        type="submit"
                        disabled={loading}
                        style={{ marginTop: '4px', minHeight: '44px', borderRadius: '12px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 800, fontSize: '0.9rem', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '8px', cursor: 'pointer' }}
                    >
                        {loading ? <Loader2 size={16} className="animate-spin" /> : <UserPlus size={16} />}
                        <span>{loading ? 'Enviando solicitud...' : 'Solicitar activación de usuario'}</span>
                    </button>
                </form>
            )}
        </div>
    );
}
