import { NextResponse } from 'next/server';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';
import { getFriendlyOrderId } from '@/lib/orderUtils';
import { getBogotaDateString } from '@/lib/dateUtils';
import { getLaunchCutoffSettingKey } from '@/lib/orders/dispatchSnapshot';
import { getSplitParentOrderId } from '@/lib/orders/splitParentHelper';
import {
    evaluateB2BSelfServiceEditability,
    isOperationalLaunchCutoffActive,
    parseB2BCutoffHour,
} from '@/lib/b2b/b2bSelfServiceEditGuard';
import {
    calculateStandardMinDeliveryDate,
    parseStoreVacationConfig,
} from '@/lib/colombianHolidays';
import { classifyB2BDocumentKind, computeOrderCreditNotesAndNet } from '@/lib/b2b/b2bInvoiceStatus';

export const dynamic = 'force-dynamic';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(
    request: Request,
    context: { params: Promise<{ id: string }> }
) {
    try {
        const { id } = await context.params;
        if (!id || !UUID_REGEX.test(id)) {
            return NextResponse.json({ error: 'ID de pedido inválido' }, { status: 400 });
        }

        const { searchParams } = new URL(request.url);
        const clientId = searchParams.get('clientId');
        const branchId = searchParams.get('branchId');

        const access = await verifyB2BClientAccess(request, clientId, { branchId });
        if (!access.ok) {
            return NextResponse.json({ error: access.error }, { status: access.status });
        }

        const { data: order, error: orderErr } = await access.supabaseAdmin
            .from('orders')
            .select(`
                id,
                sequence_id,
                profile_id,
                created_at,
                delivery_date,
                status,
                type,
                origin_source,
                payment_status,
                purchase_order_number,
                shipping_address,
                special_notes,
                payment_method,
                delivery_slot,
                is_manual_delivery,
                manual_delivery_time,
                manual_delivery_margin,
                manual_delivery_note,
                subtotal,
                tax,
                total,
                total_weight_kg,
                invoice_id,
                billing_cut_id,
                assigned_route_id,
                admin_notes,
                logistics_data,
                document_url,
                profile:profiles(id, company_name, contact_name, contact_phone, phone, nit, address, city, municipality, role, document_type, parent_id, is_corporate_parent, delivery_restrictions, logistics_data, remission_with_prices, needs_crates, crate_balance, parent:parent_id(id, company_name, document_type, remission_with_prices, logistics_data))
            `)
            .eq('id', id)
            .maybeSingle();

        if (orderErr) {
            console.error('[b2b/invoices/[id]] Error fetching order:', orderErr);
            return NextResponse.json({ error: orderErr.message }, { status: 500 });
        }

        if (!order) {
            return NextResponse.json({ error: 'Documento no encontrado' }, { status: 404 });
        }

        if (!access.targetProfileIds.includes(order.profile_id)) {
            return NextResponse.json(
                { error: 'No tienes autorización para consultar este documento' },
                { status: 403 }
            );
        }

        const effectiveDate =
            order.delivery_date && /^\d{4}-\d{2}-\d{2}$/.test(String(order.delivery_date).trim())
                ? String(order.delivery_date).trim()
                : getBogotaDateString(order.created_at);
        const todayBogota = getBogotaDateString();
        const launchCutoffKey = getLaunchCutoffSettingKey(effectiveDate);

        const [itemsRes, billingByOrderRes, billingByIdRes, returnsRes, pqrsRes, settingsRes, splitRes] = await Promise.all([
            access.supabaseAdmin
                .from('order_items')
                .select(`
                    id,
                    product_id,
                    quantity,
                    picked_quantity,
                    unit_price,
                    unit,
                    nickname,
                    variant_label,
                    selected_options,
                    products(id, accounting_id, name, name_en, unit_of_measure, iva_rate, image_url)
                `)
                .eq('order_id', id)
                .order('id', { ascending: true }),
            access.supabaseAdmin
                .from('billing_invoices')
                .select('id, order_id, invoice_number, is_credit_note, total_base, total_tax, total_final, created_at')
                .eq('order_id', id),
            order.invoice_id
                ? access.supabaseAdmin
                      .from('billing_invoices')
                      .select('id, order_id, invoice_number, is_credit_note, total_base, total_tax, total_final, created_at')
                      .eq('id', order.invoice_id)
                : Promise.resolve({ data: [] as any[], error: null }),
            access.supabaseAdmin
                .from('billing_returns')
                .select('id, product_id, quantity_returned, status, reason, credit_note_number, calculated_amount, created_at')
                .eq('order_id', id),
            access.supabaseAdmin
                .from('customer_service_pqrs')
                .select('id, status, category, subject, created_at, resolved_at, resolution_notes')
                .eq('order_id', id)
                .order('created_at', { ascending: false }),
            access.supabaseAdmin
                .from('app_settings')
                .select('key, value')
                .in('key', [
                    'enable_cutoff_rules',
                    'cutoff_hour_public',
                    'allow_sunday_deliveries',
                    'allow_holiday_deliveries',
                    'store_vacation_config',
                    launchCutoffKey,
                ]),
            access.supabaseAdmin
                .from('orders')
                .select('id, logistics_data')
                .in('profile_id', access.targetProfileIds)
                .neq('status', 'cancelled')
                .eq('logistics_data->>is_off_agreement_split', 'true'),
        ]);

        if (itemsRes.error) {
            console.error('[b2b/invoices/[id]] Error fetching items:', itemsRes.error);
            return NextResponse.json({ error: itemsRes.error.message }, { status: 500 });
        }

        const profObj = Array.isArray(order.profile) ? order.profile[0] : order.profile;
        const orderInvoices = billingByOrderRes.data || [];
        const linkedInvoice = (billingByIdRes.data || [])[0] || null;
        const primaryOrderFv = orderInvoices.find(
            (bi: any) => bi.is_credit_note !== true && bi.invoice_number && String(bi.invoice_number).trim().length > 0
        );
        const fallbackLinkedFv =
            linkedInvoice && linkedInvoice.is_credit_note !== true && linkedInvoice.invoice_number
                ? linkedInvoice
                : null;
        const invoiceNumber =
            (primaryOrderFv?.invoice_number || fallbackLinkedFv?.invoice_number || null)
                ? String(primaryOrderFv?.invoice_number || fallbackLinkedFv?.invoice_number).trim()
                : null;

        const billingCreditNotes = orderInvoices.filter((bi: any) => bi.is_credit_note === true);
        const returnsList = returnsRes.data || [];
        const pqrsList = pqrsRes.data || [];
        const orderTotal = Number(order.total ?? order.subtotal ?? 0);

        const { creditNotes, creditNoteTotal, netTotal } = computeOrderCreditNotesAndNet(
            orderTotal,
            billingCreditNotes,
            returnsList
        );
        const { documentKind, isUnpricedOffAgreement } = classifyB2BDocumentKind(
            { ...order, profile: profObj },
            invoiceNumber
        );

        const mergedInvoices = [...orderInvoices];
        if (linkedInvoice && !mergedInvoices.some((b: any) => b.id === linkedInvoice.id)) {
            mergedInvoices.push(linkedInvoice);
        }

        const settingsMap: Record<string, string> = {};
        (settingsRes.data || []).forEach((r: any) => {
            settingsMap[r.key] = r.value;
        });
        const cutoffEnabled = settingsMap.enable_cutoff_rules !== 'false';
        const cutoffHour = parseB2BCutoffHour(settingsMap.cutoff_hour_public);
        const allowSundays = settingsMap.allow_sunday_deliveries === 'true';
        const allowHolidays = settingsMap.allow_holiday_deliveries === 'true';
        const vacationConfig = parseStoreVacationConfig(settingsMap.store_vacation_config);
        const minDeliveryDate = calculateStandardMinDeliveryDate(
            cutoffEnabled,
            cutoffHour,
            allowSundays,
            allowHolidays,
            vacationConfig
        );
        const hasOperationalLaunchCutoff = isOperationalLaunchCutoffActive(settingsMap[launchCutoffKey]);
        const hasLinkedSplitOrder = (splitRes.data || []).some(
            (cand: any) => cand.id !== order.id && getSplitParentOrderId(cand.logistics_data) === order.id
        );

        const selfServiceEdit = evaluateB2BSelfServiceEditability(
            {
                id: order.id,
                sequence_id: order.sequence_id != null ? Number(order.sequence_id) : null,
                status: order.status,
                origin_source: order.origin_source,
                delivery_date: order.delivery_date || null,
                created_at: order.created_at,
                invoice_id: order.invoice_id || primaryOrderFv?.id || null,
                billing_cut_id: order.billing_cut_id || null,
                assigned_route_id: order.assigned_route_id || null,
                payment_method: order.payment_method || null,
                payment_status: order.payment_status || null,
                logistics_data: order.logistics_data || null,
            },
            {
                canOrder: access.canOrder,
                isStaffInspector: access.isStaffInspector,
                todayBogota,
                minDeliveryDate,
                cutoffEnabled,
                cutoffHour,
                allowSundays,
                allowHolidays,
                vacationConfig,
                hasOperationalLaunchCutoff,
                hasLinkedSplitOrder,
            }
        );

        return NextResponse.json({
            invoice: {
                ...order,
                profile: profObj,
                friendly_id: getFriendlyOrderId(order),
                branch_name: profObj?.company_name || null,
                effective_date: effectiveDate,
                shipping_address: order.shipping_address || profObj?.address || null,
                document_kind: documentKind,
                invoice_number: invoiceNumber,
                is_consolidated_invoice: Boolean(!primaryOrderFv && fallbackLinkedFv),
                credit_notes: creditNotes,
                credit_note_total: creditNoteTotal,
                net_total: netTotal,
                is_unpriced_off_agreement: isUnpricedOffAgreement,
                order_items: itemsRes.data || [],
                billing_invoices: mergedInvoices,
                billing_returns: returnsList,
                pqrs: pqrsList,
                pqr_count: pqrsList.length,
                pqr_open_count: pqrsList.filter((p: any) => {
                    const st = String(p.status || '').toLowerCase();
                    return st === 'pending' || st === 'in_progress';
                }).length,
                self_service_edit: selfServiceEdit,
            },
        });
    } catch (err: any) {
        console.error('[b2b/invoices/[id]] Exception:', err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
