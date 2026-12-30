import type { SupabaseClient } from '@supabase/supabase-js';
import { checkUserPermission, type RoleConfigLike } from '@/lib/auth/permissionUtils';
import { diffBogotaDays, getBogotaDateString } from '@/lib/dateUtils';

const BILLING_LEGACY_MAP: Record<string, string[]> = {
    'admin.commercial.billing.invoicing': ['billing_invoicing_access', 'billing'],
    'admin.commercial.billing.portfolio': ['billing_portfolio_access', 'billing'],
    'admin.commercial.billing.config': ['billing_config_access', 'billing'],
    'admin.commercial.agreements': ['agreements'],
    'admin.commercial.cost-matrix': ['cost_matrix'],
};

export interface AllocationInput {
    invoice_id: string;
    amount_applied: number;
    retefuente_amount?: number;
    reteica_amount?: number;
    reteiva_amount?: number;
    cent_adjustment?: number;
}

export function consolidatePaymentAllocations(
    allocations: AllocationInput[]
): AllocationInput[] {
    const byInvoice = new Map<string, AllocationInput>();
    for (const a of allocations) {
        const existing = byInvoice.get(a.invoice_id);
        if (!existing) {
            byInvoice.set(a.invoice_id, {
                invoice_id: a.invoice_id,
                amount_applied: Math.round(Number(a.amount_applied || 0) * 100) / 100,
                retefuente_amount: Math.round(Number(a.retefuente_amount || 0) * 100) / 100,
                reteica_amount: Math.round(Number(a.reteica_amount || 0) * 100) / 100,
                reteiva_amount: Math.round(Number(a.reteiva_amount || 0) * 100) / 100,
                cent_adjustment: Math.round(Number(a.cent_adjustment || 0) * 100) / 100,
            });
        } else {
            existing.amount_applied = Math.round((existing.amount_applied + Number(a.amount_applied || 0)) * 100) / 100;
            existing.retefuente_amount = Math.round(((existing.retefuente_amount || 0) + Number(a.retefuente_amount || 0)) * 100) / 100;
            existing.reteica_amount = Math.round(((existing.reteica_amount || 0) + Number(a.reteica_amount || 0)) * 100) / 100;
            existing.reteiva_amount = Math.round(((existing.reteiva_amount || 0) + Number(a.reteiva_amount || 0)) * 100) / 100;
            existing.cent_adjustment = Math.round(((existing.cent_adjustment || 0) + Number(a.cent_adjustment || 0)) * 100) / 100;
        }
    }
    return Array.from(byInvoice.values()).sort((a, b) => a.invoice_id.localeCompare(b.invoice_id));
}

export function validatePaymentConservation(
    amountReceived: number,
    allocations: AllocationInput[]
): { ok: true; totalApplied: number; totalWithholdings: number } | { ok: false; error: string } {
    if (!Number.isFinite(amountReceived) || amountReceived < 0) {
        return { ok: false, error: 'amount_received debe ser un número mayor o igual a 0.' };
    }
    if (!Array.isArray(allocations) || allocations.length === 0) {
        return { ok: false, error: 'Debe incluir al menos una factura en allocations.' };
    }

    let totalApplied = 0;
    let totalWithholdings = 0;

    for (const a of allocations) {
        const applied = Number(a.amount_applied || 0);
        const rf = Number(a.retefuente_amount || 0);
        const ri = Number(a.reteica_amount || 0);
        const rv = Number(a.reteiva_amount || 0);
        const adj = Number(a.cent_adjustment || 0);

        if (!Number.isFinite(applied) || applied < 0 || !Number.isFinite(rf) || rf < 0 || !Number.isFinite(ri) || ri < 0 || !Number.isFinite(rv) || rv < 0 || !Number.isFinite(adj)) {
            return { ok: false, error: 'Montos de aplicación o retención inválidos.' };
        }
        if (Math.abs(adj) > 100) {
            return { ok: false, error: 'El ajuste al peso (cent_adjustment) no puede superar $100 COP en valor absoluto.' };
        }
        totalApplied += applied;
        totalWithholdings += rf + ri + rv + adj;
    }

    const roundApplied = Math.round(totalApplied * 100) / 100;
    const roundReceived = Math.round(amountReceived * 100) / 100;
    if (roundApplied > roundReceived) {
        return {
            ok: false,
            error: `La suma aplicada (${roundApplied.toFixed(2)}) excede el monto recibido (${roundReceived.toFixed(2)}).`,
        };
    }

    if (amountReceived + totalWithholdings <= 0) {
        return {
            ok: false,
            error: 'El pago debe tener monto recibido o retenciones/ajuste mayor a 0.',
        };
    }

    return {
        ok: true,
        totalApplied: Math.round(totalApplied * 100) / 100,
        totalWithholdings: Math.round(totalWithholdings * 100) / 100,
    };
}

export function mapRouteStopMethodToPaymentMethod(
    collectedMethod?: string | null
): 'transferencia' | 'efectivo_ruta' {
    const normalized = String(collectedMethod || '').trim().toLowerCase();
    if (normalized === 'transferencia') return 'transferencia';
    return 'efectivo_ruta';
}

export function deriveInvoicePaymentStatus(
    totalFinal: number,
    creditNotesTotal: number,
    paymentsAppliedTotal: number,
    withholdingsTotal: number
): { netBalance: number; status: 'pending' | 'partial' | 'paid' } {
    const net = Math.max(
        0,
        Math.round((Number(totalFinal || 0) - Number(creditNotesTotal || 0) - Number(paymentsAppliedTotal || 0) - Number(withholdingsTotal || 0)) * 100) / 100
    );
    if (net <= 0.01) {
        return { netBalance: 0, status: 'paid' };
    }
    if (Number(paymentsAppliedTotal || 0) + Number(withholdingsTotal || 0) > 0.01) {
        return { netBalance: net, status: 'partial' };
    }
    return { netBalance: net, status: 'pending' };
}

export function isBillingPermissionRuleActive(
    rule: string,
    isDeny: boolean,
    nowMs: number = Date.now()
): boolean {
    const expMatch = rule.match(/(?:#until:|#exp:|@until:|#expires:)([^\s]*)/i);
    if (expMatch) {
        const rawVal = expMatch[1] || '';
        const calMatch = rawVal.match(/^(\d{4})-(\d{2})-(\d{2})(?:$|T|\s)/);
        if (calMatch) {
            const y = Number(calMatch[1]);
            const m = Number(calMatch[2]);
            const d = Number(calMatch[3]);
            const check = new Date(Date.UTC(y, m - 1, d));
            if (
                check.getUTCFullYear() !== y ||
                check.getUTCMonth() !== m - 1 ||
                check.getUTCDate() !== d
            ) {
                return isDeny; // fecha calendario imposible (ej. 2026-02-31) -> fail-closed
            }
        }
        const ts = rawVal ? Date.parse(rawVal) : Number.NaN;
        if (Number.isNaN(ts)) {
            return isDeny; // fail-closed: DENY malformado/vacío sigue denegando; ALLOW se descarta
        }
        if (nowMs > ts) return false;
    }
    return true;
}

export async function hasBillingApiPermission(
    supabaseAdmin: SupabaseClient,
    userId: string | undefined,
    role: string | null | undefined,
    requiredKeys: string[]
): Promise<boolean> {
    const normRole = String(role || '').trim().toLowerCase();
    if (normRole === 'admin' || normRole === 'sys_admin') return true;
    if (!userId) return false;

    const [{ data: profile }, { data: rolesSetting }] = await Promise.all([
        supabaseAdmin
            .from('profiles')
            .select('role, is_active, custom_permissions')
            .eq('id', userId)
            .maybeSingle(),
        supabaseAdmin
            .from('app_settings')
            .select('value')
            .eq('key', 'system_roles')
            .maybeSingle(),
    ]);

    if (!profile || profile.is_active === false) return false;
    const effRole = String(profile.role || role || '').trim();
    const effRoleLower = effRole.toLowerCase();
    if (effRoleLower === 'admin' || effRoleLower === 'sys_admin') return true;

    let systemRoles: RoleConfigLike[] = [];
    if (rolesSetting?.value) {
        try {
            const parsed = JSON.parse(String(rolesSetting.value));
            if (Array.isArray(parsed)) systemRoles = parsed;
        } catch {
            systemRoles = [];
        }
    }
    const customPerms = Array.isArray(profile.custom_permissions) ? profile.custom_permissions : [];
    const profileLike = { role: effRole, custom_permissions: customPerms };

    const stripMeta = (rule: string, isDeny: boolean): string =>
        (isDeny ? rule.slice(1) : rule).replace(/(?:#until:|#exp:|@until:|#expires:).*$/i, '').trim();

    for (const key of requiredKeys) {
        const legacyAliases = BILLING_LEGACY_MAP[key] || [];
        const hasActiveDeny = customPerms.some((raw) => {
            const r = String(raw || '').trim();
            if (!r.startsWith('-') || !isBillingPermissionRuleActive(r, true)) return false;
            const clean = stripMeta(r, true);
            return (
                clean === key ||
                legacyAliases.includes(clean) ||
                clean === 'admin.commercial.billing' ||
                clean === 'admin.commercial' ||
                clean === 'admin' ||
                clean === '*'
            );
        });
        if (hasActiveDeny) continue;

        if (checkUserPermission(profileLike, key, systemRoles)) return true;

        const hasActiveLegacyAllow = customPerms.some((raw) => {
            const r = String(raw || '').trim();
            if (!r || r.startsWith('-') || !isBillingPermissionRuleActive(r, false)) return false;
            return legacyAliases.includes(stripMeta(r, false));
        });
        if (hasActiveLegacyAllow) return true;
    }

    return false;
}

export interface RecalcInvoiceRow {
    id: string;
    order_id: string | null;
    total_final: number | null;
    payment_status: string | null;
    paid_at: string | null;
    payment_method: string | null;
    is_credit_note: boolean | null;
}

export interface RecalcCreditNoteRow {
    parent_invoice_id: string | null;
    total_final: number | null;
}

export interface RecalcAllocRow {
    invoice_id: string;
    amount_applied: number | null;
    retefuente_amount: number | null;
    reteica_amount: number | null;
    reteiva_amount: number | null;
    cent_adjustment: number | null;
}

export interface RecalcDeps {
    fetchInvoices: (ids: string[]) => Promise<{ data: RecalcInvoiceRow[] | null; error: { message: string } | null }>;
    fetchCreditNotes: (parentIds: string[]) => Promise<{ data: RecalcCreditNoteRow[] | null; error: { message: string } | null }>;
    fetchPostedAllocations: (parentIds: string[]) => Promise<{ data: RecalcAllocRow[] | null; error: { message: string } | null }>;
    updateInvoice: (id: string, payload: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
    fetchOrderInvoices: (orderId: string) => Promise<{ data: Array<{ id: string; payment_status: string | null }> | null; error: { message: string } | null }>;
    updateOrder: (orderId: string, paymentStatus: 'Pagado' | 'Pendiente') => Promise<{ error: { message: string } | null }>;
}

export async function recalculateInvoicesAndOrdersStatusWithDeps(
    deps: RecalcDeps,
    invoiceIds: string[],
    paymentDateIso?: string,
    paymentMethod?: string
): Promise<void> {
    const uniqueIds = Array.from(new Set(invoiceIds.filter(Boolean)));
    if (uniqueIds.length === 0) return;

    const { data: invoices, error: invErr } = await deps.fetchInvoices(uniqueIds);
    if (invErr) throw new Error(invErr.message);

    const parentInvoices = (invoices || []).filter((i) => !i.is_credit_note);
    if (parentInvoices.length === 0) return;

    const parentIds = parentInvoices.map((i) => i.id);
    const [{ data: creditNotes, error: ncErr }, { data: allocRows, error: allocErr }] = await Promise.all([
        deps.fetchCreditNotes(parentIds),
        deps.fetchPostedAllocations(parentIds),
    ]);
    if (ncErr) throw new Error(ncErr.message);
    if (allocErr) throw new Error(allocErr.message);

    const ncByInv = new Map<string, number>();
    for (const nc of creditNotes || []) {
        if (!nc.parent_invoice_id) continue;
        ncByInv.set(nc.parent_invoice_id, (ncByInv.get(nc.parent_invoice_id) || 0) + Number(nc.total_final || 0));
    }

    const paidByInv = new Map<string, number>();
    const whByInv = new Map<string, number>();
    for (const a of allocRows || []) {
        paidByInv.set(a.invoice_id, (paidByInv.get(a.invoice_id) || 0) + Number(a.amount_applied || 0));
        const wh =
            Number(a.retefuente_amount || 0) +
            Number(a.reteica_amount || 0) +
            Number(a.reteiva_amount || 0) +
            Number(a.cent_adjustment || 0);
        whByInv.set(a.invoice_id, (whByInv.get(a.invoice_id) || 0) + wh);
    }

    const orderIdsToCheck = new Set<string>();

    for (const inv of parentInvoices) {
        const { status } = deriveInvoicePaymentStatus(
            Number(inv.total_final || 0),
            ncByInv.get(inv.id) || 0,
            paidByInv.get(inv.id) || 0,
            whByInv.get(inv.id) || 0
        );

        const updatePayload: Record<string, unknown> = { payment_status: status };
        if (status === 'paid') {
            updatePayload.paid_at = inv.paid_at || paymentDateIso || new Date().toISOString();
            if (paymentMethod) updatePayload.payment_method = inv.payment_method || paymentMethod;
        } else {
            updatePayload.paid_at = null;
            updatePayload.payment_method = null;
        }

        const { error: updInvErr } = await deps.updateInvoice(inv.id, updatePayload);
        if (updInvErr) throw new Error(updInvErr.message);

        if (inv.order_id) orderIdsToCheck.add(inv.order_id);
    }

    for (const orderId of orderIdsToCheck) {
        const { data: orderInvoices, error: ordInvErr } = await deps.fetchOrderInvoices(orderId);
        if (ordInvErr) throw new Error(ordInvErr.message);

        const list = orderInvoices || [];
        if (list.length === 0) continue;

        const allPaid = list.every((r) => r.payment_status === 'paid');
        const { error: ordErr } = await deps.updateOrder(orderId, allPaid ? 'Pagado' : 'Pendiente');
        if (ordErr) throw new Error(ordErr.message);
    }
}

export async function recalculateInvoicesAndOrdersStatus(
    supabaseAdmin: SupabaseClient,
    invoiceIds: string[],
    paymentDateIso?: string,
    paymentMethod?: string
): Promise<void> {
    return recalculateInvoicesAndOrdersStatusWithDeps(
        {
            fetchInvoices: async (ids) =>
                supabaseAdmin
                    .from('billing_invoices')
                    .select('id, order_id, total_final, payment_status, paid_at, payment_method, is_credit_note')
                    .in('id', ids),
            fetchCreditNotes: async (parentIds) =>
                supabaseAdmin
                    .from('billing_invoices')
                    .select('parent_invoice_id, total_final')
                    .eq('is_credit_note', true)
                    .in('parent_invoice_id', parentIds),
            fetchPostedAllocations: async (parentIds) =>
                supabaseAdmin
                    .from('billing_payment_allocations')
                    .select('invoice_id, amount_applied, retefuente_amount, reteica_amount, reteiva_amount, cent_adjustment, billing_payments!inner(status)')
                    .in('invoice_id', parentIds)
                    .eq('billing_payments.status', 'posted'),
            updateInvoice: async (id, payload) =>
                supabaseAdmin.from('billing_invoices').update(payload).eq('id', id),
            fetchOrderInvoices: async (orderId) =>
                supabaseAdmin
                    .from('billing_invoices')
                    .select('id, payment_status, is_credit_note')
                    .eq('order_id', orderId)
                    .or('is_credit_note.is.null,is_credit_note.eq.false'),
            updateOrder: async (orderId, paymentStatus) =>
                supabaseAdmin.from('orders').update({ payment_status: paymentStatus }).eq('id', orderId),
        },
        invoiceIds,
        paymentDateIso,
        paymentMethod
    );
}

export async function recordAutomaticOrderPayment(
    supabaseAdmin: SupabaseClient,
    params: {
        orderId: string;
        profileId?: string | null;
        amountReceived: number;
        paymentMethod: 'wompi' | 'efectivo_ruta' | 'transferencia';
        origin: 'wompi' | 'route_stop';
        paymentDate: string;
        externalTxId?: string | null;
        sourceRouteStopId?: string | null;
        notes?: string | null;
        createdBy?: string | null;
    }
): Promise<{ created: boolean; paymentId?: string }> {
    if (!params.orderId || !Number.isFinite(params.amountReceived) || params.amountReceived <= 0) {
        return { created: false };
    }

    if (params.externalTxId) {
        const { data: voidedRow, error: voidCheckErr } = await supabaseAdmin
            .from('billing_payments')
            .select('id')
            .eq('origin', params.origin)
            .eq('external_tx_id', params.externalTxId)
            .eq('status', 'voided')
            .limit(1)
            .maybeSingle();
        if (voidCheckErr) throw new Error(voidCheckErr.message);
        if (voidedRow) {
            return { created: false };
        }
    }

    const { data: paymentRow, error: payErr } = await supabaseAdmin
        .from('billing_payments')
        .insert({
            profile_id: params.profileId ?? null,
            payment_date: params.paymentDate,
            amount_received: Math.round(params.amountReceived * 100) / 100,
            payment_method: params.paymentMethod,
            origin: params.origin,
            source_order_id: params.orderId,
            source_route_stop_id: params.sourceRouteStopId ?? null,
            external_tx_id: params.externalTxId ?? null,
            notes: params.notes ?? null,
            status: 'posted',
            created_by: params.createdBy ?? null,
        })
        .select('id')
        .single();

    if (payErr) {
        if (payErr.code === '23505') {
            return { created: false };
        }
        throw payErr;
    }

    const { data: parentInvoices, error: parentInvErr } = await supabaseAdmin
        .from('billing_invoices')
        .select('id, total_final')
        .eq('order_id', params.orderId)
        .or('is_credit_note.is.null,is_credit_note.eq.false')
        .order('id', { ascending: true });

    if (parentInvErr) {
        await supabaseAdmin.from('billing_payments').delete().eq('id', paymentRow.id);
        throw new Error(parentInvErr.message);
    }

    const invList = parentInvoices || [];
    if (invList.length > 0) {
        let remaining = Math.round(params.amountReceived * 100) / 100;
        const allocationsToInsert: Array<{ payment_id: string; invoice_id: string; amount_applied: number }> = [];

        for (const inv of invList) {
            if (remaining <= 0) break;
            const invTotal = Number(inv.total_final || 0);
            const toApply = invList.length === 1 ? remaining : Math.min(remaining, invTotal > 0 ? invTotal : remaining);
            if (toApply > 0) {
                allocationsToInsert.push({
                    payment_id: paymentRow.id,
                    invoice_id: inv.id,
                    amount_applied: Math.round(toApply * 100) / 100,
                });
                remaining = Math.round((remaining - toApply) * 100) / 100;
            }
        }

        if (allocationsToInsert.length > 0) {
            allocationsToInsert.sort((a, b) => a.invoice_id.localeCompare(b.invoice_id));
            try {
                const { error: allocErr } = await supabaseAdmin
                    .from('billing_payment_allocations')
                    .insert(allocationsToInsert);
                if (allocErr) throw allocErr;

                await recalculateInvoicesAndOrdersStatus(
                    supabaseAdmin,
                    allocationsToInsert.map((a) => a.invoice_id),
                    new Date().toISOString(),
                    params.paymentMethod
                );
            } catch (err) {
                await supabaseAdmin.from('billing_payments').delete().eq('id', paymentRow.id);
                throw err;
            }
        }
    } else {
        const { data: orderRow, error: orderRowErr } = await supabaseAdmin
            .from('orders')
            .select('id, total, payment_status')
            .eq('id', params.orderId)
            .maybeSingle();
        if (orderRowErr) {
            await supabaseAdmin.from('billing_payments').delete().eq('id', paymentRow.id);
            throw new Error(orderRowErr.message);
        }
        if (orderRow && orderRow.payment_status !== 'Pagado') {
            const expectedTotal = Number(orderRow.total || 0);
            if (expectedTotal <= 0 || params.amountReceived >= expectedTotal - 1) {
                const { error: ordErr } = await supabaseAdmin
                    .from('orders')
                    .update({ payment_status: 'Pagado' })
                    .eq('id', params.orderId);
                if (ordErr) {
                    await supabaseAdmin.from('billing_payments').delete().eq('id', paymentRow.id);
                    throw new Error(ordErr.message);
                }
            }
        }
    }

    return { created: true, paymentId: paymentRow.id };
}

export interface AgingBalanceInput {
    due_date?: string | null;
    net_balance?: number | null;
    derived_payment_status?: string | null;
}

export interface PortfolioAgingSummary {
    totalNetPortfolio: number;
    alDia: number;
    countAlDia: number;
    vencido1_15: number;
    countVencido1_15: number;
    vencido16_30: number;
    countVencido16_30: number;
    vencido30Mas: number;
    countVencido30Mas: number;
}

export function computeAgingSummaryFromBalances(
    rows: AgingBalanceInput[],
    todayStr: string = getBogotaDateString()
): PortfolioAgingSummary {
    const summary: PortfolioAgingSummary = {
        totalNetPortfolio: 0,
        alDia: 0,
        countAlDia: 0,
        vencido1_15: 0,
        countVencido1_15: 0,
        vencido16_30: 0,
        countVencido16_30: 0,
        vencido30Mas: 0,
        countVencido30Mas: 0,
    };

    for (const row of rows) {
        if (row.derived_payment_status === 'paid') continue;
        const net = Math.max(0, Number(row.net_balance || 0));
        if (net <= 0) continue;

        summary.totalNetPortfolio = Math.round((summary.totalNetPortfolio + net) * 100) / 100;
        const rawDiff = row.due_date ? diffBogotaDays(row.due_date, todayStr) : 0;
        const diffDays = Number.isFinite(rawDiff) ? rawDiff : 0;

        if (diffDays <= 0) {
            summary.alDia = Math.round((summary.alDia + net) * 100) / 100;
            summary.countAlDia++;
        } else if (diffDays <= 15) {
            summary.vencido1_15 = Math.round((summary.vencido1_15 + net) * 100) / 100;
            summary.countVencido1_15++;
        } else if (diffDays <= 30) {
            summary.vencido16_30 = Math.round((summary.vencido16_30 + net) * 100) / 100;
            summary.countVencido16_30++;
        } else {
            summary.vencido30Mas = Math.round((summary.vencido30Mas + net) * 100) / 100;
            summary.countVencido30Mas++;
        }
    }

    return summary;
}
