import type { SupabaseClient } from '@supabase/supabase-js';
import { computeRebalancedStagingSpaces } from '@/lib/stagingSpaceAllocator';

const DATE_ONLY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const dateMutexMap = new Map<string, Promise<void>>();

async function withDateMutex<T>(dateKey: string, task: () => Promise<T>): Promise<T> {
    const previous = dateMutexMap.get(dateKey) ?? Promise.resolve();
    let releaseCurrent!: () => void;
    const currentLock = new Promise<void>((resolve) => {
        releaseCurrent = resolve;
    });
    const chained = previous.then(() => currentLock);
    dateMutexMap.set(dateKey, chained);

    await previous;
    try {
        return await task();
    } finally {
        releaseCurrent();
        if (dateMutexMap.get(dateKey) === chained) {
            dateMutexMap.delete(dateKey);
        }
    }
}

/**
 * Stamps `logistics_data.spaces_locked_at` on orders whose spaces are entering physical
 * printing / dispatch wizard so subsequent live-queue rebalances never move them.
 */
export async function lockOrderSpacesForPrint(
    supabaseAdmin: SupabaseClient,
    orderIds: string[],
    reason: string
): Promise<number> {
    const cleanIds = Array.from(new Set(orderIds.filter(Boolean)));
    if (cleanIds.length === 0) return 0;

    const { data: rows, error } = await supabaseAdmin
        .from('orders')
        .select('id, logistics_data')
        .in('id', cleanIds);

    if (error || !rows || rows.length === 0) return 0;

    const nowIso = new Date().toISOString();
    const toLock = rows.filter((r: any) => !r?.logistics_data?.spaces_locked_at);
    if (toLock.length === 0) return 0;

    await Promise.all(
        toLock.map((r: any) =>
            supabaseAdmin
                .from('orders')
                .update({
                    logistics_data: {
                        ...(r.logistics_data || {}),
                        spaces_locked_at: nowIso,
                        spaces_locked_reason: reason,
                    },
                })
                .eq('id', r.id)
        )
    );
    return toLock.length;
}

/**
 * Stamps `logistics_data.spaces_locked_at` inside the per-date mutex and optionally
 * rebalances unlocked live orders on all affected dates.
 */
export async function lockAndRebalanceStagingSpaces(
    supabaseAdmin: SupabaseClient,
    params: {
        deliveryDates?: Array<string | null | undefined>;
        lockOrderIds?: string[];
        lockReason?: string;
    }
): Promise<{ spacesMap: Record<string, number[]>; updatedCount: number; lockedCount: number }> {
    const cleanLockIds = Array.from(new Set((params.lockOrderIds || []).filter(Boolean)));
    const reason = params.lockReason?.trim() || 'print_or_wizard';

    const lockDatesSet = new Set<string>();
    const lockIdsByDate = new Map<string, string[]>();

    if (cleanLockIds.length > 0) {
        const { data: lockRows } = await supabaseAdmin
            .from('orders')
            .select('id, delivery_date')
            .in('id', cleanLockIds);
        (lockRows || []).forEach((r: any) => {
            const d = String(r?.delivery_date || '').split('T')[0].trim();
            if (DATE_ONLY_REGEX.test(d)) {
                lockDatesSet.add(d);
                const list = lockIdsByDate.get(d) || [];
                list.push(r.id);
                lockIdsByDate.set(d, list);
            }
        });
    }

    const explicitDates = (params.deliveryDates || [])
        .map((d) => String(d || '').split('T')[0].trim())
        .filter((d) => DATE_ONLY_REGEX.test(d));

    const allDates = Array.from(new Set([...explicitDates, ...Array.from(lockDatesSet)]));
    const combinedSpacesMap: Record<string, number[]> = {};
    let totalUpdated = 0;
    let totalLocked = 0;

    for (const targetDate of allDates) {
        await withDateMutex(targetDate, async () => {
            const idsToLockForDate = lockIdsByDate.get(targetDate) || [];
            if (idsToLockForDate.length > 0) {
                totalLocked += await lockOrderSpacesForPrint(supabaseAdmin, idsToLockForDate, reason);
            }
            const res = await rebalanceSingleDateUnsafe(supabaseAdmin, targetDate);
            Object.assign(combinedSpacesMap, res.spacesMap);
            totalUpdated += res.updatedCount;
        });
    }

    return { spacesMap: combinedSpacesMap, updatedCount: totalUpdated, lockedCount: totalLocked };
}

async function rebalanceSingleDateUnsafe(
    supabaseAdmin: SupabaseClient,
    targetDate: string
): Promise<{ spacesMap: Record<string, number[]>; updatedCount: number }> {
    const runQuery = (excludePickup: boolean) => {
        let q = supabaseAdmin
            .from('orders')
            .select(
                `
                id, sequence_id, status, delivery_date, warehouse_spaces, total_weight_kg, logistics_data,
                order_items (
                    quantity,
                    unit,
                    products ( unit_of_measure, weight_kg )
                )
            `
            )
            .eq('delivery_date', targetDate);
        if (excludePickup) {
            q = q.neq('fulfillment_mode', 'warehouse_pickup');
        }
        return q;
    };

    let { data: ordersForDate, error } = await runQuery(true);
    if (error && error.code === '42703') {
        const fb = await runQuery(false);
        ordersForDate = fb.data;
        error = fb.error;
    }

    if (error) {
        throw new Error(
            `[rebalanceStagingSpacesForDates] Error cargando órdenes de ${targetDate}: ${error.message}`
        );
    }

    const { spacesMap, updates } = computeRebalancedStagingSpaces(ordersForDate || []);

    if (updates.length > 0) {
        const responses = await Promise.all(
            updates.map((u) => {
                const payload: Record<string, unknown> = {
                    warehouse_spaces: u.warehouse_spaces,
                };
                if (u.logistics_data !== undefined) {
                    payload.logistics_data = u.logistics_data;
                }
                return supabaseAdmin.from('orders').update(payload).eq('id', u.id);
            })
        );

        const failed = responses.find((r) => r && r.error);
        if (failed?.error) {
            throw new Error(
                `[rebalanceStagingSpacesForDates] Error persistiendo bahías de ${targetDate}: ${failed.error.message}`
            );
        }
    }

    return { spacesMap, updatedCount: updates.length };
}

/**
 * Serialized server-side rebalance of staging spaces for one or more delivery dates.
 */
export async function rebalanceStagingSpacesForDates(
    supabaseAdmin: SupabaseClient,
    rawDates: Array<string | null | undefined>
): Promise<{ spacesMap: Record<string, number[]>; updatedCount: number }> {
    const validDates = Array.from(
        new Set(
            rawDates
                .map((d) => String(d || '').split('T')[0].trim())
                .filter((d) => DATE_ONLY_REGEX.test(d))
        )
    );

    const combinedSpacesMap: Record<string, number[]> = {};
    let totalUpdated = 0;

    for (const targetDate of validDates) {
        await withDateMutex(targetDate, async () => {
            const res = await rebalanceSingleDateUnsafe(supabaseAdmin, targetDate);
            Object.assign(combinedSpacesMap, res.spacesMap);
            totalUpdated += res.updatedCount;
        });
    }

    return { spacesMap: combinedSpacesMap, updatedCount: totalUpdated };
}
