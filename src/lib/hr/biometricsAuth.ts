import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyHrPermission } from '@/lib/auth/verifyStaffBearer';

export async function verifyBiometricsKioskOrHr(
    req: Request,
    supabaseAdmin: SupabaseClient,
    mode: 'kiosk_or_operate' | 'read' | 'operate'
): Promise<
    | { ok: true; source: 'kiosk'; actorUserId: null; actorCollaboratorId: null }
    | { ok: true; source: 'hr'; actorUserId: string; actorCollaboratorId: string | null; actorEmail: string | null; hrRole: string }
    | { ok: false; status: number; error: string }
> {
    const kioskToken = req.headers.get('x-biometrics-kiosk-token')?.trim() || '';
    if (mode === 'kiosk_or_operate' && kioskToken) {
        const { data } = await supabaseAdmin
            .from('app_settings')
            .select('value')
            .eq('key', 'hr_biometrics_kiosk_token_hash')
            .maybeSingle();

        const expectedHash = String(data?.value || '').trim().toLowerCase();
        if (expectedHash.length === 64) {
            const actualHash = crypto.createHash('sha256').update(kioskToken).digest('hex').toLowerCase();
            const aBuf = Buffer.from(actualHash, 'utf8');
            const bBuf = Buffer.from(expectedHash, 'utf8');
            if (aBuf.length === bBuf.length && crypto.timingSafeEqual(aBuf, bBuf)) {
                return { ok: true, source: 'kiosk', actorUserId: null, actorCollaboratorId: null };
            }
        }
        return { ok: false, status: 401, error: 'Token de kiosco biométrico inválido o revocado.' };
    }

    const hrMode = mode === 'read' ? 'read' : 'operate';
    const auth = await verifyHrPermission(req, supabaseAdmin, hrMode);
    if (!auth.ok) {
        return { ok: false, status: auth.status || 401, error: auth.error || 'No autorizado' };
    }
    return {
        ok: true,
        source: 'hr',
        actorUserId: auth.userId!,
        actorCollaboratorId: auth.actorCollaboratorId ?? null,
        actorEmail: auth.actorEmail ?? null,
        hrRole: auth.hrRole!,
    };
}
