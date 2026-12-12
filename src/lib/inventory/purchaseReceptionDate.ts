import { getBogotaDateString } from '@/lib/dateUtils';

export interface OperationalDayMovementLike {
    id?: string | null;
    reference_type?: string | null;
    reference_id?: string | null;
    created_at?: string | null;
}

const DATE_YMD_REGEX = /^\d{4}-\d{2}-\d{2}$/;

/**
 * Resuelve por lotes `purchases (id, task_id) -> procurement_tasks (id, delivery_date)`
 * para movimientos `purchase_reception` (o `sandbox_purchase_reception` en Sandbox)
 * que tengan `reference_id` no nulo.
 *
 * Retorna `Map<movementId, taskDeliveryDate ('YYYY-MM-DD')>`.
 */
export async function fetchPurchaseReceptionTaskDeliveryDates(
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    supabase: any,
    movements: OperationalDayMovementLike[],
    isSandbox = false
): Promise<Map<string, string>> {
    const result = new Map<string, string>();
    if (!supabase || !Array.isArray(movements) || movements.length === 0) return result;

    const receptionMovs = movements.filter((m) => {
        const ref = m.reference_type || '';
        const isPurchaseReception = ref === 'purchase_reception' || (isSandbox && ref === 'sandbox_purchase_reception');
        return isPurchaseReception && Boolean(m.id) && Boolean(m.reference_id);
    });

    if (receptionMovs.length === 0) return result;

    const purchaseIds = Array.from(new Set(receptionMovs.map((m) => String(m.reference_id))));
    const purchaseTaskMap = new Map<string, string>();

    const chunkSize = 500;
    for (let i = 0; i < purchaseIds.length; i += chunkSize) {
        const chunk = purchaseIds.slice(i, i + chunkSize);
        const { data: purchaseRows, error: purchaseErr } = await supabase
            .from('purchases')
            .select('id, task_id')
            .in('id', chunk);

        if (purchaseErr) {
            console.warn('Error consultando purchases para purchaseReceptionDate:', purchaseErr);
            continue;
        }
        (purchaseRows || []).forEach((p: { id?: string | null; task_id?: string | null }) => {
            if (p?.id && p?.task_id) {
                purchaseTaskMap.set(String(p.id), String(p.task_id));
            }
        });
    }

    if (purchaseTaskMap.size === 0) return result;

    const taskIds = Array.from(new Set(Array.from(purchaseTaskMap.values())));
    const taskDeliveryMap = new Map<string, string>();

    for (let i = 0; i < taskIds.length; i += chunkSize) {
        const chunk = taskIds.slice(i, i + chunkSize);
        const { data: taskRows, error: taskErr } = await supabase
            .from('procurement_tasks')
            .select('id, delivery_date')
            .in('id', chunk);

        if (taskErr) {
            console.warn('Error consultando procurement_tasks para purchaseReceptionDate:', taskErr);
            continue;
        }
        (taskRows || []).forEach((t: { id?: string | null; delivery_date?: string | null }) => {
            if (t?.id && t?.delivery_date && DATE_YMD_REGEX.test(String(t.delivery_date).trim())) {
                taskDeliveryMap.set(String(t.id), String(t.delivery_date).trim());
            }
        });
    }

    if (taskDeliveryMap.size === 0) return result;

    receptionMovs.forEach((m) => {
        const movId = String(m.id);
        const purchaseId = String(m.reference_id);
        const taskId = purchaseTaskMap.get(purchaseId);
        if (!taskId) return;
        const deliveryDate = taskDeliveryMap.get(taskId);
        if (deliveryDate) {
            result.set(movId, deliveryDate);
        }
    });

    return result;
}

/**
 * Decide si un movimiento pertenece operativamente a `balanceDate` ('YYYY-MM-DD'):
 * - Para `purchase_reception` (o `sandbox_purchase_reception` si `isSandbox`) con `taskDeliveryDate` válida:
 *   pertenece si y solo si `taskDeliveryDate === balanceDate` (incluye nocturnas D-1 17:00-23:59 COT
 *   asignadas a D, y excluye nocturnas de D asignadas a D+1).
 * - Para cualquier otro movimiento o `purchase_reception` sin `taskDeliveryDate`:
 *   pertenece si y solo si `getBogotaDateString(m.created_at) === balanceDate`.
 */
export function isMovementInOperationalDay(
    m: OperationalDayMovementLike,
    balanceDate: string,
    taskDeliveryMap: Map<string, string>,
    isSandbox = false
): boolean {
    const ref = m.reference_type || '';
    const isPurchaseReception = ref === 'purchase_reception' || (isSandbox && ref === 'sandbox_purchase_reception');
    if (isPurchaseReception && m.id) {
        const taskDate = taskDeliveryMap.get(String(m.id));
        if (taskDate && DATE_YMD_REGEX.test(taskDate)) {
            return taskDate === balanceDate;
        }
    }
    if (!m.created_at) return false;
    return getBogotaDateString(m.created_at) === balanceDate;
}
