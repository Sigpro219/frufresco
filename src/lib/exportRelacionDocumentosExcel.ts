/**
 * Utilidad Oficial de Exportación de "Relación de Documentos" (.xlsx)
 * Clona de forma exacta el formato operacional histórico de despacho y ventas:
 * (relacion_documentos_YYYY-MM-DD.xlsx)
 *
 * Estructura de 16 columnas:
 * [No., Tipo, Documento, Cliente, Sucursal, Espacio, Vr/Total, Adicionales,
 *  Descuentos, Vr/Pagar, Celular, Dirección, Forma de pago, Proveedor, Diferencia, Zona]
 */

import { supabase } from '@/lib/supabase';
import { acquireSaveFileHandle, saveWorkbookWithPicker, isSavePickerAborted } from '@/lib/fileSavePicker';
import { resolveWorldOfficeBranch } from '@/lib/worldOfficeExport';
import { formatSpaceLabel } from '@/lib/stagingSpaceAllocator';

const MONTH_NAMES_ES = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'
];

export function formatSpanishDateHeader(dateStr: string): string {
    const parts = (dateStr || '').split('-');
    if (parts.length === 3) {
        const year = parts[0];
        const monthIndex = parseInt(parts[1], 10) - 1;
        const day = parseInt(parts[2], 10);
        const monthName = MONTH_NAMES_ES[monthIndex] || parts[1];
        return `FECHA: ${day} de ${monthName} de ${year}`;
    }
    return `FECHA: ${dateStr}`;
}

export function formatGeneratedTimestamp(): string {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone: 'America/Bogota',
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true,
    }).formatToParts(new Date());
    const get = (t: string) => parts.find((p) => p.type === t)?.value || '';
    return `GENERADO EL: ${get('day')}/${get('month')}/${get('year')} ${get('hour')}:${get('minute')}:${get('second')} ${get('dayPeriod').toUpperCase()}`;
}

export function detectZone(address: string, municipality?: string, city?: string): string {
    const full = `${address || ''} ${municipality || ''} ${city || ''}`.toUpperCase();

    if (full.includes('KENNEDY')) return 'KENNEDY';
    if (full.includes('PUENTE ARANDA')) return 'PUENTE ARANDA';
    if (full.includes('USAQUEN') || full.includes('USAQUÉN')) return 'USAQUEN';
    if (full.includes('CHAPINERO')) return 'CHAPINERO';
    if (full.includes('SUBA')) return 'SUBA';
    if (full.includes('FONTIBON') || full.includes('FONTIBÓN')) return 'FONTIBON';
    if (full.includes('TEUSAQUILLO')) return 'TEUSAQUILLO';
    if (full.includes('BARRIOS UNIDOS')) return 'BARRIOS UNIDOS';
    if (full.includes('ENGATIVA') || full.includes('ENGATIVÁ')) return 'ENGATIVA';
    if (full.includes('SANTA FE') || full.includes('SANTAFE')) return 'SANTA FE';
    if (full.includes('MARTIRES') || full.includes('MÁRTIRES')) return 'MARTIRES';
    if (full.includes('ANTONIO NARIÑO') || full.includes('ANTONIO NARINO')) return 'ANTONIO NARIÑO';
    if (full.includes('CANDELARIA')) return 'LA CANDELARIA';
    if (full.includes('BOSA')) return 'BOSA';
    if (full.includes('TUNJUELITO')) return 'TUNJUELITO';
    if (full.includes('USME')) return 'USME';
    if (full.includes('SAN CRISTOBAL') || full.includes('SAN CRISTÓBAL')) return 'SAN CRISTOBAL';
    if (full.includes('CIUDAD BOLIVAR') || full.includes('CIUDAD BOLÍVAR')) return 'CIUDAD BOLIVAR';

    // Sabana de Bogotá
    if (full.includes('SOACHA')) return 'SOACHA (C/MARCA)';
    if (full.includes('TENJO')) return 'TENJO (C/MARCA)';
    if (full.includes('CHIA') || full.includes('CHÍA')) return 'CHIA (C/MARCA)';
    if (full.includes('CAJICA') || full.includes('CAJICÁ')) return 'CAJICA (C/MARCA)';
    if (full.includes('COTA')) return 'COTA (C/MARCA)';
    if (full.includes('ZIPAQUIRA') || full.includes('ZIPAQUIRÁ')) return 'ZIPAQUIRA (C/MARCA)';
    if (full.includes('FUNZA')) return 'FUNZA (C/MARCA)';
    if (full.includes('MOSQUERA')) return 'MOSQUERA (C/MARCA)';
    if (full.includes('MADRID')) return 'MADRID (C/MARCA)';
    if (full.includes('FACATATIVA') || full.includes('FACATATIVÁ')) return 'FACATATIVA (C/MARCA)';

    if (municipality && municipality.trim()) return municipality.trim().toUpperCase();
    if (city && city.trim()) return city.trim().toUpperCase();
    return 'BOGOTÁ D.C.';
}

export interface RelacionExportOrder {
    id: string;
    sequence_id?: number | string;
    invoice_number?: string | null;
    projected_invoice_number?: string | null;
    is_replacement?: boolean;
    status?: string;
    type?: string;
    payment_method?: string;
    delivery_date?: string;
    delivery_address?: string;
    delivery_phone?: string;
    delivery_name?: string;
    subtotal?: number;
    shipping_cost?: number;
    discount_amount?: number;
    tax?: number;
    total_amount?: number;
    total?: number;
    warehouse_spaces?: any;
    admin_notes?: string | null;
    logistics_data?: any;
    parent_company_name?: string | null;
    parent_razon_social?: string | null;
    profiles?: {
        id?: string;
        company_name?: string | null;
        razon_social?: string | null;
        contact_name?: string | null;
        full_name?: string | null;
        role?: string | null;
        contact_phone?: string | null;
        phone?: string | null;
        address?: string | null;
        document_type?: string | null;
        municipality?: string | null;
        city?: string | null;
        parent_id?: string | null;
        is_corporate_parent?: boolean | null;
        logistics_data?: any;
    } | null;
}

/**
 * Genera el libro Excel de Relación de Documentos
 */
export function buildRelacionDocumentosSheet(
    XLSX: any,
    orders: RelacionExportOrder[],
    selectedDate: string,
    manualSpacesMap?: Record<string, number[]>
): any {
    const rows: (string | number)[][] = [];

    // Fila 0: Fecha en español
    rows.push([formatSpanishDateHeader(selectedDate)]);

    // Fila 1: Vacía separadora
    rows.push([]);

    // Fila 2: Encabezados estándar (16 columnas)
    const headers = [
        'No.', 'Tipo', 'Documento', 'Cliente', 'Sucursal', 'Espacio',
        'Vr/Total', 'Adicionales', 'Descuentos', 'Vr/Pagar',
        'Celular', 'Dirección', 'Forma de pago', 'Proveedor', 'Diferencia', 'Zona'
    ];
    rows.push(headers);

    // Filas de datos (Row 3 en adelante)
    orders.forEach((o, index) => {
        const prof = o.profiles || {};
        const isInstitucional = prof.role === 'b2b_client' 
            || o.type === 'b2b' 
            || Boolean(prof.parent_id) 
            || Boolean(o.parent_company_name)
            || (prof.company_name && /(SAS|S\.A|LTDA|BIC|E\.U\.|CORP|COLSUBSIDIO|ALDIMARK|MONSERRATE|TEQUENDAMA|IRCC|COLEGIO|HOTEL|CLINICA|CAJA DE COMPENSACION|FONDO|WOK)/i.test(prof.company_name));
        
        const tipo = isInstitucional ? 'Institucional' : 'Hogar';

        // 1. Verificación de Reposición / Garantía / Obsequio
        const isReplacement = Boolean(
            o.is_replacement 
            || o.logistics_data?.is_replacement 
            || o.logistics_data?.is_gift_remission
            || (o.admin_notes || '').includes('REPOSICIÓN') 
            || (o.admin_notes || '').includes('REMISIÓN DE OBSEQUIO')
        );

        // 2. Columna Documento
        let documento = '';
        const biRecord = (o as { billing_invoices?: { invoice_number?: string | null; is_credit_note?: boolean | null } | Array<{ invoice_number?: string | null; is_credit_note?: boolean | null }> | null }).billing_invoices;
        const biList = Array.isArray(biRecord) ? biRecord : biRecord ? [biRecord] : [];
        const joinedInv = biList.find((inv) => inv && inv.is_credit_note !== true && inv.invoice_number)?.invoice_number;
        const rawInv = o.invoice_number || joinedInv || o.projected_invoice_number;
        if (isReplacement) {
            documento = `REP ${o.sequence_id || '---'}`;
        } else if (rawInv && String(rawInv).trim() && !/^REP/i.test(String(rawInv))) {
            const trimmedInv = String(rawInv).trim();
            const matchPrefixed = trimmedInv.match(/^([A-Za-z]+)-?\s*(.+)$/);
            if (matchPrefixed) {
                documento = `${matchPrefixed[1].toUpperCase()} ${matchPrefixed[2].trim()}`;
            } else {
                documento = `FV ${trimmedInv}`;
            }
        } else {
            documento = `REM ${o.sequence_id || '---'}`;
        }

        // 3. Cliente (Casa Matriz) y Sucursal (Sede destino)
        let cliente = '';
        let sucursal = '';

        if (!isInstitucional) {
            cliente = (prof.contact_name || prof.company_name || prof.razon_social || o.delivery_name || 'CLIENTE HOGAR').trim();
            sucursal = 'Hogar';
        } else {
            const parentName = (o.parent_razon_social || o.parent_company_name || '').trim();
            const rawName = (prof.company_name || prof.razon_social || prof.contact_name || o.delivery_name || 'CLIENTE INSTITUCIONAL').trim();

            if (parentName) {
                cliente = parentName;
                const branchResolved = resolveWorldOfficeBranch(prof, { company_name: o.parent_company_name, razon_social: o.parent_razon_social });
                if (branchResolved && branchResolved !== parentName) {
                    sucursal = branchResolved;
                } else if (rawName.includes(' - ')) {
                    sucursal = rawName.split(' - ').slice(1).join(' - ').trim();
                } else {
                    sucursal = rawName !== parentName ? rawName : 'Principal';
                }
            } else {
                const canonicalBranch = resolveWorldOfficeBranch(prof, undefined, true);
                if (rawName.includes(' - ')) {
                    const split = rawName.split(' - ');
                    cliente = split[0].trim();
                    sucursal = canonicalBranch || split.slice(1).join(' - ').trim();
                } else {
                    cliente = rawName;
                    sucursal = canonicalBranch || 'Principal';
                }
            }
        }

        // 4. Espacio en Bodega (Floor Staging - Rangos compactos)
        let espacioStr = '';
        const candidateSpaces =
            (manualSpacesMap && Array.isArray(manualSpacesMap[o.id]) && manualSpacesMap[o.id].length > 0)
                ? manualSpacesMap[o.id]
                : Array.isArray(o.warehouse_spaces) && o.warehouse_spaces.length > 0
                    ? o.warehouse_spaces
                    : Array.isArray(o.logistics_data?.warehouse_spaces) && o.logistics_data.warehouse_spaces.length > 0
                        ? o.logistics_data.warehouse_spaces
                        : null;
        if (candidateSpaces) {
            const formatted = formatSpaceLabel(candidateSpaces);
            espacioStr = formatted === 'S/A' ? '' : formatted;
        } else if (typeof o.warehouse_spaces === 'number' || typeof o.warehouse_spaces === 'string') {
            espacioStr = String(o.warehouse_spaces);
        } else if (o.logistics_data?.warehouse_space) {
            espacioStr = String(o.logistics_data.warehouse_space);
        }

        // 5. Valores numéricos coherentes (Cero discordancias)
        const total = Number(o.total_amount ?? o.total ?? 0);
        const shipping = Number(o.shipping_cost || 0);
        const discount = Number(o.discount_amount || 0);
        const tax = Number(o.tax || 0);

        let subtotal = Number(o.subtotal || 0);
        if (subtotal <= 0) {
            subtotal = Math.max(0, total + discount - shipping - tax) || total;
        }

        const adicionales = shipping + tax;
        const descuentos = discount;
        const vrPagar = total;

        // Contacto
        const celular = String(prof.contact_phone || prof.phone || o.delivery_phone || '').trim();
        const direccion = String(o.delivery_address || prof.address || '').replace(/[\r\n]+/g, ' ').trim();

        // Forma de pago
        const rawPay = (o.payment_method || '').toLowerCase();
        let formaPago = 'Crédito';
        if (!isInstitucional) {
            formaPago = rawPay.includes('efectivo') ? 'Efectivo' : 'Tienda Virtual - Pago PSE/Tarjeta de crédito';
        } else {
            formaPago = (rawPay.includes('efectivo') || rawPay.includes('cash')) ? 'Efectivo' : 'Crédito';
        }

        // Proveedor y Diferencia
        const proveedor = 'INVESTMENTS CORTES SAS';
        const diferencia = '';

        // Zona
        const zona = detectZone(direccion, prof.municipality || undefined, prof.city || undefined);

        rows.push([
            index + 1,
            tipo,
            documento,
            cliente,
            sucursal,
            espacioStr,
            subtotal,
            adicionales,
            descuentos,
            vrPagar,
            celular,
            direccion,
            formaPago,
            proveedor,
            diferencia,
            zona
        ]);
    });

    // Fila final: GENERADO EL: ...
    const footerText = formatGeneratedTimestamp();
    rows.push([footerText]);

    const worksheet = XLSX.utils.aoa_to_sheet(rows);

    // Merges:
    // 1. Fila 0: Cols 0 a 15
    // 2. Fila final: Cols 0 a 3
    const finalRowIndex = rows.length - 1;
    worksheet['!merges'] = [
        { s: { r: 0, c: 0 }, e: { r: 0, c: 15 } },
        { s: { r: finalRowIndex, c: 0 }, e: { r: finalRowIndex, c: 3 } }
    ];

    // Ancho de columnas estándar
    worksheet['!cols'] = [
        { wch: 6 },   // No.
        { wch: 15 },  // Tipo
        { wch: 18 },  // Documento
        { wch: 38 },  // Cliente
        { wch: 36 },  // Sucursal
        { wch: 10 },  // Espacio
        { wch: 14 },  // Vr/Total
        { wch: 12 },  // Adicionales
        { wch: 12 },  // Descuentos
        { wch: 14 },  // Vr/Pagar
        { wch: 16 },  // Celular
        { wch: 45 },  // Dirección
        { wch: 32 },  // Forma de pago
        { wch: 25 },  // Proveedor
        { wch: 12 },  // Diferencia
        { wch: 20 },  // Zona
    ];

    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Informe');
    return workbook;
}

/**
 * Flujo completo con Diálogo Nativo "Guardar como..." (acquireSaveFileHandle)
 */
export async function exportRelacionDocumentosWithPicker(options: {
    selectedDate: string;
    orders?: RelacionExportOrder[];
    manualSpacesMap?: Record<string, number[]>;
    preAcquiredHandle?: any;
}): Promise<boolean> {
    const { selectedDate, manualSpacesMap } = options;
    const suggestedFilename = `relacion_documentos_${selectedDate}.xlsx`;

    let fileHandle = options.preAcquiredHandle;

    // Si no se proporcionó handle previo, solicitarlo inmediatamente
    if (!fileHandle) {
        try {
            fileHandle = await acquireSaveFileHandle({
                suggestedName: suggestedFilename,
                description: 'Relación de Documentos (.xlsx)',
                mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                extension: '.xlsx',
            });
        } catch (pickerErr) {
            if (isSavePickerAborted(pickerErr)) return false;
            throw pickerErr;
        }
    }

    // Resolver órdenes completas con profiles cuando no se suministra arreglo explícito
    let finalOrders = options.orders;
    if (!Array.isArray(finalOrders)) {
        const { data, error } = await supabase
            .from('orders')
            .select(`
                id,
                sequence_id,
                status,
                type,
                payment_method,
                delivery_date,
                shipping_address,
                subtotal,
                tax,
                total,
                warehouse_spaces,
                admin_notes,
                logistics_data,
                billing_invoices!billing_invoices_order_id_fkey(invoice_number, is_credit_note),
                profiles:profile_id (
                    id,
                    company_name,
                    razon_social,
                    contact_name,
                    role,
                    contact_phone,
                    phone,
                    address,
                    document_type,
                    municipality,
                    city,
                    parent_id,
                    is_corporate_parent,
                    logistics_data
                )
            `)
            .eq('delivery_date', selectedDate)
            .not('status', 'in', '(cancelled,billing_only)')
            .order('sequence_id', { ascending: true })
            .range(0, 4999);

        if (error) {
            console.error('[exportRelacionDocumentos] Error consultando órdenes:', error);
            throw new Error(`Error al cargar órdenes de la fecha ${selectedDate}: ${error.message}`);
        }

        // Si hay parent_ids, precargar matrices
        const parentIds = Array.from(new Set(((data || []) as any[]).map(o => o.profiles?.parent_id).filter(Boolean)));
        const fallbackParentsMap = new Map<string, any>();
        if (parentIds.length > 0) {
            const { data: parents } = await supabase
                .from('profiles')
                .select('id, company_name, razon_social, document_type')
                .in('id', parentIds);
            parents?.forEach(p => fallbackParentsMap.set(p.id, p));
        }

        finalOrders = ((data as any[]) || []).map(o => {
            const prof = o.profiles || {};
            const parent = prof.parent_id ? fallbackParentsMap.get(prof.parent_id) : null;
            const bi = o.billing_invoices as { invoice_number?: string | null; is_credit_note?: boolean | null } | Array<{ invoice_number?: string | null; is_credit_note?: boolean | null }> | null;
            const biList = Array.isArray(bi) ? bi : bi ? [bi] : [];
            const resolvedInv = biList.find((inv) => inv && inv.is_credit_note !== true && inv.invoice_number)?.invoice_number;
            return {
                ...o,
                invoice_number: resolvedInv || null,
                delivery_address: o.shipping_address || null,
                delivery_phone: prof.contact_phone || prof.phone || null,
                total_amount: o.total,
                parent_company_name: parent?.company_name || null,
                parent_razon_social: parent?.razon_social || null,
            };
        });
    }

    const XLSX = await import('xlsx');
    const workbook = buildRelacionDocumentosSheet(XLSX, finalOrders, selectedDate, manualSpacesMap);

    return await saveWorkbookWithPicker(XLSX, workbook, suggestedFilename, fileHandle);
}
