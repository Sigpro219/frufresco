import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';
import { getFriendlyOrderId } from '@/lib/orderUtils';
import { getBogotaDateString } from '@/lib/dateUtils';
import { isB2BOrderEligibleForNovelty, resolveB2BHumanStatus } from '@/lib/b2b/b2bInvoiceStatus';
import { buildRcaMetadataTag } from '@/lib/rcaTaxonomy';

export const dynamic = 'force-dynamic';

const NoveltySchema = z.object({
    clientId: z.string().uuid('clientId inválido'),
    branchId: z.string().uuid('branchId inválido').nullable().optional(),
    orderId: z.string().uuid('orderId inválido'),
    reportType: z.enum(['product', 'general']),
    category: z.enum(['producto', 'entrega', 'facturacion']).default('producto'),
    orderItemId: z.string().uuid('orderItemId inválido').optional(),
    affectedQty: z.number().positive('affectedQty debe ser mayor a 0').optional(),
    reason: z.string().trim().min(3, 'Motivo requerido').max(200),
    description: z.string().trim().min(5, 'Descripción mínima de 5 caracteres').max(2000),
    photoUrl: z.string().url('photoUrl inválida').nullable().optional(),
});

function isAllowedSupabasePhotoUrl(rawUrl: string): boolean {
    try {
        const parsed = new URL(rawUrl);
        if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
        const supaBase = process.env.NEXT_PUBLIC_SUPABASE_URL;
        if (!supaBase) return true;
        const allowedHost = new URL(supaBase).hostname;
        return parsed.hostname === allowedHost;
    } catch {
        return false;
    }
}

function deriveRcaClassification(reason: string): {
    categoryL1: string;
    subtypeL2: string;
    responsible: string;
} {
    if (reason.includes('montaje') || reason.includes('no solicitado')) {
        return {
            categoryL1: 'error_montaje_pedido',
            subtypeL2: 'sku_equivocado_captura',
            responsible: 'comercial',
        };
    }
    if (reason.includes('Sobremaduro') || reason.includes('Fisiología')) {
        return {
            categoryL1: 'fisiologia_maduracion',
            subtypeL2: 'sobremaduro_blando',
            responsible: 'bodega',
        };
    }
    if (reason.includes('Pudrición') || reason.includes('Fitopatología')) {
        return {
            categoryL1: 'fitopatologia',
            subtypeL2: 'pudricion_origen',
            responsible: 'proveedor',
        };
    }
    if (reason.includes('frío') || reason.includes('Cadena')) {
        return {
            categoryL1: 'cadena_frio',
            subtypeL2: 'dano_por_frio_ennegrecimiento',
            responsible: 'bodega',
        };
    }
    if (reason.includes('Calibre')) {
        return {
            categoryL1: 'calibre_especificacion',
            subtypeL2: 'calibre_fuera_rango',
            responsible: 'proveedor',
        };
    }
    if (reason.includes('Faltante')) {
        return {
            categoryL1: 'error_montaje_pedido',
            subtypeL2: 'unidad_cantidad_errada',
            responsible: 'picking',
        };
    }
    return {
        categoryL1: 'dano_mecanico',
        subtypeL2: 'golpe_magulladura',
        responsible: 'transporte',
    };
}

export async function POST(request: Request) {
    try {
        const rawBody = await request.json().catch(() => null);
        if (!rawBody || typeof rawBody !== 'object') {
            return NextResponse.json({ error: 'Body JSON inválido' }, { status: 400 });
        }

        const parsed = NoveltySchema.safeParse(rawBody);
        if (!parsed.success) {
            const firstIssue = parsed.error.issues[0]?.message || 'Datos inválidos';
            return NextResponse.json({ error: firstIssue }, { status: 400 });
        }

        const input = parsed.data;
        if (input.photoUrl && !isAllowedSupabasePhotoUrl(input.photoUrl)) {
            return NextResponse.json(
                { error: 'La URL de evidencia fotográfica debe pertenecer al almacenamiento oficial' },
                { status: 400 }
            );
        }

        if (input.reportType === 'product' && (!input.orderItemId || !input.affectedQty)) {
            return NextResponse.json(
                { error: 'Debes seleccionar el producto afectado y la cantidad' },
                { status: 400 }
            );
        }

        const access = await verifyB2BClientAccess(request, input.clientId, {
            branchId: input.branchId,
            requireOrderPermission: true,
        });
        if (!access.ok) {
            return NextResponse.json({ error: access.error }, { status: access.status });
        }

        const { data: order, error: orderErr } = await access.supabaseAdmin
            .from('orders')
            .select('id, profile_id, sequence_id, created_at, delivery_date, invoice_id, status, profile:profiles(company_name, contact_name)')
            .eq('id', input.orderId)
            .maybeSingle();

        if (orderErr) {
            console.error('[b2b/novelties] Error loading order:', orderErr);
            return NextResponse.json({ error: orderErr.message }, { status: 500 });
        }

        if (!order) {
            return NextResponse.json({ error: 'Pedido no encontrado' }, { status: 404 });
        }

        if (!access.targetProfileIds.includes(order.profile_id)) {
            return NextResponse.json(
                { error: 'No tienes autorización para reportar novedades sobre este pedido' },
                { status: 403 }
            );
        }

        const effectiveDate =
            order.delivery_date && /^\d{4}-\d{2}-\d{2}$/.test(String(order.delivery_date).trim())
                ? String(order.delivery_date).trim()
                : getBogotaDateString(order.created_at);

        let hasInvoice = Boolean(order.invoice_id);
        let isEligible = isB2BOrderEligibleForNovelty({
            status: order.status,
            effectiveDate,
            hasInvoice,
        });

        if (!isEligible && String(order.status || '').trim().toLowerCase() !== 'cancelled') {
            const { data: invRows } = await access.supabaseAdmin
                .from('billing_invoices')
                .select('id')
                .eq('order_id', order.id)
                .not('is_credit_note', 'is', true)
                .limit(1);
            if (Array.isArray(invRows) && invRows.length > 0) {
                hasInvoice = true;
                isEligible = isB2BOrderEligibleForNovelty({
                    status: order.status,
                    effectiveDate,
                    hasInvoice,
                });
            }
        }

        if (!isEligible) {
            const humanStatus = resolveB2BHumanStatus(order.status);
            return NextResponse.json(
                {
                    error: `El pedido ${getFriendlyOrderId(order)} está en estado "${humanStatus.labelEs}" con entrega programada para ${effectiveDate}. Solo puedes reportar novedades sobre pedidos no cancelados cuya entrega ya esté vigente, en ruta o facturada.`,
                },
                { status: 409 }
            );
        }

        let selectedItem: any = null;
        if (input.reportType === 'product' && input.orderItemId) {
            const { data: itemRow, error: itemErr } = await access.supabaseAdmin
                .from('order_items')
                .select('id, order_id, product_id, quantity, picked_quantity, unit, nickname, products(id, name, unit_of_measure)')
                .eq('id', input.orderItemId)
                .eq('order_id', input.orderId)
                .maybeSingle();

            if (itemErr) {
                console.error('[b2b/novelties] Error loading order_item:', itemErr);
                return NextResponse.json({ error: itemErr.message }, { status: 500 });
            }
            if (!itemRow) {
                return NextResponse.json(
                    { error: 'El producto seleccionado no pertenece al pedido' },
                    { status: 404 }
                );
            }

            const itemProduct = Array.isArray(itemRow.products) ? itemRow.products[0] : itemRow.products;
            const pickedNum = Number(itemRow.picked_quantity || 0);
            const dispatchedQty = pickedNum > 0 ? pickedNum : Number(itemRow.quantity || 0);
            if (Number(input.affectedQty) > dispatchedQty) {
                const unitLabel = itemRow.unit || itemProduct?.unit_of_measure || '';
                return NextResponse.json(
                    {
                        error: `La cantidad afectada no puede superar la cantidad despachada (${dispatchedQty} ${unitLabel}).`,
                    },
                    { status: 400 }
                );
            }
            selectedItem = { ...itemRow, _product: itemProduct };
        }

        const rca = deriveRcaClassification(input.reason);
        const rcaTag = buildRcaMetadataTag({
            categoryL1: rca.categoryL1,
            subtypeL2: rca.subtypeL2,
            responsible: rca.responsible,
            notes: `Radicado desde Portal B2B: ${input.reason}`,
        });

        const profObj = Array.isArray(order.profile) ? order.profile[0] : order.profile;
        const clientLabel = profObj?.company_name || profObj?.contact_name || 'Cliente B2B';
        const friendlyRef = getFriendlyOrderId(order);
        const prodName = selectedItem?._product?.name || selectedItem?.nickname || '';
        const unitLabel = selectedItem?.unit || selectedItem?._product?.unit_of_measure || 'und';

        const subject =
            input.reportType === 'product'
                ? `[Portal B2B] Novedad en ${prodName} - Pedido ${friendlyRef}`
                : `[Portal B2B] Reclamo General - Pedido ${friendlyRef}`;

        const fullDescription =
            input.reportType === 'product'
                ? `Reporte de autoservicio B2B registrado por ${clientLabel}.\n\n• Producto Afectado: ${prodName}\n• Motivo: ${input.reason}\n• Cantidad Reportada: ${input.affectedQty} ${unitLabel}\n• Detalle: ${input.description}\n\n${rcaTag}`
                : `Reporte de autoservicio B2B registrado por ${clientLabel}.\n\n• Categoría: ${input.category}\n• Motivo: ${input.reason}\n• Detalle: ${input.description}\n\n${rcaTag}`;

        const { data: pqrRow, error: pqrErr } = await access.supabaseAdmin
            .from('customer_service_pqrs')
            .insert({
                client_id: order.profile_id,
                order_id: order.id,
                type: 'reclamo',
                category: input.reportType === 'product' ? 'producto' : input.category,
                priority: 'normal',
                subject,
                description: fullDescription,
                primary_photo_url: input.photoUrl || null,
                status: 'pending',
            })
            .select('id')
            .single();

        if (pqrErr || !pqrRow?.id) {
            console.error('[b2b/novelties] Error inserting customer_service_pqrs:', pqrErr);
            return NextResponse.json(
                { error: pqrErr?.message || 'No se pudo registrar la novedad PQRS' },
                { status: 500 }
            );
        }

        let returnId: string | null = null;
        if (input.reportType === 'product' && selectedItem) {
            const returnPayload: Record<string, any> = {
                order_id: order.id,
                product_id: selectedItem.product_id || selectedItem._product?.id,
                quantity_returned: Number(input.affectedQty),
                reason: `[Autoservicio B2B] ${input.reason}: ${input.description}`,
                photo_url: input.photoUrl || null,
                status: 'pending_review',
                pqr_id: pqrRow.id,
            };

            let retRes = await access.supabaseAdmin
                .from('billing_returns')
                .insert(returnPayload)
                .select('id')
                .single();

            if (
                retRes.error &&
                (retRes.error.code === '42703' || String(retRes.error.message || '').includes('pqr_id'))
            ) {
                const { pqr_id: _omit, ...fallbackPayload } = returnPayload;
                retRes = await access.supabaseAdmin
                    .from('billing_returns')
                    .insert(fallbackPayload)
                    .select('id')
                    .single();
            }

            if (retRes.error) {
                console.error('[b2b/novelties] Error inserting billing_returns:', retRes.error);
                return NextResponse.json(
                    { error: retRes.error.message || 'No se pudo registrar la devolución asociada' },
                    { status: 500 }
                );
            }
            returnId = retRes.data?.id || null;
        }

        return NextResponse.json(
            { ok: true, pqrId: pqrRow.id, returnId },
            { status: 201 }
        );
    } catch (err: any) {
        console.error('[b2b/novelties] Exception:', err);
        return NextResponse.json({ error: err.message || 'Error interno' }, { status: 500 });
    }
}
