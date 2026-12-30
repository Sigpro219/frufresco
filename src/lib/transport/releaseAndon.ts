import { formatBogotaDate, parseBogotaDate } from '@/lib/dateUtils';

export type ReleaseSemaphoreState =
    | 'empty'
    | 'waiting_orders'
    | 'partial_release'
    | 'released'
    | 'sealed';

export type TransportReleaseStatusPayload = {
    date: string;
    state: ReleaseSemaphoreState;
    pendingCount: number;
    launchedCount: number;
    unroutedCount: number;
    routedCount: number;
    totalOperationalCount: number;
    launchCutoff: { launchedAt: string; launchedByName: string } | null;
};

export type ReleaseAndonTone = 'red' | 'amber' | 'green' | 'blue' | 'neutral';

export type ReleaseAndonViewModel = {
    state: ReleaseSemaphoreState;
    tone: ReleaseAndonTone;
    label: string;
    tooltip: string;
    requiresPartialConfirm: boolean;
};

function formatShortBogotaDate(dateStr: string): string {
    const parsed = parseBogotaDate(dateStr);
    if (!parsed) return dateStr;
    return formatBogotaDate(parsed, { day: '2-digit', month: '2-digit' }, dateStr);
}

function formatBogotaTimeHHmm(isoInput?: string | null): string {
    if (!isoInput) return '';
    return formatBogotaDate(
        isoInput,
        { hour: '2-digit', minute: '2-digit', hour12: false },
        ''
    );
}

export function buildReleaseAndonViewModel(
    payload: TransportReleaseStatusPayload | null,
    dateStr: string
): ReleaseAndonViewModel {
    const shortDate = formatShortBogotaDate(payload?.date || dateStr);

    if (!payload || payload.state === 'empty') {
        return {
            state: 'empty',
            tone: 'neutral',
            label: `Pedidos (${shortDate}): Sin pedidos`,
            tooltip: `Sin pedidos operativos registrados para ${shortDate}.`,
            requiresPartialConfirm: false,
        };
    }

    const {
        state,
        pendingCount,
        launchedCount,
        unroutedCount,
        routedCount,
        totalOperationalCount,
        launchCutoff,
    } = payload;

    const launchedHHmm = formatBogotaTimeHHmm(launchCutoff?.launchedAt);
    const byWho = launchCutoff?.launchedByName ? ` por ${launchCutoff.launchedByName}` : '';
    const cutoffDetails = launchedHHmm
        ? `Liberado a las ${launchedHHmm}${byWho}. `
        : '';

    if (state === 'waiting_orders') {
        return {
            state,
            tone: 'red',
            label: `Pedidos (${shortDate}): Sin liberar (0/${totalOperationalCount})`,
            tooltip: `Pedidos aún no ha lanzado la operación (${pendingCount} pendientes, 0 liberados).`,
            requiresPartialConfirm: true,
        };
    }

    if (state === 'partial_release') {
        return {
            state,
            tone: 'amber',
            label: `Pedidos (${shortDate}): Parcial (${launchedCount}/${totalOperationalCount})`,
            tooltip: `${cutoffDetails}Liberación parcial: ${launchedCount} liberados, ${pendingCount} pendientes en Pedidos, ${unroutedCount} sin ruta.`,
            requiresPartialConfirm: true,
        };
    }

    if (state === 'released') {
        const suffix = launchedHHmm
            ? ` · ${launchedHHmm}`
            : ` (${launchedCount}/${totalOperationalCount})`;
        return {
            state,
            tone: 'green',
            label: `Pedidos (${shortDate}): Liberado${suffix}`,
            tooltip: `${cutoffDetails}${launchedCount} liberados, ${unroutedCount} pendientes de ruta, ${routedCount} enruta(dos).`,
            requiresPartialConfirm: false,
        };
    }

    return {
        state: 'sealed',
        tone: 'blue',
        label: `Pedidos (${shortDate}): Rutas selladas (${routedCount}/${totalOperationalCount})`,
        tooltip: `${cutoffDetails}Operación completa enruta(da): ${routedCount}/${totalOperationalCount} pedidos asignados.`,
        requiresPartialConfirm: false,
    };
}
