import { FRUFRESCO_PORTAL_HOST } from '@/lib/constants';

export type B2BInviteMode = 'new_access' | 'linked_existing' | 'password_reset';

export interface B2BInvitePayload {
    companyName: string;
    contactName?: string | null;
    email: string;
    b2bRole: 'corporate_admin' | 'branch_buyer';
    mode: B2BInviteMode;
    temporaryPassword?: string;
    portalUrl?: string;
    phone?: string | null;
}

export const DEFAULT_B2B_PORTAL_URL = `https://${FRUFRESCO_PORTAL_HOST}`;

/**
 * Resolves a clean public origin URL for the B2B Portal QR code.
 * Strips query strings, hashes, and credentials so no secret can ever leak into the QR.
 */
export function resolveB2BPortalUrl(rawUrl?: string | null): string {
    const candidate = String(rawUrl || '').trim();
    if (!candidate) return DEFAULT_B2B_PORTAL_URL;
    try {
        const parsed = new URL(candidate);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
            return DEFAULT_B2B_PORTAL_URL;
        }
        return `${parsed.protocol}//${parsed.host}`;
    } catch {
        return DEFAULT_B2B_PORTAL_URL;
    }
}

/**
 * Normalizes a Colombian phone number to E.164 digits without '+' (`57XXXXXXXXXX`) for wa.me links.
 * Returns empty string if the input is missing or invalid.
 */
export function formatColombianWhatsAppNumber(rawPhone?: string | null): string {
    const digits = String(rawPhone || '').replace(/\D/g, '');
    if (/^3\d{9}$/.test(digits)) {
        return `57${digits}`;
    }
    if (/^573\d{9}$/.test(digits)) {
        return digits;
    }
    return '';
}

function resolveRoleLabel(b2bRole: 'corporate_admin' | 'branch_buyer'): string {
    return b2bRole === 'corporate_admin'
        ? 'Superadmin Matriz (Solo Lectura)'
        : 'Admin de Sucursal (Pedidos)';
}

/**
 * Builds the WhatsApp / clipboard welcome or password-reset message for a B2B client user.
 */
export function buildB2BWelcomeMessage(payload: B2BInvitePayload): string {
    const portalUrl = resolveB2BPortalUrl(payload.portalUrl);
    const greetingTarget = String(payload.contactName || '').trim() || payload.companyName.trim() || 'equipo';
    const roleLabel = resolveRoleLabel(payload.b2bRole);

    const lines: string[] = [
        `Hola ${greetingTarget},`,
        '',
        `Ya tienes habilitado tu acceso al Portal Institucional FruFresco para ${payload.companyName}.`,
        `Rol asignado: ${roleLabel}`,
        '',
        `Ingresa en: ${portalUrl} (botón "Portal Institucional")`,
        `Usuario: ${payload.email}`,
    ];

    if (payload.mode === 'linked_existing') {
        lines.push('Tu cuenta ya existente fue vinculada a esta sede. Ingresa con tu contraseña actual (no fue modificada) y selecciona la sede al entrar.');
    } else if (payload.mode === 'password_reset') {
        lines.push(`Nueva contraseña temporal: ${payload.temporaryPassword || ''}`);
        lines.push('Por seguridad, el portal te pedirá cambiar esta contraseña al ingresar (no necesitas confirmar por correo).');
    } else {
        lines.push(`Contraseña temporal: ${payload.temporaryPassword || ''}`);
        lines.push('Por seguridad, el portal te pedirá cambiar esta contraseña en tu primer ingreso (no necesitas confirmar por correo).');
    }

    return lines.join('\n');
}

/**
 * Builds the wa.me URL for sharing credentials via WhatsApp.
 */
export function buildB2BWhatsAppUrl(phone: string | null | undefined, message: string): string {
    const e164 = formatColombianWhatsAppNumber(phone);
    const encoded = encodeURIComponent(message);
    return e164 ? `https://wa.me/${e164}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
