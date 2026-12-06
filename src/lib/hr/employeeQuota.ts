import type { SupabaseClient } from '@supabase/supabase-js';
import { getBogotaDateString, getBogotaDayRangeUtcIso } from '@/lib/dateUtils';
import {
    calculateMonthlyCapCop,
    DEFAULT_PAYROLL_PARAMS,
    parsePayrollMovementAmountCop,
} from '@/lib/hr/payrollEngine';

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
 * Nunca retorna `base_salary` en endpoints públicos.
 */
export async function getCollaboratorMonthlyQuota(
    supabase: SupabaseClient,
    collaboratorId: string,
    targetDateStr?: string
): Promise<CollaboratorQuotaResult | null> {
    let collabRow: any = null;
    const primaryRes = await supabase
        .from('collaborators')
        .select('id, contact_name, document_id, base_salary, is_active')
        .eq('id', collaboratorId)
        .maybeSingle();

    if (primaryRes.error && primaryRes.error.code === '42703') {
        const fallbackRes = await supabase
            .from('collaborators')
            .select('id, contact_name, document_id, is_active')
            .eq('id', collaboratorId)
            .maybeSingle();
        collabRow = fallbackRes.data;
    } else {
        collabRow = primaryRes.data;
    }

    if (!collabRow || collabRow.is_active === false) {
        return null;
    }

    const { data: settingsRows } = await supabase
        .from('app_settings')
        .select('key, value')
        .in('key', ['hr_payroll_smlv', 'hr_payroll_purchase_cap_pct']);

    const settingsMap = new Map<string, string>();
    (settingsRows || []).forEach((row: any) => settingsMap.set(row.key, String(row.value || '')));

    const smlv = Number(settingsMap.get('hr_payroll_smlv')) || DEFAULT_PAYROLL_PARAMS.smlv;
    const capPct = Number(settingsMap.get('hr_payroll_purchase_cap_pct')) || DEFAULT_PAYROLL_PARAMS.purchaseCapPct;
    const baseSalary = Number(collabRow.base_salary) || 0;
    const monthlyCapCop = calculateMonthlyCapCop(baseSalary, smlv, capPct);

    const { monthKey, startDate, endDate, startUtcIso, endUtcIso } = getBogotaMonthRange(targetDateStr);

    let movRows: any[] = [];
    const movRes = await supabase
        .from('inventory_movements')
        .select('id, notes, payroll_amount_cop, collaborator_id, reference_id, created_at')
        .eq('reference_type', 'employee_sale')
        .gte('created_at', startUtcIso)
        .lte('created_at', endUtcIso);

    if (movRes.error && movRes.error.code === '42703') {
        const fbMov = await supabase
            .from('inventory_movements')
            .select('id, notes, reference_id, created_at')
            .eq('reference_type', 'employee_sale')
            .gte('created_at', startUtcIso)
            .lte('created_at', endUtcIso);
        movRows = fbMov.data || [];
    } else {
        movRows = movRes.data || [];
    }

    const normalizedName = String(collabRow.contact_name || '').trim().toLowerCase();
    const normalizedDoc = String(collabRow.document_id || '').trim().toLowerCase();

    let consumedFromMovs = 0;
    const matchedOrderIds = new Set<string>();

    for (const m of movRows) {
        const byId = m.collaborator_id && m.collaborator_id === collaboratorId;
        const notesLower = String(m.notes || '').toLowerCase();
        const byDoc = normalizedDoc.length >= 4 && notesLower.includes(normalizedDoc);
        const byName = normalizedName.length >= 3 && notesLower.includes(normalizedName);

        if (byId || byDoc || byName) {
            consumedFromMovs += parsePayrollMovementAmountCop(m);
            if (m.reference_id) matchedOrderIds.add(String(m.reference_id));
        }
    }

    // Sumar delivery_fee de órdenes payroll_deduction activas del mes (Opción A)
    let consumedDeliveryFees = 0;
    const ordRes = await supabase
        .from('orders')
        .select('id, delivery_fee, status, logistics_data')
        .eq('payment_method', 'payroll_deduction')
        .gte('delivery_date', startDate)
        .lte('delivery_date', endDate)
        .not('status', 'in', '("cancelled","rejected")');

    if (!ordRes.error && ordRes.data) {
        for (const ord of ordRes.data as any[]) {
            const logCollabId = ord.logistics_data?.collaborator_id;
            const logDoc = String(ord.logistics_data?.collaborator_document_id || '').trim().toLowerCase();
            const belongs =
                matchedOrderIds.has(String(ord.id)) ||
                (logCollabId && logCollabId === collaboratorId) ||
                (normalizedDoc.length >= 4 && logDoc === normalizedDoc);
            if (belongs) {
                consumedDeliveryFees += Math.max(0, Math.round(Number(ord.delivery_fee) || 0));
            }
        }
    }

    const consumedCop = Math.round(consumedFromMovs + consumedDeliveryFees);
    const availableCop = Math.max(0, monthlyCapCop - consumedCop);

    return {
        collaboratorId,
        contactName: String(collabRow.contact_name || ''),
        documentId: String(collabRow.document_id || ''),
        monthlyCapCop,
        consumedCop,
        availableCop,
        exceeded: consumedCop >= monthlyCapCop,
        monthKey,
    };
}
