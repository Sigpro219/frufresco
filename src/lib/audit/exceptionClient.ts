import { supabase } from '@/lib/supabase';

export async function consumeSystemExceptionClient(params: {
    exceptionId: string;
    ruleCode: string;
    targetEntityId?: string | null;
}): Promise<{ ok: boolean; error?: string }> {
    const { data: sessionData } = await supabase.auth.getSession();
    const token = sessionData?.session?.access_token;
    if (!token) {
        return { ok: false, error: 'Sesión no disponible.' };
    }

    const res = await fetch('/api/admin/governance/exceptions/consume', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
            exception_id: params.exceptionId,
            rule_code: params.ruleCode,
            target_entity_id: params.targetEntityId || null,
        }),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.consumed) {
        return { ok: false, error: json?.error || 'No se pudo validar el permiso especial.' };
    }
    return { ok: true };
}
