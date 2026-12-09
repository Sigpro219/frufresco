import { formatStructuredSpecification } from '@/lib/orderUtils';

/**
 * Espejo puro de `extractBranchAndClient` de `alistamiento-print/page.tsx`
 * (mantenido como helper compartido sin modificar `alistamiento-print` bajo candado READ-ONLY).
 */
export function extractBranchAndClient(orderRaw: any): { branchName: string; parentName: string } {
    const profile = orderRaw?.profiles || {};
    const company = String(profile.company_name || '').trim();
    const contact = String(profile.contact_name || '').trim();
    const shipping = String(orderRaw?.shipping_address || '').trim();
    const customer = String(orderRaw?.customer_name || '').trim();

    if (company.toUpperCase().includes('COLSUBSIDIO')) {
        if (company.includes('-')) {
            const branch = company.split('-').slice(1).join(' - ').trim();
            return { branchName: `COLSUBSIDIO - ${branch.toUpperCase()}`, parentName: '' };
        }
        if (shipping.toUpperCase().includes('GIRARDOT') || shipping.toUpperCase().includes('RICAURTE')) {
            return { branchName: 'COLSUBSIDIO - RICAURTE / GIRARDOT', parentName: '' };
        }
        if (contact && !contact.toUpperCase().includes('COLSUBSIDIO')) {
            return { branchName: `COLSUBSIDIO - ${contact.toUpperCase()}`, parentName: '' };
        }
        return { branchName: 'COLSUBSIDIO', parentName: '' };
    }

    if (company.toUpperCase().includes('PENALISA') || company.toUpperCase().includes('PEÑALISA')) {
        if (company.toUpperCase().includes('FUNDACION') || company.toUpperCase().includes('FUNDACIÓN')) {
            return { branchName: 'PUERTO PEÑALISA (FUNDACIÓN)', parentName: '' };
        }
        if (company.toUpperCase().includes('MONJE')) {
            return { branchName: 'PUERTO PEÑALISA (MONJE)', parentName: '' };
        }
        if (company.toUpperCase().includes('SEDE')) {
            return { branchName: 'PUERTO PEÑALISA (SEDE)', parentName: '' };
        }
        return { branchName: 'PUERTO PEÑALISA', parentName: '' };
    }

    if (company.toUpperCase().includes('ALDIMARK')) {
        if (company.includes('-')) {
            const parts = company.split('-').slice(1).join(' - ').trim();
            const cleanBranch = parts.replace(/^ALDIMARK[- ]*/i, '').trim();
            return { branchName: `ALDIMARK - ${cleanBranch.toUpperCase()}`, parentName: '' };
        }
        if (contact && !contact.toUpperCase().includes('ALDIMARK') && !contact.toUpperCase().includes('BOBADILLA')) {
            return { branchName: `ALDIMARK - ${contact.toUpperCase()}`, parentName: '' };
        }
        return { branchName: 'ALDIMARK', parentName: '' };
    }

    if (company.toUpperCase().includes('YANUBA') || company.toUpperCase().includes('MILSEN')) {
        if (company.toUpperCase().includes('150') || company.toUpperCase().includes('CEDRITOS')) {
            return { branchName: 'YANUBA - 150 CEDRITOS', parentName: '' };
        }
        if (company.toUpperCase().includes('122') || company.toUpperCase().includes('SANTA')) {
            return { branchName: 'YANUBA - 122 SANTA BÁRBARA', parentName: '' };
        }
        return { branchName: 'YANUBA', parentName: '' };
    }

    if (company.toUpperCase().includes('CLUB DEL COMERCIO')) {
        if (company.includes('-')) {
            const branch = company
                .split('-')
                .slice(1)
                .join(' - ')
                .trim()
                .replace(/^CLUB DEL COMERCIO DE BOGOT[AÁ][- ]*/i, '');
            return {
                branchName: branch ? `CLUB DEL COMERCIO - ${branch.toUpperCase()}` : 'CLUB DEL COMERCIO',
                parentName: '',
            };
        }
        return { branchName: 'CLUB DEL COMERCIO', parentName: '' };
    }

    if (company.toUpperCase().includes('CESNE') || company.toUpperCase().includes('SUBOFICIALES')) {
        if (shipping.toUpperCase().includes('PONTEVEDRA') || shipping.toUpperCase().includes('80')) {
            return { branchName: 'CESNE - PONTEVEDRA', parentName: '' };
        }
        if (shipping.toUpperCase().includes('63')) {
            return { branchName: 'CESNE - CALLE 63', parentName: '' };
        }
        return { branchName: 'CESNE', parentName: '' };
    }

    if (company.includes('-')) {
        const parts = company.split('-').map((s) => s.trim());
        const main = parts[0].replace(/\s+S\.?A\.?S\.?/gi, '').trim();
        const branch = parts.slice(1).join(' - ').trim();
        return { branchName: branch.toUpperCase(), parentName: main.toUpperCase() };
    }

    const fallback = company || contact || customer || 'CLIENTE';
    return { branchName: fallback.toUpperCase().replace(/\s+S\.?A\.?S\.?/gi, ' SAS'), parentName: '' };
}

/**
 * Determina el badge TIPO idéntico a la Sábana impresa: 'I' (Institucional) o 'H' (Hogar).
 */
export function resolveOrderClientTypeCode(profile: { role?: string | null } | null | undefined): 'I' | 'H' {
    const role = String(profile?.role || '').toLowerCase();
    return role === 'b2c_client' ? 'H' : 'I';
}

/**
 * Extrae nota de alistamiento y especificación estructurada igual que `alistamiento-print`.
 */
export function buildSabanaSpecTags(params: {
    selectedOptions?: Record<string, any> | null;
    variantLabel?: string | null;
    productName: string;
    masterPickingNote?: string | null;
}): { structuredSpec: string | null; pickingNote: string | null } {
    const opts = params.selectedOptions || {};
    const rawPickingNote =
        opts.nota_alistamiento ||
        opts['Nota alistamiento'] ||
        opts['Nota de alistamiento'] ||
        opts.picking_note ||
        opts.nota_picking ||
        params.masterPickingNote ||
        null;

    const pickingNote =
        typeof rawPickingNote === 'string' && rawPickingNote.trim().length > 0
            ? rawPickingNote.trim()
            : null;

    const structuredSpec = formatStructuredSpecification({
        selected_options: opts,
        variant_label: params.variantLabel ?? undefined,
        product_name: params.productName,
    });

    return { structuredSpec, pickingNote };
}

/**
 * Concatena la marca `[SIN_STOCK_BODEGA]` a `quality_notes` sin sobrescribir notas previas.
 */
export function appendSinStockQualityNote(existingNotes: string | null | undefined): string {
    const tag = '[SIN_STOCK_BODEGA]';
    const current = String(existingNotes || '').trim();
    if (!current) return tag;
    if (current.includes(tag)) return current;
    return `${tag} ${current}`;
}

/**
 * Sanitización estándar 5B para entradas numéricas en báscula (permite ',' o '.' y evita NaN).
 */
export function sanitize5BDecimalInput(raw: string): string {
    const replaced = raw.replace(/,/g, '.').replace(/[^0-9.]/g, '');
    const firstDot = replaced.indexOf('.');
    if (firstDot === -1) return replaced;
    return replaced.slice(0, firstDot + 1) + replaced.slice(firstDot + 1).replace(/\./g, '');
}
