import crypto from 'node:crypto';
import type { SystemRoleConfig } from '@/lib/audit/governancePolicy';

export type HrActorRole = 'admin' | 'manager' | 'assistant' | 'auditor';

export interface AssignableRoleOption {
    value: string;
    label: string;
}

const PRIVILEGED_ROLE_KEYS = new Set(['admin', 'sys_admin', 'superadmin', 'super_admin']);
const CLIENT_ROLE_KEYS = new Set(['', 'b2b_client', 'b2c_client', 'client']);
const PRIVILEGED_PERMISSION_KEYS = new Set(['*', '+*', 'admin.dashboard.governance']);

function normalizeRole(roleValue: string | null | undefined): string {
    return String(roleValue || '').trim().toLowerCase();
}

function formatFallbackRoleLabel(roleValue: string): string {
    const cleaned = roleValue.trim().replace(/[_-]+/g, ' ');
    return cleaned
        .split(/\s+/)
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' ');
}

/**
 * Returns true if the role is a Superadmin / governance role that only an admin may grant or manage.
 */
export function isPrivilegedRole(
    roleValue: string | null | undefined,
    systemRoles: SystemRoleConfig[]
): boolean {
    const norm = normalizeRole(roleValue);
    if (!norm) return false;
    if (PRIVILEGED_ROLE_KEYS.has(norm)) return true;

    const matched = systemRoles.find((r) => normalizeRole(r?.value) === norm);
    if (!matched || !Array.isArray(matched.permissions)) return false;

    return matched.permissions.some((perm) => PRIVILEGED_PERMISSION_KEYS.has(String(perm || '').trim()));
}

/**
 * Returns true for non-staff client roles or empty strings.
 */
export function isClientRole(roleValue: string | null | undefined): boolean {
    return CLIENT_ROLE_KEYS.has(normalizeRole(roleValue));
}

/**
 * Resolves the canonical value from app_settings.system_roles (case-insensitive) when present.
 */
export function resolveCanonicalRole(inputRole: string, systemRoles: SystemRoleConfig[]): string {
    const trimmed = String(inputRole || '').trim();
    const norm = trimmed.toLowerCase();
    const matched = systemRoles.find((r) => normalizeRole(r?.value) === norm);
    return matched?.value ? String(matched.value).trim() : trimmed;
}

/**
 * Validates whether actorHrRole is allowed to assign targetRole.
 */
export function canActorAssignRole(
    actorHrRole: HrActorRole,
    targetRole: string,
    systemRoles: SystemRoleConfig[]
): { ok: true } | { ok: false; status: 403 | 422; error: string } {
    if (isClientRole(targetRole)) {
        return {
            ok: false,
            status: 422,
            error: 'El rol seleccionado no corresponde a un rol interno de colaborador.',
        };
    }
    if (actorHrRole !== 'admin' && actorHrRole !== 'manager') {
        return {
            ok: false,
            status: 403,
            error: 'No tienes permisos para asignar roles de acceso al sistema.',
        };
    }
    if (actorHrRole !== 'admin' && isPrivilegedRole(targetRole, systemRoles)) {
        return {
            ok: false,
            status: 403,
            error: 'Solo el Administrador Principal puede asignar o gestionar roles de Superadmin.',
        };
    }
    return { ok: true };
}

/**
 * Validates privilege boundaries and anti-lockout rules before mutating a linked profile.
 */
export function canActorManageTargetProfile(params: {
    actorHrRole: HrActorRole;
    actorUserId: string;
    targetProfile: { id: string; role: string | null; is_active?: boolean | null };
    systemRoles: SystemRoleConfig[];
    activeAdminCount: number;
    action: 'update_role' | 'reset_password' | 'set_active';
    nextRole?: string;
    nextIsActive?: boolean;
}): { ok: true } | { ok: false; status: 403; error: string } {
    const {
        actorHrRole,
        actorUserId,
        targetProfile,
        systemRoles,
        activeAdminCount,
        action,
        nextRole,
        nextIsActive,
    } = params;

    if (actorHrRole !== 'admin' && actorHrRole !== 'manager') {
        return {
            ok: false,
            status: 403,
            error: 'No tienes permisos para gestionar accesos del sistema.',
        };
    }

    const targetIsPrivileged = isPrivilegedRole(targetProfile.role, systemRoles);
    if (actorHrRole !== 'admin' && targetIsPrivileged) {
        return {
            ok: false,
            status: 403,
            error: 'Solo el Administrador Principal puede modificar una cuenta con rol privilegiado.',
        };
    }

    const isSelf = targetProfile.id === actorUserId;
    const isSuspending = action === 'set_active' && nextIsActive === false;
    const isDegrading = action === 'update_role' && !isPrivilegedRole(nextRole, systemRoles);

    if (isSelf && (isSuspending || isDegrading)) {
        return {
            ok: false,
            status: 403,
            error: 'No puedes suspender ni degradar tu propia cuenta administrativa.',
        };
    }

    const targetIsActivePrivileged = targetIsPrivileged && targetProfile.is_active !== false;
    if (targetIsActivePrivileged && (isSuspending || isDegrading) && activeAdminCount <= 1) {
        return {
            ok: false,
            status: 403,
            error: 'Bloqueo Anti-Lockout: debe permanecer al menos un administrador activo en el sistema.',
        };
    }

    return { ok: true };
}

/**
 * Unifies system_roles, active staff profile roles and collaborator contractual role,
 * excluding client roles and hiding privileged roles from non-admin actors.
 */
export function buildAssignableRolesCatalog(
    actorHrRole: HrActorRole,
    systemRoles: SystemRoleConfig[],
    activeProfileRoles: Array<string | null | undefined>,
    collaboratorRole?: string | null
): AssignableRoleOption[] {
    const byNorm = new Map<string, AssignableRoleOption>();

    for (const sr of systemRoles) {
        const value = String(sr?.value || '').trim();
        if (!value || isClientRole(value)) continue;
        if (actorHrRole !== 'admin' && isPrivilegedRole(value, systemRoles)) continue;

        const norm = value.toLowerCase();
        if (!byNorm.has(norm)) {
            const label = String(sr?.label || '').trim() || formatFallbackRoleLabel(value);
            byNorm.set(norm, { value, label });
        }
    }

    const extraCandidates = [...activeProfileRoles, collaboratorRole];
    for (const raw of extraCandidates) {
        const value = String(raw || '').trim();
        if (!value || isClientRole(value)) continue;
        if (actorHrRole !== 'admin' && isPrivilegedRole(value, systemRoles)) continue;

        const norm = value.toLowerCase();
        if (!byNorm.has(norm)) {
            byNorm.set(norm, { value, label: formatFallbackRoleLabel(value) });
        }
    }

    return Array.from(byNorm.values());
}

/**
 * Generates a 12-character temporary password using crypto.randomBytes.
 */
export function generateTemporaryPassword(): string {
    const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const lower = 'abcdefghijkmnopqrstuvwxyz';
    const digits = '23456789';
    const symbols = '!@#$%&*';
    const all = upper + lower + digits + symbols;

    const pickChar = (charset: string): string => {
        const idx = crypto.randomInt(0, charset.length);
        return charset.charAt(idx);
    };

    const chars: string[] = [
        pickChar(upper),
        pickChar(lower),
        pickChar(digits),
        pickChar(symbols),
    ];

    while (chars.length < 12) {
        chars.push(pickChar(all));
    }

    // Fisher-Yates shuffle with crypto.randomInt
    for (let i = chars.length - 1; i > 0; i--) {
        const j = crypto.randomInt(0, i + 1);
        const tmp = chars[i];
        chars[i] = chars[j];
        chars[j] = tmp;
    }

    return chars.join('');
}

/**
 * Resolves the request origin safely for onboarding links.
 */
export function resolveRequestOrigin(req: Request): string {
    const explicitOrigin = req.headers.get('origin')?.trim();
    if (explicitOrigin) {
        return explicitOrigin.replace(/\/+$/, '');
    }
    const host =
        req.headers.get('x-forwarded-host')?.trim() ||
        req.headers.get('host')?.trim() ||
        'localhost:3001';
    const proto = host.includes('localhost') || host.startsWith('127.') ? 'http' : 'https';
    return `${proto}://${host}`;
}

/**
 * Builds a clean WhatsApp-ready onboarding message with login URL and temporary credentials.
 */
export function buildAccessOnboardingMessage(params: {
    contactName: string;
    email: string;
    temporaryPassword: string;
    origin: string;
}): string {
    const name = String(params.contactName || 'Colaborador').trim();
    const loginUrl = `${params.origin.replace(/\/+$/, '')}/login`;
    return [
        `Hola ${name}, ya tienes acceso al sistema FruFresco / onFRU.`,
        `Ingresa en: ${loginUrl}`,
        `Usuario: ${params.email}`,
        `Contrasena temporal: ${params.temporaryPassword}`,
        `Al ingresar por primera vez el sistema te pedira cambiar tu contrasena.`,
    ].join('\n');
}

/**
 * Escapes SQL ILIKE wildcards (%, _, \) for exact case-insensitive email checks.
 */
export function escapeIlikePattern(value: string): string {
    return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}
