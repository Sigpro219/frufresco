import { NextResponse } from 'next/server';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { createServerSideClient } from '@/lib/supabase/server';
import { NON_STAFF_ROLES } from '@/lib/auth/verifyStaffBearer';
import { isSandboxMode } from '@/lib/sandboxGuard';
import { recordAutomaticOrderPayment } from '@/lib/billing/billingPaymentsService';
import { validateWompiApprovalPayload } from '@/lib/payments/wompiValidation';
import { formatPaymentStatusPayload } from '@/lib/payments/statusResponse';
import { getBogotaDateString } from '@/lib/dateUtils';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';

const sanitize = (val?: string) => (val || '').trim().replace(/^["']|["']$/g, '');
const supabaseUrl = sanitize(process.env.NEXT_PUBLIC_SUPABASE_URL);
const supabaseKey = sanitize(process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);

const isUrlValid = supabaseUrl.startsWith('http');
const supabase: SupabaseClient | null = isUrlValid ? createClient(supabaseUrl, supabaseKey) : null;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface WompiTxLookup {
    status?: string;
    reference?: string;
    amount_in_cents?: number;
    currency?: string;
    payment_method_type?: string;
}

interface StatusOrderLookup {
    id: string;
    profile_id?: string | null;
    sequence_id?: string | number | null;
    created_at?: string | null;
    status?: string | null;
    payment_status?: string | null;
    payment_method?: string | null;
    total?: number | null;
    delivery_date?: string | null;
    admin_notes?: string | null;
}

async function canViewFullOrderStatus(
    request: Request,
    client: SupabaseClient,
    orderProfileId: string | null | undefined
): Promise<boolean> {
    let viewerId: string | null = null;
    const authHeader = request.headers.get('authorization') || '';
    if (authHeader.toLowerCase().startsWith('bearer ')) {
        const token = authHeader.slice(7).trim();
        if (!token) return false;
        const { data: u } = await client.auth.getUser(token);
        viewerId = u?.user?.id || null;
    } else {
        try {
            const serverClient = await createServerSideClient();
            const { data: u } = await serverClient.auth.getUser();
            viewerId = u?.user?.id || null;
        } catch {
            viewerId = null;
        }
    }
    if (!viewerId) return false;

    const { data: viewer } = await client
        .from('profiles')
        .select('id, role, parent_id, is_active')
        .eq('id', viewerId)
        .maybeSingle();
    if (!viewer || viewer.is_active === false) return false;

    const normRole = String(viewer.role || '').trim().toLowerCase();
    if (!NON_STAFF_ROLES.has(normRole)) return true;

    if (!orderProfileId) return false;
    if (viewer.id === orderProfileId) return true;

    const { data: orderProf } = await client
        .from('profiles')
        .select('id, parent_id')
        .eq('id', orderProfileId)
        .maybeSingle();
    const viewerRoot = viewer.parent_id || viewer.id;
    const orderRoot = orderProf?.parent_id || orderProfileId;
    return Boolean(viewerRoot && orderRoot && viewerRoot === orderRoot);
}

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const id = (searchParams.get('id') || '').trim();

    if (!id) {
        return NextResponse.json({ error: 'Missing id parameter' }, { status: 400 });
    }

    try {
        if (!supabase) {
            return NextResponse.json({ error: 'Database connection not available' }, { status: 500 });
        }

        // Branch A: UUID (Simulador Sandbox o consulta directa por Order ID)
        if (UUID_RE.test(id)) {
            const { data: order, error } = await supabase
                .from('orders')
                .select('id, profile_id, sequence_id, created_at, status, payment_status, payment_method, total, delivery_date')
                .eq('id', id)
                .maybeSingle();

            if (error || !order) {
                return NextResponse.json({ status: 'NOT_FOUND' }, { status: 404 });
            }

            let wompiStatus = 'PENDING';
            const lowerStatus = String(order.status || '').toLowerCase();
            if (order.payment_status === 'Pagado' || lowerStatus === 'approved' || lowerStatus === 'paid') {
                wompiStatus = 'APPROVED';
            } else if (order.payment_status === 'Rechazado' || lowerStatus === 'cancelled' || lowerStatus === 'declined') {
                wompiStatus = 'DECLINED';
            } else if (lowerStatus === 'error') {
                wompiStatus = 'ERROR';
            }

            const isAuthorizedViewer = await canViewFullOrderStatus(request, supabase, order.profile_id);

            return NextResponse.json({
                data: formatPaymentStatusPayload(
                    {
                        status: wompiStatus,
                        payment_status: order.payment_status || 'Pendiente',
                        amount_in_cents: Math.round(Number(order.total || 0) * 100),
                        currency: 'COP',
                        reference: order.id,
                        order_id: order.id,
                        order_sequence: order.sequence_id,
                        order_created_at: order.created_at || '',
                        delivery_date: order.delivery_date || null,
                        payment_method_type: order.payment_method || 'WOMPI',
                    },
                    isAuthorizedViewer
                ),
            });
        }

        // Branch B: ID de transacción real de Wompi (ej. 12345-170000-99999)
        const publicKey = sanitize(process.env.NEXT_PUBLIC_WOMPI_PUBLIC_KEY);
        const useWompiSandbox = publicKey.startsWith('pub_test_') || isSandboxMode();
        const wompiBase = useWompiSandbox
            ? 'https://sandbox.wompi.co/v1/transactions/'
            : 'https://production.wompi.co/v1/transactions/';

        let wompiTx: WompiTxLookup | null = null;
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 8000);
            const wompiRes = await fetch(`${wompiBase}${encodeURIComponent(id)}`, {
                cache: 'no-store',
                signal: controller.signal
            });
            clearTimeout(timeoutId);
            if (wompiRes.ok) {
                const json = (await wompiRes.json()) as { data?: WompiTxLookup | null };
                wompiTx = json?.data || null;
            }
        } catch (fetchErr) {
            console.warn('Wompi status lookup timeout/error (degrading to PENDING):', fetchErr);
        }

        if (!wompiTx) {
            return NextResponse.json({
                data: formatPaymentStatusPayload(
                    { status: 'PENDING', payment_status: 'Pendiente', order_sequence: null },
                    false
                ),
            });
        }

        const txStatus = String(wompiTx.status || 'PENDING').toUpperCase();
        const reference = String(wompiTx.reference || '').trim();
        const txAmountCents = Number(wompiTx.amount_in_cents || 0);
        const paymentMethodType = String(wompiTx.payment_method_type || 'ONLINE');

        let order: StatusOrderLookup | null = null;
        if (UUID_RE.test(reference)) {
            const { data: foundOrder } = await supabase
                .from('orders')
                .select('id, profile_id, sequence_id, created_at, status, payment_status, total, delivery_date, admin_notes')
                .eq('id', reference)
                .maybeSingle();
            order = foundOrder as StatusOrderLookup | null;

            // Sincronización idempotente si Wompi ya aprobó antes de que llegue el webhook
            if (order && txStatus === 'APPROVED') {
                const approvalCheck = validateWompiApprovalPayload({
                    currency: wompiTx.currency,
                    amountInCents: txAmountCents,
                    orderTotalCop: order.total,
                });
                if (approvalCheck.ok) {
                    const { data: voidedPay } = await supabase
                        .from('billing_payments')
                        .select('id')
                        .eq('origin', 'wompi')
                        .eq('external_tx_id', id)
                        .eq('status', 'voided')
                        .limit(1)
                        .maybeSingle();

                    if (!voidedPay) {
                        if (order.payment_status !== 'Pagado') {
                            const paymentTag = `[PAGO: Wompi ${paymentMethodType} APPROVED | ID: ${id}]`;
                            const existingNotes = String(order.admin_notes || '');
                            const updatedNotes = existingNotes.includes(`ID: ${id}`)
                                ? existingNotes
                                : (existingNotes ? `${existingNotes} | ${paymentTag}` : paymentTag);

                            const { error: updOrdErr } = await supabase
                                .from('orders')
                                .update({
                                    payment_status: 'Pagado',
                                    status: (order.status === 'cancelled' || order.status === 'pending_payment') ? 'pending_approval' : order.status,
                                    admin_notes: updatedNotes
                                })
                                .eq('id', order.id);
                            if (updOrdErr) {
                                await reportServerErrorToBlackBox({
                                    source: 'api',
                                    module: 'payments_status',
                                    route: '/api/payments/status',
                                    error: updOrdErr,
                                    metadata: { orderId: order.id, txId: id },
                                });
                            } else {
                                order.payment_status = 'Pagado';
                            }
                        }

                        try {
                            await recordAutomaticOrderPayment(supabase, {
                                orderId: order.id,
                                profileId: order.profile_id ?? null,
                                amountReceived: txAmountCents / 100,
                                paymentMethod: 'wompi',
                                origin: 'wompi',
                                paymentDate: getBogotaDateString(),
                                externalTxId: String(id || `WOMPI-${order.id}`),
                                notes: `Pago Wompi ${paymentMethodType} (status check ${id})`,
                            });
                        } catch (ledgerErr) {
                            await reportServerErrorToBlackBox({
                                source: 'api',
                                module: 'payments',
                                route: '/api/payments/status',
                                error: ledgerErr,
                                metadata: { orderId: order.id, txId: id, stage: 'recordAutomaticOrderPayment' },
                            });
                        }
                    }
                }
            }
        }

        const isAuthorizedViewer = await canViewFullOrderStatus(request, supabase, order?.profile_id ?? null);

        return NextResponse.json({
            data: formatPaymentStatusPayload(
                {
                    status: txStatus,
                    payment_status: order?.payment_status || (txStatus === 'APPROVED' ? 'Pagado' : 'Pendiente'),
                    amount_in_cents: txAmountCents || Math.round(Number(order?.total || 0) * 100),
                    currency: wompiTx.currency || 'COP',
                    reference,
                    order_id: order?.id || reference,
                    order_sequence: order?.sequence_id ?? null,
                    order_created_at: order?.created_at || new Date().toISOString(),
                    delivery_date: order?.delivery_date || null,
                    payment_method_type: paymentMethodType,
                },
                isAuthorizedViewer
            ),
        });
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Unknown error';
        return NextResponse.json({ error: message }, { status: 500 });
    }
}
