import { NextResponse } from 'next/server';
import { z } from 'zod';
import { createAdminClient } from '@/lib/supabase';
import { verifyStaffBearer, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { getCollaboratorMonthlyQuota } from '@/lib/hr/employeeQuota';
import { STOREFRONT_CRATE_PRODUCT_ID } from '@/lib/storefront/storefrontContracts';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const CreateEmployeeSaleSchema = z.object({
    orderId: z.string().uuid(),
    sequenceId: z.number().int().positive().nullable().optional(),
    collaboratorId: z.string().uuid(),
    deliveryDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    items: z
        .array(
            z.object({
                productId: z.string().uuid(),
                quantity: z.number().positive(),
                unit: z.string().min(1).max(40),
                unitPrice: z.number().nonnegative(),
            })
        )
        .min(1),
});

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const body = await req.json();
        const parsed = CreateEmployeeSaleSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Payload inválido' },
                { status: 400 }
            );
        }

        const { orderId, sequenceId, collaboratorId, deliveryDate, items } = parsed.data;

        const { data: collab, error: colErr } = await supabaseAdmin
            .from('collaborators')
            .select('id, contact_name, document_id, is_active')
            .eq('id', collaboratorId)
            .maybeSingle();

        if (colErr || !collab || collab.is_active === false) {
            return NextResponse.json(
                { success: false, error: 'Colaborador no encontrado o inactivo' },
                { status: 404 }
            );
        }

        const foodItems = items.filter((it) => it.productId !== STOREFRONT_CRATE_PRODUCT_ID && it.quantity > 0);
        if (foodItems.length === 0) {
            return NextResponse.json({ success: true, movementsCreated: 0 });
        }

        const totalCop = foodItems.reduce((sum, it) => sum + Math.round(it.quantity * it.unitPrice), 0);
        const quota = await getCollaboratorMonthlyQuota(supabaseAdmin, collaboratorId, deliveryDate);
        if (quota && quota.consumedCop + totalCop > quota.monthlyCapCop) {
            return NextResponse.json(
                {
                    success: false,
                    error: `Cupo mensual excedido. Disponible: $${quota.availableCop.toLocaleString('es-CO')} COP.`,
                    code: 'PAYROLL_CAP_EXCEEDED',
                },
                { status: 422 }
            );
        }

        const { data: whData } = await supabaseAdmin
            .from('warehouses')
            .select('id')
            .eq('is_active', true)
            .eq('is_inventory_enabled', true)
            .order('id', { ascending: true })
            .limit(1)
            .maybeSingle();
        const warehouseId = whData?.id || null;
        const orderTag = sequenceId ? `#PED-${sequenceId}` : `#${orderId.slice(0, 6).toUpperCase()}`;
        const deliveryIso = `${deliveryDate}T17:00:00.000Z`;
        const docLabel = collab.document_id || 'S/N';

        const movements = foodItems.map((it) => {
            const lineTotal = Math.round(it.quantity * it.unitPrice);
            return {
                product_id: it.productId,
                warehouse_id: warehouseId,
                quantity: -it.quantity,
                type: 'exit',
                reference_type: 'employee_sale',
                reference_id: orderId,
                payroll_amount_cop: lineTotal,
                collaborator_id: collaboratorId,
                created_by: auth.userId,
                notes: `[VENTA NÓMINA HOGAR] Pedido ${orderTag} | Columna N: ${it.quantity.toFixed(2)} ${it.unit} | Empleado: ${collab.contact_name} (Doc: ${docLabel}) | Valor Nómina: $${lineTotal.toLocaleString('es-CO')}`,
                created_at: deliveryIso,
            };
        });

        const { error: insErr } = await supabaseAdmin.from('inventory_movements').insert(movements);
        if (insErr) {
            return NextResponse.json({ success: false, error: insErr.message }, { status: 500 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'ORDER_CREATE_EMPLOYEE_SALE',
            module: 'HR',
            collaboratorId: auth.collaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: {
                order_id: orderId,
                target_collaborator_id: collaboratorId,
                total_cop: totalCop,
                movements_count: movements.length,
            },
        });

        return NextResponse.json({ success: true, movementsCreated: movements.length });
    } catch (err) {
        return captureApiFailure(err, '/api/orders/create-employee-sale', { module: 'orders/create-employee-sale' });
    }
}
