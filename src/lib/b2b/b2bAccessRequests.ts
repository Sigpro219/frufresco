import type { SupabaseClient } from '@supabase/supabase-js';

export const UNIFORM_ACCESS_REQUEST_MESSAGE =
    'Recibimos tu solicitud. Nuestro equipo comercial validará tus datos y te enviará tus credenciales de acceso.';

export const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type B2BAccessMatchType = 'email' | 'phone' | 'both';
export type B2BAccessRequestStatus = 'pending' | 'approved' | 'rejected';

export interface B2BProfileCandidate {
    id: string;
    company_name?: string | null;
    contact_name?: string | null;
    nit?: string | null;
    email?: string | null;
    phone?: string | null;
    contact_phone?: string | null;
    additional_billing_emails?: string[] | string | null;
    is_corporate_parent?: boolean | null;
    is_active?: boolean | null;
    role?: string | null;
}

export interface B2BAccessRequestRow {
    id: string;
    requester_name: string;
    company_hint: string | null;
    email: string;
    phone: string;
    matched_profile_id: string;
    match_type: B2BAccessMatchType;
    status: B2BAccessRequestStatus;
    resolved_by: string | null;
    resolved_at: string | null;
    resolution_notes: string | null;
    created_at: string;
    company_name: string;
    nit: string | null;
    is_corporate_parent: boolean;
    profile_email: string | null;
    profile_phone: string | null;
}

export interface B2BAccessMatchResult {
    profile: B2BProfileCandidate;
    matchType: B2BAccessMatchType;
    matchScore: number;
    hintScore: number;
}

export function isValidUuid(value: unknown): value is string {
    return typeof value === 'string' && UUID_REGEX.test(value.trim());
}

export function normalizeEmail(value: unknown): string {
    return String(value ?? '').trim().toLowerCase();
}

export function extractProfileEmails(
    email?: string | null,
    additionalBillingEmails?: string[] | string | null
): string[] {
    const out = new Set<string>();
    const main = normalizeEmail(email);
    if (main && main.includes('@')) {
        out.add(main);
    }

    if (Array.isArray(additionalBillingEmails)) {
        for (const item of additionalBillingEmails) {
            const norm = normalizeEmail(item);
            if (norm && norm.includes('@')) out.add(norm);
        }
    } else if (typeof additionalBillingEmails === 'string') {
        const parts = additionalBillingEmails.split(/[,;\s]+/);
        for (const part of parts) {
            const norm = normalizeEmail(part);
            if (norm && norm.includes('@')) out.add(norm);
        }
    }

    return Array.from(out);
}

/**
 * Normaliza teléfonos colombianos:
 * - Remueve todo carácter no numérico.
 * - Remueve prefijo 57 únicamente cuando digits.length === 12 y empieza por 573 o 5760.
 * - Exige longitud resultante de 7 a 10 dígitos; de lo contrario retorna null.
 */
export function normalizeCoPhone(value: unknown): string | null {
    let digits = String(value ?? '').replace(/\D/g, '');
    if (digits.length === 12 && (digits.startsWith('573') || digits.startsWith('5760'))) {
        digits = digits.slice(2);
    }
    if (digits.length < 7 || digits.length > 10) {
        return null;
    }
    return digits;
}

function normalizeTokens(text: unknown): string[] {
    return String(text ?? '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .split(/\s+/)
        .filter((t) => t.length >= 2);
}

export function tokenOverlapScore(
    hint?: string | null,
    companyName?: string | null,
    contactName?: string | null
): number {
    const hintTokens = normalizeTokens(hint);
    if (hintTokens.length === 0) return 0;

    const targetTokens = new Set([
        ...normalizeTokens(companyName),
        ...normalizeTokens(contactName),
    ]);
    if (targetTokens.size === 0) return 0;

    let matches = 0;
    for (const token of new Set(hintTokens)) {
        if (targetTokens.has(token)) matches++;
    }
    return matches;
}

export function matchB2BAccessRequest(
    input: { email: string; phone: string; companyHint?: string | null },
    profiles: B2BProfileCandidate[]
): B2BAccessMatchResult | null {
    const targetEmail = normalizeEmail(input.email);
    const targetPhone = normalizeCoPhone(input.phone);

    if (!targetEmail && !targetPhone) return null;

    const candidates: B2BAccessMatchResult[] = [];

    for (const profile of profiles) {
        if (profile.role !== 'b2b_client' || profile.is_active === false) {
            continue;
        }

        const profileEmails = extractProfileEmails(profile.email, profile.additional_billing_emails);
        const emailMatched = Boolean(targetEmail && profileEmails.includes(targetEmail));

        const phone1 = normalizeCoPhone(profile.phone);
        const phone2 = normalizeCoPhone(profile.contact_phone);
        const phoneMatched = Boolean(targetPhone && (phone1 === targetPhone || phone2 === targetPhone));

        if (!emailMatched && !phoneMatched) {
            continue;
        }

        const matchType: B2BAccessMatchType =
            emailMatched && phoneMatched ? 'both' : emailMatched ? 'email' : 'phone';
        const matchScore = matchType === 'both' ? 3 : matchType === 'email' ? 2 : 1;
        const hintScore = tokenOverlapScore(input.companyHint, profile.company_name, profile.contact_name);

        candidates.push({
            profile,
            matchType,
            matchScore,
            hintScore,
        });
    }

    if (candidates.length === 0) return null;

    candidates.sort((a, b) => {
        if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
        if (b.hintScore !== a.hintScore) return b.hintScore - a.hintScore;
        const aParent = a.profile.is_corporate_parent ? 1 : 0;
        const bParent = b.profile.is_corporate_parent ? 1 : 0;
        if (bParent !== aParent) return bParent - aParent;
        return String(a.profile.id).localeCompare(String(b.profile.id));
    });

    return candidates[0];
}

export async function fetchAllB2BProfiles(
    supabaseAdmin: SupabaseClient
): Promise<{ profiles: B2BProfileCandidate[]; error: string | null }> {
    const profiles: B2BProfileCandidate[] = [];
    const pageSize = 1000;

    for (let page = 0; page < 20; page++) {
        const from = page * pageSize;
        const to = from + pageSize - 1;

        const { data, error } = await supabaseAdmin
            .from('profiles')
            .select(
                'id, company_name, contact_name, nit, email, phone, contact_phone, additional_billing_emails, is_corporate_parent, is_active, role'
            )
            .eq('role', 'b2b_client')
            .neq('is_active', false)
            .order('id', { ascending: true })
            .range(from, to);

        if (error) {
            return { profiles: [], error: error.message || 'Error consultando perfiles B2B' };
        }

        const batch = (data || []) as B2BProfileCandidate[];
        profiles.push(...batch);
        if (batch.length < pageSize) break;
    }

    return { profiles, error: null };
}
