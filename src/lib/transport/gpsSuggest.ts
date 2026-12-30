/**
 * Pure query-building and Colombian address normalization helpers for
 * automatic & on-demand GPS location suggestion (Escenarios 701 & 704).
 */

export type GpsSuggestStrategy = 'places_first' | 'geocode_first';

const HIGHWAY_OR_RURAL_REGEX =
    /\b(KM|KILOMETRO|KILÓMETRO|VIA|VÍA|VEREDA|FINCA|PARQUE|AUTOPISTA|CARRETERA|VARIANTE|PEAJES?)\b/i;

const EXTERNAL_OR_HIGHWAY_REGEX =
    /\b(KM|KILOMETRO|KILÓMETRO|VIA|VÍA|MELGAR|GIRARDOT|NILO|RICAURTE|CHIA|CHÍA|CAJICA|CAJICÁ|ZIPAQUIRA|ZIPAQUIRÁ|SOPO|SOPÓ|TOCANCIPA|TOCANCIPÁ|GACHANCIPA|MOSQUERA|FUNZA|MADRID|FACATATIVA|FACATATIVÁ|SOACHA|SIBATE|SIBATÉ|COTA|TENJO|TABIO|LA CALERA|FUSAGASUGA|FUSAGASUGÁ|VILLETA|ANAPOIMA|APULO|LA MESA|SILVANIA|SUBACHOQUE|CUNDINAMARCA|TOLIMA)\b/i;

export function isHighwayOrRuralAddress(rawAddress: string): boolean {
    const clean = (rawAddress || '').trim();
    if (!clean) return true;
    return HIGHWAY_OR_RURAL_REGEX.test(clean);
}

export function isHighPrecisionGeocodeType(locationType: string | null | undefined): boolean {
    return locationType === 'ROOFTOP' || locationType === 'RANGE_INTERPOLATED';
}

export function resolveGpsSuggestStrategy(clientName: string, address: string): GpsSuggestStrategy {
    if ((clientName || '').trim().length > 0 && isHighwayOrRuralAddress(address)) {
        return 'places_first';
    }
    return 'geocode_first';
}

export function normalizeColombianGeocodeQuery(rawAddress: string): string {
    let clean = (rawAddress || '').trim();
    if (!clean) return '';

    clean = clean
        .replace(/\b(CRA|CRRA|KRA|KR|CR)\b\.?/gi, 'Carrera')
        .replace(/\b(CLL|CL)\b\.?/gi, 'Calle')
        .replace(/\b(DG|DIAG)\b\.?/gi, 'Diagonal')
        .replace(/\b(TV|TRANS|TRV)\b\.?/gi, 'Transversal')
        .replace(/\b(AV|AVENIDA)\b\.?/gi, 'Avenida')
        .replace(/\b(AUTO|AUTOPISTA)\b\.?/gi, 'Autopista');

    if (!clean.includes('#')) {
        const match = clean.match(
            /^([A-Za-z]+(?:\s+[A-Za-z0-9]+)?)\s+(\d+[A-Za-z]?)\s+(\d+)\s*(.*)$/i
        );
        if (match) {
            const via = match[1].trim();
            const num1 = match[2].trim();
            const num2 = match[3].trim();
            const suffix = match[4].trim();
            clean = `${via} # ${num1}-${num2}${suffix ? ` ${suffix}` : ''}`;
        }
    }

    if (/\bcolombia\b/i.test(clean)) {
        return clean;
    }

    if (/\bbogot[aá]\b/i.test(clean) || EXTERNAL_OR_HIGHWAY_REGEX.test(clean)) {
        return `${clean}, Colombia`;
    }

    return `${clean}, Bogotá, Colombia`;
}

export function buildClientGpsSuggestionQueries(
    clientName: string,
    address: string
): { geocodeQueries: string[]; placesQueries: string[] } {
    const geocodeQueries: string[] = [];
    const seenGeo = new Set<string>();
    const addGeo = (q: string) => {
        const trimmed = q.trim();
        if (!trimmed) return;
        const key = trimmed.toLowerCase();
        if (!seenGeo.has(key)) {
            seenGeo.add(key);
            geocodeQueries.push(trimmed);
        }
    };

    const trimmedAddress = (address || '').trim();
    if (trimmedAddress) {
        addGeo(normalizeColombianGeocodeQuery(trimmedAddress));
        addGeo(`${trimmedAddress}, Colombia`);
    }

    const placesQueries: string[] = [];
    const seenPlaces = new Set<string>();
    const addPlace = (q: string) => {
        const trimmed = q.trim();
        if (!trimmed) return;
        const key = trimmed.toLowerCase();
        if (!seenPlaces.has(key)) {
            seenPlaces.add(key);
            placesQueries.push(trimmed);
        }
    };

    const trimmedName = (clientName || '').trim();
    let branch = '';
    if (trimmedName.includes(' - ')) {
        const parts = trimmedName.split(' - ');
        const candidate = (parts[parts.length - 1] || '').trim();
        if (candidate.length >= 3) {
            branch = candidate;
        }
    }

    if (branch && trimmedAddress) {
        addPlace(`${branch} ${trimmedAddress}, Colombia`);
    }
    if (branch) {
        addPlace(`${branch}, Colombia`);
    }
    if (trimmedName && trimmedAddress) {
        addPlace(`${trimmedName} ${trimmedAddress}, Colombia`);
    }
    if (trimmedName) {
        addPlace(`${trimmedName}, Colombia`);
    }
    if (trimmedAddress) {
        addPlace(`${trimmedAddress}, Colombia`);
    }

    return { geocodeQueries, placesQueries };
}
