import type { SupabaseClient } from '@supabase/supabase-js';
import { diffBogotaDays, getBogotaDateString } from '@/lib/dateUtils';
import {
    evaluateOrderPreCutAudit,
    type PreCutAgreementPriceEntry,
    type PreCutOrderAuditResult,
} from '@/lib/commercial/preCutPriceAudit';

interface AgreementQuoteRow {
    id: string;
    quote_number: string | null;
    client_id: string | null;
    start_date: string | null;
    valid_until: string | null;
    model_snapshot_name: string | null;
    status: string;
    created_at: string | null;
}

/**
 * Resolves batch pre-cut price audit for a list of order IDs using ~5 bulk queries (zero N+1).
 * Uses canonical F4 precedence: Branch C3 > Branch C2 > Parent C3 > Parent C2.
 */
export async function auditPreCutOrdersBatch(
    supabaseAdmin: SupabaseClient,
    rawOrderIds: string[]
): Promise<{
    results: PreCutOrderAuditResult[];
    blockingOrderIds: string[];
    warningOrderIds: string[];
    summary: {
        total: number;
        redCount: number;
        yellowCount: number;
        greenCount: number;
        validatedCount: number;
    };
}> {
    const orderIds = Array.from(new Set((rawOrderIds || []).filter(Boolean))).slice(0, 500);
    if (orderIds.length === 0) {
        return {
            results: [],
            blockingOrderIds: [],
            warningOrderIds: [],
            summary: { total: 0, redCount: 0, yellowCount: 0, greenCount: 0, validatedCount: 0 },
        };
    }

    // 1. Fetch orders with items, products, and direct client profile
    const { data: ordersData, error: ordersErr } = await supabaseAdmin
        .from('orders')
        .select(`
            id, sequence_id, created_at, delivery_date, type, origin_source, admin_notes, logistics_data, profile_id,
            profiles (
                id, role, company_name, razon_social, document_type, pricing_model_id,
                parent_id, is_corporate_parent, logistics_data
            ),
            order_items (
                id, product_id, unit_price, nickname,
                products ( id, name, accounting_id, iva_rate )
            )
        `)
        .in('id', orderIds);

    if (ordersErr) {
        throw new Error(`Error cargando pedidos para auditoría pre-corte: ${ordersErr.message}`);
    }

    const orders = (ordersData || []) as any[];
    if (orders.length === 0) {
        return {
            results: [],
            blockingOrderIds: [],
            warningOrderIds: [],
            summary: { total: 0, redCount: 0, yellowCount: 0, greenCount: 0, validatedCount: 0 },
        };
    }

    // Collect branchIds and parentIds
    const branchIds = new Set<string>();
    const parentIds = new Set<string>();

    for (const o of orders) {
        const prof = Array.isArray(o.profiles) ? o.profiles[0] : o.profiles;
        const bId = prof?.id || o.profile_id;
        if (bId) branchIds.add(bId);
        if (prof?.parent_id) parentIds.add(prof.parent_id);
    }

    const allClientIds = Array.from(new Set([...branchIds, ...parentIds]));

    // 2. Fetch parent profiles, C2 memberships, and C3 quotes in parallel
    const [parentsRes, samClientsRes, directQuotesRes] = await Promise.all([
        parentIds.size > 0
            ? supabaseAdmin
                  .from('profiles')
                  .select('id, role, company_name, razon_social, document_type, pricing_model_id, logistics_data')
                  .in('id', Array.from(parentIds))
            : Promise.resolve({ data: [], error: null }),
        allClientIds.length > 0
            ? supabaseAdmin
                  .from('special_agreement_model_clients')
                  .select('client_id, model_id')
                  .in('client_id', allClientIds)
            : Promise.resolve({ data: [], error: null }),
        allClientIds.length > 0
            ? supabaseAdmin
                  .from('quotes')
                  .select('id, quote_number, client_id, start_date, valid_until, model_snapshot_name, status, created_at')
                  .in('client_id', allClientIds)
                  .in('status', ['agreement', 'expired'])
                  .order('created_at', { ascending: false })
            : Promise.resolve({ data: [], error: null }),
    ]);

    const parentMap = new Map<string, any>();
    for (const p of (parentsRes.data || []) as any[]) {
        parentMap.set(p.id, p);
    }

    // 3. Resolve C2 special_agreement_models & master quotes
    const modelIds = Array.from(
        new Set(((samClientsRes.data || []) as any[]).map((r) => r.model_id).filter(Boolean))
    );
    const clientToModelIds = new Map<string, string[]>();
    for (const r of (samClientsRes.data || []) as any[]) {
        if (!r.client_id || !r.model_id) continue;
        const list = clientToModelIds.get(r.client_id) || [];
        list.push(r.model_id);
        clientToModelIds.set(r.client_id, list);
    }

    const samsMap = new Map<string, { id: string; name: string | null; master_quote_id: string | null }>();
    const masterQuoteIds = new Set<string>();
    if (modelIds.length > 0) {
        const { data: samsData } = await supabaseAdmin
            .from('special_agreement_models')
            .select('id, name, master_quote_id')
            .in('id', modelIds);
        for (const s of (samsData || []) as any[]) {
            samsMap.set(s.id, s);
            if (s.master_quote_id) masterQuoteIds.add(s.master_quote_id);
        }
    }

    const masterQuotesMap = new Map<string, AgreementQuoteRow>();
    if (masterQuoteIds.size > 0) {
        const { data: mqData } = await supabaseAdmin
            .from('quotes')
            .select('id, quote_number, client_id, start_date, valid_until, model_snapshot_name, status, created_at')
            .in('id', Array.from(masterQuoteIds))
            .in('status', ['agreement', 'expired']);
        for (const mq of (mqData || []) as AgreementQuoteRow[]) {
            masterQuotesMap.set(mq.id, mq);
        }
    }

    // Index direct C3 quotes per client_id (sorted by created_at desc from query)
    const directQuotesByClient = new Map<string, AgreementQuoteRow[]>();
    for (const q of (directQuotesRes.data || []) as AgreementQuoteRow[]) {
        if (!q.client_id) continue;
        const list = directQuotesByClient.get(q.client_id) || [];
        list.push(q);
        directQuotesByClient.set(q.client_id, list);
    }

    // Helper: pick candidate quote for a given order checkDate following F4 precedence
    const resolveQuoteForOrder = (
        branchId: string | null,
        parentId: string | null,
        checkDate: string
    ): { quote: AgreementQuoteRow; sourceLabel: string } | null => {
        const pickDirect = (cId: string, status: 'agreement' | 'expired') => {
            const list = (directQuotesByClient.get(cId) || []).filter((q) => q.status === status);
            if (list.length === 0) return null;
            if (status === 'expired') {
                list.sort((a, b) => String(b.valid_until || '').localeCompare(String(a.valid_until || '')));
            }
            return list[0];
        };

        const pickMaster = (cId: string, status: 'agreement' | 'expired') => {
            const mIds = clientToModelIds.get(cId) || [];
            for (const mId of mIds) {
                const sam = samsMap.get(mId);
                if (!sam?.master_quote_id) continue;
                const mq = masterQuotesMap.get(sam.master_quote_id);
                if (mq && mq.status === status) {
                    return { quote: mq, modelName: sam.name };
                }
            }
            return null;
        };

        const resolveByStatus = (status: 'agreement' | 'expired') => {
            if (branchId) {
                const bDirect = pickDirect(branchId, status);
                if (bDirect) {
                    return {
                        quote: bDirect,
                        sourceLabel: bDirect.model_snapshot_name || `Acuerdo C3 Sede #${bDirect.quote_number || ''}`,
                    };
                }
                const bMaster = pickMaster(branchId, status);
                if (bMaster) {
                    return {
                        quote: bMaster.quote,
                        sourceLabel: bMaster.modelName || bMaster.quote.model_snapshot_name || 'Lista Maestra C2 Sede',
                    };
                }
            }
            if (parentId) {
                const pDirect = pickDirect(parentId, status);
                if (pDirect) {
                    return {
                        quote: pDirect,
                        sourceLabel: pDirect.model_snapshot_name || `Acuerdo C3 Matriz #${pDirect.quote_number || ''}`,
                    };
                }
                const pMaster = pickMaster(parentId, status);
                if (pMaster) {
                    return {
                        quote: pMaster.quote,
                        sourceLabel: pMaster.modelName || pMaster.quote.model_snapshot_name || 'Lista Maestra C2 Matriz',
                    };
                }
            }
            return null;
        };

        const candidate = resolveByStatus('agreement') || resolveByStatus('expired');
        if (!candidate) return null;

        const q = candidate.quote;
        const start = q.start_date ? q.start_date.split('T')[0] : null;
        const end = q.valid_until ? q.valid_until.split('T')[0] : null;

        if (start && checkDate && start > checkDate) {
            return null; // Future agreement not yet active for this order date
        }
        if (end && checkDate && end < checkDate) {
            const daysExpired = Math.max(0, diffBogotaDays(end, checkDate));
            if (daysExpired > 30) {
                return null; // Expired > 30 days -> Remisión $0 governs
            }
        }

        return candidate;
    };

    // Match each order to its resolved quoteId before loading quote_items in 1 query
    const orderResolvedQuotes = new Map<string, { quote: AgreementQuoteRow; sourceLabel: string }>();
    const neededQuoteIds = new Set<string>();

    for (const o of orders) {
        const prof = Array.isArray(o.profiles) ? o.profiles[0] : o.profiles;
        const branchId = prof?.id || o.profile_id || null;
        const parentId = prof?.parent_id || null;
        const checkDate = getBogotaDateString(o.created_at) || getBogotaDateString(o.delivery_date) || getBogotaDateString();
        const resolved = resolveQuoteForOrder(branchId, parentId, checkDate);
        if (resolved) {
            orderResolvedQuotes.set(o.id, resolved);
            neededQuoteIds.add(resolved.quote.id);
        }
    }

    // 4. Bulk load quote_items for all matched quotes (paginated safely if >1000 rows)
    const quotePricesByQuoteId = new Map<string, Map<string, PreCutAgreementPriceEntry>>();
    if (neededQuoteIds.size > 0) {
        const quoteIdList = Array.from(neededQuoteIds);
        const pageSize = 1000;
        let from = 0;
        let keepFetching = true;

        while (keepFetching) {
            const { data: qiRows, error: qiErr } = await supabaseAdmin
                .from('quote_items')
                .select('quote_id, product_id, unit_price, updated_at')
                .in('quote_id', quoteIdList)
                .range(from, from + pageSize - 1);

            if (qiErr) {
                throw new Error(`Error cargando precios de acuerdos: ${qiErr.message}`);
            }

            const rows = (qiRows || []) as any[];
            for (const row of rows) {
                if (!row.quote_id || !row.product_id) continue;
                let priceMap = quotePricesByQuoteId.get(row.quote_id);
                if (!priceMap) {
                    priceMap = new Map<string, PreCutAgreementPriceEntry>();
                    quotePricesByQuoteId.set(row.quote_id, priceMap);
                }
                priceMap.set(row.product_id, {
                    unitPrice: Number(row.unit_price ?? 0),
                    updatedAt: row.updated_at || null,
                });
            }

            if (rows.length < pageSize) {
                keepFetching = false;
            } else {
                from += pageSize;
            }
        }
    }

    // 5. Evaluate each order
    const resultsById = new Map<string, PreCutOrderAuditResult>();
    for (const o of orders) {
        const prof = Array.isArray(o.profiles) ? o.profiles[0] : o.profiles;
        const parent = prof?.parent_id ? parentMap.get(prof.parent_id) || null : null;
        const resolved = orderResolvedQuotes.get(o.id) || null;
        const agreementPrices = resolved
            ? quotePricesByQuoteId.get(resolved.quote.id) || new Map<string, PreCutAgreementPriceEntry>()
            : new Map<string, PreCutAgreementPriceEntry>();

        const evalResult = evaluateOrderPreCutAudit({
            order: o,
            profile: prof || null,
            parentProfile: parent,
            agreementSourceLabel: resolved?.sourceLabel || null,
            agreementPrices,
            items: (o.order_items || []).map((it: any) => ({
                id: it.id,
                product_id: it.product_id,
                product_name: it.nickname || it.products?.name || null,
                unit_price: it.unit_price,
                products: Array.isArray(it.products) ? it.products[0] : it.products,
            })),
        });

        resultsById.set(o.id, evalResult);
    }

    // Preserve requested order
    const results: PreCutOrderAuditResult[] = [];
    const blockingOrderIds: string[] = [];
    const warningOrderIds: string[] = [];
    let redCount = 0;
    let yellowCount = 0;
    let greenCount = 0;
    let validatedCount = 0;

    for (const id of orderIds) {
        const r = resultsById.get(id);
        if (!r) continue;
        results.push(r);
        if (r.semaphore === 'red') {
            redCount++;
            blockingOrderIds.push(r.orderId);
        } else if (r.semaphore === 'yellow') {
            yellowCount++;
            warningOrderIds.push(r.orderId);
        } else if (r.semaphore === 'validated_commercial') {
            validatedCount++;
        } else {
            greenCount++;
        }
    }

    return {
        results,
        blockingOrderIds,
        warningOrderIds,
        summary: {
            total: results.length,
            redCount,
            yellowCount,
            greenCount,
            validatedCount,
        },
    };
}
