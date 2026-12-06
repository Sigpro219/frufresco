import { NextResponse } from 'next/server';
import { verifyStaffBearer, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { getCollaboratorMonthlyQuota } from '@/lib/hr/employeeQuota';

export const dynamic = 'force-dynamic';

const EMPLOYEE_MODEL_NAME = 'Lista Colaboradores & Segundas';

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
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: 'error' in auth ? auth.error : 'No autorizado' }, { status: 'status' in auth ? auth.status : 401 });
        }

        const model = await resolveEmployeePricingModelId(supabaseAdmin);
        if (!model?.id) {
            return NextResponse.json({
                success: true,
                model: null,
                items: [],
                warning: 'No se encontró la lista "Lista Colaboradores & Segundas". Créala en /admin/commercial o ejecuta la migración SQL.',
            });
        }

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

        const items = (priceRows || [])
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

        return NextResponse.json({ success: true, model, items });
    } catch (err: any) {
        console.error('[GET /api/hr/employee-sales]', err);
        return NextResponse.json({ success: false, error: err?.message || 'Error interno' }, { status: 500 });
    }
}

export async function POST(req: Request) {
    try {
        const supabaseAdmin = createAdminClient();
        const auth = await verifyStaffBearer(req, supabaseAdmin);
        if (!auth.ok) {
            return NextResponse.json({ success: false, error: 'error' in auth ? auth.error : 'No autorizado' }, { status: 'status' in auth ? auth.status : 401 });
        }

        const body = await req.json();
        const collaboratorId = String(body?.collaboratorId || '').trim();
        const saleDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body?.saleDate || ''))
            ? String(body.saleDate)
            : getBogotaDateString();
        const items: Array<{ productId: string; quantity: number }> = Array.isArray(body?.items) ? body.items : [];

        if (!collaboratorId) {
            return NextResponse.json({ success: false, error: 'Debe seleccionar un colaborador.' }, { status: 400 });
        }
        if (items.length === 0) {
            return NextResponse.json({ success: false, error: 'Debe agregar al menos un producto.' }, { status: 400 });
        }

        const model = await resolveEmployeePricingModelId(supabaseAdmin);
        if (!model?.id) {
            return NextResponse.json(
                { success: false, error: 'Lista Colaboradores & Segundas no configurada.' },
                { status: 400 }
            );
        }

        const productIds = items.map((i) => i.productId).filter(Boolean);
        const { data: officialPrices, error: opErr } = await supabaseAdmin
            .from('pricing_model_prices')
            .select('product_id, price, products(id, name, unit_of_measure, is_active)')
            .eq('model_id', model.id)
            .in('product_id', productIds);

        if (opErr) {
            return NextResponse.json({ success: false, error: opErr.message }, { status: 500 });
        }

        const priceMap = new Map<string, { price: number; name: string; uom: string }>();
        (officialPrices || []).forEach((row: any) => {
            if (row.products && row.products.is_active !== false && Number(row.price) > 0) {
                priceMap.set(row.product_id, {
                    price: Math.round(Number(row.price)),
                    name: row.products.name || 'Producto',
                    uom: row.products.unit_of_measure || 'Kg',
                });
            }
        });

        let totalOrderCop = 0;
        const resolvedLines: Array<{ productId: string; name: string; uom: string; qty: number; unitPrice: number; lineTotal: number }> = [];

        for (const item of items) {
            const qty = Number(item.quantity);
            if (!Number.isFinite(qty) || qty <= 0) {
                return NextResponse.json({ success: false, error: 'Cantidad inválida en la venta.' }, { status: 400 });
            }
            const official = priceMap.get(item.productId);
            if (!official) {
                return NextResponse.json(
                    { success: false, error: 'Uno de los productos no tiene precio autorizado en Lista Colaboradores & Segundas.' },
                    { status: 400 }
                );
            }
            const lineTotal = Math.round(qty * official.price);
            totalOrderCop += lineTotal;
            resolvedLines.push({
                productId: item.productId,
                name: official.name,
                uom: official.uom,
                qty,
                unitPrice: official.price,
                lineTotal,
            });
        }

        const quota = await getCollaboratorMonthlyQuota(supabaseAdmin, collaboratorId, saleDate);
        if (!quota) {
            return NextResponse.json({ success: false, error: 'Colaborador no encontrado o inactivo.' }, { status: 404 });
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

        const { data: whData } = await supabaseAdmin.from('warehouses').select('id').limit(1).maybeSingle();
        const warehouseId = whData?.id || null;
        const createdAtIso = `${saleDate}T17:00:00.000Z`;

        const movements = resolvedLines.map((line) => ({
            product_id: line.productId,
            warehouse_id: warehouseId,
            quantity: -line.qty,
            type: 'exit',
            reference_type: 'employee_sale',
            payroll_amount_cop: line.lineTotal,
            collaborator_id: collaboratorId,
            created_by: auth.userId,
            notes: `[VENTA SEGUNDAS] Columna N: ${line.qty.toFixed(2)} ${line.uom} | ${line.name} ($${line.unitPrice.toLocaleString('es-CO')}/${line.uom}) | Empleado: ${quota.contactName} (Doc: ${quota.documentId || 'S/N'}) | Valor Nómina: $${line.lineTotal.toLocaleString('es-CO')}`,
            created_at: createdAtIso,
        }));

        let insRes = await supabaseAdmin.from('inventory_movements').insert(movements);
        if (insRes.error && insRes.error.code === '42703') {
            const stripped = movements.map(({ payroll_amount_cop: _a, collaborator_id: _c, ...rest }) => rest);
            insRes = await supabaseAdmin.from('inventory_movements').insert(stripped);
        }

        if (insRes.error) {
            return NextResponse.json({ success: false, error: insRes.error.message }, { status: 500 });
        }

        await insertAuditLogSafe(supabaseAdmin, {
            action: 'HR_INTERNAL_EMPLOYEE_SALE',
            module: 'HR',
            collaboratorId: auth.userId,
            collaboratorName: auth.actorName,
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
    } catch (err: any) {
        console.error('[POST /api/hr/employee-sales]', err);
        return NextResponse.json({ success: false, error: err?.message || 'Error interno' }, { status: 500 });
    }
}
