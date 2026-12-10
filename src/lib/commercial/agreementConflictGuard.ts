/**
 * Portero Único de Conflictos de Acuerdos Comerciales (Escenarios 480 & 521 F4).
 * Garantiza exclusividad mutua Camino 2 XOR Camino 3 por `client_id` exacto,
 * permitiendo listas independientes por sede sin expansión ciega hacia arriba o abajo.
 */

export interface AgreementConflict {
    clientId: string;
    clientName: string;
    existingQuoteId: string | null;
    existingModelId?: string | null;
    existingQuoteNumber?: number | null;
    existingName: string;
    validUntil: string | null;
    channel: 'individual' | 'master';
}

export interface BranchAgreementException {
    branchId: string;
    branchName: string;
    parentId: string;
    existingName: string;
    validUntil: string | null;
    channel: 'individual' | 'master';
}

export interface AgreementConflictCheckResult {
    conflicts: AgreementConflict[];
    branchExceptions: BranchAgreementException[];
}

export interface CheckConflictsOptions {
    excludeQuoteId?: string | null;
    excludeModelId?: string | null;
}

export interface CleanupConflictsOptions {
    keepQuoteId?: string | null;
    keepModelId?: string | null;
}

export async function checkClientAgreementConflicts(
    supabase: any,
    clientIds: string[],
    opts?: CheckConflictsOptions
): Promise<AgreementConflictCheckResult> {
    const directIds = Array.from(new Set((clientIds || []).filter(Boolean)));
    if (directIds.length === 0) {
        return { conflicts: [], branchExceptions: [] };
    }

    const directSet = new Set(directIds);
    const excludeQuoteId = opts?.excludeQuoteId || null;
    const excludeModelId = opts?.excludeModelId || null;

    const [samsRes, quotesRes, profilesRes, modelClientsRes, childProfsRes] = await Promise.all([
        supabase
            .from('special_agreement_models')
            .select('id, name, master_quote_id, valid_until'),
        supabase
            .from('quotes')
            .select('id, quote_number, client_id, client_name, model_snapshot_name, valid_until')
            .in('client_id', directIds)
            .eq('status', 'agreement'),
        supabase
            .from('profiles')
            .select('id, company_name, contact_name')
            .in('id', directIds),
        supabase
            .from('special_agreement_model_clients')
            .select('client_id, model_id')
            .in('client_id', directIds),
        supabase
            .from('profiles')
            .select('id, company_name, contact_name, parent_id')
            .in('parent_id', directIds),
    ]);

    const sams = samsRes.data || [];
    const samById = new Map<string, any>(sams.map((s: any) => [s.id, s]));
    const masterQuoteIdSet = new Set<string>(
        sams.map((s: any) => s.master_quote_id).filter((id: any): id is string => typeof id === 'string' && Boolean(id))
    );

    const profNameMap = new Map<string, string>();
    (profilesRes.data || []).forEach((p: any) => {
        profNameMap.set(p.id, p.company_name || p.contact_name || p.id);
    });

    const conflictsMap = new Map<string, AgreementConflict>();
    const addConflict = (c: AgreementConflict) => {
        if (excludeQuoteId && c.existingQuoteId && c.existingQuoteId === excludeQuoteId) return;
        if (excludeModelId && c.existingModelId && c.existingModelId === excludeModelId) return;
        const key = `${c.clientId}::${c.channel}::${c.existingModelId || c.existingQuoteId || 'none'}`;
        if (!conflictsMap.has(key)) {
            conflictsMap.set(key, c);
        }
    };

    // 1. Conflictos directos en Camino 3 (quotes individuales, excluyendo master_quote_id)
    (quotesRes.data || []).forEach((q: any) => {
        if (!q.client_id || masterQuoteIdSet.has(q.id)) return;
        addConflict({
            clientId: q.client_id,
            clientName: profNameMap.get(q.client_id) || q.client_name || q.client_id,
            existingQuoteId: q.id,
            existingQuoteNumber: q.quote_number,
            existingName: q.model_snapshot_name || `Acuerdo #${q.quote_number || ''}`,
            validUntil: q.valid_until ? String(q.valid_until).split('T')[0] : null,
            channel: 'individual',
        });
    });

    // 2. Conflictos directos en Camino 2 (special_agreement_model_clients, incluso si master_quote_id es null)
    const modelClients = modelClientsRes.data || [];
    const masterQuoteIdsToFetch = Array.from(
        new Set(
            modelClients
                .map((mc: any) => samById.get(mc.model_id)?.master_quote_id)
                .filter((id: any): id is string => typeof id === 'string' && Boolean(id))
        )
    );
    const mqById = new Map<string, any>();
    if (masterQuoteIdsToFetch.length > 0) {
        const { data: masterQuotes } = await supabase
            .from('quotes')
            .select('id, quote_number, client_name, model_snapshot_name, valid_until, status')
            .in('id', masterQuoteIdsToFetch)
            .eq('status', 'agreement');
        (masterQuotes || []).forEach((q: any) => mqById.set(q.id, q));
    }

    modelClients.forEach((mc: any) => {
        const sam = samById.get(mc.model_id);
        const mq = sam?.master_quote_id ? mqById.get(sam.master_quote_id) : null;
        const rawValidUntil = mq?.valid_until || sam?.valid_until || null;
        addConflict({
            clientId: mc.client_id,
            clientName: profNameMap.get(mc.client_id) || mc.client_id,
            existingQuoteId: sam?.master_quote_id || null,
            existingModelId: mc.model_id,
            existingQuoteNumber: mq?.quote_number ?? null,
            existingName: sam?.name || mq?.model_snapshot_name || `Lista Maestra (${mc.model_id})`,
            validUntil: rawValidUntil ? String(rawValidUntil).split('T')[0] : null,
            channel: 'master',
        });
    });

    // 3. Excepciones informativas de sedes hijas (no incluidas explícitamente en clientIds)
    const branchExceptions: BranchAgreementException[] = [];
    const nonSelectedChildren = (childProfsRes.data || []).filter((c: any) => c.id && !directSet.has(c.id));
    if (nonSelectedChildren.length > 0) {
        const childIds = nonSelectedChildren.map((c: any) => c.id);
        const childMap = new Map<string, any>(nonSelectedChildren.map((c: any) => [c.id, c]));
        const [childQuotesRes, childSamcRes] = await Promise.all([
            supabase
                .from('quotes')
                .select('id, quote_number, client_id, model_snapshot_name, valid_until')
                .in('client_id', childIds)
                .eq('status', 'agreement'),
            supabase
                .from('special_agreement_model_clients')
                .select('client_id, model_id')
                .in('client_id', childIds),
        ]);

        const seenBranch = new Set<string>();
        (childQuotesRes.data || []).forEach((q: any) => {
            if (!q.client_id || masterQuoteIdSet.has(q.id) || seenBranch.has(q.client_id)) return;
            const ch = childMap.get(q.client_id);
            if (!ch) return;
            seenBranch.add(q.client_id);
            branchExceptions.push({
                branchId: ch.id,
                branchName: ch.company_name || ch.contact_name || ch.id,
                parentId: ch.parent_id,
                existingName: q.model_snapshot_name || `Acuerdo #${q.quote_number || ''}`,
                validUntil: q.valid_until ? String(q.valid_until).split('T')[0] : null,
                channel: 'individual',
            });
        });

        (childSamcRes.data || []).forEach((mc: any) => {
            if (!mc.client_id || seenBranch.has(mc.client_id)) return;
            const ch = childMap.get(mc.client_id);
            if (!ch) return;
            const sam = samById.get(mc.model_id);
            seenBranch.add(mc.client_id);
            branchExceptions.push({
                branchId: ch.id,
                branchName: ch.company_name || ch.contact_name || ch.id,
                parentId: ch.parent_id,
                existingName: sam?.name || `Lista Maestra (${mc.model_id})`,
                validUntil: sam?.valid_until ? String(sam.valid_until).split('T')[0] : null,
                channel: 'master',
            });
        });
    }

    return {
        conflicts: Array.from(conflictsMap.values()),
        branchExceptions,
    };
}

export function formatAgreementConflictPrompt(
    conflicts: AgreementConflict[],
    newAgreementLabel: string
): string {
    const preview = conflicts.slice(0, 8).map((c) => {
        const tipo = c.channel === 'master' ? 'Lista Maestra' : 'Acuerdo Individual';
        const vig = c.validUntil ? ` (vigente hasta ${c.validUntil})` : '';
        return `• ${c.clientName}: ${tipo} "${c.existingName}"${vig}`;
    });
    const extra = conflicts.length > 8 ? `\n...y ${conflicts.length - 8} cliente(s) más.` : '';
    return (
        `CONFLICTO DE ACUERDOS DETECTADO\n\n` +
        `Los siguientes clientes ya tienen un acuerdo activo que choca con "${newAgreementLabel}":\n\n` +
        `${preview.join('\n')}${extra}\n\n` +
        `¿Deseas REEMPLAZAR el acuerdo anterior (desactivando/desvinculando el previo automáticamente) o CANCELAR?`
    );
}

export async function cleanupConflictingAgreementsForClients(
    supabase: any,
    clientIds: string[],
    opts?: CleanupConflictsOptions
): Promise<void> {
    const directIds = Array.from(new Set((clientIds || []).filter(Boolean)));
    if (directIds.length === 0) return;

    const keepQuoteId = opts?.keepQuoteId || null;
    const keepModelId = opts?.keepModelId || null;

    const { data: sams, error: samsErr } = await supabase
        .from('special_agreement_models')
        .select('id, master_quote_id');
    if (samsErr) throw samsErr;
    const masterQuoteIdSet = new Set<string>(
        (sams || []).map((s: any) => s.master_quote_id).filter((id: any): id is string => typeof id === 'string' && Boolean(id))
    );

    // 1. Degradar acuerdos individuales previos a 'superseded' (excluyendo keepQuoteId y cualquier master_quote_id)
    const { data: activeQuotes, error: fetchQErr } = await supabase
        .from('quotes')
        .select('id')
        .in('client_id', directIds)
        .eq('status', 'agreement');
    if (fetchQErr) throw fetchQErr;

    const idsToSupersede = (activeQuotes || [])
        .map((q: any) => q.id)
        .filter((id: string) => id !== keepQuoteId && !masterQuoteIdSet.has(id));

    if (idsToSupersede.length > 0) {
        const { error: supErr } = await supabase
            .from('quotes')
            .update({ status: 'superseded', updated_at: new Date().toISOString() })
            .in('id', idsToSupersede);
        if (supErr) throw supErr;
    }

    // 2. Eliminar membresías previas en Camino 2 (special_agreement_model_clients) para directIds
    let samcDel = supabase
        .from('special_agreement_model_clients')
        .delete()
        .in('client_id', directIds);
    if (keepModelId) {
        samcDel = samcDel.neq('model_id', keepModelId);
    }
    const { error: samcErr } = await samcDel;
    if (samcErr) throw samcErr;

    // 3. Limpiar llaves deprecadas en profiles.logistics_data para directIds
    const { data: profs, error: profFetchErr } = await supabase
        .from('profiles')
        .select('id, logistics_data')
        .in('id', directIds);
    if (profFetchErr) throw profFetchErr;
    for (const p of profs || []) {
        const logData = { ...(p.logistics_data || {}) };
        if ('active_master_agreement_id' in logData || 'special_agreement_model_id' in logData) {
            delete logData.active_master_agreement_id;
            delete logData.special_agreement_model_id;
            const { error: profUpdErr } = await supabase.from('profiles').update({ logistics_data: logData }).eq('id', p.id);
            if (profUpdErr) throw profUpdErr;
        }
    }

    // 4. Remover directIds de llaves legacy agreement_clients:* en app_settings
    const { data: settingsRows, error: setFetchErr } = await supabase
        .from('app_settings')
        .select('key, value')
        .ilike('key', 'agreement_clients:%');
    if (setFetchErr) throw setFetchErr;

    const keepSettingKey = keepQuoteId ? `agreement_clients:${keepQuoteId}` : null;
    for (const row of settingsRows || []) {
        if (keepSettingKey && row.key === keepSettingKey) continue;
        try {
            const arr: string[] = JSON.parse(row.value || '[]');
            const filtered = arr.filter((id) => !directIds.includes(id));
            if (filtered.length !== arr.length) {
                const { error: setUpdErr } = await supabase
                    .from('app_settings')
                    .update({ value: JSON.stringify(filtered), updated_at: new Date().toISOString() })
                    .eq('key', row.key);
                if (setUpdErr) throw setUpdErr;
            }
        } catch (err: any) {
            if (err?.message && !String(err.message).includes('JSON')) throw err;
        }
    }
}
