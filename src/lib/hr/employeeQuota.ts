import type { SupabaseClient } from '@supabase/supabase-js';
import { getBogotaDateString, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import {
    calculateMonthlyCapCop,
    DEFAULT_PAYROLL_PARAMS,
    parsePayrollMovementAmountCop,
} from '@/lib/hr/payrollEngine';
import { STOREFRONT_CRATE_PRODUCT_ID } from '@/lib/storefront/storefrontContracts';

export interface CollaboratorQuotaResult {
    collaboratorId: string;
    contactName: string;
    documentId: string;
    monthlyCapCop: number;
    consumedCop: number;
    availableCop: number;
    exceeded: boolean;
    monthKey: string;
}

function getBogotaMonthRange(targetDateStr?: string): {
    monthKey: string;
    startDate: string;
    endDate: string;
    startUtcIso: string;
    endUtcIso: string;
} {
    const dateStr = targetDateStr && /^\d{4}-\d{2}-\d{2}$/.test(targetDateStr)
        ? targetDateStr
        : getBogotaDateString();
    const [yearStr, monthStr] = dateStr.split('-');
    const year = Number(yearStr);
    const month = Number(monthStr);
    const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const startDate = `${yearStr}-${monthStr}-01`;
    const endDate = `${yearStr}-${monthStr}-${String(lastDay).padStart(2, '0')}`;
    const { startUtcIso } = getBogotaDayRangeUtcIso(startDate);
    const { endUtcIso } = getBogotaDayRangeUtcIso(endDate);
    return {
        monthKey: `${yearStr}-${monthStr}`,
        startDate,
        endDate,
        startUtcIso,
        endUtcIso,
    };
}

/**
 * Calcula en servidor el cupo mensual disponible para un colaborador
 * (mes calendario de `targetDateStr` en America/Bogota).
 * Matching estricto por `collaborator_id` (cero `includes()`), excluyendo `[SIMULACIÓN]%`.
 */
export async function getCollaboratorMonthlyQuota(
    supabase: SupabaseClient,
    collaboratorId: string,
    targetDateStr?: string
): Promise<CollaboratorQuotaResult | null> {
    let collabRow: any = null;
    const primaryRes = await supabase
        .from('collaborators')
        .select('id, contact_name, document_id, base_salary, is_active, contract_type, apprenticeship_stage, custom_store_cap_pct, employment_status, store_payroll_enabled')
        .eq('id', collaboratorId)
        .maybeSingle();

    if (primaryRes.error && primaryRes.error.code === '42703') {
        const fallbackRes = await supabase
            .from('collaborators')
            .select('id, contact_name, document_id, base_salary, is_active')
            .eq('id', collaboratorId)
            .maybeSingle();
        collabRow = fallbackRes.data;
    } else {
        collabRow = primaryRes.data;
    }

    if (!collabRow || collabRow.is_active === false || collabRow.store_payroll_enabled === false) {
        return null;
    }
    const empStatus = String(collabRow.employment_status || 'active').toLowerCase();
    if (!['active', 'incapacitated', 'vacation'].includes(empStatus)) {
        return null;
    }

    const { data: settingsRows } = await supabase
        .from('app_settings')
        .select('key, value')
        .in('key', [
            'hr_payroll_smlv',
            'hr_payroll_purchase_cap_pct',
            'hr_payroll_sena_lectiva_pct',
            'hr_payroll_sena_practica_pct',
        ]);

    const settingsMap = new Map<string, string>();
    (settingsRows || []).forEach((row: any) => settingsMap.set(row.key, String(row.value || '')));

    const smlv = Number(settingsMap.get('hr_payroll_smlv')) || DEFAULT_PAYROLL_PARAMS.smlv;
    const globalCapPct = Number(settingsMap.get('hr_payroll_purchase_cap_pct')) || DEFAULT_PAYROLL_PARAMS.purchaseCapPct;
    const customCap = Number(collabRow.custom_store_cap_pct);
    const capPct = Number.isFinite(customCap) && customCap > 0 ? customCap : globalCapPct;

    const monthlyCapCop = calculateMonthlyCapCop(Number(collabRow.base_salary) || 0, smlv, capPct, {
        contractType: collabRow.contract_type,
        apprenticeshipStage: collabRow.apprenticeship_stage,
        senaLectivaPct: Number(settingsMap.get('hr_payroll_sena_lectiva_pct')) || 50,
        senaPracticaPct: Number(settingsMap.get('hr_payroll_sena_practica_pct')) || 100,
    });

    const { monthKey, startDate, endDate, startUtcIso, endUtcIso } = getBogotaMonthRange(targetDateStr);

    // 1. Tienda Web Columna N (estricto collaborator_id = collaboratorId, sin [SIMULACIÓN]%)
    const movRes = await supabase
        .from('inventory_movements')
        .select('id, notes, payroll_amount_cop, reference_id')
        .eq('reference_type', 'employee_sale')
        .eq('collaborator_id', collaboratorId)
        .gte('created_at', startUtcIso)
        .lte('created_at', endUtcIso);

    let consumedFromMovs = 0;
    const matchedOrderIds = new Set<string>();
    for (const m of (movRes.data || []) as any[]) {
        if (String(m.notes || '').startsWith('[SIMULACIÓN]')) continue;
        consumedFromMovs += parsePayrollMovementAmountCop(m);
        if (m.reference_id) matchedOrderIds.add(String(m.reference_id));
    }

    // 2. Tienda Interna de Segundas (hr_segundas_sales activas)
    let consumedSegundas = 0;
    const segRes = await supabase
        .from('hr_segundas_sales')
        .select('total_cop')
        .eq('collaborator_id', collaboratorId)
        .gte('sale_date', startDate)
        .lte('sale_date', endDate)
        .is('voided_at', null);

    if (!segRes.error && segRes.data) {
        for (const s of segRes.data as any[]) {
            consumedSegundas += Math.max(0, Math.round(Number(s.total_cop) || 0));
        }
    }

    // 3. Fletes y depósitos de canastillas de pedidos payroll_deduction del colaborador en el mes
    let consumedDeliveryAndCrates = 0;
    const ordRes = await supabase
        .from('orders')
        .select('id, delivery_fee, status, logistics_data, order_items(product_id, quantity, unit_price)')
        .eq('payment_method', 'payroll_deduction')
        .gte('delivery_date', startDate)
        .lte('delivery_date', endDate)
        .not('status', 'in', '("cancelled","rejected")');

    if (!ordRes.error && ordRes.data) {
        for (const ord of ordRes.data as any[]) {
            const logCollabId = ord.logistics_data?.collaborator_id;
            const belongs = matchedOrderIds.has(String(ord.id)) || logCollabId === collaboratorId;
            if (!belongs) continue;

            consumedDeliveryAndCrates += Math.max(0, Math.round(Number(ord.delivery_fee) || 0));
            if (Array.isArray(ord.order_items)) {
                for (const it of ord.order_items) {
                    if (it.product_id === STOREFRONT_CRATE_PRODUCT_ID) {
                        consumedDeliveryAndCrates += Math.max(
                            0,
                            Math.round((Number(it.quantity) || 0) * (Number(it.unit_price) || 0))
                        );
                    }
                }
            }
        }
    }

    const consumedCop = Math.round(consumedFromMovs + consumedSegundas + consumedDeliveryAndCrates);
    const availableCop = Math.max(0, monthlyCapCop - consumedCop);

    return {
        collaboratorId,
        contactName: String(collabRow.contact_name || ''),
        documentId: String(collabRow.document_id || ''),
        monthlyCapCop,
        consumedCop,
        availableCop,
        exceeded: monthlyCapCop <= 0 || consumedCop >= monthlyCapCop,
        monthKey,
    };
}
