import type { RoleConfigLike } from '@/lib/auth/permissionUtils';
import { CANONICAL_OPERATIONAL_ROLES, ROLE_ALIASES } from './canonicalOperationalRoles';

export const DEFAULT_TEMPLATE_COLOR = '#0D7A57';
export const DEFAULT_UNCONFIGURED_COLOR = '#64748B';

export const NON_STAFF_ROLE_KEYS = new Set(['b2b_client', 'b2c_client', 'client']);
export const SYSTEM_CORE_ROLE_KEYS = new Set(['admin', 'sys_admin']);

export type RoleCatalogGroup = 'system' | 'operations' | 'admin_hr' | 'clients' | 'unconfigured';

export const ROLE_CATALOG_GROUP_ORDER: RoleCatalogGroup[] = [
    'system',
    'operations',
    'admin_hr',
    'clients',
    'unconfigured',
];

export const ROLE_CATALOG_GROUP_LABELS: Record<RoleCatalogGroup, string> = {
    system: 'Dirección y Sistema',
    operations: 'Operación y Planta',
    admin_hr: 'Administración y Talento Humano',
    clients: 'Clientes Externos',
    unconfigured: 'Roles en uso sin plantilla',
};

export interface DiscoveredRoleUsage {
    value: string;
    activeProfilesCount: number;
    activeCollaboratorsCount: number;
    rawVariants: string[];
}

export interface RoleCatalogEntry {
    value: string;
    label: string;
    color: string;
    group: RoleCatalogGroup;
    hasTemplate: boolean;
    isCanonicalOperational: boolean;
    permissions: string[];
    suggestedPermissions: string[];
    activeProfilesCount: number;
    activeCollaboratorsCount: number;
    rawVariants: string[];
}

export interface SystemRoleTemplateLike extends RoleConfigLike {
    label?: string;
    color?: string;
    permissions?: string[];
}

export interface ExtractDiscoveredRoleUsagesInput {
    profiles: Array<{ role?: string | null; is_active?: boolean | null }>;
    collaborators: Array<{ role?: string | null; employment_status?: string | null }>;
    configuredRoleValues: string[];
}

export interface BuildRoleTemplateCatalogInput {
    systemRoles: SystemRoleTemplateLike[];
    discoveredUsages?: DiscoveredRoleUsage[];
    includeUnconfigured?: boolean;
    includeCanonicalFallback?: boolean;
}

/**
 * Alias administrativos seguros no privilegiados (nunca mapean hacia admin/sys_admin/JEFE DE TALENTO HUMANO).
 */
const ADMIN_SAFE_ALIASES: Record<string, string> = {
    'AUX CONTABLE': 'AUX CONTABLE',
    'AUXILIAR CONTABLE': 'AUX CONTABLE',
    'AUX ADMINISTRATIVO': 'AUX ADMINISTRATIVO',
    'AUXILIAR ADMINISTRATIVO': 'AUX ADMINISTRATIVO',
};

const COMBINED_SAFE_ALIASES: Record<string, string> = {
    ...ROLE_ALIASES,
    ...ADMIN_SAFE_ALIASES,
};

const CANONICAL_BY_NORM = new Map(
    CANONICAL_OPERATIONAL_ROLES.map((r) => [r.value.trim().toLowerCase(), r])
);

const ACRONYMS = new Set(['B2B', 'B2C', 'RR-HH', 'RRHH', 'PQR', 'QA', 'OPS', 'TI', 'BI', 'KPI', 'SAGRILAFT']);

/**
 * Normalización fonética y de puntuación para búsqueda instantánea en el combobox.
 */
export function normalizeRoleSearchText(val: string): string {
    return String(val || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[.\-_/]+/g, ' ')
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/ce/g, 'se')
        .replace(/ci/g, 'si')
        .replace(/qu/g, 'c')
        .replace(/z/g, 's')
        .replace(/v/g, 'b')
        .replace(/k/g, 'c')
        .replace(/\s+/g, ' ')
        .trim();
}

/**
 * Convierte códigos técnicos (ej: AUX_CONTABLE) en etiquetas legibles en español.
 */
export function formatRoleFallbackLabel(value: string): string {
    const clean = String(value || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    if (!clean) return '';
    return clean
        .split(' ')
        .map((word) => {
            const upper = word.toUpperCase();
            if (ACRONYMS.has(upper)) return upper;
            if (upper === 'DE' || upper === 'DEL' || upper === 'LA' || upper === 'AL' || upper === 'Y') {
                return word.toLowerCase();
            }
            return word.charAt(0).toUpperCase() + word.slice(1).toLowerCase();
        })
        .join(' ');
}

/**
 * Canonicaliza variantes de cargos descubiertos respetando Zero-Trust anti-escalamiento.
 */
export function canonicalizeDiscoveredRoleKey(
    rawRole: string | null | undefined,
    configuredRoleValues: string[]
): string {
    const collapsed = String(rawRole || '').replace(/\s+/g, ' ').trim();
    if (!collapsed) return '';

    const lower = collapsed.toLowerCase();
    for (const configured of configuredRoleValues) {
        const cleanCfg = String(configured || '').trim();
        if (cleanCfg && cleanCfg.toLowerCase() === lower) {
            return cleanCfg;
        }
    }

    const upperClean = collapsed
        .toUpperCase()
        .replace(/\bAUX\.\s*/g, 'AUX ')
        .replace(/\s+/g, ' ')
        .trim();

    if (COMBINED_SAFE_ALIASES[upperClean]) {
        return COMBINED_SAFE_ALIASES[upperClean];
    }

    return upperClean;
}

/**
 * Clasifica el grupo del catálogo de forma estrictamente case-insensitive.
 */
export function classifyRoleCatalogGroup(value: string, hasTemplate: boolean): RoleCatalogGroup {
    if (!hasTemplate) return 'unconfigured';
    const norm = String(value || '').trim().toLowerCase();
    if (SYSTEM_CORE_ROLE_KEYS.has(norm)) return 'system';
    if (NON_STAFF_ROLE_KEYS.has(norm)) return 'clients';
    if (CANONICAL_BY_NORM.has(norm)) return 'operations';
    return 'admin_hr';
}

function addVariant(variants: string[], raw: string): void {
    const trimmed = raw.trim();
    if (!trimmed) return;
    const lower = trimmed.toLowerCase();
    if (!variants.some((v) => v.toLowerCase() === lower)) {
        variants.push(trimmed);
    }
}

/**
 * Consolida uso real en profiles activos y collaborators activos (no retirados),
 * evitando que texto libre de collaborators infle roles núcleo admin/sys_admin.
 */
export function extractDiscoveredRoleUsages(
    input: ExtractDiscoveredRoleUsagesInput
): DiscoveredRoleUsage[] {
    const byNorm = new Map<string, DiscoveredRoleUsage>();

    const ensureBucket = (key: string): DiscoveredRoleUsage => {
        const norm = key.toLowerCase();
        let existing = byNorm.get(norm);
        if (!existing) {
            existing = {
                value: key,
                activeProfilesCount: 0,
                activeCollaboratorsCount: 0,
                rawVariants: [],
            };
            byNorm.set(norm, existing);
        }
        return existing;
    };

    for (const p of input.profiles || []) {
        if (p?.is_active === false) continue;
        const raw = String(p?.role || '').trim();
        if (!raw) continue;
        const canonical = canonicalizeDiscoveredRoleKey(raw, input.configuredRoleValues);
        if (!canonical || NON_STAFF_ROLE_KEYS.has(canonical.toLowerCase())) continue;

        const bucket = ensureBucket(canonical);
        bucket.activeProfilesCount += 1;
        addVariant(bucket.rawVariants, raw);
    }

    for (const c of input.collaborators || []) {
        const statusNorm = String(c?.employment_status || '').trim().toLowerCase();
        if (statusNorm === 'retirado') continue;
        const raw = String(c?.role || '').trim();
        if (!raw) continue;
        const canonical = canonicalizeDiscoveredRoleKey(raw, input.configuredRoleValues);
        if (!canonical) continue;

        const canonicalLower = canonical.toLowerCase();
        if (NON_STAFF_ROLE_KEYS.has(canonicalLower) || SYSTEM_CORE_ROLE_KEYS.has(canonicalLower)) {
            continue;
        }

        const bucket = ensureBucket(canonical);
        bucket.activeCollaboratorsCount += 1;
        addVariant(bucket.rawVariants, raw);
    }

    return Array.from(byNorm.values())
        .map((entry) => ({
            ...entry,
            rawVariants: [...entry.rawVariants].sort((a, b) =>
                a.localeCompare(b, 'es', { sensitivity: 'base' })
            ),
        }))
        .sort((a, b) => a.value.localeCompare(b.value, 'es', { sensitivity: 'base' }));
}

/**
 * Construye el catálogo unificado ordenado por grupo y alfabéticamente en español.
 */
export function buildRoleTemplateCatalog(
    input: BuildRoleTemplateCatalogInput
): RoleCatalogEntry[] {
    const includeUnconfigured = input.includeUnconfigured !== false;
    const includeCanonicalFallback = input.includeCanonicalFallback !== false;

    const usageByNorm = new Map<string, DiscoveredRoleUsage>();
    for (const u of input.discoveredUsages || []) {
        const norm = String(u?.value || '').trim().toLowerCase();
        if (norm) usageByNorm.set(norm, u);
    }

    const entriesByNorm = new Map<string, RoleCatalogEntry>();

    // Paso 1: Plantillas configuradas en app_settings.system_roles
    for (const sr of input.systemRoles || []) {
        const value = String(sr?.value || '').trim();
        if (!value) continue;
        const norm = value.toLowerCase();
        if (entriesByNorm.has(norm)) continue;

        const canon = CANONICAL_BY_NORM.get(norm);
        const usage = usageByNorm.get(norm);
        const label = String(sr?.label || '').trim() || canon?.label || formatRoleFallbackLabel(value);
        const color = String(sr?.color || '').trim() || canon?.color || DEFAULT_TEMPLATE_COLOR;

        entriesByNorm.set(norm, {
            value,
            label,
            color,
            group: classifyRoleCatalogGroup(value, true),
            hasTemplate: true,
            isCanonicalOperational: Boolean(canon),
            permissions: Array.isArray(sr?.permissions) ? [...sr.permissions] : [],
            suggestedPermissions: canon ? [...canon.permissions] : [],
            activeProfilesCount: usage?.activeProfilesCount || 0,
            activeCollaboratorsCount: usage?.activeCollaboratorsCount || 0,
            rawVariants: usage ? [...usage.rawVariants] : [],
        });
    }

    // Paso 2: Canónicos operativos ausentes en systemRoles (enriquecidos con usageByNorm)
    if (includeCanonicalFallback) {
        for (const canon of CANONICAL_OPERATIONAL_ROLES) {
            const norm = canon.value.trim().toLowerCase();
            if (entriesByNorm.has(norm)) continue;
            const usage = usageByNorm.get(norm);

            entriesByNorm.set(norm, {
                value: canon.value,
                label: canon.label,
                color: canon.color,
                group: 'unconfigured',
                hasTemplate: false,
                isCanonicalOperational: true,
                permissions: [],
                suggestedPermissions: [...canon.permissions],
                activeProfilesCount: usage?.activeProfilesCount || 0,
                activeCollaboratorsCount: usage?.activeCollaboratorsCount || 0,
                rawVariants: usage ? [...usage.rawVariants] : [],
            });
        }
    }

    // Paso 3: Resto de cargos activos descubiertos sin plantilla
    if (includeUnconfigured) {
        for (const u of input.discoveredUsages || []) {
            const value = String(u?.value || '').trim();
            if (!value) continue;
            const norm = value.toLowerCase();
            if (NON_STAFF_ROLE_KEYS.has(norm) || entriesByNorm.has(norm)) continue;

            entriesByNorm.set(norm, {
                value,
                label: formatRoleFallbackLabel(value),
                color: DEFAULT_UNCONFIGURED_COLOR,
                group: 'unconfigured',
                hasTemplate: false,
                isCanonicalOperational: false,
                permissions: [],
                suggestedPermissions: [],
                activeProfilesCount: u.activeProfilesCount || 0,
                activeCollaboratorsCount: u.activeCollaboratorsCount || 0,
                rawVariants: [...(u.rawVariants || [])],
            });
        }
    }

    const groupRank = new Map(ROLE_CATALOG_GROUP_ORDER.map((g, i) => [g, i]));
    return Array.from(entriesByNorm.values()).sort((a, b) => {
        const ra = groupRank.get(a.group) ?? 99;
        const rb = groupRank.get(b.group) ?? 99;
        if (ra !== rb) return ra - rb;
        return a.label.localeCompare(b.label, 'es', { sensitivity: 'base', numeric: true });
    });
}

/**
 * Filtro multi-token fonético y compacto (soporta "komprador", "aux bodega", "rrhh", "sin plantilla").
 */
export function filterRoleTemplateCatalog(
    entries: RoleCatalogEntry[],
    query: string
): RoleCatalogEntry[] {
    const cleanQuery = normalizeRoleSearchText(query);
    if (!cleanQuery) return entries;

    const tokens = cleanQuery.split(' ').filter(Boolean);
    if (tokens.length === 0) return entries;

    return entries.filter((entry) => {
        const descriptors = [
            entry.value,
            entry.label,
            ...entry.rawVariants,
            ROLE_CATALOG_GROUP_LABELS[entry.group],
            entry.hasTemplate ? 'plantilla' : 'sin plantilla',
            entry.isCanonicalOperational ? 'canonico' : '',
        ].join(' ');

        const haystack = normalizeRoleSearchText(descriptors);
        const compactHaystack = haystack.replace(/\s+/g, '');

        return tokens.every((tok) => {
            if (haystack.includes(tok)) return true;
            const compactTok = tok.replace(/\s+/g, '');
            return compactTok.length >= 2 && compactHaystack.includes(compactTok);
        });
    });
}

/**
 * Actualiza una plantilla existente o formaliza un rol nuevo/descubierto validando límites Zod.
 */
export function upsertRoleTemplateInList(
    systemRoles: SystemRoleTemplateLike[],
    targetEntry: Pick<RoleCatalogEntry, 'value' | 'label' | 'color'>,
    nextPermissions: string[]
): Array<{ value: string; label: string; color: string; permissions: string[] }> {
    const cleanValue = String(targetEntry?.value || '').trim();
    if (cleanValue.length < 2 || cleanValue.length > 80) {
        throw new Error('El identificador del rol debe tener entre 2 y 80 caracteres.');
    }

    const rawLabel = String(targetEntry?.label || '').trim() || cleanValue;
    const cleanLabel = rawLabel.slice(0, 120);
    const cleanColor = (String(targetEntry?.color || '').trim() || DEFAULT_TEMPLATE_COLOR).slice(0, 32);

    const seenPerms = new Set<string>();
    const cleanPerms: string[] = [];
    for (const rawPerm of nextPermissions || []) {
        const p = String(rawPerm || '').trim();
        if (!p || p.length > 160) continue;
        if (!seenPerms.has(p)) {
            seenPerms.add(p);
            cleanPerms.push(p);
            if (cleanPerms.length >= 250) break;
        }
    }

    const targetNorm = cleanValue.toLowerCase();
    let updated = false;

    const result = (systemRoles || []).map((sr) => {
        const srValue = String(sr?.value || '').trim();
        const srLabel = (String(sr?.label || '').trim() || srValue).slice(0, 120);
        const srColor = (String(sr?.color || '').trim() || DEFAULT_TEMPLATE_COLOR).slice(0, 32);
        const srPerms = Array.isArray(sr?.permissions) ? [...sr.permissions] : [];

        if (srValue.toLowerCase() === targetNorm) {
            updated = true;
            return {
                value: srValue,
                label: srLabel,
                color: srColor,
                permissions: cleanPerms,
            };
        }

        return {
            value: srValue,
            label: srLabel,
            color: srColor,
            permissions: srPerms,
        };
    });

    if (!updated) {
        result.push({
            value: cleanValue,
            label: cleanLabel,
            color: cleanColor,
            permissions: cleanPerms,
        });
    }

    return result;
}
