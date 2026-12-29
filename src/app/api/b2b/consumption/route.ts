import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyB2BClientAccess } from '@/lib/b2b/b2bAuthServer';
import { computeLineWeightKg, normalizeCanonicalUnit } from '@/lib/orders/unitConversionEngine';
import { addBogotaDays, getBogotaDateString } from '@/lib/dateUtils';
import { GENERAL_INSTITUCIONAL_ID } from '@/lib/pricingUtils';
import {
    classifyB2BDocumentKind,
    computeOrderCreditNotesAndNet,
} from '@/lib/b2b/b2bInvoiceStatus';
import {
    DEFAULT_B2B_CONSUMPTION_KPIS,
    type B2BConsumptionBranchSummary,
    type B2BConsumptionCategorySummary,
    type B2BConsumptionDocScope,
    type B2BConsumptionTimeRange,
} from '@/lib/b2b/b2bDashboardTypes';
import {
    aggregateConsumptionHistory,
    computeAvgDaysBetweenDates,
    computeParetoAbcProducts,
    isConsolidatedBulkBillingOrder,
    resolveCategoryDisplayName,
    resolveConsumptionGranularity,
    type DailyConsumptionBucket,
    type RawParetoProductInput,
} from '@/lib/b2b/b2bConsumptionAnalytics';

export const dynamic = 'force-dynamic';

const PAGE_SIZE = 1000;
const CHUNK_SIZE = 50;
const DATE_ONLY_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseTimeRange(raw: string | null): B2BConsumptionTimeRange {
    if (raw === '30days' || raw === '3months' || raw === '1year' || raw === 'all') {
        return raw;
    }
    return 'all';
}

function parseDocScope(raw: string | null): B2BConsumptionDocScope {
    return raw === 'invoiced' ? 'invoiced' : 'remissioned';
}

async function fetchAllPaginated<T = any>(
    buildPageQuery: (from: number, to: number) => any
): Promise<{ data: T[]; error: any }> {
    const all: T[] = [];
    let from = 0;
    while (true) {
        const to = from + PAGE_SIZE - 1;
        const { data, error } = await buildPageQuery(from, to);
        if (error) return { data: all, error };
        const rows = (data || []) as T[];
        all.push(...rows);
        if (rows.length < PAGE_SIZE) break;
        from += PAGE_SIZE;
    }
    return { data: all, error: null };
}

async function fetchPaginatedInChunks<T = any>(
    supabaseAdmin: SupabaseClient,
    table: string,
    selectCols: string,
    inCol: string,
    ids: string[],
    chunkSize: number = CHUNK_SIZE
): Promise<{ data: T[]; error: any }> {
    if (ids.length === 0) return { data: [], error: null };
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += chunkSize) {
        chunks.push(ids.slice(i, i + chunkSize));
    }

    const results = await Promise.all(
        chunks.map((chunk) =>
            fetchAllPaginated<T>((from, to) =>
                supabaseAdmin
                    .from(table)
                    .select(selectCols)
                    .in(inCol, chunk)
                    .order('id', { ascending: true })
                    .range(from, to)
            )
        )
    );

    const firstError = results.find((r) => r.error)?.error || null;
    return {
        data: results.flatMap((r) => r.data),
        error: firstError,
    };
}

function emptyResponse(
    isMultiBranchScope: boolean,
    excludedBulkCount: number = 0,
    excludedBulkCop: number = 0
) {
    return NextResponse.json({
        history: [],
        granularity: 'day' as const,
        dateRange: { from: null, to: null },
        paretoProducts: [],
        byCategory: [],
        byBranch: [],
        isMultiBranchScope,
        kpis: {
            ...DEFAULT_B2B_CONSUMPTION_KPIS,
            excludedBulkCount,
            excludedBulkCop: Math.round(excludedBulkCop),
        },
    });
}

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const clientId = searchParams.get('clientId');
        const branchId = searchParams.get('branchId');
        const timeRange = parseTimeRange(searchParams.get('timeRange'));
        const docScope = parseDocScope(searchParams.get('docScope'));
        const includeBranches = searchParams.get('includeBranches') !== 'false';
        const includeItems = searchParams.get('includeItems') === 'true';

        const access = await verifyB2BClientAccess(request, clientId, { branchId });
        if (!access.ok) {
            return NextResponse.json({ error: access.error }, { status: access.status });
        }

        const supabaseAdmin = access.supabaseAdmin;
        const targetClientId = access.effectiveProfileId;
        const clientIds = includeBranches ? access.targetProfileIds : [targetClientId];
        const isMultiBranchScope = access.targetProfileIds.length > 1;

        const todayBogota = getBogotaDateString();
        const daysLimit =
            timeRange === '30days' ? 30 : timeRange === '3months' ? 90 : timeRange === '1year' ? 365 : 99999;
        const cutoffDateStr = timeRange === 'all' ? '' : addBogotaDays(todayBogota, -daysLimit);

        const ordersSelect = `
            id,
            sequence_id,
            profile_id,
            created_at,
            delivery_date,
            status,
            type,
            origin_source,
            total,
            subtotal,
            invoice_id,
            admin_notes,
            logistics_data,
            profile:profiles(id, company_name, razon_social, role, document_type, pricing_model_id, parent_id, is_corporate_parent, logistics_data)
        `;

        const dateOrFilter =
            timeRange === 'all'
                ? `delivery_date.is.null,delivery_date.lte.${todayBogota}`
                : `delivery_date.is.null,and(delivery_date.gte.${cutoffDateStr},delivery_date.lte.${todayBogota})`;

        const [ordersRes, genPricesRes] = await Promise.all([
            fetchAllPaginated<any>((from, to) =>
                supabaseAdmin
                    .from('orders')
                    .select(ordersSelect)
                    .in('profile_id', clientIds)
                    .neq('status', 'draft')
                    .neq('status', 'cancelled')
                    .or(dateOrFilter)
                    .order('delivery_date', { ascending: true })
                    .order('id', { ascending: true })
                    .range(from, to)
            ),
            fetchAllPaginated<{ product_id: string; price: number }>((from, to) =>
                supabaseAdmin
                    .from('pricing_model_prices')
                    .select('product_id, price')
                    .eq('model_id', GENERAL_INSTITUCIONAL_ID)
                    .order('product_id', { ascending: true })
                    .range(from, to)
            ),
        ]);

        if (ordersRes.error) {
            console.error('Error fetching B2B orders for consumption:', ordersRes.error);
            return NextResponse.json({ error: ordersRes.error.message }, { status: 500 });
        }
        if (genPricesRes.error) {
            console.error('Error fetching reference pricing_model_prices for consumption:', genPricesRes.error);
            return NextResponse.json({ error: genPricesRes.error.message }, { status: 500 });
        }

        const candidateOrders = (ordersRes.data || []).filter((o: any) => {
            const rawDel = o.delivery_date ? String(o.delivery_date).trim() : '';
            const hasExplicitDeliveryDate = DATE_ONLY_RE.test(rawDel);
            const effectiveDate = hasExplicitDeliveryDate
                ? rawDel
                : getBogotaDateString(o.created_at);
            if (!effectiveDate) return false;
            if (effectiveDate > todayBogota) return false;
            if (cutoffDateStr && effectiveDate < cutoffDateStr) return false;
            o.__effectiveDate = effectiveDate;
            o.__hasExplicitDeliveryDate = hasExplicitDeliveryDate;
            return true;
        });

        if (candidateOrders.length === 0) {
            return emptyResponse(isMultiBranchScope);
        }

        const genPriceMap: Record<string, number> = {};
        (genPricesRes.data || []).forEach((gp) => {
            if (gp.price && Number(gp.price) > 0) {
                genPriceMap[gp.product_id] = Number(gp.price);
            }
        });

        const orderIds = candidateOrders.map((o: any) => o.id).filter(Boolean) as string[];
        const linkedInvoiceIds = Array.from(
            new Set(candidateOrders.map((o: any) => o.invoice_id).filter(Boolean))
        ) as string[];

        const [itemsRes, invoicesByOrderRes, invoicesByIdRes, returnsRes] = await Promise.all([
            fetchPaginatedInChunks<any>(
                supabaseAdmin,
                'order_items',
                'id, product_id, order_id, quantity, unit, unit_price, nickname, products(id, accounting_id, name, name_en, unit_of_measure, weight_kg, image_url, category)',
                'order_id',
                orderIds
            ),
            fetchPaginatedInChunks<any>(
                supabaseAdmin,
                'billing_invoices',
                'id, order_id, invoice_number, is_credit_note, total_final',
                'order_id',
                orderIds
            ),
            fetchPaginatedInChunks<any>(
                supabaseAdmin,
                'billing_invoices',
                'id, order_id, invoice_number, is_credit_note, total_final',
                'id',
                linkedInvoiceIds
            ),
            fetchPaginatedInChunks<any>(
                supabaseAdmin,
                'billing_returns',
                'id, order_id, status, credit_note_number, calculated_amount',
                'order_id',
                orderIds
            ),
        ]);

        if (itemsRes.error) {
            console.error('Error fetching B2B order items for consumption:', itemsRes.error);
            return NextResponse.json({ error: itemsRes.error.message }, { status: 500 });
        }
        if (invoicesByOrderRes.error) {
            console.error('Error fetching billing_invoices by order_id for consumption:', invoicesByOrderRes.error);
            return NextResponse.json({ error: invoicesByOrderRes.error.message }, { status: 500 });
        }
        if (invoicesByIdRes.error) {
            console.error('Error fetching billing_invoices by id for consumption:', invoicesByIdRes.error);
            return NextResponse.json({ error: invoicesByIdRes.error.message }, { status: 500 });
        }
        if (returnsRes.error) {
            console.error('Error fetching billing_returns for consumption:', returnsRes.error);
            return NextResponse.json({ error: returnsRes.error.message }, { status: 500 });
        }

        const itemsByOrder = new Map<string, any[]>();
        for (const it of itemsRes.data || []) {
            const list = itemsByOrder.get(it.order_id) || [];
            list.push(it);
            itemsByOrder.set(it.order_id, list);
        }

        const invoicesByOrder = new Map<string, any[]>();
        for (const bi of invoicesByOrderRes.data || []) {
            if (!bi.order_id) continue;
            const list = invoicesByOrder.get(bi.order_id) || [];
            list.push(bi);
            invoicesByOrder.set(bi.order_id, list);
        }

        const invoicesById = new Map<string, any>();
        for (const bi of invoicesByIdRes.data || []) {
            if (bi.id) invoicesById.set(bi.id, bi);
        }

        const returnsByOrder = new Map<string, any[]>();
        for (const ret of returnsRes.data || []) {
            if (!ret.order_id) continue;
            const list = returnsByOrder.get(ret.order_id) || [];
            list.push(ret);
            returnsByOrder.set(ret.order_id, list);
        }

        let grossCop = 0;
        let creditNotesCop = 0;
        let netCop = 0;
        let totalKg = 0;
        let netSavingsRaw = 0;
        let invoicedOrdersCount = 0;
        let invoicedCop = 0;
        let totalLinesCount = 0;
        let pricedAgreementLinesCount = 0;
        let excludedBulkCount = 0;
        let excludedBulkCop = 0;

        const effectiveOrders: any[] = [];
        const includedItems: any[] = [];
        const dailyBucketMap = new Map<string, DailyConsumptionBucket>();
        const branchMap = new Map<string, { profileId: string; branchName: string; totalCop: number; totalKg: number; ordersCount: number }>();
        const categoryMap = new Map<string, { categoryCode: string; category: string; totalCop: number; totalKg: number; productIds: Set<string> }>();
        const productMap = new Map<string, RawParetoProductInput & { orderIds: Set<string> }>();

        for (const ord of candidateOrders) {
            const profObj = Array.isArray(ord.profile) ? ord.profile[0] : ord.profile;
            const orderInvoices = invoicesByOrder.get(ord.id) || [];
            const linkedInvoice = ord.invoice_id ? invoicesById.get(ord.invoice_id) || null : null;

            const primaryOrderFv = orderInvoices.find(
                (bi) => bi.is_credit_note !== true && bi.invoice_number && String(bi.invoice_number).trim().length > 0
            );
            const fallbackLinkedFv =
                linkedInvoice && linkedInvoice.is_credit_note !== true && linkedInvoice.invoice_number
                    ? linkedInvoice
                    : null;

            const invoiceNumberRaw =
                primaryOrderFv?.invoice_number || fallbackLinkedFv?.invoice_number || null;
            const invoiceNumber = invoiceNumberRaw ? String(invoiceNumberRaw).trim() : null;

            const { documentKind, isUnpricedOffAgreement } = classifyB2BDocumentKind(
                {
                    ...ord,
                    profile: profObj,
                },
                invoiceNumber
            );

            if (documentKind === 'gift' || documentKind === 'replacement') {
                continue;
            }

            const hasValidInvoice = Boolean(invoiceNumber && invoiceNumber.length > 0);
            if (docScope === 'invoiced' && documentKind !== 'invoice') {
                continue;
            }

            const orderItems = itemsByOrder.get(ord.id) || [];
            const precomputedOrderTotal =
                ord.total !== null && ord.total !== undefined
                    ? Number(ord.total)
                    : orderItems.reduce(
                          (sum: number, it: any) => sum + Number(it.quantity || 0) * Number(it.unit_price || 0),
                          0
                      );
            const billingCreditNotes = orderInvoices.filter((bi) => bi.is_credit_note === true);
            const orderReturns = returnsByOrder.get(ord.id) || [];
            const { creditNoteTotal, netTotal } = computeOrderCreditNotesAndNet(
                precomputedOrderTotal,
                billingCreditNotes,
                orderReturns
            );

            const isBulkBilling = isConsolidatedBulkBillingOrder({
                originSource: ord.origin_source,
                status: ord.status,
                hasValidInvoice,
                itemCount: orderItems.length,
                createdAt: ord.created_at,
                effectiveDate: ord.__effectiveDate,
                hasExplicitDeliveryDate: ord.__hasExplicitDeliveryDate,
                logisticsData: ord.logistics_data,
            });

            if (docScope === 'remissioned' && isBulkBilling) {
                excludedBulkCount += 1;
                excludedBulkCop += netTotal;
                continue;
            }

            effectiveOrders.push(ord);

            let orderKg = 0;

            for (const it of orderItems) {
                if (includeItems) includedItems.push(it);
                const qty = Number(it.quantity || 0);
                const unitPrice = Number(it.unit_price || 0);
                const p = Array.isArray(it.products) ? it.products[0] : it.products;
                const pId = it.product_id || p?.id;

                const lineKg = computeLineWeightKg({
                    quantity: qty,
                    billingUnit: it.unit || p?.unit_of_measure || 'Kg',
                    productUnitOfMeasure: p?.unit_of_measure || 'Kg',
                    productWeightKg: p?.weight_kg ?? null,
                });

                const lineRevenue = qty * unitPrice;
                orderKg += lineKg;
                totalKg += lineKg;

                totalLinesCount++;
                if (unitPrice > 0 && !isUnpricedOffAgreement) {
                    pricedAgreementLinesCount++;
                }

                if (pId && unitPrice > 0 && genPriceMap[pId] > 0) {
                    const itemNormUnit = normalizeCanonicalUnit(it.unit || p?.unit_of_measure || 'Kg');
                    const prodNormUnit = normalizeCanonicalUnit(p?.unit_of_measure || 'Kg');
                    if (itemNormUnit === prodNormUnit) {
                        netSavingsRaw += qty * (genPriceMap[pId] - unitPrice);
                    }
                }

                if (pId) {
                    const rawCatCode = String(p?.category || 'General').trim() || 'General';
                    const catDisplay = resolveCategoryDisplayName(rawCatCode);
                    const catEntry = categoryMap.get(catDisplay) || {
                        categoryCode: rawCatCode,
                        category: catDisplay,
                        totalCop: 0,
                        totalKg: 0,
                        productIds: new Set<string>(),
                    };
                    catEntry.totalCop += lineRevenue;
                    catEntry.totalKg += lineKg;
                    catEntry.productIds.add(pId);
                    categoryMap.set(catDisplay, catEntry);

                    let prodEntry = productMap.get(pId);
                    if (!prodEntry) {
                        prodEntry = {
                            id: pId,
                            accounting_id: p?.accounting_id ?? null,
                            name: p?.name || it.nickname || 'Producto',
                            image: p?.image_url || '',
                            unit: p?.unit_of_measure || 'Kg',
                            categoryCode: rawCatCode,
                            totalQuantity: 0,
                            totalKg: 0,
                            totalRevenue: 0,
                            ordersCount: 0,
                            orderIds: new Set<string>(),
                            product: p
                                ? {
                                      id: p.id,
                                      accounting_id: p.accounting_id ?? null,
                                      name: p.name,
                                      name_en: p.name_en ?? null,
                                      unit_of_measure: p.unit_of_measure || 'Kg',
                                      image_url: p.image_url ?? null,
                                      category: p.category ?? null,
                                  }
                                : {
                                      id: pId,
                                      accounting_id: null,
                                      name: it.nickname || 'Producto',
                                      unit_of_measure: it.unit || 'Kg',
                                  },
                        };
                        productMap.set(pId, prodEntry);
                    }
                    prodEntry.totalQuantity += qty;
                    prodEntry.totalKg += lineKg;
                    prodEntry.totalRevenue += lineRevenue;
                    prodEntry.orderIds.add(ord.id);
                }
            }

            const orderTotal = precomputedOrderTotal;

            grossCop += Math.max(0, orderTotal);
            creditNotesCop += creditNoteTotal;
            netCop += netTotal;

            if (hasValidInvoice) {
                invoicedOrdersCount++;
                invoicedCop += netTotal;
            }

            const dateStr = ord.__effectiveDate as string;
            const existingDay = dailyBucketMap.get(dateStr) || {
                rawDate: dateStr,
                cop: 0,
                kg: 0,
                ordersCount: 0,
                hasBulkImport: false,
            };
            existingDay.cop += netTotal;
            existingDay.kg += orderKg;
            existingDay.ordersCount += 1;
            existingDay.hasBulkImport = existingDay.hasBulkImport || isBulkBilling;
            dailyBucketMap.set(dateStr, existingDay);

            const branchIdKey = ord.profile_id || targetClientId;
            const branchName = profObj?.company_name || profObj?.razon_social || 'Sede';
            const branchEntry = branchMap.get(branchIdKey) || {
                profileId: branchIdKey,
                branchName,
                totalCop: 0,
                totalKg: 0,
                ordersCount: 0,
            };
            branchEntry.totalCop += netTotal;
            branchEntry.totalKg += orderKg;
            branchEntry.ordersCount += 1;
            branchMap.set(branchIdKey, branchEntry);
        }

        if (effectiveOrders.length === 0) {
            return emptyResponse(isMultiBranchScope, excludedBulkCount, excludedBulkCop);
        }

        const dailyBuckets = Array.from(dailyBucketMap.values()).sort((a, b) =>
            a.rawDate.localeCompare(b.rawDate)
        );
        const granularity = resolveConsumptionGranularity(timeRange, dailyBuckets.length);
        const history = aggregateConsumptionHistory(dailyBuckets, granularity);

        const rawParetoInputs: RawParetoProductInput[] = Array.from(productMap.values()).map((p) => ({
            id: p.id,
            accounting_id: p.accounting_id,
            name: p.name,
            image: p.image,
            unit: p.unit,
            categoryCode: p.categoryCode,
            totalQuantity: p.totalQuantity,
            totalKg: p.totalKg,
            totalRevenue: p.totalRevenue,
            ordersCount: p.orderIds.size,
            product: p.product,
        }));

        const totalItemsRevenue = rawParetoInputs.reduce((s, p) => s + p.totalRevenue, 0);
        const paretoProducts = computeParetoAbcProducts(rawParetoInputs, totalItemsRevenue, totalKg);

        const byCategory: B2BConsumptionCategorySummary[] = Array.from(categoryMap.values())
            .map((c) => ({
                categoryCode: c.categoryCode,
                category: c.category,
                totalCop: Math.round(c.totalCop),
                totalKg: Math.round(c.totalKg * 100) / 100,
                sharePct: totalItemsRevenue > 0 ? (c.totalCop / totalItemsRevenue) * 100 : 0,
                productsCount: c.productIds.size,
            }))
            .sort((a, b) => b.totalCop - a.totalCop);

        const byBranch: B2BConsumptionBranchSummary[] = Array.from(branchMap.values())
            .map((b) => ({
                profileId: b.profileId,
                branchName: b.branchName,
                totalCop: Math.round(b.totalCop),
                totalKg: Math.round(b.totalKg * 100) / 100,
                ordersCount: b.ordersCount,
                avgPricePerKg: b.totalKg > 0 ? Math.round(b.totalCop / b.totalKg) : 0,
                sharePct: netCop > 0 ? (b.totalCop / netCop) * 100 : 0,
            }))
            .sort((a, b) => b.totalCop - a.totalCop);

        const classACount = paretoProducts.filter((p) => p.paretoClass === 'A').length;
        const classBCount = paretoProducts.filter((p) => p.paretoClass === 'B').length;
        const classCCount = paretoProducts.filter((p) => p.paretoClass === 'C').length;

        const distinctDates = dailyBuckets.map((d) => d.rawDate);
        const avgDaysBetweenOrders = computeAvgDaysBetweenDates(distinctDates);
        const lastOrderDate = distinctDates.length > 0 ? distinctDates[distinctDates.length - 1] : null;
        const firstOrderDate = distinctDates.length > 0 ? distinctDates[0] : null;

        const totalOrders = effectiveOrders.length;
        const roundedNetCop = Math.round(netCop);
        const roundedTotalKg = Math.round(totalKg * 100) / 100;
        const avgPrice = roundedTotalKg > 0 ? Math.round(roundedNetCop / roundedTotalKg) : 0;
        const avgTicket = totalOrders > 0 ? Math.round(roundedNetCop / totalOrders) : 0;
        const agreementCoveragePct =
            totalLinesCount > 0 ? Math.round((pricedAgreementLinesCount / totalLinesCount) * 1000) / 10 : 100;
        const totalSavingsCop = Math.max(0, Math.round(netSavingsRaw));

        return NextResponse.json({
            history,
            granularity,
            dateRange: {
                from: cutoffDateStr || firstOrderDate,
                to: lastOrderDate || todayBogota,
            },
            paretoProducts,
            byCategory,
            byBranch,
            isMultiBranchScope,
            kpis: {
                totalCop: roundedNetCop,
                grossCop: Math.round(grossCop),
                creditNotesCop: Math.round(creditNotesCop),
                totalKg: roundedTotalKg,
                totalOrders,
                invoicedOrdersCount,
                invoicedCop: Math.round(invoicedCop),
                totalSkus: paretoProducts.length,
                classACount,
                classBCount,
                classCCount,
                avgPrice,
                avgTicket,
                avgDaysBetweenOrders,
                lastOrderDate,
                agreementCoveragePct,
                totalSavingsCop,
                excludedBulkCount,
                excludedBulkCop: Math.round(excludedBulkCop),
            },
            ...(includeItems ? { items: includedItems } : {}),
        });
    } catch (err: any) {
        console.error('B2B Consumption API exception:', err);
        return NextResponse.json({ error: err.message }, { status: 500 });
    }
}
