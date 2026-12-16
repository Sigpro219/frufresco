/**
 * Algoritmo Oficial de los 19 Festivos de Colombia (Ley 51 de 1983 - Ley Emiliani + Ley 2578 del 9 de Julio)
 * 
 * Calcula exactamente los 19 días festivos de Colombia para cualquier año (2026, 2027, ..., 2050+).
 */
import { getBogotaDateString } from './dateUtils';

/**
 * Calcula la fecha del Domingo de Pascua para un año dado usando la fórmula de Gauss / Meeus (Computus).
 */
export function getEasterSunday(year: number): Date {
    const a = year % 19;
    const b = Math.floor(year / 100);
    const c = year % 100;
    const d = Math.floor(b / 4);
    const e = b % 4;
    const f = Math.floor((b + 8) / 25);
    const g = Math.floor((b - f + 1) / 3);
    const h = (19 * a + b - d - g + 15) % 30;
    const i = Math.floor(c / 4);
    const k = c % 4;
    const l = (32 + 2 * e + 2 * i - h - k) % 7;
    const m = Math.floor((a + 11 * h + 22 * l) / 451);
    const month = Math.floor((h + l - 7 * m + 114) / 31); // 3 = Marzo, 4 = Abril
    const day = ((h + l - 7 * m + 114) % 31) + 1;

    return new Date(year, month - 1, day);
}

/**
 * Si la fecha no cae en Lunes, se traslada al Lunes siguiente (Ley Emiliani).
 */
function getNextMondayIfWeekday(year: number, month: number, day: number): Date {
    const d = new Date(year, month - 1, day);
    const dayOfWeek = d.getDay(); // 0 = Domingo, 1 = Lunes, ..., 6 = Sábado
    if (dayOfWeek === 1) return d; // Ya es Lunes
    if (dayOfWeek === 0) {
        // Si cae en domingo, según Emiliani se mueve al Lunes siguiente (+1 día)
        d.setDate(d.getDate() + 1);
        return d;
    }
    // Si cae de Martes (2) a Sábado (6), se mueve al siguiente Lunes
    const daysUntilMonday = (8 - dayOfWeek) % 7;
    d.setDate(d.getDate() + (daysUntilMonday === 0 ? 7 : daysUntilMonday));
    return d;
}

function formatDateKey(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

export interface ColombianHoliday {
    date: string; // YYYY-MM-DD
    name: string;
    type: 'fijo' | 'emiliani' | 'pascua';
}

/**
 * Obtiene la lista completa de los 19 festivos de Colombia para un año específico.
 */
export function getColombianHolidays(year: number): ColombianHoliday[] {
    const holidays: ColombianHoliday[] = [];

    // 1. FESTIVOS FIJOS (6 Días)
    holidays.push({ date: `${year}-01-01`, name: 'Año Nuevo', type: 'fijo' });
    holidays.push({ date: `${year}-05-01`, name: 'Día del Trabajo', type: 'fijo' });
    holidays.push({ date: `${year}-07-20`, name: 'Día de la Independencia', type: 'fijo' });
    holidays.push({ date: `${year}-08-07`, name: 'Batalla de Boyacá', type: 'fijo' });
    holidays.push({ date: `${year}-12-08`, name: 'Inmaculada Concepción', type: 'fijo' });
    holidays.push({ date: `${year}-12-25`, name: 'Navidad', type: 'fijo' });

    // 2. FESTIVOS LEY EMILIANI (8 Días)
    holidays.push({ date: formatDateKey(getNextMondayIfWeekday(year, 1, 6)), name: 'Reyes Magos', type: 'emiliani' });
    holidays.push({ date: formatDateKey(getNextMondayIfWeekday(year, 3, 19)), name: 'San José', type: 'emiliani' });
    holidays.push({ date: formatDateKey(getNextMondayIfWeekday(year, 6, 29)), name: 'San Pedro y San Pablo', type: 'emiliani' });
    holidays.push({ date: formatDateKey(getNextMondayIfWeekday(year, 7, 9)), name: 'Virgen del Rosario de Chiquinquirá', type: 'emiliani' }); // Nuevo 19º festivo (Ley 2578)
    holidays.push({ date: formatDateKey(getNextMondayIfWeekday(year, 8, 15)), name: 'Asunción de la Virgen', type: 'emiliani' });
    holidays.push({ date: formatDateKey(getNextMondayIfWeekday(year, 10, 12)), name: 'Día de la Raza', type: 'emiliani' });
    holidays.push({ date: formatDateKey(getNextMondayIfWeekday(year, 11, 1)), name: 'Todos los Santos', type: 'emiliani' });
    holidays.push({ date: formatDateKey(getNextMondayIfWeekday(year, 11, 11)), name: 'Independencia de Cartagena', type: 'emiliani' });

    // 3. FESTIVOS BASADOS EN LA PASCUA (5 Días)
    const easter = getEasterSunday(year);

    // Jueves Santo (Pascua - 3 días)
    const juevesSanto = new Date(easter);
    juevesSanto.setDate(easter.getDate() - 3);
    holidays.push({ date: formatDateKey(juevesSanto), name: 'Jueves Santo', type: 'pascua' });

    // Viernes Santo (Pascua - 2 días)
    const viernesSanto = new Date(easter);
    viernesSanto.setDate(easter.getDate() - 2);
    holidays.push({ date: formatDateKey(viernesSanto), name: 'Viernes Santo', type: 'pascua' });

    // Ascensión del Señor (Pascua + 43 días Lunes)
    const ascension = new Date(easter);
    ascension.setDate(easter.getDate() + 43);
    holidays.push({ date: formatDateKey(ascension), name: 'Ascensión del Señor', type: 'pascua' });

    // Corpus Christi (Pascua + 64 días Lunes)
    const corpus = new Date(easter);
    corpus.setDate(easter.getDate() + 64);
    holidays.push({ date: formatDateKey(corpus), name: 'Corpus Christi', type: 'pascua' });

    // Sagrado Corazón de Jesús (Pascua + 71 días Lunes)
    const sagradoCorazon = new Date(easter);
    sagradoCorazon.setDate(easter.getDate() + 71);
    holidays.push({ date: formatDateKey(sagradoCorazon), name: 'Sagrado Corazón de Jesús', type: 'pascua' });

    return holidays;
}

/**
 * Verifica si una fecha dada es un festivo oficial en Colombia.
 */
export function isColombianHoliday(dateVal: Date | string): { isHoliday: boolean; holidayName?: string } {
    let d: Date;
    if (typeof dateVal === 'string') {
        const parts = dateVal.split('T')[0].split('-');
        if (parts.length === 3) {
            d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        } else {
            d = new Date(dateVal);
        }
    } else {
        d = dateVal;
    }

    if (isNaN(d.getTime())) return { isHoliday: false };

    const year = d.getFullYear();
    const dateKey = formatDateKey(d);
    const list = getColombianHolidays(year);
    const found = list.find(h => h.date === dateKey);

    if (found) {
        return { isHoliday: true, holidayName: found.name };
    }
    return { isHoliday: false };
}

export interface StoreVacationConfig {
    enabled: boolean;
    startDate: string; // YYYY-MM-DD
    endDate: string;   // YYYY-MM-DD
    reopenTime?: string; // ej. '06:00 AM'
    reasonTitle?: string; // ej. 'Receso de Semana Santa'
    customMessage?: string;
}

export function parseStoreVacationConfig(raw?: string | null): StoreVacationConfig {
    if (!raw) {
        return {
            enabled: false,
            startDate: '',
            endDate: '',
            reopenTime: '06:00 AM',
            reasonTitle: 'Receso Operativo Programado',
            customMessage: 'Puedes dejar tu pedido confirmado hoy mismo y nuestro sistema lo agendará con Prioridad #1 de Abastecimiento para el primer día hábil de retorno.'
        };
    }
    try {
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        return {
            enabled: Boolean(parsed?.enabled),
            startDate: parsed?.startDate || '',
            endDate: parsed?.endDate || '',
            reopenTime: parsed?.reopenTime || '06:00 AM',
            reasonTitle: parsed?.reasonTitle || 'Receso Operativo Programado',
            customMessage: parsed?.customMessage || 'Puedes dejar tu pedido confirmado hoy mismo y nuestro sistema lo agendará con Prioridad #1 de Abastecimiento para el primer día hábil de retorno.'
        };
    } catch {
        return {
            enabled: false,
            startDate: '',
            endDate: '',
            reopenTime: '06:00 AM',
            reasonTitle: 'Receso Operativo Programado',
            customMessage: 'Puedes dejar tu pedido confirmado hoy mismo y nuestro sistema lo agendará con Prioridad #1 de Abastecimiento para el primer día hábil de retorno.'
        };
    }
}

export type EffectiveStoreStatus = 'open' | 'vacation_preorder' | 'closed';

/**
 * Retorna true únicamente cuando `vacationConfig.endDate` es YYYY-MM-DD válido
 * y la fecha calendario actual en Bogotá (`todayBogota`) ya superó `endDate`.
 */
export function isVacationConfigExpired(
    vacationConfig?: StoreVacationConfig | null,
    todayBogota: string = getBogotaDateString()
): boolean {
    const end = String(vacationConfig?.endDate || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(end)) return false;
    return todayBogota > end;
}

/**
 * Fuente única de verdad para resolver el estado operativo vigente de la tienda.
 * - `closed` es un cierre manual soberano y nunca auto-expira por fecha.
 * - `vacation_preorder` auto-expira a `'open'` cuando `todayBogota > vacationConfig.endDate`.
 */
export function resolveEffectiveStoreStatus(
    rawStatus?: string | null,
    vacationConfig?: StoreVacationConfig | null,
    todayBogota: string = getBogotaDateString()
): {
    effectiveStatus: EffectiveStoreStatus;
    isVacationRecessActive: boolean;
    isVacationExpired: boolean;
} {
    const normalized = String(rawStatus || 'open').trim();
    const expired = isVacationConfigExpired(vacationConfig, todayBogota);

    if (normalized === 'closed') {
        return {
            effectiveStatus: 'closed',
            isVacationRecessActive: false,
            isVacationExpired: expired,
        };
    }

    if (normalized === 'vacation_preorder') {
        if (expired) {
            return {
                effectiveStatus: 'open',
                isVacationRecessActive: false,
                isVacationExpired: true,
            };
        }
        return {
            effectiveStatus: 'vacation_preorder',
            isVacationRecessActive: true,
            isVacationExpired: false,
        };
    }

    const activeRecess = Boolean(
        vacationConfig?.enabled &&
        vacationConfig.startDate &&
        vacationConfig.endDate &&
        !expired
    );
    return {
        effectiveStatus: 'open',
        isVacationRecessActive: activeRecess,
        isVacationExpired: Boolean(vacationConfig?.enabled && expired),
    };
}

/**
 * Calcula automáticamente el rango de Semana Santa (Jueves Santo a Domingo de Resurrección)
 * para el año en curso (o el año siguiente si ya pasó la Semana Santa actual).
 */
export function getHolyWeekRange(referenceYear?: number): { startDate: string; endDate: string; returnDate: string; year: number } {
    const bogotaNow = getBogotaNow();
    let targetYear = referenceYear || bogotaNow.getFullYear();
    let easter = getEasterSunday(targetYear);
    if (!referenceYear && bogotaNow > easter) {
        targetYear += 1;
        easter = getEasterSunday(targetYear);
    }
    const juevesSanto = new Date(easter);
    juevesSanto.setDate(easter.getDate() - 3);
    const lunesPascua = new Date(easter);
    lunesPascua.setDate(easter.getDate() + 1);

    return {
        startDate: formatDateKey(juevesSanto),
        endDate: formatDateKey(easter),
        returnDate: formatDateKey(lunesPascua),
        year: targetYear
    };
}

/**
 * Verifica si una fecha es válida según los permisos de entregas los domingos, festivos y recesos programados.
 */
export function isValidDeliveryDate(
    dateVal: Date | string,
    allowSundays: boolean = false,
    allowHolidays: boolean = false,
    vacationConfig?: StoreVacationConfig | null,
    allowedDaysOfWeek?: number[] | null
): { valid: boolean; reason?: string; isVacationRecess?: boolean } {
    let d: Date;
    if (typeof dateVal === 'string') {
        const parts = dateVal.split('T')[0].split('-');
        if (parts.length === 3) {
            d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        } else {
            d = new Date(dateVal);
        }
    } else {
        d = dateVal;
    }

    if (isNaN(d.getTime())) return { valid: true };

    const dateKey = formatDateKey(d);
    if (vacationConfig?.enabled && vacationConfig.startDate && vacationConfig.endDate) {
        if (dateKey >= vacationConfig.startDate && dateKey <= vacationConfig.endDate) {
            return {
                valid: false,
                isVacationRecess: true,
                reason: `${vacationConfig.reasonTitle || 'Receso operativo programado'} (${vacationConfig.startDate} al ${vacationConfig.endDate}).`
            };
        }
    }

    const isSunday = d.getDay() === 0;
    if (isSunday && !allowSundays) {
        return { valid: false, reason: 'Los domingos no realizamos entregas de pedidos.' };
    }

    const { isHoliday, holidayName } = isColombianHoliday(d);
    if (isHoliday && !allowHolidays) {
        return { valid: false, reason: `El día elegido es festivo en Colombia (${holidayName}). No hay entregas disponibles.` };
    }

    if (allowedDaysOfWeek && allowedDaysOfWeek.length > 0) {
        const dayOfWeek = d.getDay();
        if (!allowedDaysOfWeek.includes(dayOfWeek)) {
            const dayNames = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
            const allowedNames = allowedDaysOfWeek.map(i => dayNames[i]).join(', ');
            return {
                valid: false,
                reason: `El día seleccionado (${dayNames[dayOfWeek]}) no tiene ruta de entrega habilitada. Días disponibles: ${allowedNames}.`
            };
        }
    }

    return { valid: true };
}

/**
 * Encuentra el primer día hábil permitido a partir de una fecha dada.
 */
export function getNextValidDeliveryDate(
    startDate: Date | string,
    allowSundays: boolean = false,
    allowHolidays: boolean = false,
    vacationConfig?: StoreVacationConfig | null,
    allowedDaysOfWeek?: number[] | null
): Date {
    let current: Date;
    if (typeof startDate === 'string') {
        const parts = startDate.split('T')[0].split('-');
        if (parts.length === 3) {
            current = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
        } else {
            current = new Date(startDate);
        }
    } else {
        current = new Date(startDate.getTime());
    }

    // Buscar hasta un máximo de 30 días adelante (soporta recesos largos como Semana Santa o Fin de Año)
    for (let i = 0; i < 30; i++) {
        const check = isValidDeliveryDate(current, allowSundays, allowHolidays, vacationConfig, allowedDaysOfWeek);
        if (check.valid) {
            return current;
        }
        current.setDate(current.getDate() + 1);
    }
    return current;
}

/**
 * Obtiene la fecha y hora actual en la zona horaria de Bogotá (UTC-5).
 */
export function getBogotaNow(): Date {
    const now = new Date();
    const utc = now.getTime() + (now.getTimezoneOffset() * 60000);
    return new Date(utc + (3600000 * -5));
}

export function formatDateToYYYYMMDD(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
}

export function addDaysISO(isoDateStr: string, daysToAdd: number): string {
    const parts = (isoDateStr || '').split('T')[0].split('-');
    let d: Date;
    if (parts.length === 3) {
        d = new Date(parseInt(parts[0], 10), parseInt(parts[1], 10) - 1, parseInt(parts[2], 10));
    } else {
        d = new Date(isoDateStr);
    }
    if (isNaN(d.getTime())) return isoDateStr;
    d.setDate(d.getDate() + daysToAdd);
    return formatDateToYYYYMMDD(d);
}

/**
 * Calcula la fecha mínima válida de despacho (YYYY-MM-DD) para un pedido nuevo,
 * respetando la hora de corte de Bogotá, domingos, festivos de Colombia y recesos programados.
 */
export function calculateStandardMinDeliveryDate(
    cutoffEnabled: boolean = true,
    cutoffHour: number = 20,
    allowSundays: boolean = false,
    allowHolidays: boolean = false,
    vacationConfig?: StoreVacationConfig | null,
    allowedDaysOfWeek?: number[] | null
): string {
    const bogotaNow = getBogotaNow();
    const currentHour = bogotaNow.getHours();
    const daysToAdd = (cutoffEnabled && currentHour >= cutoffHour) ? 2 : 1;
    const baseTarget = new Date(bogotaNow);
    baseTarget.setDate(bogotaNow.getDate() + daysToAdd);
    const valid = getNextValidDeliveryDate(baseTarget, allowSundays, allowHolidays, vacationConfig, allowedDaysOfWeek);
    return formatDateToYYYYMMDD(valid);
}

/**
 * Determina si la ventana operativa para Pedidos Express B2B Extemporáneos (Same-Day) está activa.
 * Regla Canónica SDD Escenario 226:
 * - Aplica exclusivamente para pedidos B2B gestionados de forma asistida (Mesa Comercial / Admin).
 * - Ventana horaria: Desde el cierre de la jornada previa (ej. 20:00 / 8:00 PM) hasta las 12:00 M (mediodía) del día de entrega.
 * - Requiere que la fecha objetivo de entrega sea un día hábil de despacho (no domingo salvo autorización, no festivo cerrado, no receso).
 */
export function isB2BSameDayExpressAvailable(
    allowSundays: boolean = false,
    allowHolidays: boolean = false,
    vacationConfig?: StoreVacationConfig | null,
    cutoffHourAdmin: number = 20
): { available: boolean; targetDeliveryDate: string; reason?: string } {
    const now = getBogotaNow();
    const currentHour = now.getHours();

    let targetDate = new Date(now);
    // Si estamos entre las 20:00 (8:00 PM) y las 23:59 de la noche anterior, el pedido express aplica para la jornada de mañana
    if (currentHour >= cutoffHourAdmin) {
        targetDate.setDate(targetDate.getDate() + 1);
    } else if (currentHour >= 12) {
        // Pasado el mediodía (12:00 M en punto), la ventana express para el mismo día está cerrada
        return {
            available: false,
            targetDeliveryDate: formatDateToYYYYMMDD(targetDate),
            reason: 'La ventana para pedidos express del mismo día cerró a las 12:00 M.'
        };
    }
    // Si estamos entre las 00:00 y las 11:59 AM, targetDate es HOY mismo.

    const dateStr = formatDateToYYYYMMDD(targetDate);
    const check = isValidDeliveryDate(dateStr, allowSundays, allowHolidays, vacationConfig);

    if (!check.valid) {
        return {
            available: false,
            targetDeliveryDate: dateStr,
            reason: `La fecha de entrega (${dateStr}) es ${check.reason || 'un día no hábil'}.`
        };
    }

    return {
        available: true,
        targetDeliveryDate: dateStr
    };
}




/**
 * Retorna la fecha máxima futura permitida para toma de pedidos (por defecto 30 días).
 */
export function getMaxFutureDeliveryDate(daysAhead: number = 30): string {
    const now = getBogotaNow();
    now.setDate(now.getDate() + daysAhead);
    return formatDateToYYYYMMDD(now);
}
