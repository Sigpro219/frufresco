export const SITE_TYPES = ['bodega', 'administrativa', 'planta', 'punto_venta', 'mixta'] as const;

export type SiteType = (typeof SITE_TYPES)[number];

export interface SiteRecord {
    id: string;
    name: string;
    code: string | null;
    location: string | null;
    site_type: SiteType;
    address: string | null;
    city: string | null;
    is_active: boolean;
    is_hr_enabled: boolean;
    is_inventory_enabled: boolean;
    collaborators_count?: number;
}

export const SITE_TYPE_LABELS: Record<SiteType, string> = {
    bodega: 'Bodega / Centro Logístico',
    administrativa: 'Sede Administrativa',
    planta: 'Planta de Proceso',
    punto_venta: 'Punto de Venta',
    mixta: 'Sede Mixta',
};

export const HR_COST_CENTER_OPTIONS: readonly string[] = [
    'OPERACIONES',
    'ADMINISTRATIVO',
    'BODEGA',
    'OPERATIVO',
    'ADMIN',
    'COMERCIAL',
];

/**
 * Normalizes a site code to uppercase alphanumeric + underscore (max 32 chars).
 */
export function normalizeSiteCode(raw: string): string {
    const ascii = raw
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .trim()
        .replace(/[\s-]+/g, '_')
        .replace(/[^A-Z0-9_]/g, '')
        .replace(/_+/g, '_')
        .replace(/^_+|_+$/g, '');
    return ascii.slice(0, 32);
}

/**
 * Formats a site type enum value into a human-readable Spanish label.
 */
export function formatSiteTypeLabel(type?: string | null): string {
    if (!type) return SITE_TYPE_LABELS.bodega;
    const normalized = type.trim().toLowerCase() as SiteType;
    return SITE_TYPE_LABELS[normalized] ?? SITE_TYPE_LABELS.bodega;
}

/**
 * Synchronizes collaborators.site_id and collaborators.site from the governed site catalog.
 */
export function resolveCollaboratorSiteSync(
    siteId: string | null | undefined,
    sites: ReadonlyArray<{ id: string; name: string }>
): { site_id: string | null; site: string | null } {
    if (!siteId) return { site_id: null, site: null };
    const found = sites.find((s) => s.id === siteId);
    if (!found) return { site_id: null, site: null };
    return { site_id: found.id, site: found.name };
}

/**
 * Normalizes HR cost_center values to World Office PUC scope keys.
 */
export function normalizeWorldOfficeCostCenter(raw: string | null | undefined): string {
    const upper = (raw ?? '').trim().toUpperCase();
    if (!upper) return 'OPERACIONES';
    if (upper === 'ADMINISTRATIVO') return 'ADMIN';
    if (upper === 'BODEGA' || upper === 'OPERATIVO') return 'OPERACIONES';
    return upper;
}

/**
 * Picks the preferred active inventory warehouse, prioritizing BODEGA_PRINCIPAL.
 */
export function pickPreferredInventoryWarehouse<T extends { id: string; code?: string | null }>(
    rows: readonly T[]
): T | null {
    if (rows.length === 0) return null;
    const principal = rows.find(
        (r) => typeof r.code === 'string' && r.code.trim().toUpperCase() === 'BODEGA_PRINCIPAL'
    );
    return principal ?? rows[0];
}
