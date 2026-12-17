import { CATEGORY_MAP } from '@/lib/constants';
import { normalizeSearchText } from '@/components/common/GalleryOmnibox';
import type { Product } from '@/lib/supabase';

export type MasterProductSortKey =
    | 'accounting_id'
    | 'name'
    | 'category'
    | 'unit_of_measure'
    | 'iva_rate'
    | 'min_inventory_level'
    | 'show_on_web'
    | 'is_active';

export type MasterProductSortConfig = {
    key: MasterProductSortKey;
    direction: 'asc' | 'desc';
} | null;

function stripAccentsLower(value?: string | null): string {
    return String(value || '')
        .trim()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
}

function matchesTagToken(
    p: Product,
    allProducts: Product[],
    rawTag: string
): boolean {
    const tag = stripAccentsLower(rawTag);
    if (!tag) return true;

    const hasPhoto = Boolean(p.image_url && p.image_url.trim() !== '' && p.image_url !== '0');
    if (['foto', 'confoto', 'con-foto', 'imagen', 'conimagen', 'con-imagen', 'photo', 'withphoto'].includes(tag)) {
        return hasPhoto;
    }
    if (['sinfoto', 'sin-foto', 'sin_foto', 'sinimagen', 'sin-imagen', 'sin_imagen', 'nophoto', 'no-photo', 'sinimg', 'sin-img'].includes(tag)) {
        return !hasPhoto;
    }

    const unitLower = (p.unit_of_measure || '').trim().toLowerCase();
    if (['kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos'].includes(tag)) return unitLower === 'kg';
    if (['g', 'gr', 'gramo', 'gramos'].includes(tag)) return unitLower === 'g' || unitLower === 'gr';
    if (['lb', 'libra', 'libras'].includes(tag)) return unitLower === 'lb';
    if (['un', 'und', 'unidad', 'unidades'].includes(tag)) return unitLower === 'un' || unitLower === 'und' || unitLower === 'unidad';
    if (['atado', 'atados'].includes(tag)) return unitLower === 'atado' || unitLower === 'atados';
    if (['bulto', 'bultos'].includes(tag)) return unitLower === 'bulto' || unitLower === 'bultos';
    if (['caja', 'cajas'].includes(tag)) return unitLower === 'caja' || unitLower === 'cajas';
    if (['saco', 'sacos'].includes(tag)) return unitLower === 'saco' || unitLower === 'sacos';
    if (['lt', 'litro', 'litros'].includes(tag)) return unitLower === 'lt' || unitLower === 'litro';
    if (['cubeta', 'cubetas'].includes(tag)) return unitLower === 'cubeta' || unitLower === 'cubetas';

    if (['0', '5', '19', '22'].includes(tag.replace('%', ''))) {
        const rate = parseInt(tag.replace('%', ''), 10);
        return (p.iva_rate ?? 19) === rate;
    }

    if (tag === 'web' || tag === 'virtual') return Boolean(p.show_on_web);
    if (tag === 'oculto' || tag === 'hidden') return !p.show_on_web;

    if (tag === 'on' || tag === 'activo') return Boolean(p.is_active);
    if (tag === 'off' || tag === 'inactivo') return !p.is_active;

    if (tag === 'padre') {
        return p.parent_id === p.id || allProducts.some((other) => other.parent_id === p.id && other.id !== p.id);
    }
    if (tag === 'hijo') {
        return (
            (p.parent_id !== null && p.parent_id !== '') ||
            allProducts.some((other) => other.parent_id === p.id && other.id !== p.id && p.parent_id === p.id)
        );
    }
    if (tag === 'padrehijo' || tag === 'padre-hijo' || tag === 'ambos') {
        return (
            p.parent_id === p.id ||
            (allProducts.some((other) => other.parent_id === p.id && other.id !== p.id) &&
                Boolean(p.parent_id && p.parent_id !== p.id))
        );
    }

    if (tag === 'sindatos' || tag === 'incompleto') {
        return !p.image_url || !p.description || !p.display_name || !p.buying_team || !p.procurement_method;
    }

    const categoryEntry = Object.entries(CATEGORY_MAP).find(([, label]) =>
        stripAccentsLower(label).startsWith(tag)
    );
    if (categoryEntry && p.category === categoryEntry[0]) return true;

    if (stripAccentsLower(p.inventory_group).includes(tag)) return true;
    if (stripAccentsLower(p.purchase_sublist).includes(tag)) return true;
    if (stripAccentsLower(p.buying_team).includes(tag)) return true;
    if (stripAccentsLower(p.procurement_method).includes(tag)) return true;
    if (stripAccentsLower(p.keywords).includes(tag)) return true;
    if (Array.isArray(p.tags) && p.tags.some((t) => stripAccentsLower(t).includes(tag))) return true;

    return false;
}

/**
 * Híbrido galerias-sticky:
 * - Comas (,) = OR disyuntivo
 * - Espacios dentro de cada cláusula = AND multi-token no contiguo
 * - `#ID` exacto sobre accounting_id; `@tag` exacto sin deformación fonética; texto libre con NFD + seseo
 */
export function matchesMasterProductSearch(
    product: Product,
    allProducts: Product[],
    rawQuery: string
): boolean {
    const query = (rawQuery || '').trim();
    if (!query) return true;

    const orClauses = query
        .split(',')
        .map((c) => c.trim())
        .filter(Boolean);
    if (orClauses.length === 0) return true;

    const categoryLabel = product.category ? CATEGORY_MAP[product.category] || product.category : '';
    const searchableNorm = normalizeSearchText(
        [
            product.name,
            product.display_name,
            product.accounting_id != null ? String(product.accounting_id) : '',
            categoryLabel,
            product.keywords,
            product.unit_of_measure,
        ]
            .filter(Boolean)
            .join(' ')
    );

    return orClauses.some((clause) => {
        const tokens = clause.split(/\s+/).filter(Boolean);
        return tokens.every((token) => {
            if (token.startsWith('#')) {
                const idPart = token.slice(1).trim();
                if (!idPart) return true;
                return product.accounting_id?.toString() === idPart;
            }
            if (token.startsWith('@')) {
                return matchesTagToken(product, allProducts, token.slice(1));
            }
            const normToken = normalizeSearchText(token);
            if (!normToken) return true;
            return searchableNorm.includes(normToken);
        });
    });
}

export function sortMasterProducts(
    items: Product[],
    sortConfig: MasterProductSortConfig
): Product[] {
    if (!sortConfig) return items;
    const dir = sortConfig.direction === 'asc' ? 1 : -1;

    return [...items].sort((a, b) => {
        switch (sortConfig.key) {
            case 'accounting_id': {
                const numA = Number(a.accounting_id ?? 0) || 0;
                const numB = Number(b.accounting_id ?? 0) || 0;
                return (numA - numB) * dir;
            }
            case 'iva_rate': {
                const ivaA = Number(a.iva_rate ?? 19);
                const ivaB = Number(b.iva_rate ?? 19);
                return (ivaA - ivaB) * dir;
            }
            case 'min_inventory_level': {
                const minA = Number(a.min_inventory_level ?? 0);
                const minB = Number(b.min_inventory_level ?? 0);
                return (minA - minB) * dir;
            }
            case 'show_on_web': {
                const boolA = a.show_on_web ? 1 : 0;
                const boolB = b.show_on_web ? 1 : 0;
                return (boolA - boolB) * dir;
            }
            case 'is_active': {
                const boolA = a.is_active ? 1 : 0;
                const boolB = b.is_active ? 1 : 0;
                return (boolA - boolB) * dir;
            }
            case 'category': {
                const catA = (a.category ? CATEGORY_MAP[a.category] || a.category : '') || '';
                const catB = (b.category ? CATEGORY_MAP[b.category] || b.category : '') || '';
                return catA.localeCompare(catB, 'es', { sensitivity: 'base', numeric: true }) * dir;
            }
            case 'unit_of_measure': {
                const uA = a.unit_of_measure || '';
                const uB = b.unit_of_measure || '';
                return uA.localeCompare(uB, 'es', { sensitivity: 'base', numeric: true }) * dir;
            }
            case 'name':
            default: {
                const nA = a.name || '';
                const nB = b.name || '';
                return nA.localeCompare(nB, 'es', { sensitivity: 'base', numeric: true }) * dir;
            }
        }
    });
}
