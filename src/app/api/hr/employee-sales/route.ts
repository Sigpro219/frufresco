import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifyHrPermission, insertAuditLogSafe } from '@/lib/auth/verifyStaffBearer';
import { createAdminClient } from '@/lib/supabase';
import { getBogotaDateString } from '@/lib/dateUtils';
import { getCollaboratorMonthlyQuota } from '@/lib/hr/employeeQuota';
import { resolveServerProductsBaseCosts } from '@/lib/pricingUtils';
import { captureApiFailure } from '@/lib/telemetry/serverBlackBox';

export const dynamic = 'force-dynamic';

const EMPLOYEE_MODEL_NAME = 'Lista Colaboradores & Segundas';
const AT_COST_MOVEMENT_PREFIX = '[TIENDA INTERNA - AL COSTO]';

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
    source: z.enum(['hr_segundas_sales', 'inventory_movement']).optional().default('hr_segundas_sales'),
});

async function resolveCatalogItemsWithLiveAtCost(
    supabaseAdmin: ReturnType<typeof createAdminClient>,
    modelId: string,
    productIds?: string[]
) {
    let query = supabaseAdmin
        .from('pricing_model_prices')
        .select(`
            product_id,
            price,
            pricing_strategy,
            updated_at,
            products (
                id, name, accounting_id, unit_of_measure, category, parent_id, iva_rate, is_active, show_on_web
            )
        `)
        .eq('model_id', modelId)
        .gt('price', 0);

    if (productIds && productIds.length > 0) {
        query = query.in('product_id', productIds);
    }

    let priceRows: any[] | null = null;
    const res = await query;
    if (res.error && res.error.code === '42703') {
        let fbQuery = supabaseAdmin
            .from('pricing_model_prices')
            .select(`
                product_id,
                price,
                updated_at,
                products (
                    id, name, accounting_id, unit_of_measure, category, parent_id, iva_rate, is_active, show_on_web
                )
            `)
            .eq('model_id', modelId)
            .gt('price', 0);
        if (productIds && productIds.length > 0) {
            fbQuery = fbQuery.in('product_id', productIds);
        }
        const fb = await fbQuery;
        if (fb.error) throw fb.error;
        priceRows = fb.data;
    } else if (res.error) {
        throw res.error;
    } else {
        priceRows = res.data;
    }

    const activeRows = (priceRows || []).filter((r: any) => r.products && r.products.is_active !== false);
    const atCostIds = activeRows
        .filter((r: any) => r.pricing_strategy === 'at_cost')
        .map((r: any) => r.product_id);

    const liveCosts = atCostIds.length > 0
        ? await resolveServerProductsBaseCosts(supabaseAdmin, atCostIds)
        : new Map();

    return activeRows.map((r: any) => {
        const strategy: 'fixed' | 'at_cost' = r.pricing_strategy === 'at_cost' ? 'at_cost' : 'fixed';
        const resolved = strategy === 'at_cost' ? liveCosts.get(r.product_id) : undefined;
        const unitPrice = resolved && resolved.atCostPrice > 0
            ? resolved.atCostPrice
            : Math.round(Number(r.price) || 0);

        return {
            productId: r.product_id,
            accountingId: r.products.accounting_id,
            name: r.products.name || 'Producto',
            unitOfMeasure: r.products.unit_of_measure || 'Kg',
            category: r.products.category || '',
            parentId: r.products.parent_id || null,
            isSegunda: Boolean(r.products.parent_id) || /segund/i.test(String(r.products.name || '')),
            pricingStrategy: strategy,
            affectsInventory: strategy === 'at_cost',
            fixedPriceCop: unitPrice,
            updatedAt: r.updated_at,
        };
    });
}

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
            items = (await resolveCatalogItemsWithLiveAtCost(supabaseAdmin, model.id))
                .sort((a: any, b: any) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
        }

        let sales: any[] = [];
        if (includeHistory) {
            const [sRes, movRes] = await Promise.all([
                supabaseAdmin
                    .from('hr_segundas_sales')
                    .select('*, collaborators(contact_name, document_id)')
                    .order('sale_date', { ascending: false })
                    .order('created_at', { ascending: false })
                    .limit(100),
                supabaseAdmin
                    .from('inventory_movements')
                    .select('id, product_id, quantity, payroll_amount_cop, collaborator_id, notes, created_at, applied_period_id, applied_settlement_id, collaborators(contact_name, document_id), products(name, accounting_id, unit_of_measure)')
                    .eq('reference_type', 'employee_sale')
                    .ilike('notes', `${AT_COST_MOVEMENT_PREFIX}%`)
                    .order('created_at', { ascending: false })
                    .limit(100),
            ]);

            const fixedSales = (!sRes.error && sRes.data ? sRes.data : []).map((s: any) => ({
                ...s,
                source: 'hr_segundas_sales' as const,
                pricingStrategy: 'fixed' as const,
                isSettled: Boolean(s.applied_period_id || s.applied_settlement_id),
            }));

            const atCostSales = (!movRes.error && movRes.data ? movRes.data : []).map((mov: any) => ({
                id: mov.id,
                source: 'inventory_movement' as const,
                pricingStrategy: 'at_cost' as const,
                sale_date: getBogotaDateString(mov.created_at),
                created_at: mov.created_at,
                collaborator_id: mov.collaborator_id,
                collaborators: mov.collaborators,
                product_id: mov.product_id,
                accounting_id: mov.products?.accounting_id != null ? String(mov.products.accounting_id) : null,
                product_name: mov.products?.name || 'Producto',
                quantity: Math.abs(Number(mov.quantity) || 0),
                unit: mov.products?.unit_of_measure || 'Unidad',
                total_cop: Math.round(Number(mov.payroll_amount_cop) || 0),
                voided_at: null,
                isSettled: Boolean(mov.applied_period_id || mov.applied_settlement_id),
            }));

            sales = [...fixedSales, ...atCostSales]
                .sort((a, b) => String(b.sale_date || b.created_at || '').localeCompare(String(a.sale_date || a.created_at || '')))
                .slice(0, 100);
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
        const resolvedCatalog = await resolveCatalogItemsWithLiveAtCost(supabaseAdmin, model.id, productIds);

        const priceMap = new Map<string, {
            price: number;
            name: string;
            accountingId: string | null;
            uom: string;
            pricingStrategy: 'fixed' | 'at_cost';
        }>();
        resolvedCatalog.forEach((row: any) => {
            if (row.fixedPriceCop > 0) {
                priceMap.set(row.productId, {
                    price: row.fixedPriceCop,
                    name: row.name,
                    accountingId: row.accountingId != null ? String(row.accountingId) : null,
                    uom: row.unitOfMeasure || 'Kg',
                    pricingStrategy: row.pricingStrategy,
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
            pricingStrategy: 'fixed' | 'at_cost';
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
                pricingStrategy: official.pricingStrategy,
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

        const fixedLines = resolvedLines.filter((l) => l.pricingStrategy === 'fixed');
        const atCostLines = resolvedLines.filter((l) => l.pricingStrategy === 'at_cost');

        // 1. Escenario 695/699: Ítems 'fixed' escriben EXCLUSIVAMENTE en hr_segundas_sales (0 filas en inventory_movements)
        if (fixedLines.length > 0) {
            const rowsToInsert = fixedLines.map((line) => ({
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
        }

        // 2. Escenario 699: Ítems 'at_cost' escriben EXCLUSIVAMENTE en inventory_movements (Columna N employee_sale, 0 filas en hr_segundas_sales)
        if (atCostLines.length > 0) {
            const { data: whData } = await supabaseAdmin
                .from('warehouses')
                .select('id')
                .eq('is_active', true)
                .eq('is_inventory_enabled', true)
                .order('id', { ascending: true })
                .limit(1)
                .maybeSingle();
            const warehouseId = whData?.id || null;
            const userNoteSuffix = parsed.data.notes ? ` | ${parsed.data.notes}` : '';
            const createdAtIso = `${saleDate}T17:00:00.000Z`;

            const movements = atCostLines.map((line) => ({
                product_id: line.productId,
                warehouse_id: warehouseId,
                quantity: -line.qty,
                type: 'exit',
                reference_type: 'employee_sale',
                reference_id: null,
                payroll_amount_cop: line.lineTotal,
                collaborator_id: collaboratorId,
                created_by: auth.userId,
                notes: `${AT_COST_MOVEMENT_PREFIX} #${line.accountingId || '-'} ${line.name} | Cant: ${line.qty} ${line.uom} | Unit: $${line.unitPrice.toLocaleString('es-CO')} (IVA inc.) | Empleado: ${quota.contactName}${userNoteSuffix}`,
                created_at: createdAtIso,
            }));

            const { error: movErr } = await supabaseAdmin.from('inventory_movements').insert(movements);
            if (movErr) {
                return NextResponse.json({ success: false, error: movErr.message }, { status: 500 });
            }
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
                fixed_lines_count: fixedLines.length,
                at_cost_lines_count: atCostLines.length,
            },
        });

        return NextResponse.json({
            success: true,
            totalCop: totalOrderCop,
            newAvailableCop: Math.max(0, quota.availableCop - totalOrderCop),
            linesCount: resolvedLines.length,
            fixedLinesCount: fixedLines.length,
            atCostLinesCount: atCostLines.length,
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

        if (parsed.data.source === 'inventory_movement') {
            const { data: movRow, error: movFetchErr } = await supabaseAdmin
                .from('inventory_movements')
                .select('id, collaborator_id, payroll_amount_cop, applied_period_id, applied_settlement_id')
                .eq('id', parsed.data.saleId)
                .eq('reference_type', 'employee_sale')
                .ilike('notes', `${AT_COST_MOVEMENT_PREFIX}%`)
                .maybeSingle();

            if (movFetchErr) {
                return NextResponse.json({ success: false, error: movFetchErr.message }, { status: 500 });
            }
            if (!movRow) {
                return NextResponse.json({ success: false, error: 'Venta al costo no encontrada.' }, { status: 404 });
            }
            if (movRow.applied_period_id || movRow.applied_settlement_id) {
                return NextResponse.json(
                    { success: false, error: 'No se puede anular una venta ya liquidada en nómina o liquidación.' },
                    { status: 409 }
                );
            }

            const { error: delErr } = await supabaseAdmin
                .from('inventory_movements')
                .delete()
                .eq('id', parsed.data.saleId);

            if (delErr) {
                return NextResponse.json({ success: false, error: delErr.message }, { status: 500 });
            }

            await insertAuditLogSafe(supabaseAdmin, {
                action: 'HR_AT_COST_SALE_VOIDED',
                module: 'HR',
                collaboratorId: auth.actorCollaboratorId || null,
                collaboratorName: auth.actorName || 'Staff FruFresco',
                details: {
                    movement_id: movRow.id,
                    target_collaborator_id: movRow.collaborator_id,
                    total_cop: movRow.payroll_amount_cop,
                    reason: parsed.data.reason,
                },
            });

            return NextResponse.json({ success: true, voidedId: movRow.id });
        }

        const { data: existingSeg, error: segFetchErr } = await supabaseAdmin
            .from('hr_segundas_sales')
            .select('id, voided_at, applied_period_id, applied_settlement_id')
            .eq('id', parsed.data.saleId)
            .maybeSingle();

        if (segFetchErr) {
            return NextResponse.json({ success: false, error: segFetchErr.message }, { status: 500 });
        }
        if (!existingSeg || existingSeg.voided_at) {
            return NextResponse.json({ success: false, error: 'Venta de segundas no encontrada o ya anulada.' }, { status: 404 });
        }
        if (existingSeg.applied_period_id || existingSeg.applied_settlement_id) {
            return NextResponse.json(
                { success: false, error: 'No se puede anular una venta ya liquidada en nómina o liquidación.' },
                { status: 409 }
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
