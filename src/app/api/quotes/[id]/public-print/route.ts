import { NextResponse } from 'next/server';
import { reportServerErrorToBlackBox } from '@/lib/telemetry/serverBlackBox';
import { getB2BSupabaseAdmin } from '@/lib/b2b/b2bAuthServer';
import { isValidUuid } from '@/lib/b2b/b2bAccessRequests';

export const dynamic = 'force-dynamic';

export async function GET(
    _request: Request,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await context.params;
        if (!isValidUuid(id)) {
            return NextResponse.json({ error: 'ID de cotización inválido' }, { status: 400 });
        }

        const supabaseAdmin = getB2BSupabaseAdmin();

        const { data: qData, error: qErr } = await supabaseAdmin
            .from('quotes')
            .select('id, quote_number, status, created_at, start_date, valid_until, client_id, lead_id, client_name, model_snapshot_name, subtotal_amount, total_tax_amount, total_amount')
            .eq('id', id)
            .neq('status', 'agreement')
            .maybeSingle();

        if (qErr) {
            return NextResponse.json({ error: qErr.message }, { status: 500 });
        }
        if (!qData) {
            return NextResponse.json({ error: 'Cotización comercial no encontrada' }, { status: 404 });
        }

        const [ptRes, leadRes, clientRes, itemsRes] = await Promise.all([
            supabaseAdmin
                .from('app_settings')
                .select('value')
                .eq('key', `quote_payment_days:${id}`)
                .maybeSingle(),
            qData.lead_id
                ? supabaseAdmin
                    .from('leads')
                    .select('id, company_name, contact_name, nit, phone, email, address')
                    .eq('id', qData.lead_id)
                    .maybeSingle()
                : Promise.resolve({ data: null }),
            qData.client_id
                ? supabaseAdmin
                    .from('profiles')
                    .select('company_name, razon_social, contact_name, nit, phone, contact_phone, email, address, payment_days')
                    .eq('id', qData.client_id)
                    .maybeSingle()
                : Promise.resolve({ data: null }),
            supabaseAdmin
                .from('quote_items')
                .select('id, quote_id, product_id, product_name, quantity, unit_price, total_price, iva_rate, products(id, accounting_id, name, unit_of_measure, category, web_conversion_factor, web_unit, iva_rate)')
                .eq('quote_id', id),
        ]);

        if (itemsRes.error) {
            return NextResponse.json({ error: itemsRes.error.message }, { status: 500 });
        }

        const ptRaw = ptRes.data?.value;
        const resolvedPaymentDays =
            ptRaw !== undefined && ptRaw !== null && !isNaN(Number(ptRaw)) ? Number(ptRaw) : undefined;

        return NextResponse.json({
            quote: {
                ...qData,
                payment_terms_days: resolvedPaymentDays,
            },
            lead: leadRes.data || null,
            clientInfo: clientRes.data || null,
            items: itemsRes.data || [],
        });
    } catch (err: any) {
        console.error('Error en GET /api/quotes/[id]/public-print:', err);
        const traceCode = await reportServerErrorToBlackBox({
            source: 'api',
            severity: 'error',
            module: 'quotes/public-print',
            route: '/api/quotes/[id]/public-print',
            error: err,
        });
        return NextResponse.json({ error: err.message || 'Error interno', traceCode }, { status: 500 });
    }
}
