'use client';

import React, { useState, useEffect, useMemo, useRef, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase';
import { getFriendlyOrderId, formatStructuredSpecification, getOrderProcurementReferences } from '@/lib/orderUtils';
import { isOrderInvoiceRequiredForPrint } from '@/lib/orders/printDocRules';
import { hasZombieUnpricedRemissionOverride, isOrderUnpricedOffAgreement } from '@/lib/commercial/billingOrderUtils';
import { Printer, ShieldAlert, ArrowLeft, Download, Truck, FileSpreadsheet, FileText, Gift, CheckSquare, Search, ChevronLeft, ChevronRight, X } from 'lucide-react';
import Letterhead from '@/components/Letterhead';
import { formatSpaceLabel, getOrderSpaceDisplayLabel, ensureUniversalStagingSpaces, triggerStagingSpaceRebalance } from '@/lib/stagingSpaceAllocator';
import { printViaNewWindow, PrintDocumentSwitcher, getBogotaDate, DirectPdfSaveButton } from '@/components/print';
import { addBogotaDays, getBogotaDateString } from '@/lib/dateUtils';
import { acquireSaveFileHandle, isSavePickerAborted, saveWorkbookWithPicker } from '@/lib/fileSavePicker';
import { formatTimeWindow } from '@/lib/logistics-parser';
import { calculateProcurementNetting, NettingOrderItem } from '@/lib/procurement/procurementNettingEngine';
import { QRCodeSVG } from 'qrcode.react';
import { buildSpecialAttentionByProfileMap, SpecialClientAttentionState } from '@/lib/specialClientAttention';
import SpecialClientBadge from '@/components/SpecialClientBadge';
import { resolveRemissionPaymentSeal, buildRemissionItemSpecLine } from '@/lib/storefront/storefrontEngine';
import { extractDispatchSnapshot, getLaunchCutoffSettingKey, isPendingReleaseStatus, projectOrderFromDispatchSnapshot, resolveInitialOrderStatusForDeliveryDate } from '@/lib/orders/dispatchSnapshot';
import { LAUNCHED_OPERATIONAL_STATUSES } from '@/lib/constants';

interface OrderItem {
    id: string;
    product_id?: string;
    quantity: number;
    unit?: string;
    unit_price?: number;
    nickname?: string;
    variant_label?: string;
    selected_options?: Record<string, any> | null;
    products?: {
        id?: string;
        name: string;
        sku?: string;
        unit_of_measure?: string;
        weight_kg?: number;
        accounting_id?: number | string | null;
        purchase_sublist?: string;
        parent_id?: string;
        min_inventory_level?: number;
        iva_rate?: number | null;
    };
}

interface OrderData {
    id: string;
    sequence_id?: number;
    status?: string;
    type?: string;
    warehouse_spaces?: number[];
    created_at: string;
    delivery_date: string;
    delivery_slot?: string;
    total: number;
    subtotal?: number;
    tax?: number;
    total_weight_kg?: number;
    crates_count?: number;
    is_manual_delivery?: boolean;
    manual_delivery_time?: string;
    manual_delivery_margin?: number;
    manual_delivery_note?: string;
    logistics_data?: any;
    latitude?: number;
    longitude?: number;
    shipping_address?: string;
    customer_name?: string;
    admin_notes?: string;
    special_notes?: string;
    profile_id?: string;
    payment_method?: string;
    payment_status?: string;
    origin_source?: string | null;
    special_attention?: SpecialClientAttentionState;
    profiles?: {
        id?: string;
        company_name?: string;
        contact_name?: string;
        contact_phone?: string;
        phone?: string;
        address?: string;
        city?: string;
        municipality?: string;
        latitude?: number;
        longitude?: number;
        delivery_restrictions?: string | any[];
        logistics_data?: any;
        nit?: string;
        role?: string;
        parent_id?: string | null;
        document_type?: string;
        remission_with_prices?: boolean;
        needs_crates?: boolean;
        crate_balance?: number;
        parent?: {
            id?: string;
            company_name?: string;
            document_type?: string;
            remission_with_prices?: boolean;
            logistics_data?: any;
        } | null;
    };
    order_items: OrderItem[];
}

interface B2CGiftDetails {
    isB2CGift: boolean;
    senderName: string;
    recipientName: string;
    recipientPhone: string;
    cleanNote: string;
}

/**
 * Detecta y extrae los datos de Remitente (quien obsequia) y Destinatario (quien recibe en puerta)
 * cuando la compra se realizó por la Landing Page / Checkout Hogar B2C en modalidad "Obsequio"
 */
function extractB2CGiftDetails(order: OrderData): B2CGiftDetails {
    const notes = order.special_notes || '';
    const logData = order.logistics_data || {};
    const recMatch = notes.match(/\[DESTINATARIO\s*\/\s*RECIBE\s*EN\s*PUERTA:\s*([^|\]\n]+)(?:\|\s*Tel:\s*([^\]\n|]+))?/i);
    const senderMatch = notes.match(/\[COMPRADOR\s*\/\s*FACTURACI[OÓ]N:\s*([^|\]\n]+)/i);
    const noteMatch = notes.match(/\[RECOMENDACI[OÓ]N\s*\/\s*NOTA\s*DE\s*ENTREGA:\s*([^\]]+)\]/i);

    const isB2CGift = Boolean(logData.is_b2c_gift || recMatch);
    if (!isB2CGift) {
        return {
            isB2CGift: false,
            senderName: '',
            recipientName: '',
            recipientPhone: '',
            cleanNote: notes
        };
    }

    const senderName = (
        logData.sender_name ||
        (senderMatch ? senderMatch[1].trim() : '') ||
        order.profiles?.contact_name ||
        order.profiles?.company_name ||
        order.customer_name ||
        'Cliente FruFresco'
    ).trim();

    const recipientName = (
        logData.recipient_name ||
        (recMatch ? recMatch[1].trim() : '') ||
        'Destinatario Especial'
    ).trim();

    const recipientPhone = (
        logData.recipient_phone ||
        (recMatch && recMatch[2] ? recMatch[2].trim() : '') ||
        ''
    ).trim();

    let cleanNote = noteMatch ? noteMatch[1].trim() : '';
    if (!cleanNote && notes) {
        // Fallback: limpiar etiquetas técnicas entre corchetes para dejar solo texto humano
        cleanNote = notes
            .replace(/\[COMPRADOR\s*\/\s*FACTURACI[OÓ]N:[^\]]*\]/gi, '')
            .replace(/\[CLIENTE:[^\]]*\]/gi, '')
            .replace(/\[FACTURACI[OÓ]N\s*ELECTR[OÓ]NICA:[^\]]*\]/gi, '')
            .replace(/\[DESTINATARIO\s*\/\s*RECIBE\s*EN\s*PUERTA:[^\]]*\]/gi, '')
            .replace(/\[DOMICILIO[^\]]*\]/gi, '')
            .replace(/\[EMPAQUE[^\]]*\]/gi, '')
            .replace(/\[ORIGIN:[^\]]*\]/gi, '')
            .replace(/\[RECOMENDACI[OÓ]N\s*\/\s*NOTA\s*DE\s*ENTREGA:\s*([^\]]+)\]/gi, '$1')
            .trim();
    }

    return {
        isB2CGift: true,
        senderName,
        recipientName,
        recipientPhone,
        cleanNote
    };
}

/**
 * Extrae la Casa Matriz (razón social principal) y el nombre de la Sucursal/Sede operativa
 */
function extractParentAndBranch(order: OrderData): { parentName: string; branchName: string } {
    const b2cGift = extractB2CGiftDetails(order);
    if (b2cGift.isB2CGift) {
        return {
            parentName: b2cGift.senderName,
            branchName: `${b2cGift.recipientName} (OBSEQUIO)`
        };
    }
    const profile = order.profiles || {};
    const fullCompany = (profile.company_name || profile.contact_name || order.customer_name || 'CLIENTE').trim();

    // 1. Si viene objeto parent directo desde Supabase
    if (profile.parent?.company_name) {
        const parentName = profile.parent.company_name.trim();
        const branchOnly = extractBranchOnly(order);
        const branchName = branchOnly && branchOnly.toUpperCase() !== parentName.toUpperCase() ? branchOnly : fullCompany;
        return { parentName, branchName };
    }

    // 2. Si el company_name contiene separadores tipo "MATRIZ - SUCURSAL"
    const parts = fullCompany.split(/[-–—]/).map(p => p.trim()).filter(Boolean);
    if (parts.length > 1) {
        const parentName = parts[0];
        const branchName = extractBranchOnly(order) || parts.slice(1).join(' - ');
        return { parentName, branchName };
    }

    return {
        parentName: fullCompany,
        branchName: extractBranchOnly(order) || fullCompany
    };
}

/**
 * Extrae y normaliza ÚNICAMENTE la sucursal o sede operativa,
 * descartando duplicados como "AMA TU MASCOTA SAS - AMA TU MASCOTA" o la razón social de la casa matriz.
 */
function extractBranchOnly(order: OrderData): string {
    const profile = order.profiles || {};
    const company = (profile.company_name || '').trim();
    const contact = (profile.contact_name || '').trim();
    const customer = (order.customer_name || '').trim();
    const raw = company || contact || customer || 'CLIENTE';

    // 1. Colsubsidio
    if (raw.toUpperCase().includes('COLSUBSIDIO')) {
        const parts = raw.split(/[-–—]/).map(p => p.trim()).filter(Boolean);
        if (parts.length > 1) {
            const branch = parts.slice(1).join(' - ');
            const clean = branch.replace(/^RESTAURANTE\s+/i, '').replace(/^VIP\s*-\s*/i, '').trim();
            return `COLSUBSIDIO - ${clean.toUpperCase()}`;
        }
        if (contact && !contact.toUpperCase().includes('COLSUBSIDIO')) {
            return `COLSUBSIDIO - ${contact.toUpperCase()}`;
        }
        return 'COLSUBSIDIO';
    }

    // 2. Puerto Peñalisa
    if (raw.toUpperCase().includes('PENALISA') || raw.toUpperCase().includes('PEÑALISA')) {
        if (raw.toUpperCase().includes('FUNDACION') || raw.toUpperCase().includes('FUNDACIÓN')) return 'PUERTO PEÑALISA (FUNDACIÓN)';
        if (raw.toUpperCase().includes('MONJE')) return 'PUERTO PEÑALISA (MONJE)';
        if (raw.toUpperCase().includes('SEDE')) return 'PUERTO PEÑALISA (SEDE)';
        return 'PUERTO PEÑALISA';
    }

    // 3. Estructuras con guión (ej: "AMATU - AMA TU MASCOTA SAS - AMA TU MASCOTA" o "LAO KAO S.A. - WOK FAMILIA")
    const parts = raw.split(/[-–—]/).map(p => p.trim()).filter(Boolean);
    if (parts.length > 1) {
        const last = parts[parts.length - 1];
        const cleanLast = last.replace(/\s+(?:S\.?A\.?S\.?|S\.?A\.?|LTDA\.?)\s*$/i, '').trim();
        const cleanPrev = parts.slice(0, -1).map(p => p.replace(/\s+(?:S\.?A\.?S\.?|S\.?A\.?|LTDA\.?)\s*$/i, '').trim());

        // Si la última parte es un duplicado o subcadena de las partes previas
        if (cleanPrev.some(p => p.toUpperCase().includes(cleanLast.toUpperCase()) || cleanLast.toUpperCase().includes(p.toUpperCase()))) {
            return cleanLast.toUpperCase();
        }

        // Si la última parte es la sucursal específica (ej. WOK FAMILIA)
        return last.toUpperCase().replace(/\s+(?:S\.?A\.?S\.?|S\.?A\.?|LTDA\.?)\s*$/i, '');
    }

    return raw.toUpperCase().replace(/\s+(?:S\.?A\.?S\.?|S\.?A\.?|LTDA\.?)\s*$/i, '');
}

/**
 * Limpia la dirección eliminando colas redundantes como ", Bogotá, Cundinamarca"
 * o repeticiones múltiples concatenadas ("Bogotá, Cundinamarca, Bogotá, Cundinamarca")
 */
function cleanAddress(rawAddress?: string): string {
    if (!rawAddress) return 'Dirección no registrada';
    let addr = rawAddress.trim();
    // 1. Eliminar repeticiones consecutivas o colas de Bogotá / Cundinamarca / Colombia
    addr = addr.replace(/(?:,\s*(?:Bogot[aá](?:\s*D\.?C\.?)?|Cundinamarca|Colombia))+\s*$/gi, '');
    addr = addr.replace(/(?:,\s*(?:Bogot[aá](?:\s*D\.?C\.?)?|Cundinamarca|Colombia)){2,}/gi, '');
    // 2. Limpiar coma final huérfana
    addr = addr.replace(/,\s*$/, '').trim();
    return addr || rawAddress;
}

/**
 * Sanitiza números telefónicos descartando valores nulos o "No detectado"
 */
function cleanPhoneNumber(rawPhone?: string | null): string {
    if (!rawPhone) return '';
    const clean = String(rawPhone).trim();
    if (!clean || ['null', 'undefined', 'n/a', 'na', 'no detectado', '0', 'none'].includes(clean.toLowerCase())) {
        return '';
    }
    return clean;
}

const NEIGHBORHOOD_TO_LOCALITY: Record<string, string> = {
    // Usaquén
    'cedritos': 'Usaquén', 'santa bárbara': 'Usaquén', 'santa barbara': 'Usaquén', 'unillanos': 'Usaquén',
    'san patricio': 'Usaquén', 'country': 'Usaquén', 'santa ana': 'Usaquén', 'pepe sierra': 'Usaquén',
    'toberín': 'Usaquén', 'toberin': 'Usaquén', 'la carolina': 'Usaquén', 'unicentro': 'Usaquén',
    // Chapinero
    'chicó': 'Chapinero', 'chico': 'Chapinero', 'rosales': 'Chapinero', 'zona g': 'Chapinero',
    'lourdes': 'Chapinero', 'antiguo country': 'Chapinero', 'el retiro': 'Chapinero', 'nogal': 'Chapinero',
    'porciúncula': 'Chapinero', 'quinta camacho': 'Chapinero',
    // Suba
    'pontevedra': 'Suba', 'floresta': 'Suba', 'niza': 'Suba', 'colina': 'Suba', 'alhambra': 'Suba',
    'paso ancho': 'Suba', 'san josé de bavaria': 'Suba', 'prado veraniego': 'Suba', 'mazurén': 'Suba',
    'gratamira': 'Suba',
    // Teusaquillo
    'salitre': 'Teusaquillo', 'galerías': 'Teusaquillo', 'galerias': 'Teusaquillo', 'palermo': 'Teusaquillo',
    'la soledad': 'Teusaquillo', 'santa sofía': 'Teusaquillo',
    // Kennedy
    'castilla': 'Kennedy', 'tintal': 'Kennedy', 'américas': 'Kennedy', 'americas': 'Kennedy', 'corabastos': 'Kennedy',
    'plaza de las américas': 'Kennedy', 'banderas': 'Kennedy', 'timiza': 'Kennedy',
    // Engativá
    'álamos': 'Engativá', 'alamos': 'Engativá', 'normandía': 'Engativá', 'normandia': 'Engativá',
    'villas de granada': 'Engativá', 'minuto de dios': 'Engativá', 'quirigua': 'Engativá',
    // Fontibón
    'modelia': 'Fontibón', 'hayuelos': 'Fontibón', 'zona franca': 'Fontibón', 'capellanía': 'Fontibón',
    // Puente Aranda
    'centenario': 'Puente Aranda', 'industrial': 'Puente Aranda', 'ciudad montes': 'Puente Aranda',
    // Barrios Unidos
    'polo': 'Barrios Unidos', 'alcázares': 'Barrios Unidos', 'alcazares': 'Barrios Unidos', 'rio negro': 'Barrios Unidos'
};

/**
 * Cruza coordenadas GPS o dirección con la localidad de Bogotá (Suba, Kennedy, Usaquén, etc.)
 */
function resolveLocalityAndCity(order: OrderData): { locality: string; municipality: string; fullLocationText: string } {
    const lat = Number(order.latitude || order.profiles?.latitude);
    const lng = Number(order.longitude || order.profiles?.longitude);
    const profile = order.profiles;
    const addr = ((order.shipping_address || profile?.address || '') + ' ' + (profile?.city || '')).toLowerCase();

    let loc = '';

    // 1. Geolocalización por Coordenadas GPS de la Sucursal
    if (lat && lng && !isNaN(lat) && !isNaN(lng) && lat !== 0 && lng !== 0) {
        if (lat > 4.83) loc = 'Chía / Cota';
        else if (lng < -74.19 && lat > 4.68) loc = 'Funza / Mosquera';
        else if (lng < -74.18 && lat < 4.62) loc = 'Soacha';
        else if (lat >= 4.695) loc = lng > -74.055 ? 'Usaquén' : 'Suba';
        else if (lat >= 4.635 && lat < 4.695 && lng > -74.065) loc = 'Chapinero';
        else if (lat >= 4.65 && lat < 4.695) {
            if (lng > -74.09) loc = 'Barrios Unidos';
            else if (lng > -74.13) loc = 'Engativá';
            else loc = 'Fontibón';
        } else if (lat >= 4.615 && lat < 4.65) {
            if (lng > -74.09) loc = 'Teusaquillo';
            else if (lng > -74.13) loc = 'Puente Aranda';
            else loc = 'Fontibón';
        } else if (lat >= 4.585 && lat < 4.615) {
            if (lng > -74.08) loc = 'Santa Fe / La Candelaria';
            else if (lng > -74.11) loc = 'Los Mártires';
            else if (lng > -74.14) loc = 'Puente Aranda';
            else loc = 'Kennedy';
        } else if (lat >= 4.55 && lat < 4.585) {
            if (lng > -74.10) loc = 'Antonio Nariño / San Cristóbal';
            else if (lng > -74.15) loc = 'Tunjuelito / Rafael Uribe';
            else loc = 'Bosa';
        } else if (lat < 4.55) {
            loc = lng > -74.12 ? 'Usme' : 'Ciudad Bolívar';
        }
    }

    // 2. Fallback por barrios y palabras clave
    if (!loc) {
        for (const [neigh, l] of Object.entries(NEIGHBORHOOD_TO_LOCALITY)) {
            if (addr.includes(neigh)) {
                loc = l;
                break;
            }
        }
    }

    if (!loc) {
        const knownLocalities = [
            'usaquén', 'usaquen', 'chapinero', 'santa fe', 'san cristóbal', 'san cristobal',
            'usme', 'tunjuelito', 'bosa', 'kennedy', 'fontibón', 'fontibon', 'engativá', 'engativa',
            'suba', 'barrios unidos', 'teusaquillo', 'los mártires', 'los martires',
            'antonio nariño', 'antonio narino', 'puente aranda', 'la candelaria',
            'rafael uribe', 'ciudad bolívar', 'ciudad bolivar'
        ];
        for (const kl of knownLocalities) {
            if (addr.includes(kl)) {
                loc = kl.charAt(0).toUpperCase() + kl.slice(1);
                break;
            }
        }
    }

    // Detectar municipio
    let mun = (profile?.municipality || profile?.city || 'Bogotá').trim();
    if (mun.toUpperCase().includes('BOGOTA') || mun.toUpperCase().includes('BOGOTÁ')) {
        mun = 'Bogotá D.C.';
    }

    if (!loc) {
        loc = mun !== 'Bogotá D.C.' ? mun : 'Bogotá D.C.';
    }

    const fullLocationText = loc.toUpperCase() !== mun.toUpperCase() && mun === 'Bogotá D.C.'
        ? `Loc. ${loc}`
        : loc;

    return { locality: loc, municipality: mun, fullLocationText };
}

/**
 * Resuelve el peso real o calculado y las canastillas estimadas por pedido
 */
function getOrderWeightAndCrates(order: OrderData): { weightKg: number; crates: number } {
    let weight = Number(order.total_weight_kg) || 0;
    if (weight <= 0 && order.order_items && order.order_items.length > 0) {
        weight = order.order_items.reduce((acc, item) => {
            const q = Number(item.quantity) || 0;
            const pw = Number(item.products?.weight_kg) || 1;
            return acc + (q * pw);
        }, 0);
    }
    const safeWeight = Math.round(weight * 10) / 10;
    // FruFresco estándar: 12.5 kg por canastilla redondeado al alza
    const crates = Math.max(1, Math.ceil(safeWeight / 12.5));
    return { weightKg: safeWeight, crates };
}

interface DeliverySlotResult {
    isExceptional: boolean;
    slot: string;
    windows?: string[];
    subtext?: string;
    note?: string;
}

/**
 * Discrimina entre el horario fijo de la sucursal (por defecto)
 * y el horario excepcional autorizado (override manual prioritario).
 * Resume las franjas horarias al rango de horas operativo, omitiendo
 * días redundantes y subtextos repetitivos para máxima claridad física en ruta.
 */
function resolveDeliverySlotInfo(order: OrderData): DeliverySlotResult {
    // 1. Caso Excepcional: Override manual activo
    const isExcep = Boolean(order.is_manual_delivery || order.manual_delivery_time);
    if (isExcep) {
        const time = order.manual_delivery_time || '08:00';
        const margin = order.manual_delivery_margin ? ` (±${order.manual_delivery_margin}m)` : '';
        return {
            isExceptional: true,
            slot: `${time}${margin}`,
            note: order.manual_delivery_note || undefined
        };
    }

    // 2. Horario de la Sucursal en logistics_data (extraer ventanas horarias directas)
    const logData = order.profiles?.logistics_data || order.logistics_data;
    if (logData && typeof logData === 'object') {
        if (Array.isArray(logData.windows) && logData.windows.length > 0) {
            const validWindows = logData.windows
                .filter((w: any) => w && w.startTime && w.endTime)
                .map((w: any) => `${w.startTime} - ${w.endTime}`);
            if (validWindows.length > 0) {
                return {
                    isExceptional: false,
                    slot: validWindows.join(' / '),
                    windows: validWindows
                };
            }
        }
        if (logData.start_time && logData.end_time) {
            return {
                isExceptional: false,
                slot: `${logData.start_time} - ${logData.end_time}`,
                windows: [`${logData.start_time} - ${logData.end_time}`]
            };
        }
    }

    // 3. Fallback en delivery_restrictions de profiles
    const restrictions = order.profiles?.delivery_restrictions;
    if (typeof restrictions === 'string' && restrictions.trim().length > 0) {
        const match = restrictions.match(/(\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.\s*m\.|p\.\s*m\.)?\s*(?:-|a|hasta)\s*\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.\s*m\.|p\.\s*m\.)?)/i);
        if (match) {
            return {
                isExceptional: false,
                slot: match[1].trim(),
                windows: [match[1].trim()]
            };
        }
        if (restrictions.length < 35 && !restrictions.toLowerCase().includes('ningun')) {
            return {
                isExceptional: false,
                slot: restrictions.trim(),
                windows: [restrictions.trim()]
            };
        }
    }

    // 4. Franja por defecto estándar de FruFresco para sucursales
    return {
        isExceptional: false,
        slot: '06:30 - 11:00',
        windows: ['06:30 - 11:00']
    };
}

/**
 * Paginador inteligente para Remisiones Físicas estrictamente en tamaño CARTA (Letter Portrait).
 * - Si el pedido tiene hasta 36 ítems: 1 sola hoja Carta completa (Monofolio) con Header, micro-grid cliente,
 *   tabla compacta auto-escalable, control de canastillas, liquidación de totales, firmas, sello y Footer.
 * - Si supera 36 ítems: llena la primera hoja con hasta 38 ítems y envía el remanente al segundo folio Carta
 *   con su propio encabezado oficial, Pág X de Y, totales, firmas y pie de página legal.
 */
function paginateRemissionItems(items: OrderItem[]): OrderItem[][] {
    const SINGLE_PAGE_MAX_WEIGHT = 36;
    const FIRST_PAGE_MAX_WEIGHT = 50;
    const INTERMEDIATE_PAGE_MAX_WEIGHT = 50;
    const LAST_PAGE_MAX_WEIGHT = 36;
    const MIN_RESIDUAL_ITEMS = 4;

    if (!items || items.length === 0) return [[]];

    const getItemWeight = (itm: OrderItem) => {
        const nameLen = (itm.products?.name || itm.nickname || '').length;
        const baseWeight = nameLen > 34 ? 1.4 : 1.0;
        const specLine = buildRemissionItemSpecLine(itm);
        if (!specLine) return baseWeight;
        return baseWeight + (specLine.length > 45 ? 1.25 : 0.75);
    };

    const totalWeight = items.reduce((acc, itm) => acc + getItemWeight(itm), 0);
    if (totalWeight <= SINGLE_PAGE_MAX_WEIGHT && items.length <= SINGLE_PAGE_MAX_WEIGHT) {
        return [items];
    }

    const pages: OrderItem[][] = [];
    let remaining = [...items];

    while (remaining.length > 0) {
        const isFirstPage = pages.length === 0;
        const maxCapacity = isFirstPage ? FIRST_PAGE_MAX_WEIGHT : INTERMEDIATE_PAGE_MAX_WEIGHT;

        // Si lo que queda cabe en la última página con sus totales y firmas
        const remainingWeight = remaining.reduce((acc, itm) => acc + getItemWeight(itm), 0);
        if (remainingWeight <= LAST_PAGE_MAX_WEIGHT && remaining.length <= LAST_PAGE_MAX_WEIGHT) {
            pages.push(remaining);
            break;
        }

        // Llenar la página actual hasta maxCapacity, dejando al menos MIN_RESIDUAL_ITEMS para la siguiente
        let currentWeight = 0;
        let count = 0;

        for (let i = 0; i < remaining.length; i++) {
            const w = getItemWeight(remaining[i]);
            const itemsLeftIfTakeThis = remaining.length - (count + 1);

            if (currentWeight + w > maxCapacity && count >= 20) {
                break;
            }

            if (itemsLeftIfTakeThis > 0 && itemsLeftIfTakeThis < MIN_RESIDUAL_ITEMS) {
                break;
            }

            currentWeight += w;
            count++;
        }

        count = Math.max(1, count);
        pages.push(remaining.slice(0, count));
        remaining = remaining.slice(count);
    }

    return pages.length > 0 ? pages : [[]];
}

function ContingencyPrintContent() {
    const searchParams = useSearchParams();
    const router = useRouter();

    // Sincronización instantánea a prueba de hidratación SSR/CSR (lee directo del query string si window está activo)
    const directOrderIds = typeof window !== 'undefined'
        ? (new URLSearchParams(window.location.search).get('orderIds') ||
           new URLSearchParams(window.location.search).get('ids') ||
           new URLSearchParams(window.location.search).get('orderId') ||
           new URLSearchParams(window.location.search).get('id') || '')
        : '';

    const rawOrderIds = (searchParams?.get('orderIds') || searchParams?.get('ids') || searchParams?.get('orderId') || searchParams?.get('id') || directOrderIds || '').trim();
    const directUseLiveNet = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('useLiveNet') : null;
    const useLiveNet = (searchParams?.get('useLiveNet') || directUseLiveNet) === '1';
    const directDate = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('date') : null;
    const paramDate = searchParams?.get('date') || directDate;
    const directMode = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('mode') : null;
    const mode = searchParams?.get('mode') || directMode || 'remissions'; // 'remissions' (default) | 'dispatch' | 'picking' | 'purchases' | 'all'
    const directSource = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('source') : null;
    const isWizardBatch = (searchParams?.get('source') || directSource) === 'dispatch_wizard';

    // Si se especificaron pedidos concretos, NUNCA defaultear a hoy para evitar consultar todo el tiraje del día por accidente
    const [selectedDate, setSelectedDate] = useState<string>(() => paramDate || (rawOrderIds ? '' : getBogotaDate(0)));

    const [orders, setOrders] = useState<OrderData[]>([]);
    const [launchCutoffDates, setLaunchCutoffDates] = useState<Set<string>>(() => new Set());
    const [includeFacImpGuides, setIncludeFacImpGuides] = useState(false);
    const [spaceSyncWarning, setSpaceSyncWarning] = useState<string | null>(null);
    const [stocks, setStocks] = useState<Record<string, number>>({});
    const [snapshotProductsMap, setSnapshotProductsMap] = useState<Map<string, any>>(() => new Map());
    const [loading, setLoading] = useState(true);
    const printDocRef = useRef<HTMLDivElement>(null);

    // Superbuscador Omnibox & Navegación Secuencial (SpaceX v2)
    const [searchQuery, setSearchQuery] = useState('');
    const [isSearchOpen, setIsSearchOpen] = useState(false);
    const [highlightedOrderId, setHighlightedOrderId] = useState<string | null>(null);
    const [currentOrderIndex, setCurrentOrderIndex] = useState<number>(0);
    const searchInputRef = useRef<HTMLInputElement>(null);
    const searchContainerRef = useRef<HTMLDivElement>(null);

    // Cerrar dropdown del buscador al hacer click fuera
    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (searchContainerRef.current && !searchContainerRef.current.contains(e.target as Node)) {
                setIsSearchOpen(false);
            }
        };
        document.addEventListener('mousedown', handleClickOutside);
        return () => document.removeEventListener('mousedown', handleClickOutside);
    }, []);

    // Atajos globales de teclado: Ctrl+K / Cmd+K y '/' para enfocar el buscador
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
                e.preventDefault();
                searchInputRef.current?.focus();
                searchInputRef.current?.select();
                setIsSearchOpen(true);
            } else if (e.key === '/' && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
                e.preventDefault();
                searchInputRef.current?.focus();
                searchInputRef.current?.select();
                setIsSearchOpen(true);
            } else if (e.key === 'Escape') {
                setIsSearchOpen(false);
                searchInputRef.current?.blur();
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, []);

    useEffect(() => {
        if (paramDate && paramDate !== selectedDate) {
            setSelectedDate(paramDate);
        }
    }, [paramDate]);

    useEffect(() => {
        const fetchOrdersData = async () => {
            setLoading(true);
            try {
                let query = supabase
                    .from('orders')
                    .select(`
                        id, sequence_id, status, type, created_at, delivery_date, delivery_slot, total, subtotal, tax, profile_id,
                        payment_method, payment_status, origin_source,
                        total_weight_kg, crates_count, is_manual_delivery, manual_delivery_time, manual_delivery_margin, manual_delivery_note, logistics_data,
                        latitude, longitude, shipping_address, admin_notes, special_notes, warehouse_spaces,
                        profiles:profiles(id, created_at, company_name, contact_name, contact_phone, phone, address, city, municipality, latitude, longitude, delivery_restrictions, logistics_data, nit, role, parent_id, document_type, remission_with_prices, needs_crates, crate_balance, parent:parent_id(id, company_name, document_type, remission_with_prices, logistics_data)),
                        order_items(id, product_id, quantity, unit, unit_price, nickname, variant_label, selected_options, products(id, name, sku, unit_of_measure, weight_kg, accounting_id, category, purchase_sublist, parent_id, min_inventory_level, iva_rate))
                    `);

                // Resolución de IDs en tiempo de ejecución
                const currentOrderIds = (
                    (typeof window !== 'undefined'
                        ? (new URLSearchParams(window.location.search).get('orderIds') ||
                           new URLSearchParams(window.location.search).get('ids') ||
                           new URLSearchParams(window.location.search).get('orderId') ||
                           new URLSearchParams(window.location.search).get('id') || '')
                        : '') || rawOrderIds
                ).trim();

                if (currentOrderIds) {
                    const ids = currentOrderIds.split(',').map(id => id.trim()).filter(Boolean);
                    if (ids.length === 0) {
                        setOrders([]);
                        setLoading(false);
                        return;
                    }

                    // Soporte universal para UUIDs o sequence_ids (ej. #1410_1088 o 1088)
                    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
                    const isAllUuids = ids.every(id => uuidRegex.test(id));

                    if (isAllUuids) {
                        query = query.in('id', ids);
                    } else {
                        const validUuids = ids.filter(id => uuidRegex.test(id));
                        const numericIds = ids
                            .map(id => {
                                if (id.includes('_')) return Number(id.split('_')[1]);
                                return Number(id);
                            })
                            .filter(n => !isNaN(n) && n > 0);

                        const orConditions: string[] = [];
                        if (validUuids.length > 0) {
                            orConditions.push(`id.in.(${validUuids.join(',')})`);
                        }
                        if (numericIds.length > 0) {
                            orConditions.push(`sequence_id.in.(${numericIds.join(',')})`);
                        }
                        if (orConditions.length > 0) {
                            query = query.or(orConditions.join(','));
                        } else {
                            query = query.in('id', ids);
                        }
                    }
                    query = query.neq('status', 'cancelled');
                } else if (selectedDate) {
                    const OPERATIONAL_STATUSES = ['pending_approval', 'pending', 'recibido', 'para_compra', 'approved', 'picking', 'shipped', 'delivered', 'completed'];
                    query = query.eq('delivery_date', selectedDate).in('status', OPERATIONAL_STATUSES);
                } else {
                    setOrders([]);
                    setLoading(false);
                    return;
                }

                const [ordersRes, stocksRes] = await Promise.all([
                    query.order('created_at', { ascending: true }),
                    supabase.from('inventory_stocks').select('product_id, quantity').eq('status', 'available').limit(5000)
                ]);

                if (ordersRes.error) {
                    console.error('Error cargando pedidos para contingencia:', ordersRes.error);
                } else {
                    const rawOrders = (ordersRes.data as any[]) || [];
                    setSpaceSyncWarning(null);
                    try {
                        // Precargar operational_launch_cutoff por fecha para que la compuerta de impresión sea síncrona (cero popup blocker)
                        const uniqueDates = Array.from(
                            new Set(
                                [
                                    ...rawOrders.map((o: any) => String(o?.delivery_date || '').trim().slice(0, 10)),
                                    String(selectedDate || '').trim().slice(0, 10),
                                ].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
                            )
                        );
                        if (uniqueDates.length > 0) {
                            const { data: cutoffRows } = await supabase
                                .from('app_settings')
                                .select('key, value')
                                .in('key', uniqueDates.map((d) => getLaunchCutoffSettingKey(d)));
                            const closedDates = new Set<string>();
                            for (const row of (cutoffRows || []) as any[]) {
                                if (typeof row?.value !== 'string' || !row.value.trim()) continue;
                                try {
                                    const parsed = JSON.parse(row.value);
                                    if (typeof parsed?.launched_at === 'string' && parsed.launched_at.trim().length > 0) {
                                        const dateSuffix = String(row.key || '').split(':').pop() || '';
                                        if (/^\d{4}-\d{2}-\d{2}$/.test(dateSuffix)) {
                                            closedDates.add(dateSuffix);
                                        }
                                    }
                                } catch {
                                    // Ignorar JSON malformado
                                }
                            }
                            setLaunchCutoffDates(closedDates);
                        } else {
                            setLaunchCutoffDates(new Set());
                        }

                        // Escenario 299 / 461: Garantía universal de asignación de bahías aislada ante fallo de escritura
                        await ensureUniversalStagingSpaces(rawOrders, supabase);
                        // Escenario 665: Nunca sellar spaces_locked_at ni dispatch_snapshot sobre pedidos sin lanzar en vista previa
                        const launchedOrders = rawOrders.filter((o: any) =>
                            (LAUNCHED_OPERATIONAL_STATUSES as readonly string[]).includes(String(o?.status || '').trim().toLowerCase())
                        );
                        if (launchedOrders.length > 0) {
                            // Escenario 527: Sellar spaces_locked_at síncronamente dentro del mutex al entrar a impresión física
                            await triggerStagingSpaceRebalance(
                                launchedOrders.map(o => o.delivery_date),
                                { lockOrderIds: launchedOrders.map(o => o.id), lockReason: 'contingency_print' }
                            );
                            // Escenario 542: Sellar dispatch_snapshot de respaldo en pedidos ya lanzados sin congelación previa
                            const { data: { session: freezeSession } } = await supabase.auth.getSession();
                            if (freezeSession?.access_token) {
                                await fetch('/api/orders/launch-freeze', {
                                    method: 'POST',
                                    headers: {
                                        'Content-Type': 'application/json',
                                        Authorization: `Bearer ${freezeSession.access_token}`,
                                    },
                                    body: JSON.stringify({
                                        orderIds: launchedOrders.map(o => o.id),
                                        reason: 'contingency_print',
                                    }),
                                }).catch((freezeErr) => {
                                    console.warn('Advertencia sellando dispatch_snapshot en contingency-print:', freezeErr);
                                });
                            }
                        }
                    } catch (spaceErr: any) {
                        const msg = spaceErr?.message || 'Error al asignar/persistir espacios de bodega en Supabase.';
                        console.error('Error asignando espacios en impresión (lote preservado):', spaceErr);
                        setSpaceSyncWarning(`Advertencia de Bodega: ${msg} Se muestran los pedidos cargados con su última asignación conocida.`);
                    }
                    const profileIds = Array.from(new Set(rawOrders.map(o => o.profile_id || o.profiles?.id).filter(Boolean)));
                    const sixtyDaysAgo = addBogotaDays(getBogotaDateString(), -60);

                    const [histOrdersRes, histPqrsRes] = await Promise.all([
                        profileIds.length > 0
                            ? supabase.from('orders').select('id, profile_id, status, delivery_date, created_at, total, subtotal').in('profile_id', profileIds).gte('delivery_date', sixtyDaysAgo)
                            : Promise.resolve({ data: [] }),
                        profileIds.length > 0
                            ? supabase.from('customer_service_pqrs').select('id, client_id, order_id, subject, created_at, status, primary_photo_url').in('client_id', profileIds).gte('created_at', sixtyDaysAgo)
                            : Promise.resolve({ data: [] })
                    ]);

                    const profilesByProfileId: Record<string, any> = {};
                    rawOrders.forEach(o => {
                        const pid = o.profile_id || o.profiles?.id;
                        if (pid && o.profiles) {
                            profilesByProfileId[pid] = {
                                ...o.profiles,
                                logistics_data: {
                                    ...(o.profiles?.logistics_data || {}),
                                    ...(o.logistics_data?.special_attention ? { special_attention: o.logistics_data.special_attention } : {})
                                }
                            };
                        }
                    });

                    const specialAttentionMap = buildSpecialAttentionByProfileMap(
                        profileIds as string[],
                        (histOrdersRes.data || []) as any[],
                        (histPqrsRes.data || []) as any[],
                        profilesByProfileId
                    );

                    const enrichedOrders = rawOrders.map(o => {
                        const pid = o.profile_id || o.profiles?.id;
                        return {
                            ...o,
                            special_attention: pid ? specialAttentionMap[pid] : undefined
                        };
                    });

                    const missingSnapProdIds = Array.from(new Set(
                        enrichedOrders.flatMap((o: any) => {
                            const livePids = new Set((o.order_items || []).map((it: any) => it.product_id).filter(Boolean));
                            const snapItems = extractDispatchSnapshot(o.logistics_data, o.created_at)?.items;
                            if (!Array.isArray(snapItems)) return [];
                            return snapItems
                                .map((si: any) => si?.product_id)
                                .filter((pid: string) => pid && !livePids.has(pid));
                        })
                    )) as string[];

                    if (missingSnapProdIds.length > 0) {
                        const { data: snapProds } = await supabase
                            .from('products')
                            .select('id, name, accounting_id, sku, unit_of_measure, iva_rate, category, parent_id, min_inventory_level')
                            .in('id', missingSnapProdIds);
                        const nextMap = new Map<string, any>();
                        (snapProds || []).forEach((p: any) => nextMap.set(p.id, p));
                        setSnapshotProductsMap(nextMap);
                    } else {
                        setSnapshotProductsMap(new Map());
                    }

                    setOrders(enrichedOrders);
                }

                const stockMap: Record<string, number> = {};
                (stocksRes.data || []).forEach((s: any) => {
                    stockMap[s.product_id] = (stockMap[s.product_id] || 0) + (Number(s.quantity) || 0);
                });
                setStocks(stockMap);

            } catch (err) {
                console.error('Excepción cargando datos de contingencia:', err);
            } finally {
                setLoading(false);
            }
        };

        fetchOrdersData();
    }, [rawOrderIds, selectedDate]);

    // Consolidado de Compras Corabastos (Planilla Maestra de Compras)
    const consolidatedPurchases = useMemo(() => {
        const map = new Map<string, {
            name: string;
            accounting_id?: number | string | null;
            variant_label?: string;
            unit: string;
            totalQty: number;
            withMerma: number;
            ordersCount: number;
        }>();

        orders.forEach(order => {
            (order.order_items || []).forEach(item => {
                const prodName = item.products?.name || item.nickname || 'Producto Sin Nombre';
                const accountingId = item.products?.accounting_id;
                const unit = item.unit || item.products?.unit_of_measure || 'Kg';
                const qty = Number(item.quantity || 0);
                const variant = formatStructuredSpecification({
                    quantity: item.quantity,
                    unit: item.unit || item.products?.unit_of_measure,
                    variant_label: item.variant_label,
                    selected_options: item.selected_options,
                    productName: prodName
                }) || '';

                // Escenario 439 SDD: Agrupación canónica por accounting_id o product_id para evitar fragmentación por texto
                const key = accountingId 
                    ? `acc_${accountingId}_${unit}`.toLowerCase()
                    : (item.product_id ? `prod_${item.product_id}_${unit}`.toLowerCase() : `${prodName}_${variant}_${unit}`.toLowerCase());

                if (!map.has(key)) {
                    map.set(key, {
                        name: item.products?.name || prodName,
                        accounting_id: accountingId,
                        variant_label: variant || undefined,
                        unit,
                        totalQty: 0,
                        withMerma: 0,
                        ordersCount: 0
                    });
                }
                const record = map.get(key)!;
                record.totalQty += qty;
                record.ordersCount += 1;
            });
        });

        const list = Array.from(map.values()).map(item => ({
            ...item,
            withMerma: Math.round(item.totalQty * 1.05 * 10) / 10
        }));

        return list.sort((a, b) => b.totalQty - a.totalQty);
    }, [orders]);

    const formatMoney = (amount: number) => {
        return new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 }).format(amount || 0);
    };

    const handleExportExcel = async () => {
        if (!orders || orders.length === 0) return;
        if (!isWizardBatch && orders.some((o) => isPendingReleaseStatus(o.status))) {
            const pendingList = orders
                .filter((o) => isPendingReleaseStatus(o.status))
                .map((o) => `#${getFriendlyOrderId(o)}`)
                .join(', ');
            const ok = window.confirm(
                `Advertencia: Hay pedidos aún pendientes de aprobación (${pendingList}) que NO entrarán al Balance Diario hasta ser lanzados/impresos.\n\n¿Deseas exportar el Excel de todos modos?`
            );
            if (!ok) return;
        }
        const fileDateForPicker = orders[0]?.delivery_date || selectedDate || getBogotaDateString();
        const manifestExcelName = `Manifiesto_Ruta_${fileDateForPicker}.xlsx`;
        let fileHandle: any = null;
        try {
            fileHandle = await acquireSaveFileHandle({
                suggestedName: manifestExcelName,
                description: 'Libro de Microsoft Excel (.xlsx)',
                mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                extension: '.xlsx',
            });
        } catch (err) {
            if (isSavePickerAborted(err)) return;
        }
        const XLSX = await import('xlsx');
        if (!orders || orders.length === 0) return;

        const data = orders.map((order, idx) => {
            const orderNum = getFriendlyOrderId(order);
            const branchName = extractBranchOnly(order);
            const { parentName } = extractParentAndBranch(order);
            const { weightKg, crates } = getOrderWeightAndCrates(order);
            const slotInfo = resolveDeliverySlotInfo(order);
            const locInfo = resolveLocalityAndCity(order);
            const addressClean = cleanAddress(order.shipping_address || order.profiles?.address);
            const phone = cleanPhoneNumber(order.profiles?.contact_phone || order.profiles?.phone);
            const bay = order.warehouse_spaces && order.warehouse_spaces.length > 0 
                ? `Espacio ${formatSpaceLabel(order.warehouse_spaces)}` 
                : '';

            return {
                '#': idx + 1,
                'Pedido': `#${orderNum}`,
                'Espacio': bay,
                'Razón Social Matriz': parentName,
                'Sucursal / Punto de Entrega': branchName,
                'Dirección': addressClean,
                'Localidad': locInfo.locality || locInfo.fullLocationText,
                'Municipio': locInfo.municipality || 'Bogotá D.C.',
                'Teléfono Contacto': phone,
                'Canastillas': crates,
                'Peso Total (Kg)': Number(weightKg.toFixed(1)),
                'Franja Horaria': slotInfo.slot,
                'Tipo de Franja': slotInfo.isExceptional ? 'Excepcional' : 'Estándar',
                'Notas de Horario': slotInfo.note || '',
                'Notas de Ruta / Pedido': order.special_notes || ''
            };
        });

        const worksheet = XLSX.utils.json_to_sheet(data);
        worksheet['!cols'] = [
            { wch: 5 },  // #
            { wch: 14 }, // Pedido
            { wch: 12 }, // Bahía
            { wch: 30 }, // Razón Social
            { wch: 32 }, // Sucursal
            { wch: 38 }, // Dirección
            { wch: 18 }, // Localidad
            { wch: 18 }, // Municipio
            { wch: 16 }, // Teléfono
            { wch: 13 }, // Canastillas
            { wch: 15 }, // Peso Total (Kg)
            { wch: 16 }, // Franja Horaria
            { wch: 14 }, // Tipo de Franja
            { wch: 22 }, // Notas Horario
            { wch: 35 }  // Notas Ruta
        ];

        const workbook = XLSX.utils.book_new();
        XLSX.utils.book_append_sheet(workbook, worksheet, 'Manifiesto de Ruta');
        const fileDate = orders[0]?.delivery_date || selectedDate || getBogotaDateString();
        await saveWorkbookWithPicker(XLSX, workbook, manifestExcelName, fileHandle);
    };

    const showAll = mode === 'all';
    const showPurchases = showAll || mode === 'purchases';
    const showRemissions = showAll || mode === 'remissions';
    const showDispatch = showAll || mode === 'dispatch';

    const explicitOrderIdsList = useMemo(
        () => rawOrderIds.split(',').map(s => s.trim()).filter(Boolean),
        [rawOrderIds]
    );
    const isSingleExplicitOrder = explicitOrderIdsList.length === 1;

    const excludedFacImpCount = useMemo(() => {
        if (mode !== 'remissions' || isSingleExplicitOrder) return 0;
        return orders.filter(o => isOrderInvoiceRequiredForPrint(o)).length;
    }, [orders, mode, isSingleExplicitOrder]);

    // Pedidos activos para remisiones o despachos (excluye FAC-IMP por defecto en lote de remisiones: 1 documento por carga)
    // Escenario 544: En lote de remisiones de ruta, excluir pedidos warehouse_pickup (se entregan por QR en TH)
    const activePrintOrders = useMemo(() => {
        const withoutPickup = (mode === 'remissions' && !isSingleExplicitOrder)
            ? orders.filter(o => (o as any).fulfillment_mode !== 'warehouse_pickup' && o.logistics_data?.fulfillment_mode !== 'warehouse_pickup')
            : orders;
        const base = (mode === 'remissions' && !isSingleExplicitOrder && !includeFacImpGuides)
            ? withoutPickup.filter(o => !isOrderInvoiceRequiredForPrint(o))
            : withoutPickup;
        if (mode !== 'remissions') return base;
        return base.map((o) => {
            const projected = (useLiveNet || o?.logistics_data?.requires_remission_reprint === true)
                ? o
                : projectOrderFromDispatchSnapshot(o, snapshotProductsMap);
            return {
                ...projected,
                order_items: (projected.order_items || []).filter((it: any) => Number(it.quantity || 0) > 0),
            };
        });
    }, [orders, mode, isSingleExplicitOrder, includeFacImpGuides, snapshotProductsMap, useLiveNet]);

    const totalRemissionSheets = useMemo(() => {
        return activePrintOrders.reduce((acc, o) => acc + paginateRemissionItems(o.order_items || []).length * 2, 0);
    }, [activePrintOrders]);

    // Filtrado en memoria de alta velocidad para el Omnibox (0 tokens, 0 llamadas a BD)
    const filteredMatches = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        if (!q) return [];
        return activePrintOrders.filter(order => {
            const orderNum = getFriendlyOrderId(order).toLowerCase();
            const { parentName, branchName } = extractParentAndBranch(order);
            const pName = parentName.toLowerCase();
            const bName = branchName.toLowerCase();
            const cName = (order.customer_name || '').toLowerCase();
            const nit = (order.profiles?.nit || '').toLowerCase();
            const espacio = (order.warehouse_spaces && order.warehouse_spaces.length > 0)
                ? formatSpaceLabel(order.warehouse_spaces).toLowerCase()
                : '';
            return (
                orderNum.includes(q) ||
                pName.includes(q) ||
                bName.includes(q) ||
                cName.includes(q) ||
                nit.includes(q) ||
                espacio.includes(q)
            );
        });
    }, [activePrintOrders, searchQuery]);

    const scrollToOrder = (orderId: string) => {
        const el = document.getElementById(`remission-order-${orderId}`);
        if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'start' });
            setHighlightedOrderId(orderId);
            setTimeout(() => {
                setHighlightedOrderId(null);
            }, 2500);
        }
        const idx = activePrintOrders.findIndex(o => o.id === orderId);
        if (idx !== -1) setCurrentOrderIndex(idx);
        setIsSearchOpen(false);
    };

    const handlePrevOrder = () => {
        if (activePrintOrders.length === 0) return;
        const nextIdx = currentOrderIndex > 0 ? currentOrderIndex - 1 : activePrintOrders.length - 1;
        setCurrentOrderIndex(nextIdx);
        scrollToOrder(activePrintOrders[nextIdx].id);
    };

    const handleNextOrder = () => {
        if (activePrintOrders.length === 0) return;
        const nextIdx = currentOrderIndex < activePrintOrders.length - 1 ? currentOrderIndex + 1 : 0;
        setCurrentOrderIndex(nextIdx);
        scrollToOrder(activePrintOrders[nextIdx].id);
    };

    const clearReprintFlagsForOrders = async (targetOrderIds: string[]) => {
        if (mode !== 'remissions' || targetOrderIds.length === 0) return;
        const dirtyIds = orders
            .filter((o) => targetOrderIds.includes(o.id) && o?.logistics_data?.requires_remission_reprint === true)
            .map((o) => o.id);
        if (dirtyIds.length === 0) return;
        try {
            const { data: { session } } = await supabase.auth.getSession();
            const res = await fetch('/api/orders/clear-reprint-flag', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {}),
                },
                body: JSON.stringify({ orderIds: dirtyIds }),
            });
            if (res.ok) {
                setOrders((prev) =>
                    prev.map((o) =>
                        dirtyIds.includes(o.id)
                            ? {
                                  ...o,
                                  logistics_data: {
                                      ...(o.logistics_data || {}),
                                      requires_remission_reprint: false,
                                  },
                              }
                            : o
                    )
                );
            }
        } catch (err) {
            console.warn('[ContingencyPrint] Error limpiando bandera de reimpresión:', err);
        }
    };

    const confirmAndPromotePendingOrders = async (
        targetOrders: OrderData[]
    ): Promise<{ proceed: boolean; targetWindow?: Window | null }> => {
        if (isWizardBatch) {
            return { proceed: true };
        }
        const pendingOrders = targetOrders.filter((o) => isPendingReleaseStatus(o.status));
        if (pendingOrders.length === 0) {
            return { proceed: true };
        }

        const todayBogota = getBogotaDateString();
        const eligibleToPromote: OrderData[] = [];
        const futureDrafts: OrderData[] = [];

        for (const o of pendingOrders) {
            const delivDate = String(o.delivery_date || selectedDate || '').trim().slice(0, 10);
            const hasCutoff = Boolean(delivDate && launchCutoffDates.has(delivDate));
            if (
                resolveInitialOrderStatusForDeliveryDate({
                    deliveryDate: delivDate,
                    todayBogota,
                    hasLaunchCutoffForDate: hasCutoff,
                }) === 'para_compra'
            ) {
                eligibleToPromote.push(o);
            } else {
                futureDrafts.push(o);
            }
        }

        if (eligibleToPromote.length === 0) {
            const futureNums = futureDrafts.map((o) => `#${getFriendlyOrderId(o)}`).join(', ');
            const okFuture = window.confirm(
                `Los siguientes pedidos (${futureDrafts.length}: ${futureNums}) corresponden a una fecha futura sin corte de compras cerrado.\n\nSe imprimirán únicamente como BORRADOR — SIN LANZAR (NO DESPACHAR) para no alterar la cola de Fabián. ¿Continuar?`
            );
            return { proceed: okFuture };
        }

        const promoNums = eligibleToPromote.map((o) => `#${getFriendlyOrderId(o)}`).join(', ');
        const futureNote =
            futureDrafts.length > 0
                ? `\n\nNota: ${futureDrafts.length} pedido(s) de fecha futura sin corte (${futureDrafts
                      .map((o) => `#${getFriendlyOrderId(o)}`)
                      .join(', ')}) permanecerán como BORRADOR.`
                : '';

        const confirmed = window.confirm(
            `Los siguientes ${eligibleToPromote.length} pedido(s) están Pendientes de Aprobación:\n${promoNums}\n\nPara imprimir su remisión y despacharlos, pasarán a Compras (para_compra) y quedarán visibles en Inventarios.${futureNote}\n\n¿Confirmar aprobación e imprimir?`
        );
        if (!confirmed) {
            return { proceed: false };
        }

        // Pre-abrir ventana síncronamente antes del await para evitar popup blocker en Chromium
        const targetWindow = window.open('', '_blank');
        if (!targetWindow) {
            alert('Por favor permite las ventanas emergentes (pop-ups) en tu navegador para generar el documento de impresión.');
            return { proceed: false };
        }

        try {
            const { data: { session } } = await supabase.auth.getSession();
            if (!session?.access_token) {
                if (!targetWindow.closed) targetWindow.close();
                alert('Tu sesión expiró. Recarga la página e inicia sesión antes de aprobar e imprimir.');
                return { proceed: false };
            }

            const promotedIds: string[] = [];
            for (const o of eligibleToPromote) {
                const res = await fetch('/api/orders/update', {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${session.access_token}`,
                    },
                    body: JSON.stringify({
                        orderId: o.id,
                        updates: { status: 'para_compra' },
                        auditLog: {
                            action: 'promote_on_remission_print',
                            old_data: { status: o.status },
                            new_data: { status: 'para_compra' },
                        },
                    }),
                });
                const json = await res.json().catch(() => ({}));
                if (!res.ok || !json?.success) {
                    if (!targetWindow.closed) targetWindow.close();
                    alert(`No se pudo aprobar el pedido #${getFriendlyOrderId(o)}: ${json?.error || res.statusText}`);
                    return { proceed: false };
                }
                promotedIds.push(o.id);
            }

            // Sellar dispatch_snapshot de respaldo (best-effort) para trazabilidad de ediciones posteriores
            await fetch('/api/orders/launch-freeze', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${session.access_token}`,
                },
                body: JSON.stringify({
                    orderIds: promotedIds,
                    reason: 'contingency_print',
                }),
            }).catch((err) => {
                console.warn('[ContingencyPrint] Advertencia sellando launch-freeze tras promoción:', err);
            });

            const promotedSet = new Set(promotedIds);
            setOrders((prev) =>
                prev.map((o) => (promotedSet.has(o.id) ? { ...o, status: 'para_compra' } : o))
            );
            // Esperar flush del DOM (2 rAF) para remover el banner BORRADOR antes de capturar innerHTML
            await new Promise<void>((resolve) =>
                requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            );

            return { proceed: true, targetWindow };
        } catch (err: any) {
            if (!targetWindow.closed) targetWindow.close();
            alert(err?.message || 'Error aprobando pedidos para impresión.');
            return { proceed: false };
        }
    };

    const handlePrintSingleOrder = async (orderId: string, orderNum: string, clientName: string) => {
        const targetOrder = orders.find((o) => o.id === orderId);
        if (targetOrder) {
            const guard = await confirmAndPromotePendingOrders([targetOrder]);
            if (!guard.proceed) return;
            const el = document.getElementById(`remission-order-${orderId}`);
            if (!el) {
                if (guard.targetWindow && !guard.targetWindow.closed) guard.targetWindow.close();
                return;
            }
            const safeClient = clientName.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 30);
            const win = printViaNewWindow({
                element: el,
                title: `Remision_${orderNum}_${safeClient}`,
                paperSize: 'letter',
                orientation: 'portrait',
                margin: '6mm 8mm',
                ...(guard.targetWindow !== undefined ? { targetWindow: guard.targetWindow } : {}),
            });
            if (win !== null) {
                void clearReprintFlagsForOrders([orderId]);
            }
            return;
        }
        const el = document.getElementById(`remission-order-${orderId}`);
        if (!el) return;
        const safeClient = clientName.replace(/[^a-zA-Z0-9]/g, '_').substring(0, 30);
        const win = printViaNewWindow({
            element: el,
            title: `Remision_${orderNum}_${safeClient}`,
            paperSize: 'letter',
            orientation: 'portrait',
            margin: '6mm 8mm'
        });
        if (win !== null) {
            void clearReprintFlagsForOrders([orderId]);
        }
    };

    if (loading) {
        return (
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', fontFamily: 'sans-serif' }}>
                <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: '#0F172A', marginBottom: '8px' }}>
                    Generando Kit de Contingencia de Piso...
                </div>
                <div style={{ color: '#64748B', fontSize: '0.9rem' }}>
                    Compilando remisiones, planilla de compras y manifiesto de ruta.
                </div>
            </div>
        );
    }

    return (
        <div className="print-root-wrapper" style={{ backgroundColor: '#F8FAFC', minHeight: '100vh', padding: '20px 0', color: '#000', fontFamily: 'Arial, Helvetica, sans-serif' }}>
            {/* CSS Print Rules */}
            <style dangerouslySetInnerHTML={{ __html: `
                @media print {
                    .no-print { display: none !important; }
                    html, body, .print-root-wrapper { background: white !important; padding: 0 !important; margin: 0 !important; min-height: 0 !important; height: auto !important; color: black !important; }
                    .print-doc-wrapper { max-width: 100% !important; margin: 0 !important; padding: 0 !important; gap: 0 !important; display: block !important; }
                    .page-break { page-break-after: always; break-after: page; }
                    .avoid-break { page-break-inside: avoid; break-inside: avoid; }
                    .print-sheet {
                        box-shadow: none !important;
                        border: none !important;
                        margin: 0 !important;
                        padding: 0 !important;
                        width: 100% !important;
                    }
                    .order-remission-group {
                        border: none !important;
                        box-shadow: none !important;
                        outline: none !important;
                        background: transparent !important;
                        padding: 0 !important;
                        margin: 0 !important;
                    }
                }
                @page {
                    size: ${mode === 'dispatch' ? 'legal portrait' : 'letter portrait'};
                    margin: ${mode === 'dispatch' ? '8mm 10mm' : '6mm 8mm'};
                }
            ` }} />

            {/* Top Control Bar (Non-printable) - 100% Sticky */}
            <div className="no-print" style={{
                position: 'sticky',
                top: 0,
                zIndex: 9999,
                backgroundColor: '#FFFFFF',
                borderBottom: '1px solid #CBD5E1',
                padding: '0.35rem 1rem',
                boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                flexWrap: 'wrap',
                gap: '8px'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <button
                        onClick={() => router.back()}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '3px 8px',
                            backgroundColor: '#F8FAFC',
                            border: '1px solid #CBD5E1',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.74rem',
                            fontWeight: '700',
                            color: '#334155'
                        }}
                    >
                        <ArrowLeft size={13} /> Volver
                    </button>

                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <h1 style={{ margin: 0, fontSize: '0.88rem', fontWeight: '900', color: '#0F172A', display: 'flex', alignItems: 'center', gap: '6px', whiteSpace: 'nowrap' }}>
                            {mode === 'dispatch' ? (
                                <>
                                    <Truck size={16} color="#0D7A57" />
                                    Manifiesto de Ruta & Canastillas
                                </>
                            ) : mode === 'remissions' ? (
                                <>
                                    <Printer size={16} color="#0D7A57" />
                                    Remisiones de Entrega (Duplicado)
                                </>
                            ) : mode === 'purchases' ? (
                                <>
                                    <ShieldAlert size={16} color="#0F172A" />
                                    Planilla Maestra de Compras
                                </>
                            ) : (
                                <>
                                    <ShieldAlert size={16} color="#DC2626" />
                                    Kit de Contingencia Integral
                                </>
                            )}
                        </h1>
                        <span style={{ fontSize: '0.68rem', fontWeight: '700', color: '#0D7A57', backgroundColor: '#ECFDF5', padding: '1px 6px', borderRadius: '12px', border: '1px solid #A7F3D0', whiteSpace: 'nowrap' }}>
                            {activePrintOrders.length} {mode === 'dispatch' ? 'paradas' : 'ped.'} {mode === 'remissions' ? `(${totalRemissionSheets} hojas)` : ''}
                        </span>
                        {mode === 'remissions' && excludedFacImpCount > 0 && (
                            <button
                                type="button"
                                onClick={() => setIncludeFacImpGuides(prev => !prev)}
                                title={includeFacImpGuides
                                    ? 'Ocultar pedidos de Factura 1er Corte (regla 1 documento por carga)'
                                    : 'Incluir temporalmente como guía interna los pedidos que ya viajan con Factura de 1er Corte'}
                                style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    fontSize: '0.68rem',
                                    fontWeight: '700',
                                    padding: '2px 8px',
                                    borderRadius: '12px',
                                    border: includeFacImpGuides ? '1px solid #F59E0B' : '1px solid #CBD5E1',
                                    backgroundColor: includeFacImpGuides ? '#FEF3C7' : '#F8FAFC',
                                    color: includeFacImpGuides ? '#92400E' : '#475569',
                                    cursor: 'pointer',
                                    whiteSpace: 'nowrap'
                                }}
                            >
                                <FileText size={11} />
                                {includeFacImpGuides
                                    ? `Incluyendo +${excludedFacImpCount} FAC-IMP`
                                    : `FAC-IMP omitidos (${excludedFacImpCount})`}
                            </button>
                        )}
                    </div>

                    {/* Superbuscador Omnibox de Documentos & Navegador Secuencial (SpaceX Raptor 3) */}
                    <div ref={searchContainerRef} style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <div style={{
                            display: 'flex',
                            alignItems: 'center',
                            backgroundColor: '#F8FAFC',
                            border: '1px solid #CBD5E1',
                            borderRadius: '6px',
                            padding: '2px 8px',
                            gap: '6px',
                            width: '270px',
                            boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.04)'
                        }}>
                            <Search size={13} color="#64748B" />
                            <input
                                ref={searchInputRef}
                                type="text"
                                placeholder="Buscar pedido, cliente, espacio... (Ctrl+K)"
                                value={searchQuery}
                                onChange={(e) => {
                                    setSearchQuery(e.target.value);
                                    setIsSearchOpen(true);
                                }}
                                onFocus={() => {
                                    if (searchQuery.trim()) setIsSearchOpen(true);
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Enter' && filteredMatches.length > 0) {
                                        scrollToOrder(filteredMatches[0].id);
                                    }
                                }}
                                style={{
                                    border: 'none',
                                    background: 'transparent',
                                    fontSize: '0.72rem',
                                    outline: 'none',
                                    width: '100%',
                                    color: '#0F172A',
                                    fontWeight: '500'
                                }}
                            />
                            {searchQuery && (
                                <button
                                    type="button"
                                    onClick={() => {
                                        setSearchQuery('');
                                        setIsSearchOpen(false);
                                    }}
                                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, display: 'flex' }}
                                >
                                    <X size={12} color="#94A3B8" />
                                </button>
                            )}
                        </div>

                        {/* Stepper Secuencial [ ◀ X de N ▶ ] */}
                        {activePrintOrders.length > 0 && (
                            <div style={{ display: 'inline-flex', alignItems: 'center', backgroundColor: '#F8FAFC', border: '1px solid #CBD5E1', borderRadius: '6px', padding: '1px 3px' }}>
                                <button
                                    type="button"
                                    onClick={handlePrevOrder}
                                    title="Pedido anterior"
                                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: '2px 3px', display: 'flex', alignItems: 'center', color: '#334155' }}
                                >
                                    <ChevronLeft size={13} />
                                </button>
                                <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#0F172A', padding: '0 4px', whiteSpace: 'nowrap' }}>
                                    {currentOrderIndex + 1} / {activePrintOrders.length}
                                </span>
                                <button
                                    type="button"
                                    onClick={handleNextOrder}
                                    title="Siguiente pedido"
                                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: '2px 3px', display: 'flex', alignItems: 'center', color: '#334155' }}
                                >
                                    <ChevronRight size={13} />
                                </button>
                            </div>
                        )}

                        {/* Dropdown de Coincidencias */}
                        {isSearchOpen && searchQuery.trim() && (
                            <div style={{
                                position: 'absolute',
                                top: '100%',
                                left: 0,
                                marginTop: '4px',
                                width: '380px',
                                maxHeight: '320px',
                                overflowY: 'auto',
                                backgroundColor: '#FFFFFF',
                                border: '1px solid #CBD5E1',
                                borderRadius: '8px',
                                boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.1), 0 8px 10px -6px rgba(0, 0, 0, 0.1)',
                                zIndex: 10000,
                                padding: '4px'
                            }}>
                                <div style={{ padding: '4px 8px', fontSize: '0.65rem', fontWeight: '700', color: '#64748B', borderBottom: '1px solid #F1F5F9', display: 'flex', justifyContent: 'space-between' }}>
                                    <span>{filteredMatches.length} coincidencias</span>
                                    <span>Presiona Enter para ir al primero</span>
                                </div>
                                {filteredMatches.length === 0 ? (
                                    <div style={{ padding: '12px 8px', textAlign: 'center', fontSize: '0.74rem', color: '#94A3B8' }}>
                                        No se encontraron remisiones para "{searchQuery}"
                                    </div>
                                ) : (
                                    filteredMatches.map((matchedOrder) => {
                                        const ordNum = getFriendlyOrderId(matchedOrder);
                                        const { parentName: pN, branchName: bN } = extractParentAndBranch(matchedOrder);
                                        const espLabel = (matchedOrder.warehouse_spaces && matchedOrder.warehouse_spaces.length > 0)
                                            ? formatSpaceLabel(matchedOrder.warehouse_spaces)
                                            : null;
                                        return (
                                            <div
                                                key={`match-${matchedOrder.id}`}
                                                onClick={() => scrollToOrder(matchedOrder.id)}
                                                style={{
                                                    padding: '6px 8px',
                                                    borderRadius: '6px',
                                                    cursor: 'pointer',
                                                    borderBottom: '1px solid #F8FAFC',
                                                    transition: 'background-color 0.1s ease',
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'space-between',
                                                    gap: '8px'
                                                }}
                                                onMouseEnter={(e) => (e.currentTarget.style.backgroundColor = '#F0FDF4')}
                                                onMouseLeave={(e) => (e.currentTarget.style.backgroundColor = 'transparent')}
                                            >
                                                <div style={{ minWidth: 0, flex: 1 }}>
                                                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                                        <span style={{ fontWeight: '800', fontSize: '0.75rem', color: '#0F172A' }}>
                                                            #{ordNum}
                                                        </span>
                                                        {espLabel && (
                                                            <span style={{ fontSize: '0.62rem', fontWeight: '700', backgroundColor: '#E2E8F0', padding: '1px 5px', borderRadius: '3px', color: '#1E293B' }}>
                                                                Esp. {espLabel}
                                                            </span>
                                                        )}
                                                    </div>
                                                    <div style={{ fontSize: '0.7rem', color: '#334155', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                        {pN}
                                                    </div>
                                                    {bN && (
                                                        <div style={{ fontSize: '0.64rem', color: '#64748B', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                                            {bN}
                                                        </div>
                                                    )}
                                                </div>
                                                <span style={{ fontSize: '0.66rem', color: '#0D7A57', fontWeight: '700', whiteSpace: 'nowrap' }}>
                                                    Ir ↗
                                                </span>
                                            </div>
                                        );
                                    })
                                )}
                            </div>
                        )}
                    </div>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    {/* Selector de Documento Imprimible & Fecha con Persistencia */}
                    <PrintDocumentSwitcher
                        currentDoc={mode === 'dispatch' ? 'manifest' : 'contingency'}
                        selectedDate={selectedDate}
                        onDateChange={(newDate) => {
                            setSelectedDate(newDate);
                            const params = new URLSearchParams();
                            params.set('date', newDate);
                            if (mode && mode !== 'remissions') params.set('mode', mode);
                            if (rawOrderIds) params.set('orderIds', rawOrderIds);
                            router.replace(`/admin/orders/contingency-print?${params.toString()}`);
                        }}
                        orderIds={rawOrderIds || undefined}
                    />

                    {/* Botón Descargar Excel (Visible en modo Manifiesto o Todo) */}
                    {(mode === 'dispatch' || mode === 'all') && (
                        <button
                            onClick={handleExportExcel}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                padding: '4px 10px',
                                backgroundColor: '#FFFFFF',
                                color: '#059669',
                                border: '1px solid #10B981',
                                borderRadius: '6px',
                                cursor: 'pointer',
                                fontSize: '0.76rem',
                                fontWeight: '800',
                                boxShadow: '0 1px 3px rgba(16, 185, 129, 0.1)',
                                whiteSpace: 'nowrap'
                            }}
                            title="Descargar manifiesto de ruta en formato Excel (XLSX)"
                        >
                            <FileSpreadsheet size={14} /> Excel
                        </button>
                    )}

                    <DirectPdfSaveButton
                        docType={mode === 'dispatch' ? 'manifest' : 'contingency'}
                        selectedDate={orders[0]?.delivery_date || selectedDate}
                        containerRef={printDocRef}
                        beforePrint={() =>
                            confirmAndPromotePendingOrders(mode === 'remissions' ? activePrintOrders : orders)
                        }
                        onPrintSuccess={() => {
                            if (mode === 'remissions') {
                                void clearReprintFlagsForOrders(activePrintOrders.map((o) => o.id));
                            }
                        }}
                    />
                    {/* Botón Descargar PDF (Legacy Hidden) */}
                    {false && (
                    <button
                        onClick={() => {
                            const docName = mode === 'purchases' 
                                ? `Planilla_Compras_${orders[0]?.delivery_date || selectedDate}`
                                : mode === 'remissions'
                                ? (activePrintOrders.length === 1 ? `Remision_${getFriendlyOrderId(activePrintOrders[0])}` : `Remisiones_Duplicadas_${activePrintOrders[0]?.delivery_date || selectedDate}`)
                                : mode === 'dispatch'
                                ? `Manifiesto_Flota_${orders[0]?.delivery_date || selectedDate}`
                                : `Kit_Contingencia_${orders[0]?.delivery_date || selectedDate}`;

                            printViaNewWindow({
                                element: printDocRef.current,
                                title: docName,
                                paperSize: mode === 'dispatch' ? 'oficio' : 'letter',
                                orientation: 'portrait',
                                margin: mode === 'dispatch' ? '8mm 10mm' : '6mm 8mm'
                            });
                        }}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '4px 10px',
                            backgroundColor: '#FFFFFF',
                            color: '#0369A1',
                            border: '1px solid #0284C7',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.76rem',
                            fontWeight: '800',
                            boxShadow: '0 1px 3px rgba(2, 132, 199, 0.1)',
                            whiteSpace: 'nowrap'
                        }}
                        title="Abre la vista limpia oficial para guardar como archivo PDF"
                    >
                        <Download size={14} /> PDF
                    </button>

                    )}
                    {/* Botón Imprimir Físico */}
                    <button
                        onClick={async () => {
                            const targetList = mode === 'remissions' ? activePrintOrders : orders;
                            const guard = await confirmAndPromotePendingOrders(targetList);
                            if (!guard.proceed) return;
                            const win = printViaNewWindow({
                                element: printDocRef.current,
                                title: mode === 'dispatch' 
                                    ? `Manifiesto de Ruta - ${orders.length} Paradas`
                                    : mode === 'remissions'
                                    ? `Remisiones de Entrega - ${activePrintOrders.length} Pedidos (${totalRemissionSheets} Hojas)`
                                    : `Kit de Contingencia - ${orders.length} Pedidos (${mode.toUpperCase()})`,
                                paperSize: mode === 'dispatch' ? 'oficio' : 'letter',
                                orientation: 'portrait',
                                margin: mode === 'dispatch' ? '8mm 10mm' : '6mm 8mm',
                                ...(guard.targetWindow !== undefined ? { targetWindow: guard.targetWindow } : {}),
                            });
                            if (win !== null && mode === 'remissions') {
                                void clearReprintFlagsForOrders(activePrintOrders.map((o) => o.id));
                            }
                        }}
                        style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '4px 12px',
                            backgroundColor: '#0D7A57',
                            color: '#FFFFFF',
                            border: 'none',
                            borderRadius: '6px',
                            cursor: 'pointer',
                            fontSize: '0.76rem',
                            fontWeight: '800',
                            boxShadow: '0 1px 4px rgba(13, 122, 87, 0.25)',
                            whiteSpace: 'nowrap'
                        }}
                    >
                        <Printer size={14} /> Imprimir {mode === 'remissions' ? `Remisiones (${activePrintOrders.length})` : mode === 'dispatch' ? 'Manifiesto' : 'Kit'}
                    </button>
                </div>
            </div>

            {/* Printable Container (Attached ref for clean new-window printing) */}
            <div ref={printDocRef} className="print-doc-wrapper" style={{ maxWidth: '850px', margin: '0.75rem auto', display: 'flex', flexDirection: 'column', gap: '20px' }}>

                {spaceSyncWarning && (
                    <div className="no-print" style={{ backgroundColor: '#FFFBEB', border: '1.5px solid #F59E0B', color: '#92400E', padding: '0.75rem 1rem', borderRadius: '8px', fontSize: '0.8rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: '8px' }}>
                        <ShieldAlert size={16} color="#D97706" style={{ flexShrink: 0 }} />
                        <span>{spaceSyncWarning}</span>
                    </div>
                )}

                {orders.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '3.5rem 2rem', backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #CBD5E1', maxWidth: '650px', margin: '2rem auto', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                        <ShieldAlert size={44} color="#64748B" style={{ margin: '0 auto 1rem' }} />
                        <h3 style={{ margin: '0 0 0.5rem', fontWeight: '800', fontSize: '1.1rem', color: '#0F172A' }}>No hay pedidos registrados para el {selectedDate}</h3>
                        <p style={{ margin: '0 0 1.25rem', color: '#64748B', fontSize: '0.85rem' }}>Verifica si los pedidos corresponden a otra jornada de entrega o utiliza los accesos rápidos:</p>
                        <div style={{ display: 'inline-flex', gap: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
                            <button
                                type="button"
                                onClick={() => {
                                    const todayStr = getBogotaDate(0);
                                    setSelectedDate(todayStr);
                                    router.replace(`/admin/orders/contingency-print?date=${todayStr}&mode=${mode}`);
                                }}
                                style={{
                                    padding: '6px 14px',
                                    borderRadius: '6px',
                                    backgroundColor: '#0D7A57',
                                    color: '#FFFFFF',
                                    border: 'none',
                                    fontSize: '0.8rem',
                                    fontWeight: '800',
                                    cursor: 'pointer',
                                    boxShadow: '0 1px 3px rgba(13, 122, 87, 0.2)'
                                }}
                            >
                                Ver tanda de Hoy ({getBogotaDate(0)})
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    const yestStr = getBogotaDate(-1);
                                    setSelectedDate(yestStr);
                                    router.replace(`/admin/orders/contingency-print?date=${yestStr}&mode=${mode}`);
                                }}
                                style={{
                                    padding: '6px 14px',
                                    borderRadius: '6px',
                                    backgroundColor: '#F1F5F9',
                                    color: '#334155',
                                    border: '1px solid #CBD5E1',
                                    fontSize: '0.8rem',
                                    fontWeight: '700',
                                    cursor: 'pointer'
                                }}
                            >
                                Ver tanda de Ayer ({getBogotaDate(-1)})
                            </button>
                        </div>
                    </div>
                ) : mode === 'remissions' && activePrintOrders.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '3rem 2rem', backgroundColor: '#FFFFFF', borderRadius: '12px', border: '1px solid #BFDBFE', maxWidth: '650px', margin: '2rem auto', boxShadow: '0 2px 8px rgba(0,0,0,0.04)' }}>
                        <FileText size={42} color="#1D4ED8" style={{ margin: '0 auto 1rem' }} />
                        <h3 style={{ margin: '0 0 0.5rem', fontWeight: '800', fontSize: '1.05rem', color: '#0F172A' }}>
                            Los {excludedFacImpCount} pedidos de esta jornada requieren Factura 1er Corte (FAC-IMP)
                        </h3>
                        <p style={{ margin: '0 0 1.25rem', color: '#475569', fontSize: '0.84rem', lineHeight: 1.5 }}>
                            Por regla de documento único por carga, las órdenes FAC-IMP se omiten del lote de remisiones porque viajan con factura física DIAN emitida en World Office.
                        </p>
                        <button
                            type="button"
                            onClick={() => setIncludeFacImpGuides(true)}
                            style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '6px',
                                padding: '8px 16px',
                                borderRadius: '8px',
                                backgroundColor: '#EFF6FF',
                                color: '#1E40AF',
                                border: '1px solid #93C5FD',
                                fontSize: '0.8rem',
                                fontWeight: '800',
                                cursor: 'pointer'
                            }}
                        >
                            <FileText size={14} /> Mostrar {excludedFacImpCount} guía(s) FAC-IMP de soporte
                        </button>
                    </div>
                ) : (
                    <>
                        {/* ========================================================= */}
                        {/* 1. PLANILLA MAESTRA DE COMPRAS CORABASTOS (FÍSICA DE PISO) */}
                        {/* ========================================================= */}
                        {showPurchases && (() => {
                            const CHUNK_SIZE = 26;
                            const purchasePages: typeof consolidatedPurchases[] = [];
                            for (let i = 0; i < consolidatedPurchases.length; i += CHUNK_SIZE) {
                                purchasePages.push(consolidatedPurchases.slice(i, i + CHUNK_SIZE));
                            }
                            if (purchasePages.length === 0) purchasePages.push([]);

                            return purchasePages.map((pageItems, pageIdx) => {
                                const isLastPage = pageIdx === purchasePages.length - 1;
                                const pageSubtitle = `INVESTMENTS CORTES S.A.S. · Central de Abastos Corabastos · Operación de Contingencia${purchasePages.length > 1 ? ` · HOJA ${pageIdx + 1} DE ${purchasePages.length}` : ''}`;

                                return (
                                    <Letterhead
                                        key={`purchases-page-${pageIdx}`}
                                        title="Planilla Maestra de Compras (Corabastos)"
                                        subtitle={pageSubtitle}
                                        date={orders[0]?.delivery_date || selectedDate}
                                        reference={`Ítems: ${consolidatedPurchases.length}`}
                                        badge="COMPRAS CORABASTOS"
                                        badgeVariant="dark"
                                        className="page-break"
                                        showWatermark={false}
                                        internalList={true}
                                    >
                                        {/* Banner superior con resumen */}
                                        {!isWizardBatch && orders.some((o) => isPendingReleaseStatus(o.status)) && (
                                            <div style={{
                                                backgroundColor: '#FEF2F2',
                                                border: '1.5px solid #DC2626',
                                                color: '#991B1B',
                                                padding: '4px 8px',
                                                borderRadius: '4px',
                                                marginBottom: '6px',
                                                fontSize: '7.2pt',
                                                fontWeight: 900,
                                                textAlign: 'center',
                                                WebkitPrintColorAdjust: 'exact',
                                                printColorAdjust: 'exact',
                                            }}>
                                                BORRADOR — INCLUYE PEDIDOS PENDIENTES DE APROBACIÓN (NO DESPACHAR SIN LANZAR)
                                            </div>
                                        )}
                                        <div style={{
                                            backgroundColor: '#F8FAFC',
                                            padding: '4px 8px',
                                            border: '1px solid #CBD5E1',
                                            borderRadius: '4px',
                                            fontSize: '7pt',
                                            marginBottom: '6px',
                                            display: 'flex',
                                            justifyContent: 'space-between',
                                            alignItems: 'center'
                                        }}>
                                            <div>
                                                <strong style={{ color: '#0F172A' }}>Instrucciones para Plaza:</strong> Registre el precio pactado por kilo/bulto y el puesto o bodega en Corabastos.
                                            </div>
                                            <div style={{ whiteSpace: 'nowrap', fontWeight: '800', color: '#0F172A', fontSize: '7.2pt' }}>
                                                Pedidos amparados: {orders.length} &bull; Total Productos: {consolidatedPurchases.length}
                                            </div>
                                        </div>

                                        {/* Tabla de Compras con Lógica de Diseño de Manifiesto */}
                                        <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                                            <thead>
                                                <tr>
                                                    <th style={{ width: '4%', textAlign: 'center', fontSize: '8.2pt' }}>#</th>
                                                    <th style={{ width: '40%', fontSize: '8.2pt' }}>PRODUCTO / DESCRIPCIÓN</th>
                                                    <th style={{ width: '8%', textAlign: 'center', fontSize: '8.2pt' }}>UND</th>
                                                    <th style={{ width: '12%', textAlign: 'right', fontSize: '8.2pt', backgroundColor: '#0F172A', color: '#FFFFFF' }}>DEMANDA NETA</th>
                                                    <th style={{ width: '12%', textAlign: 'right', fontSize: '8.2pt', backgroundColor: '#0D7A57', color: '#FFFFFF' }}>+MERMA (5%)</th>
                                                    <th style={{ width: '12%', textAlign: 'center', fontSize: '8.2pt' }}>PRECIO $/UM</th>
                                                    <th style={{ width: '12%', textAlign: 'center', fontSize: '8.2pt' }}>COMPRADO</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {pageItems.map((p, itemIdx) => {
                                                    const globalIdx = pageIdx * CHUNK_SIZE + itemIdx + 1;
                                                    const bg = itemIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';

                                                    return (
                                                        <tr key={globalIdx} style={{ backgroundColor: bg }}>
                                                            <td style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '7.8pt', color: '#64748B' }}>
                                                                {globalIdx}
                                                            </td>
                                                            <td style={{ wordBreak: 'break-word', overflowWrap: 'break-word', paddingRight: '6px' }}>
                                                                <div style={{ display: 'flex', alignItems: 'baseline', gap: '5px', flexWrap: 'wrap' }}>
                                                                    <strong style={{ fontSize: '8.2pt', color: '#0F172A', lineHeight: 1.2 }}>
                                                                        {p.name}
                                                                    </strong>
                                                                    {p.accounting_id !== undefined && p.accounting_id !== null && (
                                                                        <span style={{
                                                                            fontSize: '6.8pt',
                                                                            color: '#94A3B8',
                                                                            fontWeight: '600',
                                                                            fontFamily: 'monospace',
                                                                            letterSpacing: '0.02em',
                                                                            userSelect: 'none'
                                                                        }}>
                                                                            #{p.accounting_id}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                                {p.variant_label && (
                                                                    <div style={{ fontSize: '6.8pt', color: '#475569', marginTop: '1.5px', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                                                                        <span style={{
                                                                            backgroundColor: '#F1F5F9',
                                                                            border: '1px solid #CBD5E1',
                                                                            borderRadius: '3px',
                                                                            padding: '1px 5px',
                                                                            fontWeight: '700',
                                                                            color: '#1E293B'
                                                                        }}>
                                                                            {p.variant_label}
                                                                        </span>
                                                                    </div>
                                                                )}
                                                            </td>
                                                            <td style={{ textAlign: 'center', fontSize: '7.6pt', fontWeight: '600', color: '#334155' }}>
                                                                {p.unit}
                                                            </td>
                                                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums', fontWeight: 'bold', fontSize: '8pt', color: '#0F172A' }}>
                                                                {p.totalQty.toLocaleString('es-CO')}
                                                            </td>
                                                            <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                                                                <span style={{
                                                                    display: 'inline-block',
                                                                    backgroundColor: '#ECFDF5',
                                                                    border: '1px solid #A7F3D0',
                                                                    borderRadius: '4px',
                                                                    padding: '1px 5px',
                                                                    fontWeight: '900',
                                                                    color: '#065F46',
                                                                    fontSize: '8pt',
                                                                    fontVariantNumeric: 'tabular-nums'
                                                                }}>
                                                                    {p.withMerma.toLocaleString('es-CO')}
                                                                </span>
                                                            </td>
                                                            <td style={{ textAlign: 'center', verticalAlign: 'middle', padding: '2px 4px' }}>
                                                                <div style={{
                                                                    borderBottom: '1px dashed #94A3B8',
                                                                    height: '18px',
                                                                    display: 'flex',
                                                                    alignItems: 'flex-end',
                                                                    justifyContent: 'flex-start',
                                                                    paddingLeft: '3px',
                                                                    fontSize: '6.8pt',
                                                                    color: '#64748B',
                                                                    fontWeight: '600'
                                                                }}>
                                                                    $
                                                                </div>
                                                            </td>
                                                            <td style={{ textAlign: 'center', verticalAlign: 'middle', padding: '2px 6px' }}>
                                                                <div style={{
                                                                    borderBottom: '1px dashed #94A3B8',
                                                                    height: '18px'
                                                                }}></div>
                                                            </td>
                                                        </tr>
                                                    );
                                                })}
                                            </tbody>
                                        </table>

                                        {/* Footer de continuidad entre páginas o bloque de firmas al final */}
                                        {!isLastPage ? (
                                            <div style={{ marginTop: 'auto', textAlign: 'right', fontSize: '7pt', fontWeight: '700', color: '#64748B', paddingTop: '6px' }}>
                                                Continúa en la siguiente página... (Pág. {pageIdx + 1} de {purchasePages.length})
                                            </div>
                                        ) : (
                                            <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'space-between', fontSize: '0.65rem', paddingTop: '8px', borderTop: '1px solid #E2E8F0' }}>
                                                <div>Firma Comprador en Corabastos: ___________________________</div>
                                                <div>Firma Recibido en Bodega Central: ___________________________</div>
                                            </div>
                                        )}
                                    </Letterhead>
                                );
                            });
                        })()}


                {/* ========================================================= */}
                {/* 2. REMISIONES DE ENTREGA FÍSICAS DE CONTINGENCIA          */}
                {/*    (Regla de Duplicado Consecutivo: Original + Copia)     */}
                {/* ========================================================= */}
                {showRemissions && activePrintOrders.map((order, orderIdx) => {
                    const prof = Array.isArray(order.profiles) ? order.profiles[0] : order.profiles;
                    const parent = Array.isArray(prof?.parent) ? prof?.parent[0] : prof?.parent;
                    const isUnpricedOffAgreement = isOrderUnpricedOffAgreement(order as any);
                    const ignoreZombieOverride = hasZombieUnpricedRemissionOverride(order as any, isUnpricedOffAgreement);
                    const effectiveDocOverride = ignoreZombieOverride ? null : (order.logistics_data as any)?.document_type_override;
                    const rawDocType = effectiveDocOverride || prof?.document_type || parent?.document_type || '';
                    const isInvoiceRequired = isOrderInvoiceRequiredForPrint(order);

                    const b2cGift = extractB2CGiftDetails(order);
                    const { parentName, branchName } = extractParentAndBranch(order);
                    const orderNum = getFriendlyOrderId(order);
                    const isReposicion = (order.admin_notes || '').toLowerCase().includes('reposici') || (order.special_notes || '').toLowerCase().includes('reposici') || Boolean(order.logistics_data?.is_replacement);
                    const isObsequio = !isReposicion && (b2cGift.isB2CGift || rawDocType === 'gift_remission' || Boolean(order.logistics_data?.is_gift_remission) || (order.admin_notes || '').toUpperCase().includes('REMISIÓN DE OBSEQUIO'));
                    const rawGiftContact = (prof?.contact_name || '').trim();
                    const normGiftContact = rawGiftContact.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
                    const corpGiftRecipient = (rawGiftContact && normGiftContact !== 'n/a' && normGiftContact !== 'na' && normGiftContact !== 'administracion obsequios')
                        ? rawGiftContact
                        : branchName;
                    const isOffAgreementRemission = !isReposicion && !isObsequio && (Boolean(order.logistics_data?.is_off_agreement_split) || isUnpricedOffAgreement);
                    const isZeroCostDoc = isReposicion || isObsequio || isUnpricedOffAgreement;
                    const effectivePricesOverride = ignoreZombieOverride ? undefined : order.logistics_data?.remission_with_prices_override;
                    const withPrices = !isZeroCostDoc && (
                        effectivePricesOverride !== undefined
                            ? Boolean(effectivePricesOverride)
                            : (order.profiles?.remission_with_prices !== false && order.profiles?.parent?.remission_with_prices !== false)
                    );
                    const parentSeq = order.logistics_data?.parent_order_sequence || (() => {
                        const notes = `${order.admin_notes || ''} ${order.special_notes || ''}`;
                        const m = notes.match(/pedido\s*(?:#|no\.?|num\.?)?\s*(\d{3,})/i) || notes.match(/#ped-(\d{3,})/i);
                        return m ? m[1] : null;
                    })();
                    const remissionPrefix = isReposicion ? 'REPOSICIÓN' : isObsequio ? 'REMISIÓN DE OBSEQUIO' : 'REMISIÓN';
                    const espacioNum = (order.warehouse_spaces && order.warehouse_spaces.length > 0)
                        ? getOrderSpaceDisplayLabel(order, orders)
                        : 'S/A';
                    // Ordenamiento Canónico Escenario 299: productos con precio comercial > 0 arriba (A-Z), productos a $0 COP al final (A-Z)
                    const items = [...(order.order_items || [])]
                        .filter((it: any) => Number(it.quantity || 0) > 0)
                        .sort((a: any, b: any) => {
                        const priceA = Number(a.unit_price || 0);
                        const priceB = Number(b.unit_price || 0);
                        const priceDiff = (priceB > 0 ? 1 : 0) - (priceA > 0 ? 1 : 0);
                        if (priceDiff !== 0) return priceDiff;
                        const nameA = (a.products?.name || a.nickname || '').trim();
                        const nameB = (b.products?.name || b.nickname || '').trim();
                        return nameA.localeCompare(nameB, 'es', { sensitivity: 'base' });
                    });
                    // Escenario 439 SDD: Reconciliación aritmética dinámica (la suma de ítems manda sobre el subtotal estático de cabecera)
                    const itemsCalculatedSubtotal = items.reduce((sum: number, itm: any) => sum + Math.round(Number(itm.quantity || 0) * Number(itm.unit_price || 0)), 0);
                    const subtotal = itemsCalculatedSubtotal > 0 ? itemsCalculatedSubtotal : (order.subtotal || order.total || 0);
                    const itemsCount = items.length;
                    const crateBalance = typeof order.profiles?.crate_balance === 'number' ? order.profiles.crate_balance : 0;

                    // Paginación inteligente de Remisión en Carta (hasta 24 ítems en 1 página completa)
                    const remissionPages = paginateRemissionItems(items);

                    // Cada pedido genera duplicado consecutivo (Original y Copia), paginado si tiene más de 17 ítems
                    return (
                        <div
                            key={`remission-order-block-${order.id}`}
                            id={`remission-order-${order.id}`}
                            className="order-remission-group"
                            style={{
                                scrollMarginTop: '65px',
                                transition: 'all 0.3s ease',
                                ...(highlightedOrderId === order.id ? {
                                    boxShadow: '0 0 0 3px #10B981, 0 8px 24px rgba(16, 185, 129, 0.25)',
                                    borderRadius: '8px'
                                } : {})
                            }}
                        >
                            {/* Micro-Barra de Control de Orden On-Screen (no-print) */}
                            <div className="no-print" style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                padding: '4px 10px',
                                backgroundColor: highlightedOrderId === order.id ? '#ECFDF5' : '#F1F5F9',
                                border: highlightedOrderId === order.id ? '1px solid #10B981' : '1px solid #CBD5E1',
                                borderRadius: '6px',
                                marginBottom: '8px',
                                marginTop: orderIdx > 0 ? '16px' : '0px'
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.74rem' }}>
                                    <span style={{ fontWeight: '900', color: '#0F172A', backgroundColor: '#FFFFFF', padding: '1px 6px', borderRadius: '4px', border: '1px solid #E2E8F0' }}>
                                        #{orderNum}
                                    </span>
                                    {isInvoiceRequired && (
                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', backgroundColor: '#DBEAFE', color: '#1E40AF', border: '1px solid #93C5FD', padding: '1px 6px', borderRadius: '4px', fontWeight: '800', fontSize: '0.65rem' }}>
                                            <FileText size={11} /> FAC-IMP
                                        </span>
                                    )}
                                    <span style={{ color: '#1E293B', fontWeight: '700' }}>
                                        {parentName} {branchName ? `· ${branchName}` : ''}
                                    </span>
                                    {espacioNum && espacioNum !== 'S/A' && (
                                        <span style={{ backgroundColor: '#E2E8F0', color: '#0F172A', padding: '1px 6px', borderRadius: '4px', fontWeight: '800', fontSize: '0.68rem' }}>
                                            Espacio {espacioNum}
                                        </span>
                                    )}
                                    <span style={{ color: '#64748B', fontSize: '0.68rem' }}>
                                        ({remissionPages.length * 2} hojas)
                                    </span>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => handlePrintSingleOrder(order.id, orderNum, parentName)}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px',
                                        padding: '3px 10px',
                                        backgroundColor: '#FFFFFF',
                                        border: '1px solid #0D7A57',
                                        borderRadius: '5px',
                                        color: '#0D7A57',
                                        fontWeight: '800',
                                        fontSize: '0.72rem',
                                        cursor: 'pointer',
                                        boxShadow: '0 1px 2px rgba(13, 122, 87, 0.1)'
                                    }}
                                    title={`Imprimir únicamente las ${remissionPages.length * 2} hojas del pedido #${orderNum}`}
                                >
                                    <Printer size={13} /> Imprimir solo este pedido
                                </button>
                            </div>

                            {[
                                { copyType: 'ORIGINAL - CLIENTE', isCopy: false },
                                { copyType: 'COPIA - TRANSPORTADOR / CONTABILIDAD', isCopy: true }
                            ].map((copyInfo, copyIdx) => 
                                remissionPages.map((pageItems, pageIdx) => {
                            const isLastPage = pageIdx === remissionPages.length - 1;
                            const pageSubtitle = b2cGift.isB2CGift
                                ? `DE PARTE DE (REMITENTE): ${b2cGift.senderName.toUpperCase()} · PARA: ${b2cGift.recipientName.toUpperCase()}${remissionPages.length > 1 ? ` · PÁG. ${pageIdx + 1} DE ${remissionPages.length}` : ''}`
                                : isObsequio
                                    ? `DESTINATARIO: ${corpGiftRecipient.toUpperCase()}${remissionPages.length > 1 ? ` · PÁG. ${pageIdx + 1} DE ${remissionPages.length}` : ''}`
                                    : `CLIENTE: ${parentName.toUpperCase()}${remissionPages.length > 1 ? ` · PÁG. ${pageIdx + 1} DE ${remissionPages.length}` : ''}`;

                            return (
                                <Letterhead
                                    key={`remission-${order.id}-copy-${copyIdx}-page-${pageIdx}`}
                                    title={isReposicion ? `REPOSICIÓN DE GARANTÍA #${orderNum}` : isObsequio ? `REMISIÓN DE OBSEQUIO #${orderNum}` : isInvoiceRequired ? `GUÍA DE ENTREGA / CONTINGENCIA #${orderNum}` : !withPrices ? `REMISIÓN A CIEGAS #${orderNum}` : `REMISIÓN #${orderNum}`}
                                    subtitle={pageSubtitle}
                                    date={order.delivery_date}
                                    badge={copyInfo.isCopy ? 'COPIA - ARCHIVO' : isInvoiceRequired ? 'ORIGINAL - FACTURA IMPRESA (FAC-IMP)' : copyInfo.copyType}
                                    badgeVariant={copyInfo.isCopy ? 'light' : isInvoiceRequired ? 'amber' : 'dark'}
                                    espacioNum={espacioNum}
                                    className="page-break"
                                    paperSize="letter"
                                    showWatermark={false}
                                >
                                    {/* Banner Poka-Yoke de Contingencia para Cliente con Factura Impresa DIAN */}
                                    {isInvoiceRequired && (
                                        <div style={{ backgroundColor: '#EFF6FF', border: '1.2px solid #3B82F6', padding: '3px 8px', borderRadius: '4px', marginBottom: '4px', fontSize: '6.8pt', color: '#1E40AF', fontWeight: 'bold', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><FileText size={11} /> CONTROL DE ENTREGA / CONTINGENCIA: Pedido amparado bajo Factura DIAN física expedida en World Office. Documento oficial de soporte para firma y verificación en muelle.</span>
                                            <span style={{ backgroundColor: '#DBEAFE', color: '#1E40AF', padding: '1px 5px', borderRadius: '3px', fontSize: '6.2pt' }}>
                                                CLIENTE FAC-IMP
                                            </span>
                                        </div>
                                    )}
                                    {/* Poka-Yoke Banner Reposición si aplica */}
                                    {isReposicion && (
                                        <div style={{ backgroundColor: '#FEF2F2', border: '1.2px solid #EF4444', padding: '3px 8px', borderRadius: '4px', marginBottom: '4px', fontSize: '6.8pt', color: '#991B1B', fontWeight: 'bold', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <span>REPOSICIÓN DE GARANTÍA ($0 COP — SIN COBRO AL CLIENTE): Los productos de este documento corresponden a garantía de calidad autorizada.</span>
                                            {parentSeq && <span style={{ color: '#B91C1C', fontWeight: 900 }}>PEDIDO HIJO DE #{parentSeq} (AMPARA GARANTÍA)</span>}
                                        </div>
                                    )}
                                    {/* Banner Remisión Fuera de Acuerdo ($0 Pendiente de Liquidación Comercial) */}
                                    {/* Sello Anti-Ctrl+P para pedidos sin lanzar (Escenario 665) */}
                                    {!isWizardBatch && isPendingReleaseStatus(order.status) && (
                                        <div style={{
                                            backgroundColor: '#FEF2F2',
                                            border: '2px dashed #DC2626',
                                            color: '#991B1B',
                                            padding: '4px 9px',
                                            borderRadius: '4px',
                                            marginBottom: '4px',
                                            fontSize: '7.5pt',
                                            fontWeight: 900,
                                            textAlign: 'center',
                                            letterSpacing: '0.03em',
                                            WebkitPrintColorAdjust: 'exact',
                                            printColorAdjust: 'exact',
                                        }}>
                                            BORRADOR — PENDIENTE DE APROBACIÓN (NO DESPACHAR)
                                        </div>
                                    )}
                                    {isOffAgreementRemission && (
                                        <div style={{ backgroundColor: '#FFFBEB', border: '1.2px solid #F59E0B', padding: '3px 8px', borderRadius: '4px', marginBottom: '4px', fontSize: '6.8pt', color: '#92400E', fontWeight: 'bold', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <span>REMISIÓN DE PRODUCTOS ADICIONALES FUERA DE ACUERDO COMERCIAL ({isUnpricedOffAgreement ? 'Valor en liquidación comercial post-entrega' : 'Tarifa comercial asignada'}).</span>
                                            {parentSeq && <span style={{ color: '#B45309' }}>Anexo al Pedido #{parentSeq}</span>}
                                        </div>
                                    )}
                                    {/* Banner Amable de Entrega para Remisión Obsequio */}
                                    {isObsequio && (
                                        <div style={{ backgroundColor: '#FAF5FF', border: '1.2px solid #A855F7', padding: '4px 9px', borderRadius: '4px', marginBottom: '4px', fontSize: '6.9pt', color: '#581C87', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px' }}>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                                <Gift size={12} color="#6B21A8" style={{ flexShrink: 0 }} />
                                                {b2cGift.isB2CGift ? (
                                                    <span><strong>DETALLE ESPECIAL FRUFRESCO:</strong> Has recibido un obsequio especial enviado por <strong>{b2cGift.senderName}</strong>. Disfruta de la frescura del campo seleccionada especialmente para ti. Entrega prepagada sin ningún cobro al recibir ($ 0).</span>
                                                ) : (
                                                    <span><strong>DETALLE ESPECIAL FRUFRESCO:</strong> Disfrute de la frescura del campo seleccionada especialmente para usted. Esta entrega es un obsequio de cortesía de Investments Cortés S.A.S. y no genera ningún cobro ($0 COP).</span>
                                                )}
                                            </span>
                                            <span style={{ backgroundColor: '#F3E8FF', color: '#6B21A8', border: '1px solid #D8B4FE', padding: '1px 6px', borderRadius: '3px', fontWeight: 800, fontSize: '6.2pt', whiteSpace: 'nowrap' }}>
                                                {b2cGift.isB2CGift ? 'OBSEQUIO $ 0' : 'CORTESÍA $0'}
                                            </span>
                                        </div>
                                    )}

                                    {/* Poka-Yoke Banner Venta Empleado Nómina (NO COBRAR EN PUERTA) */}
                                    {order.payment_method === 'payroll_deduction' && (
                                        <div style={{ backgroundColor: '#FEF2F2', border: '1.5px solid #DC2626', padding: '4px 9px', borderRadius: '4px', marginBottom: '4px', fontSize: '7.2pt', color: '#991B1B', fontWeight: 900, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                            <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}><ShieldAlert size={11} /> ATENCIÓN TRANSPORTADOR: NO COBRAR EN PUERTA — VENTA EMPLEADO DEDUCCIÓN NÓMINA PRE-AUTORIZADA.</span>
                                            <span style={{ backgroundColor: '#DC2626', color: '#FFFFFF', padding: '1px 6px', borderRadius: '3px', fontSize: '6.2pt' }}>
                                                PAGO POR NÓMINA ($0 EN ENTREGA)
                                            </span>
                                        </div>
                                    )}

                                    {/* Escenario 519: Sello Alto Contraste POR COBRAR — CONTRA ENTREGA / PAGADO ONLINE */}
                                    {(() => {
                                        const isB2BOrder = Boolean(
                                            (order.type || '').toLowerCase().startsWith('b2b') ||
                                            prof?.role === 'b2b_client' ||
                                            prof?.role === 'b2b' ||
                                            prof?.parent_id ||
                                            order.origin_source === 'web_b2b' ||
                                            order.origin_source === 'b2b_portal'
                                        );
                                        const paymentSeal = resolveRemissionPaymentSeal({
                                            paymentMethod: order.payment_method,
                                            paymentStatus: order.payment_status,
                                            originSource: order.origin_source,
                                            isObsequio: isObsequio || isReposicion,
                                            isB2B: isB2BOrder,
                                        });
                                        return (
                                            <>
                                                {paymentSeal.showPorCobrar && (
                                                    <div style={{ backgroundColor: '#FFFBEB', border: '2px solid #0F172A', padding: '5px 9px', borderRadius: '4px', marginBottom: '4px', fontSize: '7.6pt', color: '#0F172A', fontWeight: 900, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                                                            <ShieldAlert size={12} /> PEDIDO POR COBRAR — CONTRA ENTREGA · RECAUDAR EN PUERTA: ${(order.total || subtotal).toLocaleString('es-CO')}
                                                        </span>
                                                        <span style={{ border: '1px solid #0F172A', backgroundColor: '#FFFFFF', padding: '1px 7px', borderRadius: '3px', fontSize: '6.6pt', fontWeight: 800 }}>
                                                            [ ] Efectivo &nbsp;&nbsp; [ ] Transferencia / Nequi / Daviplata
                                                        </span>
                                                    </div>
                                                )}
                                                {paymentSeal.showPagadoOnline && (
                                                    <div style={{ backgroundColor: '#F0FDF4', border: '1.5px solid #166534', padding: '4px 9px', borderRadius: '4px', marginBottom: '4px', fontSize: '7.2pt', color: '#14532D', fontWeight: 900, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                        <span>PAGADO ONLINE — NO COBRAR EN PUERTA</span>
                                                        <span style={{ backgroundColor: '#166534', color: '#FFFFFF', padding: '1px 6px', borderRadius: '3px', fontSize: '6.2pt' }}>
                                                            PAGO VERIFICADO
                                                        </span>
                                                    </div>
                                                )}
                                            </>
                                        );
                                    })()}

                                    {/* Client & Route Micro-Grid (Adaptativo según densidad de página) */}
                                    <div style={{
                                        display: 'grid',
                                        gridTemplateColumns: '1.3fr 1fr',
                                        gap: pageItems.length >= 38 ? '6px' : '8px',
                                        backgroundColor: '#F8FAFC',
                                        padding: pageItems.length >= 38 ? '2.5px 6px' : '4px 8px',
                                        border: '1px solid #CBD5E1',
                                        borderRadius: '4px',
                                        fontSize: pageItems.length >= 38 ? '6.5pt' : '7pt',
                                        marginBottom: pageItems.length >= 38 ? '3px' : '5px'
                                    }}>
                                        <div>
                                            {b2cGift.isB2CGift ? (
                                                <>
                                                    <div style={{ lineHeight: 1.3 }}><strong style={{ color: '#0F172A' }}>DESTINATARIO (RECIBE):</strong> {b2cGift.recipientName}</div>
                                                    <div style={{ lineHeight: 1.3 }}><strong style={{ color: '#0F172A' }}>DE PARTE DE (OBSEQUIA):</strong> {b2cGift.senderName}</div>
                                                    <div style={{ lineHeight: 1.3 }}><strong style={{ color: '#0F172A' }}>DIRECCIÓN:</strong> {cleanAddress(order.shipping_address || order.profiles?.address)}</div>
                                                    <div style={{ lineHeight: 1.3 }}><strong style={{ color: '#0F172A' }}>TELÉFONO DESTINATARIO:</strong> {cleanPhoneNumber(b2cGift.recipientPhone || order.profiles?.contact_phone || order.profiles?.phone) || 'Sin registrar'}</div>
                                                </>
                                            ) : (
                                                <>
                                                    <div style={{ lineHeight: 1.3 }}><strong style={{ color: '#0F172A' }}>{isObsequio && !b2cGift.isB2CGift ? 'DESTINATARIO:' : 'SUCURSAL:'}</strong> {isObsequio && !b2cGift.isB2CGift ? corpGiftRecipient : branchName}</div>
                                                    <div style={{ lineHeight: 1.3 }}><strong style={{ color: '#0F172A' }}>NIT / C.C.:</strong> {order.profiles?.nit || 'N/A'}</div>
                                                    <div style={{ lineHeight: 1.3 }}><strong style={{ color: '#0F172A' }}>DIRECCIÓN:</strong> {cleanAddress(order.shipping_address || order.profiles?.address)}</div>
                                                    <div style={{ lineHeight: 1.3 }}><strong style={{ color: '#0F172A' }}>TELÉFONO:</strong> {cleanPhoneNumber(order.profiles?.contact_phone || order.profiles?.phone) || 'Sin registrar'}</div>
                                                </>
                                            )}
                                        </div>
                                        <div>
                                            <div style={{ lineHeight: 1.3 }}><strong style={{ color: '#0F172A' }}>FECHA DESPACHO:</strong> {order.delivery_date}</div>
                                            <div style={{ lineHeight: 1.3 }}><strong style={{ color: '#0F172A' }}>FRANJA HORARIA:</strong> {resolveDeliverySlotInfo(order).slot}</div>
                                            <div style={{ lineHeight: 1.3 }}><strong style={{ color: '#0F172A' }}>LÍNEAS DE PEDIDO:</strong> {itemsCount} productos solicitados</div>
                                            {(() => {
                                                const proc = getOrderProcurementReferences(order);
                                                if (proc.status === 'none') return null;
                                                return (
                                                    <div style={{ lineHeight: 1.3, color: '#065F46' }}>
                                                        <strong style={{ color: '#0F172A' }}>{proc.status === 'oc_formalizada' ? 'ORDEN DE COMPRA (OC):' : 'SOLPED (PROVISIONAL):'}</strong>{' '}
                                                        <span style={{ fontWeight: 'bold' }}>{proc.purchaseOrderNumber || proc.solpedNumber}</span>
                                                        {proc.status === 'oc_formalizada' && proc.solpedNumber && (
                                                            <span style={{ fontSize: '6.2pt', color: '#64748B', marginLeft: '4px' }}>
                                                                (SOLPED: {proc.solpedNumber})
                                                            </span>
                                                        )}
                                                    </div>
                                                );
                                            })()}
                                            {(b2cGift.isB2CGift ? b2cGift.cleanNote : order.special_notes) && (
                                                <div style={{ lineHeight: 1.3, color: '#0369A1' }}>
                                                    <strong style={{ color: '#0F172A' }}>OBSERVACIÓN:</strong> {b2cGift.isB2CGift ? b2cGift.cleanNote : order.special_notes}
                                                </div>
                                            )}
                                        </div>
                                    </div>

                                    {/* Products Table con Tipografía Única Institucional y Simetría Editorial (Escenario 445 SDD) */}
                                    {(() => {
                                        // Escala Institucional Soberana: Exactamente idéntica para pedidos de cualquier volumen
                                        const rowPad = '1.8px 3.5px';
                                        const prodPad = '1.8px 4px';
                                        const thPad = '2.5px 3px';
                                        const thFontSize = '7.2pt';
                                        const prodFontSize = '7.5pt';
                                        const bodyFontSize = '7.4pt';
                                        const smallFontSize = '6.8pt';
                                        const lineH = 1.15;
                                        const receiveBoxH = '11px';
                                        const checkBoxSize = '10px';

                                        return (
                                            <table style={{ width: '100%', borderCollapse: 'collapse', marginTop: '2px', marginBottom: '3px' }}>
                                                <thead>
                                                    <tr>
                                                        <th style={{ width: '3.5%', textAlign: 'center', fontSize: thFontSize, padding: thPad }}>#</th>
                                                        <th style={{ width: withPrices ? '31%' : '52%', fontSize: thFontSize, padding: thPad }}>DESCRIPCIÓN DEL PRODUCTO</th>
                                                        <th style={{ width: withPrices ? '7.5%' : '12%', textAlign: 'right', fontSize: thFontSize, padding: thPad }}>CANT.</th>
                                                        <th style={{ width: withPrices ? '6%' : '9%', textAlign: 'center', fontSize: thFontSize, padding: thPad }}>UM</th>
                                                        {withPrices && (
                                                            <>
                                                                <th style={{ width: '10%', textAlign: 'right', fontSize: thFontSize, padding: thPad }}>VALOR/UM</th>
                                                                <th style={{ width: '10%', textAlign: 'center', fontSize: thFontSize, padding: thPad }}>IVA</th>
                                                                <th style={{ width: '11%', textAlign: 'right', fontSize: thFontSize, padding: thPad }}>TOTAL</th>
                                                            </>
                                                        )}
                                                        <th style={{ width: withPrices ? '14%' : '16%', textAlign: 'center', backgroundColor: '#1E293B', color: '#FFFFFF', fontSize: thFontSize, padding: thPad }}>CANTIDAD RECIBIDA</th>
                                                        <th style={{ width: withPrices ? '7%' : '7.5%', textAlign: 'center', fontSize: thFontSize, padding: thPad }}>[]</th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {pageItems.map((itm, itemIdx) => {
                                                        const previousPagesOffset = remissionPages.slice(0, pageIdx).reduce((acc, p) => acc + p.length, 0);
                                                        const globalIdx = previousPagesOffset + itemIdx + 1;
                                                        const pName = itm.products?.name || itm.nickname || 'Producto';
                                                        const accId = itm.products?.accounting_id;
                                                        // Escenario 439 SDD: Prevalencia incondicional de la unidad solicitada por el cliente (itm.unit)
                                                        const rawUom = (itm.unit || itm.products?.unit_of_measure || 'Kg').trim();
                                                        const unit = (() => {
                                                            const u = rawUom.toLowerCase();
                                                            if (u === 'kg' || u === 'kilo' || u === 'kilos' || u === 'kilogramo' || u === 'kilogramos') return 'Kg';
                                                            if (u === 'unidad' || u === 'un' || u === 'und' || u === 'unidades') return 'Und';
                                                            if (u === 'atado' || u === 'atados') return 'Atado';
                                                            if (u === 'bandeja' || u === 'bandejas') return 'Bandeja';
                                                            if (u === 'docena' || u === 'docenas' || u === 'doc') return 'Docena';
                                                            if (u === 'bulto' || u === 'bultos') return 'Bulto';
                                                            if (u === 'caja' || u === 'cajas' || u === 'cj') return 'Caja';
                                                            if (u === 'bolsa' || u === 'bolsas') return 'Bolsa';
                                                            return rawUom;
                                                        })();
                                                        const qty = Number(itm.quantity || 0);
                                                        const price = isZeroCostDoc ? 0 : Number(itm.unit_price || 0);

                                                        // Escenario 254: Conversión visual de Libras (1 Kg = 2 Lb) si el cliente tiene billing_weight_unit === 'lb'
                                                        const isClientInLb = (order.profiles?.logistics_data?.billing_weight_unit === 'lb') || (order.logistics_data?.billing_weight_unit === 'lb') || (order.profiles?.parent?.logistics_data?.billing_weight_unit === 'lb');
                                                        const isKgUnit = unit === 'Kg';
                                                        const displayUnit = (isClientInLb && isKgUnit) ? 'Lb' : unit;
                                                        const displayQty = (isClientInLb && isKgUnit) ? (qty * 2) : qty;
                                                        const displayPrice = (isClientInLb && isKgUnit && price > 0) ? (price / 2) : price;

                                                        const lineSubtotal = qty * price;
                                                        const ivaPct = isZeroCostDoc ? 0 : Number(itm.products?.iva_rate || 0);
                                                        const ivaVal = lineSubtotal * (ivaPct / 100);
                                                        const lineTotal = lineSubtotal + ivaVal;
                                                        const bg = itemIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC';
                                                        const itemSpecLine = buildRemissionItemSpecLine(itm);

                                                        return (
                                                            <tr key={globalIdx} style={{ backgroundColor: bg }}>
                                                                <td style={{ textAlign: 'center', fontSize: smallFontSize, color: '#64748B', fontWeight: 'bold', padding: rowPad, lineHeight: lineH }}>{globalIdx}</td>
                                                                <td style={{ wordBreak: 'break-word', overflowWrap: 'break-word', padding: prodPad, lineHeight: lineH }}>
                                                                    <div style={{ display: 'flex', alignItems: 'baseline', gap: '5px', flexWrap: 'wrap' }}>
                                                                        {accId !== undefined && accId !== null && String(accId).trim() !== '' && (
                                                                            <span style={{
                                                                                fontSize: smallFontSize,
                                                                                color: '#475569',
                                                                                fontWeight: '700',
                                                                                fontFamily: 'monospace',
                                                                                letterSpacing: '0.02em',
                                                                                userSelect: 'none'
                                                                            }}>
                                                                                #{accId}
                                                                            </span>
                                                                        )}
                                                                        <strong style={{ fontSize: prodFontSize, color: '#0F172A', lineHeight: lineH }}>
                                                                            {pName}
                                                                        </strong>
                                                                    </div>
                                                                    {itemSpecLine && (
                                                                        <div style={{ fontSize: smallFontSize, color: '#334155', fontWeight: 600, marginTop: '1px', lineHeight: 1.15 }}>
                                                                            {itemSpecLine}
                                                                        </div>
                                                                    )}
                                                                </td>
                                                                <td style={{ textAlign: 'right', fontWeight: 'bold', fontSize: bodyFontSize, color: '#0F172A', fontVariantNumeric: 'tabular-nums', padding: rowPad, lineHeight: lineH }}>
                                                                    {displayQty.toLocaleString('es-CO')}
                                                                </td>
                                                                <td style={{ textAlign: 'center', fontSize: smallFontSize, fontWeight: '600', color: '#334155', padding: rowPad, lineHeight: lineH }}>
                                                                    {displayUnit}
                                                                </td>
                                                                {withPrices && (
                                                                    <>
                                                                        <td style={{ textAlign: 'right', fontSize: bodyFontSize, fontVariantNumeric: 'tabular-nums', color: '#334155', padding: rowPad, lineHeight: lineH }}>
                                                                            {displayPrice > 0 ? formatMoney(displayPrice) : formatMoney(0)}
                                                                        </td>
                                                                        <td style={{ textAlign: 'center', fontSize: smallFontSize, fontVariantNumeric: 'tabular-nums', color: ivaPct > 0 ? '#0D7A57' : '#64748B', padding: rowPad, lineHeight: lineH }}>
                                                                            {ivaPct > 0 ? `${ivaPct}%` : '0%'}
                                                                        </td>
                                                                        <td style={{ textAlign: 'right', fontWeight: 'bold', fontSize: bodyFontSize, fontVariantNumeric: 'tabular-nums', color: '#0F172A', padding: rowPad, lineHeight: lineH }}>
                                                                            {lineTotal > 0 ? formatMoney(lineTotal) : formatMoney(0)}
                                                                        </td>
                                                                    </>
                                                                )}
                                                                <td style={{ textAlign: 'center', borderLeft: '1px solid #CBD5E1', borderRight: '1px solid #CBD5E1', fontWeight: 'bold', backgroundColor: '#FFFFFF', verticalAlign: 'middle', padding: '1px 3px', lineHeight: lineH }}>
                                                                    <div style={{ borderBottom: '1px dashed #94A3B8', height: receiveBoxH }}></div>
                                                                </td>
                                                                <td style={{ textAlign: 'center', verticalAlign: 'middle', padding: '1px 2px', lineHeight: lineH }}>
                                                                    <div style={{
                                                                        width: checkBoxSize,
                                                                        height: checkBoxSize,
                                                                        border: '1.1px solid #64748B',
                                                                        borderRadius: '2px',
                                                                        margin: '0 auto',
                                                                        backgroundColor: '#FFFFFF'
                                                                    }}></div>
                                                                </td>
                                                            </tr>
                                                        );
                                                    })}
                                                </tbody>
                                            </table>
                                        );
                                    })()}

                                    {/* Subfooter de continuidad o bloque de totales y firmas al final */}
                                    {!isLastPage ? (
                                        <div style={{ marginTop: '6px', textAlign: 'right', fontSize: '7pt', fontWeight: '700', color: '#64748B', paddingTop: '2px' }}>
                                            Continúa en la siguiente página... (Pág. {pageIdx + 1} de {remissionPages.length})
                                        </div>
                                    ) : (() => {
                                        return (
                                            <div style={{ marginTop: '8px', paddingTop: '3px' }}>
                                                {/* Summary & Canastillas Control Compact */}
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'stretch', marginBottom: '3px', gap: '8px' }}>
                                                    <div style={{ flex: 1, fontSize: '6.4pt', color: '#334155', display: 'flex', flexDirection: 'column', justifyContent: 'space-between' }}>
                                                        <div>
                                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1px', gap: '6px', flexWrap: 'wrap' }}>
                                                                <div style={{ fontWeight: 'bold', color: '#0F172A', fontSize: '6.8pt' }}>Control de Canastillas Plásticas:</div>
                                                                {crateBalance > 0 && (
                                                                    <div style={{
                                                                        fontSize: '6.2pt',
                                                                        color: '#0369A1',
                                                                        fontWeight: '700',
                                                                        backgroundColor: '#F0F9FF',
                                                                        border: '1px solid #BAE6FD',
                                                                        borderRadius: '3px',
                                                                        padding: '1px 5px',
                                                                        whiteSpace: 'nowrap'
                                                                    }}>
                                                                        Tienes en este momento <strong style={{ color: '#0284C7', fontSize: '6.8pt' }}>{crateBalance}</strong> canastillas de FruFresco
                                                                    </div>
                                                                )}
                                                            </div>
                                                            <div style={{ display: 'flex', gap: '10px', border: '1px dashed #94A3B8', padding: '2px 6px', borderRadius: '4px', backgroundColor: '#F8FAFC' }}>
                                                                <div>Entregadas: <strong style={{ fontSize: '7.2pt', color: '#0F172A' }}>[ _____ ]</strong></div>
                                                                <div>Recogidas / Devueltas: <strong style={{ fontSize: '7.2pt', color: '#0F172A' }}>[ _____ ]</strong></div>
                                                            </div>
                                                        </div>
                                                        <div style={{ marginTop: '1px', fontSize: '5.5pt', color: '#64748B', lineHeight: 1.05 }}>
                                                            * Activos en comodato propiedad exclusiva de FruFresco. Retorne al conductor igual cantidad recibida.
                                                        </div>
                                                    </div>

                                                    {(() => {
                                                        const discountPct = Number(order.logistics_data?.agreement_discount_pct || order.profiles?.logistics_data?.agreement_discount_pct || 0);
                                                        const discountAmount = (!isZeroCostDoc && discountPct > 0) ? Math.round(subtotal * (discountPct / 100)) : 0;
                                                        const finalPrintTotal = isZeroCostDoc ? 0 : Math.max(0, subtotal - discountAmount + Number(order.tax || 0));

                                                        if (!withPrices) {
                                                            return (
                                                                <div style={{ width: '205px', backgroundColor: '#F8FAFC', padding: '6px 8px', border: '1px solid #CBD5E1', borderRadius: '4px', fontSize: '6.4pt', textAlign: 'center', display: 'flex', flexDirection: 'column', justifyContent: 'center', gap: '3px' }}>
                                                                    <div style={{ fontWeight: '900', color: '#0F172A', letterSpacing: '0.02em', fontSize: '7pt' }}>
                                                                        ENTREGA A CIEGAS (REM-S/S)
                                                                    </div>
                                                                    <div style={{ color: '#64748B', fontSize: '5.6pt', lineHeight: 1.15 }}>
                                                                        Cantidades físicas para control de recibo. Tarifas reservadas según acuerdo comercial.
                                                                    </div>
                                                                </div>
                                                            );
                                                        }

                                                        return (
                                                            <div style={{ width: '205px', backgroundColor: '#F8FAFC', padding: '3px 6px', border: '1px solid #CBD5E1', borderRadius: '4px', fontSize: '6.6pt' }}>
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1px' }}>
                                                                    <span style={{ color: '#475569' }}>{discountPct > 0 ? 'Subtotal Bruto:' : 'Subtotal:'}</span>
                                                                    <span style={{ fontWeight: 'bold', fontVariantNumeric: 'tabular-nums', color: '#0F172A' }}>{isZeroCostDoc ? formatMoney(0) : formatMoney(subtotal)}</span>
                                                                </div>
                                                                {discountPct > 0 && !isZeroCostDoc && (
                                                                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1px' }}>
                                                                        <span style={{ color: '#059669', fontWeight: 'bold' }}>Dto. Acuerdo (-{discountPct}%):</span>
                                                                        <span style={{ fontVariantNumeric: 'tabular-nums', color: '#059669', fontWeight: 'bold' }}>-{formatMoney(discountAmount)}</span>
                                                                    </div>
                                                                )}
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1px' }}>
                                                                    <span style={{ color: '#475569' }}>IVA (0% / Excluido):</span>
                                                                    <span style={{ fontVariantNumeric: 'tabular-nums', color: '#475569' }}>{isZeroCostDoc ? formatMoney(0) : formatMoney(order.tax || 0)}</span>
                                                                </div>
                                                                <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1.5px solid #0F172A', paddingTop: '1px', fontSize: '7.8pt', fontWeight: '900' }}>
                                                                    <span style={{ color: '#0F172A' }}>TOTAL:</span>
                                                                    <span style={{ color: '#0D7A57', fontVariantNumeric: 'tabular-nums' }}>{formatMoney(finalPrintTotal)}</span>
                                                                </div>
                                                            </div>
                                                        );
                                                    })()}
                                                </div>

                                                {/* Signatures Block Compact at Bottom con QR Vectorial de Radicación */}
                                                <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 0.95fr auto', gap: '8px', border: '1px solid #CBD5E1', padding: '3px 6px', borderRadius: '4px', fontSize: '6.2pt', alignItems: 'center' }}>
                                                    <div>
                                                        <div style={{ fontWeight: '900', color: '#0F172A', marginBottom: '1px', fontSize: '6.4pt' }}>FIRMA Y CÉDULA DE QUIEN RECIBE A CONFORMIDAD:</div>
                                                        <div style={{ marginTop: '8px', borderBottom: '1px solid #0F172A', width: '85%' }}></div>
                                                        <div style={{ marginTop: '1.5px', color: '#334155' }}>Nombre Legible: ____________________________________</div>
                                                        <div style={{ marginTop: '1px', color: '#334155' }}>C.C. / Cargo: _______________________________________</div>
                                                    </div>
                                                    <div>
                                                        <div style={{ fontWeight: '900', color: '#0F172A', marginBottom: '1px', fontSize: '6.4pt' }}>SELLO / NOVEDADES EN SITIO:</div>
                                                        <div style={{ height: '26px', border: '1px dashed #CBD5E1', borderRadius: '3px', padding: '2px', color: '#94A3B8', fontSize: '5.4pt', display: 'flex', alignItems: 'center', justifyContent: 'center', textAlign: 'center' }}>
                                                            Sello húmedo del establecimiento o relación de devoluciones/faltantes firmados.
                                                        </div>
                                                    </div>
                                                    <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', borderLeft: '1px dashed #CBD5E1', paddingLeft: '8px', textAlign: 'center' }}>
                                                        <div style={{ fontWeight: '800', color: '#0D7A57', fontSize: '5.6pt', marginBottom: '1.5px', textTransform: 'uppercase', letterSpacing: '0.02em' }}>
                                                            Garantía & PQRS
                                                        </div>
                                                        <div style={{ backgroundColor: '#FFFFFF', padding: '1.5px', borderRadius: '3px', border: '1px solid #E2E8F0', display: 'inline-flex' }}>
                                                            <QRCodeSVG 
                                                                value={`${
                                                                    typeof window !== 'undefined' &&
                                                                    window.location.hostname !== 'localhost' &&
                                                                    window.location.hostname !== '127.0.0.1'
                                                                        ? window.location.origin
                                                                        : (process.env.NEXT_PUBLIC_SITE_URL || 'https://frufresco-liard.vercel.app')
                                                                }/pqrs?order_id=${order.id}`} 
                                                                size={48} 
                                                                level="M" 
                                                            />
                                                        </div>
                                                        <div style={{ fontSize: '4.4pt', color: '#64748B', marginTop: '1px', maxWidth: '64px', lineHeight: 1.05, fontWeight: '500' }}>
                                                            Escanea para radicar novedades
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })()}
                                </Letterhead>
                            );
                        })
                    )}
                </div>
            );
        })}


                {/* ========================================================= */}
                {/* 4. MANIFIESTO DE RUTA & CONTROL DE CANASTILLAS            */}
                {/* ========================================================= */}
                {showDispatch && (() => {
                    const MAX_CHUNK = 26;
                    const pageCount = Math.max(1, Math.ceil(orders.length / MAX_CHUNK));
                    const chunkSize = Math.ceil(orders.length / pageCount);
                    const manifestPages: OrderData[][] = [];
                    for (let i = 0; i < orders.length; i += chunkSize) {
                        manifestPages.push(orders.slice(i, i + chunkSize));
                    }
                    if (manifestPages.length === 0) manifestPages.push([]);

                    return manifestPages.map((pageOrders, pageIdx) => {
                        const isLastPage = pageIdx === manifestPages.length - 1;
                        const previousOffset = manifestPages.slice(0, pageIdx).reduce((acc, p) => acc + p.length, 0);
                        return (
                            <Letterhead
                                key={`manifest-page-${pageIdx}`}
                                title="Manifiesto de Ruta & Control de Canastillas"
                                subtitle={`DESPACHO Y CONTROL LOGÍSTICO DE RUTA · SALIDA DE PLANTA${manifestPages.length > 1 ? ` · HOJA ${pageIdx + 1} DE ${manifestPages.length}` : ''}`}
                                date={orders[0]?.delivery_date || getBogotaDateString()}
                                reference={`TOTAL PARADAS: ${orders.length}`}
                                badge="DESPACHO Y RUTA"
                                badgeVariant="emerald"
                                className="page-break"
                                paperSize="oficio"
                                showWatermark={false}
                                showHeader={true}
                                showFooter={false}
                            >
                                {!isWizardBatch && orders.some((o) => isPendingReleaseStatus(o.status)) && (
                                    <div style={{
                                        backgroundColor: '#FEF2F2',
                                        border: '1.5px solid #DC2626',
                                        color: '#991B1B',
                                        padding: '4px 8px',
                                        borderRadius: '4px',
                                        marginBottom: '6px',
                                        fontSize: '7.2pt',
                                        fontWeight: 900,
                                        textAlign: 'center',
                                        WebkitPrintColorAdjust: 'exact',
                                        printColorAdjust: 'exact',
                                    }}>
                                        BORRADOR — INCLUYE PEDIDOS PENDIENTES DE APROBACIÓN (NO DESPACHAR SIN LANZAR)
                                    </div>
                                )}
                                <table>
                                    <thead>
                                        <tr>
                                            <th style={{ width: '3.5%', textAlign: 'center', fontSize: '8.2pt' }}>#</th>
                                            <th style={{ width: '9.5%', fontSize: '8.2pt' }}>Pedido</th>
                                            <th style={{ width: '26%', fontSize: '8.2pt' }}>Sucursal / Punto de Entrega</th>
                                            <th style={{ width: '24%', fontSize: '8.2pt' }}>Dirección, Localidad & Contacto</th>
                                            <th style={{ width: '11%', textAlign: 'center', fontSize: '8.2pt' }}>Carga / Canastillas</th>
                                            <th style={{ width: '11%', textAlign: 'center', fontSize: '8.2pt' }}>Franja Horaria</th>
                                            <th style={{ width: '15%', fontSize: '8.2pt' }}>Notas / Novedades de Ruta</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {pageOrders.map((order, orderIdx) => {
                                            const globalIdx = previousOffset + orderIdx + 1;
                                            const branchName = extractBranchOnly(order);
                                            const orderNum = getFriendlyOrderId(order);
                                            const { weightKg, crates } = getOrderWeightAndCrates(order);
                                            const slotInfo = resolveDeliverySlotInfo(order);
                                            const locInfo = resolveLocalityAndCity(order);

                                            const addressClean = cleanAddress(order.shipping_address || order.profiles?.address);
                                            const phone = cleanPhoneNumber(order.profiles?.contact_phone || order.profiles?.phone);

                                            const rowBg = orderIdx % 2 === 0 ? '#FFFFFF' : '#CBD5E1';
                                            return (
                                                <tr key={order.id || orderIdx} style={{ backgroundColor: rowBg, borderBottom: '1px solid #64748B' }}>
                                                    <td style={{ textAlign: 'center', fontWeight: 'bold', fontSize: '7.8pt' }}>{globalIdx}</td>
                                                    <td style={{ fontWeight: '800', whiteSpace: 'nowrap', fontSize: '7.8pt' }}>
                                                        #{orderNum}
                                                        {order.warehouse_spaces && order.warehouse_spaces.length > 0 && (
                                                            <div style={{ fontSize: '6.8pt', color: '#0369A1', fontWeight: '700' }}>
                                                                Espacio {formatSpaceLabel(order.warehouse_spaces)}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td>
                                                        <strong style={{ fontSize: '8.2pt', color: '#0F172A', lineHeight: 1.2 }}>
                                                            <span>{branchName}</span>
                                                            <SpecialClientBadge state={order.special_attention} variant="print-stamp" />
                                                        </strong>
                                                    </td>
                                                    <td style={{ wordBreak: 'break-word', overflowWrap: 'break-word', paddingRight: '8px' }}>
                                                        <div style={{ fontWeight: '700', color: '#0F172A', fontSize: '7.8pt', lineHeight: 1.2, wordBreak: 'break-word' }}>
                                                            {addressClean}
                                                        </div>
                                                        <div style={{ fontSize: '7pt', color: '#475569', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                                                            <span style={{
                                                                backgroundColor: '#F1F5F9',
                                                                color: '#0F172A',
                                                                padding: '1px 4px',
                                                                borderRadius: '3px',
                                                                fontWeight: '700',
                                                                border: '1px solid #CBD5E1',
                                                                fontSize: '6.8pt'
                                                            }}>
                                                                {locInfo.fullLocationText}
                                                            </span>
                                                            {locInfo.municipality && locInfo.municipality !== 'Bogotá D.C.' && (
                                                                <span style={{ color: '#475569', fontWeight: '600' }}>• {locInfo.municipality}</span>
                                                            )}
                                                            {phone ? (
                                                                <span style={{ color: '#0369A1', fontWeight: '700' }}>Tel: {phone}</span>
                                                            ) : (
                                                                <span style={{ color: '#94A3B8', fontStyle: 'italic', fontSize: '6.5pt' }}>Tel: Sin registrar</span>
                                                            )}
                                                        </div>
                                                    </td>
                                                    <td style={{ textAlign: 'center', whiteSpace: 'nowrap', paddingLeft: '4px' }}>
                                                        <div style={{
                                                            display: 'inline-block',
                                                            backgroundColor: '#ECFDF5',
                                                            border: '1px solid #A7F3D0',
                                                            borderRadius: '4px',
                                                            padding: '2px 5px',
                                                            fontWeight: '800',
                                                            color: '#065F46',
                                                            fontSize: '7.8pt',
                                                            whiteSpace: 'nowrap'
                                                        }}>
                                                            {crates} {crates === 1 ? 'Canastilla' : 'Canastillas'}
                                                        </div>
                                                        <div style={{ fontSize: '7pt', color: '#475569', fontWeight: '700', marginTop: '1px', whiteSpace: 'nowrap' }}>
                                                            {weightKg.toLocaleString('es-CO', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} kg
                                                        </div>
                                                    </td>
                                                    <td style={{ textAlign: 'center', backgroundColor: slotInfo.isExceptional ? '#FFFBEB' : 'transparent', verticalAlign: 'middle', padding: '3px 4px' }}>
                                                        {slotInfo.isExceptional ? (
                                                            <div style={{
                                                                backgroundColor: '#FEF3C7',
                                                                border: '1.5px solid #D97706',
                                                                borderRadius: '4px',
                                                                padding: '3px 4px',
                                                                textAlign: 'center'
                                                            }}>
                                                                <div style={{
                                                                    fontSize: '6.5pt',
                                                                    fontWeight: '900',
                                                                    backgroundColor: '#D97706',
                                                                    color: '#FFFFFF',
                                                                    borderRadius: '3px',
                                                                    padding: '1px 5px',
                                                                    display: 'inline-block',
                                                                    textTransform: 'uppercase',
                                                                    letterSpacing: '0.03em',
                                                                    marginBottom: '2px'
                                                                }}>
                                                                    Excepcional
                                                                </div>
                                                                <div style={{ fontSize: '8.2pt', fontWeight: '900', color: '#78350F', lineHeight: 1.15 }}>
                                                                    {slotInfo.slot}
                                                                </div>
                                                                {slotInfo.note && (
                                                                    <div style={{ fontSize: '6.5pt', color: '#92400E', marginTop: '2px', lineHeight: 1.1, fontStyle: 'italic', fontWeight: '600' }}>
                                                                        «{slotInfo.note}»
                                                                    </div>
                                                                )}
                                                            </div>
                                                        ) : (
                                                            <div style={{ padding: '2px 4px' }}>
                                                                {slotInfo.windows && slotInfo.windows.length > 1 ? (
                                                                    slotInfo.windows.map((w, idx) => (
                                                                        <div key={idx} style={{ fontSize: '7.6pt', fontWeight: '800', color: '#0F172A', lineHeight: 1.25 }}>
                                                                            {w}
                                                                        </div>
                                                                    ))
                                                                ) : (
                                                                    <div style={{ fontSize: '7.8pt', fontWeight: '800', color: '#0F172A', lineHeight: 1.2 }}>
                                                                        {slotInfo.slot}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        )}
                                                    </td>
                                                    <td style={{ verticalAlign: 'top', padding: '4px 6px' }}>
                                                        {order.special_notes && (
                                                            <div style={{ fontSize: '6.5pt', color: '#0369A1', fontWeight: '600', lineHeight: 1.15, marginBottom: '3px' }}>
                                                                Nota: {order.special_notes}
                                                            </div>
                                                        )}
                                                        <div style={{
                                                            minHeight: '22px',
                                                            borderBottom: '1px dashed #CBD5E1',
                                                            width: '100%',
                                                            marginTop: order.special_notes ? '1px' : '4px'
                                                        }}></div>
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>

                                {/* Footer de continuidad entre páginas (sin recuadro innecesario de firmas) */}
                                {!isLastPage && (
                                    <div style={{ marginTop: 'auto', textAlign: 'right', fontSize: '7pt', fontWeight: '700', color: '#64748B', paddingTop: '6px' }}>
                                        Continúa en la siguiente hoja (Hoja {pageIdx + 2} de {manifestPages.length}) →
                                    </div>
                                )}
                            </Letterhead>
                        );
                    });
                })()}
                </>
            )}

            </div>
        </div>
    );
}

export default function ContingencyPrintPage() {
    return (
        <Suspense fallback={
            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100vh', fontFamily: 'sans-serif' }}>
                <div style={{ fontSize: '1.2rem', fontWeight: 'bold', color: '#0F172A', marginBottom: '8px' }}>
                    Cargando Remisión...
                </div>
                <div style={{ color: '#64748B', fontSize: '0.9rem' }}>
                    Sincronizando datos del pedido...
                </div>
            </div>
        }>
            <ContingencyPrintContent />
        </Suspense>
    );
}
