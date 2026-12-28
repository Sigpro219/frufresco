import { NextResponse } from 'next/server';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import {
    authenticateRequestUser,
    getB2BSupabaseAdmin,
    isStaffB2BAuthorized,
} from '@/lib/b2b/b2bAuthServer';
import {
    B2BAccessRequestRow,
    UNIFORM_ACCESS_REQUEST_MESSAGE,
    fetchAllB2BProfiles,
    isValidUuid,
    matchB2BAccessRequest,
    normalizeCoPhone,
    normalizeEmail,
} from '@/lib/b2b/b2bAccessRequests';

export const dynamic = 'force-dynamic';

const RATE_LIMIT_WINDOW_MS = 15 * 60 * 1000;
const RATE_LIMIT_MAX_REQUESTS = 5;
const rateLimitStore = new Map<string, number[]>();

function getClientIp(request: Request): string {
    const xff = request.headers.get('x-forwarded-for');
    if (xff) {
        const first = xff.split(',')[0]?.trim();
        if (first) return first;
    }
    const realIp = request.headers.get('x-real-ip')?.trim();
    return realIp || 'unknown';
}

function isRateLimited(ip: string): boolean {
    const now = Date.now();
    const prev = (rateLimitStore.get(ip) || []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
    if (prev.length >= RATE_LIMIT_MAX_REQUESTS) {
        rateLimitStore.set(ip, prev);
        return true;
    }
    prev.push(now);
    rateLimitStore.set(ip, prev);
    if (rateLimitStore.size > 1000) {
        for (const [k, list] of rateLimitStore.entries()) {
            const active = list.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS);
            if (active.length === 0) rateLimitStore.delete(k);
            else rateLimitStore.set(k, active);
        }
    }
    return false;
}

export async function POST(request: Request) {
    try {
        const ip = getClientIp(request);
        if (isRateLimited(ip)) {
            return NextResponse.json(
                { error: 'Has enviado demasiadas solicitudes en poco tiempo. Intenta nuevamente en 15 minutos.' },
                { status: 429 }
            );
        }

        const body = await request.json().catch(() => ({}));
        const honeypot = String(body.website || '').trim();
        if (honeypot.length > 0) {
            return NextResponse.json({
                success: true,
                message: UNIFORM_ACCESS_REQUEST_MESSAGE,
            });
        }

        const requesterName = String(body.name || '').trim();
        const companyHint = body.companyHint ? String(body.companyHint).trim().slice(0, 180) : null;
        const email = normalizeEmail(body.email);
        const normalizedPhone = normalizeCoPhone(body.phone);

        if (requesterName.length < 2) {
            return NextResponse.json({ error: 'Ingresa tu nombre completo (mínimo 2 caracteres).' }, { status: 400 });
        }
        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
            return NextResponse.json({ error: 'Ingresa un correo electrónico válido.' }, { status: 400 });
        }
        if (!normalizedPhone) {
            return NextResponse.json(
                { error: 'Ingresa un número de teléfono válido en Colombia (7 a 10 dígitos).' },
                { status: 400 }
            );
        }

        const supabaseAdmin = getB2BSupabaseAdmin();
        const { profiles, error: profilesErr } = await fetchAllB2BProfiles(supabaseAdmin);
        if (profilesErr) {
            console.error('Error cargando perfiles B2B en access-requests POST:', profilesErr);
            return NextResponse.json({
                success: true,
                message: UNIFORM_ACCESS_REQUEST_MESSAGE,
            });
        }

        const match = matchB2BAccessRequest(
            { email, phone: normalizedPhone, companyHint },
            profiles
        );

        if (match) {
            const cutoff24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
            const { data: existingPending } = await supabaseAdmin
                .from('b2b_access_requests')
                .select('id, email, phone')
                .eq('matched_profile_id', match.profile.id)
                .eq('status', 'pending')
                .gte('created_at', cutoff24h);

            const isDuplicate = (existingPending || []).some(
                (row: any) =>
                    normalizeEmail(row.email) === email ||
                    normalizeCoPhone(row.phone) === normalizedPhone
            );

            if (!isDuplicate) {
                const { error: insertErr } = await supabaseAdmin
                    .from('b2b_access_requests')
                    .insert({
                        requester_name: requesterName.slice(0, 150),
                        company_hint: companyHint,
                        email,
                        phone: normalizedPhone,
                        matched_profile_id: match.profile.id,
                        match_type: match.matchType,
                        status: 'pending',
                    });

                if (insertErr) {
                    console.error('Error insertando solicitud b2b_access_requests:', insertErr.message);
                }
            }
        }

        return NextResponse.json({
            success: true,
            message: UNIFORM_ACCESS_REQUEST_MESSAGE,
        });
    } catch (err: any) {
        console.error('Error inesperado en POST /api/b2b/access-requests:', err);
        await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'b2b/access-requests',
            route: '/api/b2b/access-requests',
            error: err,
        });
        return NextResponse.json({
            success: true,
            message: UNIFORM_ACCESS_REQUEST_MESSAGE,
        });
    }
}

export async function GET(request: Request) {
    try {
        const supabaseAdmin = getB2BSupabaseAdmin();
        const user = await authenticateRequestUser(request, supabaseAdmin);
        if (!user) {
            return NextResponse.json({ error: 'Sesión no autenticada' }, { status: 401 });
        }

        const { data: callerProfile } = await supabaseAdmin
            .from('profiles')
            .select('id, role, custom_permissions, profile_type')
            .eq('id', user.id)
            .maybeSingle();

        if (!isStaffB2BAuthorized(callerProfile)) {
            return NextResponse.json({ error: 'No autorizado para consultar solicitudes de acceso B2B' }, { status: 403 });
        }

        const { data: reqRows, error: reqErr } = await supabaseAdmin
            .from('b2b_access_requests')
            .select('id, requester_name, company_hint, email, phone, matched_profile_id, match_type, status, resolved_by, resolved_at, resolution_notes, created_at')
            .order('created_at', { ascending: false })
            .limit(200);

        if (reqErr) {
            return NextResponse.json({ error: reqErr.message || 'Error consultando solicitudes' }, { status: 500 });
        }

        const rows = reqRows || [];
        const profileIds = Array.from(new Set(rows.map((r: any) => r.matched_profile_id).filter(Boolean)));
        const profileMap = new Map<string, any>();

        if (profileIds.length > 0) {
            const { data: profData } = await supabaseAdmin
                .from('profiles')
                .select('id, company_name, contact_name, nit, is_corporate_parent, email, phone, contact_phone')
                .in('id', profileIds);
            (profData || []).forEach((p: any) => profileMap.set(p.id, p));
        }

        const requests: B2BAccessRequestRow[] = rows.map((r: any) => {
            const prof = profileMap.get(r.matched_profile_id);
            return {
                id: r.id,
                requester_name: r.requester_name,
                company_hint: r.company_hint || null,
                email: r.email,
                phone: r.phone,
                matched_profile_id: r.matched_profile_id,
                match_type: r.match_type,
                status: r.status,
                resolved_by: r.resolved_by || null,
                resolved_at: r.resolved_at || null,
                resolution_notes: r.resolution_notes || null,
                created_at: r.created_at,
                company_name: prof?.company_name || prof?.contact_name || 'Cliente B2B',
                nit: prof?.nit || null,
                is_corporate_parent: Boolean(prof?.is_corporate_parent),
                profile_email: prof?.email || null,
                profile_phone: prof?.phone || prof?.contact_phone || null,
            };
        });

        requests.sort((a, b) => {
            if (a.status === 'pending' && b.status !== 'pending') return -1;
            if (a.status !== 'pending' && b.status === 'pending') return 1;
            return String(b.created_at).localeCompare(String(a.created_at));
        });

        return NextResponse.json({ requests });
    } catch (err: any) {
        console.error('Error en GET /api/b2b/access-requests:', err);
        const traceCode = await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'b2b/access-requests',
            route: '/api/b2b/access-requests',
            error: err,
        });
        return NextResponse.json({ error: err.message || 'Error interno', traceCode }, { status: 500 });
    }
}

export async function PATCH(request: Request) {
    try {
        const supabaseAdmin = getB2BSupabaseAdmin();
        const user = await authenticateRequestUser(request, supabaseAdmin);
        if (!user) {
            return NextResponse.json({ error: 'Sesión no autenticada' }, { status: 401 });
        }

        const { data: callerProfile } = await supabaseAdmin
            .from('profiles')
            .select('id, role, custom_permissions, profile_type')
            .eq('id', user.id)
            .maybeSingle();

        if (!isStaffB2BAuthorized(callerProfile)) {
            return NextResponse.json({ error: 'No autorizado para resolver solicitudes B2B' }, { status: 403 });
        }

        const body = await request.json().catch(() => ({}));
        const requestId = String(body.requestId || '').trim();
        const action = String(body.action || '').trim();
        const resolutionNotes = body.resolutionNotes ? String(body.resolutionNotes).trim().slice(0, 500) : null;

        if (!isValidUuid(requestId) || !['approve', 'reject'].includes(action)) {
            return NextResponse.json({ error: 'Parámetros inválidos (requestId, action)' }, { status: 400 });
        }

        const nextStatus = action === 'approve' ? 'approved' : 'rejected';
        const { data: updated, error: updateErr } = await supabaseAdmin
            .from('b2b_access_requests')
            .update({
                status: nextStatus,
                resolved_by: user.id,
                resolved_at: new Date().toISOString(),
                resolution_notes: resolutionNotes,
            })
            .eq('id', requestId)
            .eq('status', 'pending')
            .select('id, status');

        if (updateErr) {
            return NextResponse.json({ error: updateErr.message || 'Error actualizando solicitud' }, { status: 500 });
        }

        if (!updated || updated.length === 0) {
            return NextResponse.json({ error: 'La solicitud no existe o ya fue resuelta previamente.' }, { status: 409 });
        }

        return NextResponse.json({ success: true, id: updated[0].id, status: updated[0].status });
    } catch (err: any) {
        console.error('Error en PATCH /api/b2b/access-requests:', err);
        const traceCode = await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'b2b/access-requests',
            route: '/api/b2b/access-requests',
            error: err,
        });
        return NextResponse.json({ error: err.message || 'Error interno', traceCode }, { status: 500 });
    }
}
