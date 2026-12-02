import type { SupabaseClient } from '@supabase/supabase-js';
import { getBogotaDateString } from '@/lib/dateUtils';

export const AGREEMENT_SAME_DAY_CUTOFF_HOUR_BOGOTA = 13;

export type AgreementEffectiveWindowStatus =
    | 'future'
    | 'same_day_morning'
    | 'same_day_after_cutoff'
    | 'retroactive_morning'
    | 'retroactive_after_cutoff';

export interface AgreementEffectiveEvaluation {
    status: AgreementEffectiveWindowStatus;
    requiresPostCutoffWarning: boolean;
    todayBogota: string;
    startDate: string;
    bogotaHour: number;
    bogotaMinute: number;
    formattedTime: string;
}

/**
 * Extracts the current hour (0-23), minute (0-59), and readable 12h COT label
 * strictly in America/Bogota.
 */
export function getBogotaHourMinute(now: Date = new Date()): {
    hour: number;
    minute: number;
    formattedTime: string;
} {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Bogota',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    }).formatToParts(now);

    const rawHour = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
    const minute = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
    const hour = rawHour === 24 ? 0 : rawHour;

    const period = hour >= 12 ? 'p. m.' : 'a. m.';
    const hour12 = hour % 12 === 0 ? 12 : hour % 12;
    const paddedMin = String(minute).padStart(2, '0');
    const formattedTime = `${hour12}:${paddedMin} ${period} COT`;

    return { hour, minute, formattedTime };
}

/**
 * Evaluates whether activating an agreement starting on `startDate` triggers
 * the non-blocking post-1:00 p.m. COT operational warning (Escenario 521 F3).
 */
export function evaluateAgreementEffectiveWindow(
    startDate: string,
    now: Date = new Date()
): AgreementEffectiveEvaluation {
    const todayBogota = getBogotaDateString(now);
    const normalizedStart = getBogotaDateString(startDate);
    const { hour, minute, formattedTime } = getBogotaHourMinute(now);

    if (!normalizedStart || normalizedStart > todayBogota) {
        return {
            status: 'future',
            requiresPostCutoffWarning: false,
            todayBogota,
            startDate: normalizedStart,
            bogotaHour: hour,
            bogotaMinute: minute,
            formattedTime,
        };
    }

    const isSameDay = normalizedStart === todayBogota;
    const isAfterCutoff = hour >= AGREEMENT_SAME_DAY_CUTOFF_HOUR_BOGOTA;

    if (!isAfterCutoff) {
        return {
            status: isSameDay ? 'same_day_morning' : 'retroactive_morning',
            requiresPostCutoffWarning: false,
            todayBogota,
            startDate: normalizedStart,
            bogotaHour: hour,
            bogotaMinute: minute,
            formattedTime,
        };
    }

    return {
        status: isSameDay ? 'same_day_after_cutoff' : 'retroactive_after_cutoff',
        requiresPostCutoffWarning: true,
        todayBogota,
        startDate: normalizedStart,
        bogotaHour: hour,
        bogotaMinute: minute,
        formattedTime,
    };
}

/**
 * Counts open unbilled orders (billing_cut_id IS NULL and not cancelled)
 * for the target client IDs so the post-1:00 p.m. warning shows live impact.
 */
export async function countOpenUnbilledOrdersForClients(
    supabase: SupabaseClient,
    clientIds: string[]
): Promise<number> {
    const cleanIds = Array.from(new Set(clientIds.filter(Boolean)));
    if (cleanIds.length === 0) return 0;
    try {
        const { count, error } = await supabase
            .from('orders')
            .select('id', { count: 'exact', head: true })
            .in('client_id', cleanIds)
            .is('billing_cut_id', null)
            .neq('status', 'cancelled');

        if (error) return 0;
        return count ?? 0;
    } catch {
        return 0;
    }
}

/**
 * Builds the explicit non-blocking confirmation message when activating a same-day
 * or retroactive agreement at or after 1:00 p.m. COT.
 */
export function buildPostCutoffConfirmMessage(params: {
    agreementName: string;
    startDate: string;
    formattedTime: string;
    openUnbilledOrdersCount: number;
    affectedClientsCount: number;
}): string {
    const {
        agreementName,
        startDate,
        formattedTime,
        openUnbilledOrdersCount,
        affectedClientsCount,
    } = params;

    const ordersLine =
        openUnbilledOrdersCount > 0
            ? `\n• Pedidos abiertos sin facturar detectados: ${openUnbilledOrdersCount} (en ${affectedClientsCount} cliente(s)/sede(s)).`
            : `\n• Clientes/sedes alcanzados: ${affectedClientsCount}.`;

    return (
        `ALERTA OPERATIVA — CORTE 1:00 p. m. (${formattedTime})\n\n` +
        `Acuerdo: "${agreementName}"\n` +
        `Inicio de vigencia: ${startDate}` +
        `${ordersLine}\n\n` +
        `Ojo: activar un acuerdo para hoy después de la 1:00 p.m. puede afectar la operación (los pedidos se montan a partir de la 1:00 p.m.). Estimado usuario, ¿está seguro que quiere hacerlo?\n\n` +
        `• [Aceptar]: Continuar de todas formas (quedará registrado en auditoría).\n` +
        `• [Cancelar]: Volver para ajustar la fecha de inicio (ej. mañana 00:01).`
    );
}
