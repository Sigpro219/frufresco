import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { getCollaboratorMonthlyQuota } from '@/lib/hr/employeeQuota';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const EMPLOYEE_MODEL_NAME = 'Lista Colaboradores & Segundas';

const PostSegundasSchema = z.object({
    collaboratorId: z.string().uuid(),
    saleDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
    notes: z.string().max(400).optional(),
    items: z
        .array(
            z.object({
                productId: z.string().uuid(),
                quantity: z.number().positive(),
            })
        )
        .min(1),
});

const VoidSegundasSchema = z.object({
    saleId: z.string().uuid(),
    reason: z.string().trim().min(3, 'Debe indicar el motivo de anulación.'),
});

async function resolveEmployeePricingModelId(supabaseAdmin: ReturnType<typeof createAdminClient>) {
    const res = await supabaseAdmin
        .from('pricing_models')
        .select('id, name, pricing_mode')
        .or(`pricing_mode.eq.manual_fixed,name.eq.${EMPLOYEE_MODEL_NAME}`)
        .limit(1)
        .maybeSingle();

    if (res.error && res.error.code === '42703') {
        const fb = await supabaseAdmin
            .from('pricing_models')
            .select('id, name')
            .eq('name', EMPLOYEE_MODEL_NAME)
            .limit(1)
            .maybeSingle();
        return fb.data;
    }
    return res.data;
}

export async function GET(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'read');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const { searchParams } = new URL(req.url);
        const includeHistory = searchParams.get('includeHistory') === 'true';

        const model = await resolveEmployeePricingModelId(supabaseAdmin);
        let items: any[] = [];
        let warning: string | undefined;

        if (!model?.id) {
            warning = 'No se encontró la lista "Lista Colaboradores & Segundas". Créala en /admin/commercial.';
        } else {
            const { data: priceRows, error: pErr } = await supabaseAdmin
                .from('pricing_model_prices')
                .select(`
                    product_id,
                    price,
                    updated_at,
                    products (
                        id, name, accounting_id, unit_of_measure, category, parent_id, is_active, show_on_web
                    )
                `)
                .eq('model_id', model.id)
                .gt('price', 0);

            if (pErr) {
                return NextResponse.json({ success: false, error: pErr.message }, { status: 500 });
            }

            items = (priceRows || [])
                .filter((r: any) => r.products && r.products.is_active !== false)
                .map((r: any) => ({
                    productId: r.product_id,
                    accountingId: r.products.accounting_id,
                    name: r.products.name,
                    unitOfMeasure: r.products.unit_of_measure || 'Kg',
                    category: r.products.category || '',
                    parentId: r.products.parent_id || null,
                    isSegunda: Boolean(r.products.parent_id) || /segund/i.test(String(r.products.name || '')),
                    fixedPriceCop: Math.round(Number(r.price) || 0),
                    updatedAt: r.updated_at,
                }))
                .sort((a: any, b: any) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
        }

        let sales: any[] = [];
        if (includeHistory) {
            const sRes = await supabaseAdmin
                .from('hr_segundas_sales')
                .select('*, collaborators(contact_name, document_id)')
                .order('sale_date', { ascending: false })
                .order('created_at', { ascending: false })
                .limit(100);
            if (!sRes.error && sRes.data) {
                sales = sRes.data;
            }
        }

        return NextResponse.json({ success: true, model: model || null, items, sales, warning });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/employee-sales', { module: 'hr/employee-sales' });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'operate');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const body = await req.json();
        const parsed = PostSegundasSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Datos inválidos' },
                { status: 400 }
            );
        }

        const collaboratorId = parsed.data.collaboratorId;
        const saleDate = parsed.data.saleDate || getBogotaDateString();
        const items = parsed.data.items;

        const model = await resolveEmployeePricingModelId(supabaseAdmin);
        if (!model?.id) {
            return NextResponse.json(
                { success: false, error: 'Lista Colaboradores & Segundas no configurada.' },
                { status: 400 }
            );
        }

        const productIds = items.map((i) => i.productId);
        const { data: officialPrices, error: opErr } = await supabaseAdmin
            .from('pricing_model_prices')
            .select('product_id, price, products(id, name, accounting_id, unit_of_measure, is_active)')
            .eq('model_id', model.id)
            .in('product_id', productIds);

        if (opErr) {
            return NextResponse.json({ success: false, error: opErr.message }, { status: 500 });
        }

        const priceMap = new Map<string, { price: number; name: string; accountingId: string | null; uom: string }>();
        (officialPrices || []).forEach((row: any) => {
            if (row.products && row.products.is_active !== false && Number(row.price) > 0) {
                priceMap.set(row.product_id, {
                    price: Math.round(Number(row.price)),
                    name: row.products.name || 'Producto',
                    accountingId: row.products.accounting_id != null ? String(row.products.accounting_id) : null,
                    uom: row.products.unit_of_measure || 'Kg',
                });
            }
        });

        let totalOrderCop = 0;
        const resolvedLines: Array<{
            productId: string;
            accountingId: string | null;
            name: string;
            uom: string;
            qty: number;
            unitPrice: number;
            lineTotal: number;
        }> = [];

        for (const item of items) {
            const official = priceMap.get(item.productId);
            if (!official) {
                return NextResponse.json(
                    { success: false, error: 'Uno de los productos no tiene precio autorizado en Lista Colaboradores & Segundas.' },
                    { status: 400 }
                );
            }
            const lineTotal = Math.round(item.quantity * official.price);
            totalOrderCop += lineTotal;
            resolvedLines.push({
                productId: item.productId,
                accountingId: official.accountingId,
                name: official.name,
                uom: official.uom,
                qty: item.quantity,
                unitPrice: official.price,
                lineTotal,
            });
        }

        const quota = await getCollaboratorMonthlyQuota(supabaseAdmin, collaboratorId, saleDate);
        if (!quota) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado, inactivo o sin nómina habilitada.' }, { status: 404 });
        }
        if (quota.consumedCop + totalOrderCop > quota.monthlyCapCop) {
            return NextResponse.json(
                {
                    success: false,
                    error: `Cupo mensual excedido. Disponible: $${quota.availableCop.toLocaleString('es-CO')} COP, Venta: $${totalOrderCop.toLocaleString('es-CO')} COP.`,
                    code: 'PAYROLL_CAP_EXCEEDED',
                    availableCop: quota.availableCop,
                    monthlyCapCop: quota.monthlyCapCop,
                },
                { status: 422 }
            );
        }

        // Escenario 695 Bloque 4: Tienda Interna de Segundas escribe EXCLUSIVAMENTE en hr_segundas_sales (0 filas en inventory_movements)
        const rowsToInsert = resolvedLines.map((line) => ({
            collaborator_id: collaboratorId,
            sale_date: saleDate,
            product_id: line.productId,
            accounting_id: line.accountingId,
            product_name: line.name,
            quantity: line.qty,
            unit: line.uom,
            unit_price_cop: line.unitPrice,
            total_cop: line.lineTotal,
            notes: parsed.data.notes || null,
            created_by: auth.userId,
        }));

        const { error: insErr } = await supabaseAdmin
            .from('hr_segundas_sales')
            .insert(rowsToInsert);

        if (insErr) {
            return NextResponse.json({ success: false, error: insErr.message }, { status: 500 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_SEGUNDAS_SALE_CREATED',
            module: 'HR',
            collaboratorId: auth.actorCollaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: {
                target_collaborator_id: collaboratorId,
                target_collaborator_name: quota.contactName,
                sale_date: saleDate,
                total_cop: totalOrderCop,
                lines_count: resolvedLines.length,
            },
        });

        return NextResponse.json({
            success: true,
            totalCop: totalOrderCop,
            newAvailableCop: Math.max(0, quota.availableCop - totalOrderCop),
            linesCount: resolvedLines.length,
        });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/employee-sales', { module: 'hr/employee-sales' });
    }
}

export async function DELETE(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyHrPermission(req, supabaseAdmin, 'manage_payroll');
        if (!auth.ok) {
            return NextResponse.json(
                { success: false, error: auth.error || 'No autorizado' },
                { status: auth.status || 401 }
            );
        }

        const body = await req.json();
        const parsed = VoidSegundasSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { success: false, error: parsed.error.issues[0]?.message || 'Datos inválidos' },
                { status: 400 }
            );
        }

        const { data: updated, error: updErr } = await supabaseAdmin
            .from('hr_segundas_sales')
            .update({
                voided_at: new Date().toISOString(),
                voided_by: auth.userId,
                void_reason: parsed.data.reason,
            })
            .eq('id', parsed.data.saleId)
            .is('voided_at', null)
            .select('id, collaborator_id, total_cop')
            .maybeSingle();

        if (updErr) {
            return NextResponse.json({ success: false, error: updErr.message }, { status: 500 });
        }
        if (!updated) {
            return NextResponse.json({ success: false, error: 'Venta de segundas no encontrada o ya anulada.' }, { status: 404 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_SEGUNDAS_SALE_VOIDED',
            module: 'HR',
            collaboratorId: auth.actorCollaboratorId || null,
            collaboratorName: auth.actorName || 'Staff FruFresco',
            details: {
                sale_id: updated.id,
                target_collaborator_id: updated.collaborator_id,
                total_cop: updated.total_cop,
                reason: parsed.data.reason,
            },
        });

        return NextResponse.json({ success: true, voidedId: updated.id });
    } catch (err) {
        return captureApiFailure(err, '/api/hr/employee-sales', { module: 'hr/employee-sales' });
    }
}
