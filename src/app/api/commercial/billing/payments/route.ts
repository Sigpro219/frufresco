import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { insertAuditLogSafe, verifyStaffBearer } from '@/lib/auth/verifyStaffBearer';
import { diffBogotaDays, getBogotaDateString } from '@/lib/dateUtils';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';
import {
    computeAgingSummaryFromBalances,
    consolidatePaymentAllocations,
    hasBillingApiPermission,
    recalculateInvoicesAndOrdersStatus,
    validatePaymentConservation,
} from '@/lib/billing/billingPaymentsService';

export const dynamic = 'force-dynamic';

interface BalanceViewRow {
    id: string;
    invoice_number: string;
    due_date: string | null;
    total_final: number | null;
    net_balance: number | null;
    derived_payment_status: 'pending' | 'partial' | 'paid' | null;
    profile_id: string | null;
    parent_id: string | null;
    company_name: string | null;
    razon_social: string | null;
    nit: string | null;
}

interface InvoiceTargetLookup {
    id: string;
    is_credit_note: boolean | null;
    orders:
        | { profile_id: string | null; profiles: { id: string; parent_id: string | null } | Array<{ id: string; parent_id: string | null }> | null }
        | Array<{ profile_id: string | null; profiles: { id: string; parent_id: string | null } | Array<{ id: string; parent_id: string | null }> | null }>
        | null;
}

function parseInvoiceTargetRow(raw: unknown): InvoiceTargetLookup | null {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    if (typeof obj.id !== 'string') return null;
    return {
        id: obj.id,
        is_credit_note: typeof obj.is_credit_note === 'boolean' ? obj.is_credit_note : null,
        orders: (obj.orders ?? null) as InvoiceTargetLookup['orders'],
    };
}

const AllocationSchema = z.object({
    invoice_id: z.string().uuid(),
    amount_applied: z.number().min(0),
    retefuente_amount: z.number().min(0).optional().default(0),
    reteica_amount: z.number().min(0).optional().default(0),
    reteiva_amount: z.number().min(0).optional().default(0),
    cent_adjustment: z.number().min(-100).max(100).optional().default(0),
});

const PostPaymentSchema = z.object({
    profile_id: z.string().uuid(),
    payment_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    amount_received: z.number().min(0),
    payment_method: z.enum([
        'transferencia',
        'efectivo_ruta',
        'wompi',
        'cheque',
        'consignacion',
        'cruce_nc',
        'otro',
    ]),
    bank_name: z.string().max(120).optional().nullable(),
    reference_number: z.string().max(120).optional().nullable(),
    evidence_url: z.string().max(500).optional().nullable(),
    notes: z.string().max(1000).optional().nullable(),
    allocations: z.array(AllocationSchema).min(1),
});

const VoidPaymentSchema = z.object({
    payment_id: z.string().uuid(),
    void_reason: z.string().trim().min(5, 'El motivo de anulación debe tener al menos 5 caracteres.'),
});

export async function GET(req: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (auth.ok === false) {
            return NextResponse.json({ error: auth.error }, { status: auth.status });
        }

        const allowed = await hasBillingApiPermission(supabaseAdmin, auth.userId, auth.role, [
            'admin.commercial.billing.portfolio.ledger.view',
        ]);
        if (!allowed) {
            return NextResponse.json(
                { error: 'Acceso denegado: requiere permiso admin.commercial.billing.portfolio.ledger.view' },
                { status: 403 }
            );
        }

        const { searchParams } = new URL(req.url);
        const page = Math.max(1, Number(searchParams.get('page') || 1));
        const pageSize = Math.min(100, Math.max(10, Number(searchParams.get('pageSize') || 50)));
        const from = (page - 1) * pageSize;
        const to = from + pageSize - 1;
        const invoicesPage = Math.max(1, Number(searchParams.get('invoicesPage') || 1));
        const rawProfileFilter = searchParams.get('profileId');
        let profileFilter: string | null = null;
        if (rawProfileFilter) {
            const uuidParsed = z.string().uuid().safeParse(rawProfileFilter);
            if (!uuidParsed.success) {
                return NextResponse.json({ error: 'profileId inválido: debe ser UUID.' }, { status: 400 });
            }
            profileFilter = uuidParsed.data;
        }
        const maxInvPageSize = profileFilter ? 500 : 100;
        const invoicesPageSize = Math.min(maxInvPageSize, Math.max(10, Number(searchParams.get('invoicesPageSize') || 50)));
        const agingFilter = searchParams.get('agingFilter') || 'all';

        const balances: BalanceViewRow[] = [];
        let balOffset = 0;
        while (true) {
            let balancesQuery = supabaseAdmin
                .from('v_billing_invoice_balances')
                .select('id, invoice_number, due_date, total_final, net_balance, derived_payment_status, profile_id, parent_id, company_name, razon_social, nit')
                .neq('derived_payment_status', 'paid')
                .order('due_date', { ascending: true })
                .order('id', { ascending: true })
                .range(balOffset, balOffset + 999);

            if (profileFilter) {
                balancesQuery = balancesQuery.or(`profile_id.eq.${profileFilter},parent_id.eq.${profileFilter}`);
            }

            const { data: balPage, error: balErr } = await balancesQuery;
            if (balErr) return NextResponse.json({ error: balErr.message }, { status: 500 });
            if (!balPage || balPage.length === 0) break;
            balances.push(...(balPage as BalanceViewRow[]));
            if (balPage.length < 1000) break;
            balOffset += 1000;
        }

        const todayStr = getBogotaDateString();
        const aging = computeAgingSummaryFromBalances(balances, todayStr);
        const filteredOpenBalances = balances.filter((row) => {
            if (agingFilter === 'all') return true;
            const rawDiff = row.due_date ? diffBogotaDays(row.due_date, todayStr) : 0;
            const diffDays = Number.isFinite(rawDiff) ? rawDiff : 0;
            if (agingFilter === 'al_dia') return diffDays <= 0;
            if (agingFilter === 'vencido_1_15') return diffDays > 0 && diffDays <= 15;
            if (agingFilter === 'vencido_16_30') return diffDays > 15 && diffDays <= 30;
            if (agingFilter === 'vencido_30_mas') return diffDays > 30;
            return true;
        });
        const invStart = (invoicesPage - 1) * invoicesPageSize;
        const pagedOpenInvoices = filteredOpenBalances.slice(invStart, invStart + invoicesPageSize);

        let paymentsQuery = supabaseAdmin
            .from('billing_payments')
            .select('*, billing_payment_allocations(*)', { count: 'exact' })
            .order('payment_date', { ascending: false })
            .order('created_at', { ascending: false })
            .range(from, to);

        if (profileFilter) {
            paymentsQuery = paymentsQuery.eq('profile_id', profileFilter);
        }

        const [{ data: payments, count, error: payErr }, { data: dossiers, error: dossierErr }] =
            await Promise.all([
                paymentsQuery,
                supabaseAdmin
                    .from('client_credit_dossiers')
                    .select('profile_id, cupo_aprobado, plazo_aprobado, credito_aprobado'),
            ]);

        if (payErr) return NextResponse.json({ error: payErr.message }, { status: 500 });
        if (dossierErr) return NextResponse.json({ error: dossierErr.message }, { status: 500 });

        const dossierMap = new Map<string, { cupo_aprobado: number; plazo_aprobado: number; credito_aprobado: boolean }>();
        for (const d of dossiers || []) {
            if (d.profile_id) {
                dossierMap.set(d.profile_id, {
                    cupo_aprobado: Number(d.cupo_aprobado || 0),
                    plazo_aprobado: Number(d.plazo_aprobado || 0),
                    credito_aprobado: Boolean(d.credito_aprobado),
                });
            }
        }

        const byGroup = new Map<
            string,
            {
                group_profile_id: string;
                client_name: string;
                nit: string | null;
                net_balance: number;
                invoice_count: number;
                cupo_aprobado: number;
            }
        >();

        for (const row of balances || []) {
            const groupId = row.parent_id || row.profile_id || 'sin_perfil';
            const existing = byGroup.get(groupId) || {
                group_profile_id: groupId,
                client_name: row.razon_social || row.company_name || 'Cliente Sin Perfil',
                nit: row.nit || null,
                net_balance: 0,
                invoice_count: 0,
                cupo_aprobado: dossierMap.get(groupId)?.cupo_aprobado || 0,
            };
            existing.net_balance = Math.round((existing.net_balance + Number(row.net_balance || 0)) * 100) / 100;
            existing.invoice_count += 1;
            byGroup.set(groupId, existing);
        }

        return NextResponse.json({
            success: true,
            page,
            pageSize,
            totalPayments: count || 0,
            payments: payments || [],
            aging,
            invoicesPage,
            invoicesPageSize,
            totalOpenInvoices: filteredOpenBalances.length,
            clientSummaries: Array.from(byGroup.values()).sort((a, b) => b.net_balance - a.net_balance),
            openInvoices: pagedOpenInvoices.map((row) => ({
                id: row.id,
                invoice_number: row.invoice_number,
                due_date: row.due_date || null,
                total_final: Number(row.total_final || 0),
                net_balance: Number(row.net_balance || 0),
                derived_payment_status: row.derived_payment_status || 'pending',
                client_name: row.razon_social || row.company_name || 'Cliente',
                nit: row.nit || null,
                profile_id: row.profile_id || null,
                parent_id: row.parent_id || null,
            })),
        });
    } catch (err: unknown) {
        return captureApiFailure(err, '/api/commercial/billing/payments', { module: 'billing' });
    }
}

export async function POST(req: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (auth.ok === false) {
            return NextResponse.json({ error: auth.error }, { status: auth.status });
        }

        const allowed = await hasBillingApiPermission(supabaseAdmin, auth.userId, auth.role, [
            'admin.commercial.billing.portfolio.ledger.edit',
        ]);
        if (!allowed) {
            return NextResponse.json(
                { error: 'Acceso denegado: requiere permiso admin.commercial.billing.portfolio.ledger.edit' },
                { status: 403 }
            );
        }

        const rawBody = await req.json().catch(() => ({}));
        const parsed = PostPaymentSchema.safeParse(rawBody);
        if (!parsed.success) {
            return NextResponse.json(
                { error: 'Payload de recaudo inválido', details: parsed.error.flatten() },
                { status: 400 }
            );
        }

        const data = parsed.data;
        const consolidatedAllocations = consolidatePaymentAllocations(data.allocations);
        const conservation = validatePaymentConservation(data.amount_received, consolidatedAllocations);
        if (conservation.ok === false) {
            return NextResponse.json({ error: conservation.error }, { status: 400 });
        }

        const invoiceIds = consolidatedAllocations.map((a) => a.invoice_id);
        const [{ data: payerProfile }, { data: targetInvoices, error: targetInvErr }, { data: targetBalances, error: targetBalErr }] = await Promise.all([
            supabaseAdmin
                .from('profiles')
                .select('id, parent_id')
                .eq('id', data.profile_id)
                .maybeSingle(),
            supabaseAdmin
                .from('billing_invoices')
                .select('id, is_credit_note, orders:orders!billing_invoices_order_id_fkey(profile_id, profiles(id, parent_id))')
                .in('id', invoiceIds),
            supabaseAdmin
                .from('v_billing_invoice_balances')
                .select('id, net_balance')
                .in('id', invoiceIds),
        ]);
        if (targetInvErr || targetBalErr) {
            return NextResponse.json({ error: (targetInvErr || targetBalErr)?.message }, { status: 500 });
        }
        if (!payerProfile) {
            return NextResponse.json({ error: 'El cliente pagador indicado no existe.' }, { status: 400 });
        }

        const payerRootId = payerProfile.parent_id || payerProfile.id;
        const foundMap = new Map<string, InvoiceTargetLookup>();
        for (const rawInv of targetInvoices || []) {
            const parsedInv = parseInvoiceTargetRow(rawInv);
            if (parsedInv) foundMap.set(parsedInv.id, parsedInv);
        }
        const balanceCapMap = new Map<string, number>();
        for (const b of targetBalances || []) balanceCapMap.set(b.id, Number(b.net_balance || 0));

        const totalSettledByInvoice = new Map<string, number>();
        for (const alloc of consolidatedAllocations) {
            const invId = alloc.invoice_id;
            const inv = foundMap.get(invId);
            if (!inv) {
                return NextResponse.json({ error: `Factura no encontrada: ${invId}` }, { status: 400 });
            }
            if (inv.is_credit_note) {
                return NextResponse.json({ error: `No se puede aplicar recaudo a una Nota Crédito (${invId}).` }, { status: 400 });
            }
            const ord = Array.isArray(inv.orders) ? inv.orders[0] : inv.orders;
            const ordProf = ord && (Array.isArray(ord.profiles) ? ord.profiles[0] : ord.profiles);
            const ordProfId = ord?.profile_id || null;
            const ordRootId = ordProf?.parent_id || ordProfId;
            const sameGroup =
                ordProfId === data.profile_id ||
                (ordRootId && payerRootId && ordRootId === payerRootId);
            if (!sameGroup) {
                return NextResponse.json(
                    { error: `La factura ${invId} no pertenece al cliente ni grupo corporativo del pago.` },
                    { status: 400 }
                );
            }
            const lineSettled =
                Number(alloc.amount_applied || 0) +
                Number(alloc.retefuente_amount || 0) +
                Number(alloc.reteica_amount || 0) +
                Number(alloc.reteiva_amount || 0) +
                Number(alloc.cent_adjustment || 0);
            const aggSettled = (totalSettledByInvoice.get(invId) || 0) + lineSettled;
            totalSettledByInvoice.set(invId, aggSettled);
            const cap = balanceCapMap.get(invId);
            if (cap !== undefined && aggSettled > cap + 1) {
                return NextResponse.json(
                    { error: `El valor aplicado acumulado (${aggSettled}) excede el saldo neto vivo (${cap}) de la factura ${invId}.` },
                    { status: 400 }
                );
            }
        }

        const { data: paymentRow, error: insPayErr } = await supabaseAdmin
            .from('billing_payments')
            .insert({
                profile_id: data.profile_id,
                payment_date: data.payment_date || getBogotaDateString(),
                amount_received: Math.round(data.amount_received * 100) / 100,
                payment_method: data.payment_method,
                origin: 'manual',
                bank_name: data.bank_name || null,
                reference_number: data.reference_number || null,
                evidence_url: data.evidence_url || null,
                notes: data.notes || null,
                status: 'posted',
                created_by: auth.userId || null,
            })
            .select('*')
            .single();

        if (insPayErr || !paymentRow) {
            return NextResponse.json({ error: insPayErr?.message || 'Error registrando pago' }, { status: 500 });
        }

        const allocRows = consolidatedAllocations.map((a) => ({
            payment_id: paymentRow.id,
            invoice_id: a.invoice_id,
            amount_applied: Math.round(a.amount_applied * 100) / 100,
            retefuente_amount: Math.round((a.retefuente_amount || 0) * 100) / 100,
            reteica_amount: Math.round((a.reteica_amount || 0) * 100) / 100,
            reteiva_amount: Math.round((a.reteiva_amount || 0) * 100) / 100,
            cent_adjustment: Math.round((a.cent_adjustment || 0) * 100) / 100,
        }));

        const { error: allocErr } = await supabaseAdmin.from('billing_payment_allocations').insert(allocRows);
        if (allocErr) {
            await supabaseAdmin.from('billing_payments').delete().eq('id', paymentRow.id);
            return NextResponse.json({ error: allocErr.message }, { status: 500 });
        }

        try {
            await recalculateInvoicesAndOrdersStatus(
                supabaseAdmin,
                consolidatedAllocations.map((a) => a.invoice_id),
                `${data.payment_date || getBogotaDateString()}T12:00:00-05:00`,
                data.payment_method
            );
        } catch (recalcErr: unknown) {
            await supabaseAdmin.from('billing_payments').delete().eq('id', paymentRow.id);
            const msg = recalcErr instanceof Error ? recalcErr.message : 'Error recalculando saldos de facturas';
            return NextResponse.json({ error: msg }, { status: 500 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'BILLING_PAYMENT_POSTED',
            module: 'billing_portfolio',
            collaboratorName: auth.actorName || 'Staff Cartera',
            collaboratorId: auth.collaboratorId,
            details: {
                payment_id: paymentRow.id,
                profile_id: data.profile_id,
                amount_received: data.amount_received,
                payment_method: data.payment_method,
                invoice_ids: data.allocations.map((a) => a.invoice_id),
            },
        });

        return NextResponse.json({ success: true, payment: paymentRow });
    } catch (err: unknown) {
        return captureApiFailure(err, '/api/commercial/billing/payments', { module: 'billing' });
    }
}

export async function PATCH(req: NextRequest) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (auth.ok === false) {
            return NextResponse.json({ error: auth.error }, { status: auth.status });
        }

        const allowed = await hasBillingApiPermission(supabaseAdmin, auth.userId, auth.role, [
            'admin.commercial.billing.portfolio.ledger.edit',
        ]);
        if (!allowed) {
            return NextResponse.json(
                { error: 'Acceso denegado: requiere permiso admin.commercial.billing.portfolio.ledger.edit' },
                { status: 403 }
            );
        }

        const rawBody = await req.json().catch(() => ({}));
        const parsed = VoidPaymentSchema.safeParse(rawBody);
        if (!parsed.success) {
            return NextResponse.json(
                { error: 'Solicitud de anulación inválida', details: parsed.error.flatten() },
                { status: 400 }
            );
        }

        const { payment_id, void_reason } = parsed.data;

        const { data: existing, error: fetchErr } = await supabaseAdmin
            .from('billing_payments')
            .select('id, status, profile_id, amount_received, billing_payment_allocations(invoice_id)')
            .eq('id', payment_id)
            .maybeSingle();

        if (fetchErr) return NextResponse.json({ error: fetchErr.message }, { status: 500 });
        if (!existing) return NextResponse.json({ error: 'Pago no encontrado' }, { status: 404 });
        if (existing.status === 'voided') {
            return NextResponse.json({ error: 'Este recaudo ya se encuentra anulado.' }, { status: 409 });
        }

        const { data: voidedRow, error: voidErr } = await supabaseAdmin
            .from('billing_payments')
            .update({
                status: 'voided',
                voided_at: new Date().toISOString(),
                voided_by: auth.userId || null,
                void_reason,
            })
            .eq('id', payment_id)
            .eq('status', 'posted')
            .select('id')
            .maybeSingle();

        if (voidErr) return NextResponse.json({ error: voidErr.message }, { status: 500 });
        if (!voidedRow) {
            return NextResponse.json({ error: 'Este recaudo ya fue anulado concurrentemente.' }, { status: 409 });
        }

        const affectedInvoiceIds = Array.isArray(existing.billing_payment_allocations)
            ? existing.billing_payment_allocations.map((a: { invoice_id: string }) => a.invoice_id).filter(Boolean)
            : [];

        try {
            await recalculateInvoicesAndOrdersStatus(supabaseAdmin, affectedInvoiceIds);
        } catch (recalcErr) {
            await supabaseAdmin
                .from('billing_payments')
                .update({
                    status: 'posted',
                    voided_at: null,
                    voided_by: null,
                    void_reason: null,
                })
                .eq('id', payment_id);
            throw recalcErr;
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'BILLING_PAYMENT_VOIDED',
            module: 'billing_portfolio',
            collaboratorName: auth.actorName || 'Staff Cartera',
            collaboratorId: auth.collaboratorId,
            details: {
                payment_id,
                void_reason,
                affected_invoice_ids: affectedInvoiceIds,
            },
        });

        return NextResponse.json({ success: true, payment_id, status: 'voided' });
    } catch (err: unknown) {
        return captureApiFailure(err, '/api/commercial/billing/payments', { module: 'billing' });
    }
}
