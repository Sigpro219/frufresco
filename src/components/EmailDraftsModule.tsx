'use client';

import React, { useState, useEffect, useRef, useCallback, useMemo, useDeferredValue } from 'react';
import { supabase } from '@/lib/supabase';
import { triggerStagingSpaceRebalance } from '@/lib/stagingSpaceAllocator';
import { THEME, formatMoney, formatNumber } from '@/lib/adminTheme';
import { 
    Mail, ArrowRight, Trash2, RotateCcw, MapPin, Phone, Hash, X, Check, Calendar, Search, 
    ChevronDown, Info, List, Grid, AlertTriangle, MessageSquare, UploadCloud, Home, Building2, 
    Globe, Edit2, FileText, Send, Keyboard, Eraser, Paperclip, Download, Loader2, Maximize2, 
    Minimize2, Scale, Zap, ShieldAlert, CheckCircle2, AlertCircle, Sparkles, Pin, Tag, 
    Settings, Plus, Package, Filter, User, ExternalLink, Clock, ShoppingCart,
    ZoomIn, ZoomOut, RotateCw, RefreshCw, Calculator, Lock, Unlock, FileSpreadsheet, Star,
    CalendarClock, Bell, BellOff, ArrowUp, ArrowDown, ArrowUpDown
} from 'lucide-react';
import { playInboundOrderPing, unlockAudioContext } from '@/lib/soundEffects';
import { Map as GoogleMapComponent, Marker } from '@vis.gl/react-google-maps';
import Link from 'next/link';
import VariantModal from './VariantModal';
import PdfCanvasViewer from './PdfCanvasViewer';
import { generateOrderConfirmationHtml, generateOrderConfirmationText } from '@/lib/emailTemplates';
import { isValidPurchaseOrderCode } from '@/lib/orderDuplicates';
import { getFriendlyOrderId, buildDualUnitMetadata, resolvePhysicalInstruction, resolveProductCharacteristicsBadges, isRedundantAttribute } from '@/lib/orderUtils';
import {
  matchVariantOption,
  removePositiveMatchSpan,
  dedupeObservationsPreservingNegations,
  applyRipenessPreferenceGuard,
  extractVariantOptionGroups,
} from '@/lib/orders/variantTextMatcher';
import { normalizeAliasKey, normalizeAliasesMap } from '@/lib/orders/productAliasUtils';
import { isSpreadsheetFile, parseSpreadsheetWorkbook } from '@/lib/spreadsheets';
import { isPlaceholderProfile } from '@/lib/orders/profilePlaceholderGuard';
import { useAuth } from '@/lib/authContext';
import { isValidDeliveryDate, getNextValidDeliveryDate, calculateStandardMinDeliveryDate, formatDateToYYYYMMDD, parseStoreVacationConfig } from '@/lib/colombianHolidays';
import { getBogotaWeekdayShort } from '@/lib/orders/bogotaDateParser';
import { addBogotaDays, diffBogotaDays, formatBogotaDate, getBogotaDateString, parseBogotaDate } from '@/lib/dateUtils';
import { fetchPendingDraftsComplete, fetchDraftsByStatusPage, fetchDraftTabCounts, searchOrderDraftsServer, detectPoSubjectMismatch, type DraftTabCounts } from '@/lib/orders/draftInboxQuery';
import {
  resolveEffectiveSelectedOptions,
  resolveEffectiveClientExceptions,
  sanitizePreferredOptionsForSave,
} from '@/lib/procurement/nicknameOptions';
import { isGiftRemissionProfile } from '@/lib/commercial/giftRemissionGuard';
import { buildUnifiedMasterClientLinks } from '@/lib/commercial/specialAgreementLinks';
import { SplitOrderSpecialCloseModal, type SplitSpecialCloseData } from '@/components/orders/SplitOrderSpecialCloseModal';
import {
    matchItemsToTextLines,
    matchItemsToExcelRows,
    scrollChildIntoContainer,
    type StagingAuditItemLike
} from '@/lib/orders/stagingHighlightMatcher';
import {
    normalizeCanonicalUnit,
    hasExplicitLibraWord,
    hasExplicitUnitWord,
    hasExplicitKiloWord,
    hasWholeWord,
    isKgUnitName,
    resolveCanonicalConversion,
    computeLineWeightKg,
    getSafeProductMinSaleKg,
    extractPackWeightKgFromText,
    isSubPhysicalKgOrderLine
} from '@/lib/orders/unitConversionEngine';

function isPdfAttachment(att: any, fallbackName?: string | null): boolean {
  const name = String(att?.name || att?.file_name || att?.filename || fallbackName || '').trim().toLowerCase();
  if (name.endsWith('.pdf')) return true;
  const mime = String(att?.content_type || att?.mimeType || '').trim().toLowerCase();
  if (mime.includes('pdf')) return true;
  const docType = String(att?.documentType || '').trim().toUpperCase();
  return docType === 'PDF';
}

const findBlockingUnitReviewItem = (items: any[], catalog: any[]) => {
  for (const it of items) {
    if (it.isDeleted || it.isMetadata) continue;
    const qty = Number(it.quantity ?? 0);
    if (!Number.isFinite(qty) || qty <= 0) {
      return { item: it, reason: 'zero_qty' as const };
    }
    if (it.needsUnitReview && !it.unitReviewConfirmed) {
      return { item: it, reason: 'needs_review' as const };
    }
    const prod = catalog.find(p => p.id === it.matched_product_id);
    const unit = it.unit || prod?.unit_of_measure;
    if (isSubPhysicalKgOrderLine(qty, unit, prod?.category) && !it.unitReviewConfirmed && !it.isManuallyEditedQty) {
      return { item: it, reason: 'sub_physical' as const };
    }
  }
  return null;
};

const formatBlockingUnitReviewMessage = (blocking: NonNullable<ReturnType<typeof findBlockingUnitReviewItem>>) => {
  const itemName = blocking.item.name || blocking.item.originalName || 'producto';
  if (blocking.reason === 'zero_qty') {
    return `Cantidad inválida (<= 0) en "${itemName}". Ingresa una cantidad mayor a 0 o elimina la línea antes de aprobar.`;
  }
  if (blocking.reason === 'needs_review') {
    return `Confirma la unidad (G vs Kg) en "${itemName}" antes de aprobar.`;
  }
  return `Cantidad sub-física (${blocking.item.quantity} Kg) en "${itemName}". Confirma o corrige antes de aprobar.`;
};

const getChannelBadge = (source: string) => {
    switch (source) {
        case 'whatsapp': 
            return <span style={{ backgroundColor: '#DCFCE7', color: '#15803D', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><MessageSquare size={10} strokeWidth={1.5} /> WhatsApp</span>;
        case 'phone': 
            return <span style={{ backgroundColor: '#DBEAFE', color: '#1D4ED8', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Phone size={10} strokeWidth={1.5} /> Teléfono</span>;
        case 'email': 
            return <span style={{ backgroundColor: '#F3E8FF', color: '#6B21A8', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Mail size={10} strokeWidth={1.5} /> Correo</span>;
        case 'file_upload': 
            return <span style={{ backgroundColor: '#FEF3C7', color: '#B45309', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><UploadCloud size={10} strokeWidth={1.5} /> Carga</span>;
        case 'web_b2c': 
            return <span style={{ backgroundColor: '#FCE7F3', color: '#9D174D', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Home size={10} strokeWidth={1.5} /> Web Hogar</span>;
        case 'web_b2b': 
            return <span style={{ backgroundColor: '#E0F2FE', color: '#0369A1', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Building2 size={10} strokeWidth={1.5} /> Web Horeca</span>;
        default: 
            return <span style={{ backgroundColor: '#F3F4F6', color: '#4B5563', padding: '2px 8px', borderRadius: '12px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}><Globe size={10} strokeWidth={1.5} /> {source || 'Web'}</span>;
    }
};

/**
 * Calcula la fecha operativa de bandeja (T-1) a partir de una fecha de entrega (YYYY-MM-DD)
 */
const getOperationalDateFromDelivery = (deliveryDateStr: string): string => {
  if (!deliveryDateStr) return '';
  return addBogotaDays(deliveryDateStr, -1) || deliveryDateStr;
};

/**
 * Retorna una fecha futura de Bogotá en formato YYYY-MM-DD
 */
const getNextBogotaDateStr = (daysAhead: number = 1): string => {
  return addBogotaDays(getBogotaDateString(), daysAhead);
};

const getDeliverySlotFromLogistics = (logisticsData: any): string | null => {
  if (!logisticsData) return null;
  const startTime = logisticsData.start_time;
  const endTime = logisticsData.end_time;
  
  if (!startTime && !endTime) return null;
  
  const parseTimeToDecimal = (timeStr: string) => {
    if (!timeStr) return null;
    const parts = timeStr.split(':');
    const hours = parseInt(parts[0], 10) || 0;
    const minutes = parseInt(parts[1], 10) || 0;
    return hours + minutes / 60;
  };

  const startDecimal = parseTimeToDecimal(startTime);
  const endDecimal = parseTimeToDecimal(endTime);

  if (endDecimal !== null && endDecimal <= 12.5) {
    return 'AM';
  }
  if (startDecimal !== null && startDecimal >= 12.0) {
    return 'PM';
  }
  return 'Cualquier hora';
};

const formatLogisticsTime = (timeStr: string): string => {
  if (!timeStr) return '';
  const parts = timeStr.split(':');
  let hours = parseInt(parts[0], 10) || 0;
  const minutes = parts[1] || '00';
  const ampm = hours >= 12 ? 'p.m.' : 'a.m.';
  hours = hours % 12;
  hours = hours ? hours : 12;
  const minStr = minutes.substring(0, 2);
  return `${hours.toString().padStart(2, '0')}:${minStr} ${ampm}`;
};

const formatDeliverySlot = (slot: string): string => {
  if (!slot) return '--:-- --';
  if (slot === 'AM') return 'Mañana (AM)';
  if (slot === 'PM') return 'Tarde (PM)';
  if (slot === 'Cualquier hora') return 'Cualquier hora';
  if (slot.includes(':')) return formatLogisticsTime(slot);
  return slot;
};

const getSmartFallbackUnit = (prodName: string, databaseUnit: string): string => {
  const name = prodName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  if (name.includes('huevo')) {
    return 'Unidad';
  }
  if (name.includes('leche') || name.includes('yogurt') || name.includes('crema de leche') || name.includes('jugo')) {
    return 'Litro';
  }
  if (name.includes('pan ') || name.includes('panes') || name.includes('tajado') || name.includes('tostada') || name.includes('arepa') || name.includes('galleta')) {
    return 'Unidad';
  }
  if (name.includes('aceite')) {
    return 'Litro';
  }
  return databaseUnit || 'Kg';
};

const getNextAllowedDeliveryDate = (baseDateStr: string, allowedDays: number[]): string => {
  if (!allowedDays || allowedDays.length === 0) return baseDateStr;
  
  const jDays = allowedDays.map(d => d === 7 ? 0 : d);
  
  const startStr = getBogotaDateString(baseDateStr) || getBogotaDateString();
  for (let k = 0; k < 7; k++) {
    const candidate = addBogotaDays(startStr, k);
    const currentDay = parseBogotaDate(candidate).getUTCDay();
    if (jDays.includes(currentDay)) {
      return candidate;
    }
  }
  return baseDateStr;
};

const extractPoFallback = (text: string): string => {
  if (!text || typeof text !== 'string') return '';
  const clean = text.trim();
  if (!clean) return '';
  const patterns = [
    /\b(OC[0-9]{4,15})\b/gi,
    /\b(?:OCC|OC|PO|SOLPED)[\s_-]*([0-9]{4,15})\b/gi,
    /\b(?:orden\s+de\s+compra|orden\s+compra|orden\s+de\s+pedido|o\.c\.|o\/c|occ|oc|p\.o\.|po|solped|pedido)\s*(?:n[°o\.]*|num(?:ero)?|#)?\s*[:=\s-]*([A-Za-z0-9\-_]{4,25})\b/gi,
  ];
  const forbidden = /^(bogota|colombia|frufresco|alimentos|corabastos|para|del|los|las|por|con|gracias|verdura|hoy|manana|mañana|lunes|martes|miercoles|miércoles|jueves|viernes|sabado|sábado|domingo|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)$/i;
  for (const rx of patterns) {
    for (const m of clean.matchAll(rx)) {
      const cand = m[1]?.trim();
      if (cand && !forbidden.test(cand) && isValidPurchaseOrderCode(cand)) {
        return cand;
      }
    }
  }
  return '';
};

const getAccountingIdDisplay = (product: any) => {
    if (!product) return '';
    if (product.accounting_id) {
        if (typeof product.accounting_id === 'number') {
            return product.accounting_id.toString();
        }
        const match = String(product.accounting_id).match(/\d+/);
        if (match) {
            return parseInt(match[0], 10).toString();
        }
        return String(product.accounting_id);
    }
    if (product.sku) {
        const skuMatch = product.sku.match(/^[A-Z]{2}-(\d+)/i);
        if (skuMatch) {
            return parseInt(skuMatch[1], 10).toString();
        }
    }
    return product.id || '';
};

const formatDetectedUnit = (qty: number, unit: string) => {
    const norm = normalizeCanonicalUnit(unit);
    let cleanUnit = norm.toLowerCase();
    let suffix = qty === 1 ? 'detectado' : 'detectados';

    if (norm === 'Lb') {
        cleanUnit = qty === 1 ? 'libra' : 'libras';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Unidad') {
        cleanUnit = qty === 1 ? 'unidad' : 'unidades';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Kg') {
        cleanUnit = qty === 1 ? 'kilo' : 'kilos';
        suffix = qty === 1 ? 'detectado' : 'detectados';
    } else if (norm === 'Paquete') {
        cleanUnit = qty === 1 ? 'paquete' : 'paquetes';
        suffix = qty === 1 ? 'detectado' : 'detectados';
    } else if (norm === 'Litro') {
        cleanUnit = qty === 1 ? 'litro' : 'litros';
        suffix = qty === 1 ? 'detectado' : 'detectados';
    } else if (norm === 'Frasco') {
        cleanUnit = qty === 1 ? 'frasco' : 'frascos';
        suffix = qty === 1 ? 'detectado' : 'detectados';
    } else if (norm === 'Bolsa') {
        cleanUnit = qty === 1 ? 'bolsa' : 'bolsas';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Caja') {
        cleanUnit = qty === 1 ? 'caja' : 'cajas';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Canasta') {
        cleanUnit = qty === 1 ? 'canasta' : 'canastas';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Bandeja') {
        cleanUnit = qty === 1 ? 'bandeja' : 'bandejas';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    } else if (norm === 'Atado') {
        cleanUnit = qty === 1 ? 'atado' : 'atados';
        suffix = qty === 1 ? 'detectado' : 'detectados';
    } else if (norm === 'g') {
        cleanUnit = qty === 1 ? 'gramo' : 'gramos';
        suffix = qty === 1 ? 'detectado' : 'detectados';
    } else if (!cleanUnit) {
        cleanUnit = qty === 1 ? 'unidad' : 'unidades';
        suffix = qty === 1 ? 'detectada' : 'detectadas';
    }

    return `${qty} ${cleanUnit} ${suffix}`;
};

const getParsedWeight = (str: string): number | null => extractPackWeightKgFromText(str);

const evaluateMathExpression = (val: string | number | null | undefined): number => {
    if (val === undefined || val === null || val === '') return 0;
    if (typeof val === 'number') return isNaN(val) ? 0 : val;
    
    let str = String(val).trim();
    if (!str) return 0;

    if (str.startsWith('=') || str.startsWith('+')) {
        str = str.substring(1).trim();
    }

    str = str.replace(/,/g, '.').replace(/x/gi, '*');

    if (!/^[\d\s.+\-*/()]+$/.test(str)) {
        const fallback = parseFloat(str.replace(/[^0-9.]/g, ''));
        return isNaN(fallback) ? 0 : fallback;
    }

    try {
        const result = new Function(`'use strict'; return (${str});`)();
        if (typeof result === 'number' && !isNaN(result) && isFinite(result)) {
            return parseFloat(result.toFixed(4));
        }
    } catch {
        const sanitized = str.replace(/[+\-*/]+$/, '');
        try {
            const fallbackRes = new Function(`'use strict'; return (${sanitized});`)();
            if (typeof fallbackRes === 'number' && !isNaN(fallbackRes) && isFinite(fallbackRes)) {
                return parseFloat(fallbackRes.toFixed(4));
            }
        } catch {
            // ignore
        }
    }
    const fallback = parseFloat(str.replace(/[^0-9.]/g, ''));
    return isNaN(fallback) ? 0 : fallback;
};

const formatWeightKg = (val: number | null | undefined): string => {
    if (val === null || val === undefined || isNaN(val)) return '0';
    const num = Number(val);
    const rounded = Math.round(num * 1000) / 1000;
    return rounded.toLocaleString('es-CO', {
        minimumFractionDigits: 0,
        maximumFractionDigits: 3
    });
};

const getProductMinSaleKg = (product: any): number | null => getSafeProductMinSaleKg(product);

const detectUnitFromName = (originalName: string, product: any, productConversions: any[]) => {
    // 1. Obtener todas las unidades posibles para este producto
    const possibleUnits: { unit: string; factor: number }[] = [];
    
    if (product.web_unit && product.web_conversion_factor) {
        possibleUnits.push({
            unit: product.web_unit,
            factor: parseFloat(product.web_conversion_factor) || 1
        });
    }
    
    if (product.unit_of_measure) {
        possibleUnits.push({
            unit: product.unit_of_measure,
            factor: 1
        });
    }
    
    productConversions.forEach(c => {
        if (!possibleUnits.some(u => u.unit.toLowerCase() === c.from_unit.toLowerCase())) {
            possibleUnits.push({
                unit: c.from_unit,
                factor: parseFloat(c.conversion_factor) || 1
            });
        }
    });
    
    // También agregar variantes del options_config
    if (product.options_config) {
        product.options_config.forEach((opt: any) => {
            if (opt.name.toLowerCase().includes('presentaci')) {
                opt.values?.forEach((val: string) => {
                    const cleanUnit = val.includes('|') ? val.split('|')[0] : val;
                    if (!possibleUnits.some(u => u.unit.toLowerCase() === cleanUnit.toLowerCase())) {
                        let factor = 1;
                        const defaultUnit = product.web_unit || product.unit_of_measure;
                        if (cleanUnit.toLowerCase() === defaultUnit.toLowerCase()) {
                            factor = parseFloat(product.web_conversion_factor) || 1;
                        } else if (val.includes('|')) {
                            const grams = parseFloat(val.split('|')[1]);
                            if (!isNaN(grams) && grams > 0) factor = grams / 1000;
                        } else {
                            const pw = extractPackWeightKgFromText(cleanUnit);
                            if (pw !== null && pw > 0) factor = pw;
                        }
                        possibleUnits.push({ unit: cleanUnit, factor });
                    }
                });
            }
        });
    }

    // Check explicit Kilos BEFORE Libra/substrings so "Albahaca Paquete X 1 Kilo" never resolves to 0.5
    if (hasExplicitKiloWord(originalName)) {
        const kgUnit = possibleUnits.find(u => isKgUnitName(u.unit));
        if (kgUnit) return kgUnit;
    }

    // 2. Buscar en originalName por palabra completa (word boundary estricto, jamás substrings como a[lb]ahaca o seg[und]a)
    for (const u of possibleUnits) {
        if (u.unit.length > 2 && hasWholeWord(originalName, u.unit)) {
            return u;
        }
    }
    
    if (hasExplicitLibraWord(originalName)) {
        const lbUnit = possibleUnits.find(u => hasExplicitLibraWord(u.unit) || normalizeCanonicalUnit(u.unit) === 'Lb');
        if (lbUnit) return lbUnit;
    }
    if (hasExplicitUnitWord(originalName)) {
        const undUnit = possibleUnits.find(u => normalizeCanonicalUnit(u.unit) === 'Unidad');
        if (undUnit) return undUnit;
    }
    
    return null;
};

const cleanSubject = (subject?: string | null): string => {
  if (!subject) return '-';
  // Strip technical prefix tags like [RAW_WEBHOOK], [EML-0A7C0D], [TAG], etc.
  const cleaned = subject.replace(/^(\[[^\]]+\]\s*)+/gi, '').trim();
  return cleaned || subject;
};

const ProductsDatalist = React.memo(({ products }: { products: any[] }) => {
  return (
    <datalist id="all-products-list">
      {products.map(p => (
        <option key={p.id} value={`${p.name} (${getAccountingIdDisplay(p)})`} />
      ))}
    </datalist>
  );
});
ProductsDatalist.displayName = 'ProductsDatalist';

const ImageZoomViewer = ({ src, alt }: { src: string; alt: string }) => {
  const [scale, setScale] = useState(1);
  const [rotation, setRotation] = useState(0);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState(false);
  const [dragStart, setDragStart] = useState({ x: 0, y: 0 });
  const [isFullscreen, setIsFullscreen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const handleZoomIn = () => setScale(prev => Math.min(Number((prev + 0.25).toFixed(2)), 4));
  const handleZoomOut = () => setScale(prev => Math.max(Number((prev - 0.25).toFixed(2)), 0.5));
  const handleReset = () => {
    setScale(1);
    setRotation(0);
    setPosition({ x: 0, y: 0 });
  };
  const handleRotate = () => setRotation(prev => (prev + 90) % 360);

  const handleMouseDown = (e: React.MouseEvent) => {
    if (scale > 1 || isFullscreen) {
      e.preventDefault();
      setIsDragging(true);
      setDragStart({ x: e.clientX - position.x, y: e.clientY - position.y });
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isDragging) {
      e.preventDefault();
      setPosition({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
    }
  };

  const handleMouseUp = () => setIsDragging(false);

  const handleWheel = (e: React.WheelEvent) => {
    e.stopPropagation();
    if (e.deltaY < 0) {
      setScale(prev => Math.min(Number((prev + 0.15).toFixed(2)), 4));
    } else {
      setScale(prev => Math.max(Number((prev - 0.15).toFixed(2)), 0.5));
    }
  };

  return (
    <div 
      ref={containerRef}
      onMouseDown={handleMouseDown}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
      onMouseLeave={handleMouseUp}
      onWheel={handleWheel}
      style={{
        position: isFullscreen ? 'fixed' : 'relative',
        top: isFullscreen ? 0 : undefined,
        left: isFullscreen ? 0 : undefined,
        width: isFullscreen ? '100vw' : '100%',
        height: isFullscreen ? '100vh' : '100%',
        zIndex: isFullscreen ? 99999 : 1,
        backgroundColor: '#0F172A',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        justifyContent: 'center',
        overflow: 'hidden',
        cursor: scale > 1 ? (isDragging ? 'grabbing' : 'grab') : 'default',
        borderRadius: isFullscreen ? '0' : '8px',
        userSelect: 'none'
      }}
    >
      {/* Floating Interactive Toolbar */}
      <div 
        onClick={(e) => e.stopPropagation()}
        style={{
          position: 'absolute',
          top: '12px',
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 20,
          backgroundColor: 'rgba(15, 23, 42, 0.88)',
          backdropFilter: 'blur(8px)',
          border: '1px solid rgba(255, 255, 255, 0.18)',
          borderRadius: '30px',
          padding: '5px 12px',
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)',
          color: 'white'
        }}
      >
        <button
          type="button"
          onClick={handleZoomOut}
          title="Alejar (-)"
          style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}
        >
          <ZoomOut size={16} />
        </button>

        <span 
          onClick={handleReset}
          title="Click para restablecer al 100%"
          style={{ fontSize: '0.76rem', fontWeight: '800', color: '#38BDF8', minWidth: '44px', textAlign: 'center', cursor: 'pointer' }}
        >
          {Math.round(scale * 100)}%
        </span>

        <button
          type="button"
          onClick={handleZoomIn}
          title="Acercar (+)"
          style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}
        >
          <ZoomIn size={16} />
        </button>

        <div style={{ width: '1px', height: '14px', backgroundColor: 'rgba(255, 255, 255, 0.2)' }} />

        <button
          type="button"
          onClick={handleRotate}
          title="Girar 90°"
          style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}
        >
          <RotateCw size={15} />
        </button>

        <button
          type="button"
          onClick={handleReset}
          title="Restablecer posición y zoom"
          style={{ background: 'none', border: 'none', color: '#94A3B8', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}
        >
          <RefreshCw size={13} />
        </button>

        <div style={{ width: '1px', height: '14px', backgroundColor: 'rgba(255, 255, 255, 0.2)' }} />

        <button
          type="button"
          onClick={() => setIsFullscreen(!isFullscreen)}
          title={isFullscreen ? "Cerrar Pantalla Completa" : "Ver en Pantalla Completa"}
          style={{ background: 'none', border: 'none', color: '#FCD34D', cursor: 'pointer', display: 'flex', alignItems: 'center', padding: '4px', borderRadius: '6px' }}
        >
          {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>
      </div>

      {/* Image with Dynamic Transforms */}
      <div
        style={{
          transform: `translate(${position.x}px, ${position.y}px) scale(${scale}) rotate(${rotation}deg)`,
          transition: isDragging ? 'none' : 'transform 0.15s ease-out',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          maxWidth: '100%',
          maxHeight: '100%'
        }}
      >
        <img
          src={src}
          alt={alt}
          draggable={false}
          style={{
            maxWidth: isFullscreen ? '90vw' : '100%',
            maxHeight: isFullscreen ? '90vh' : '100%',
            objectFit: 'contain',
            borderRadius: '6px',
            boxShadow: '0 8px 32px rgba(0, 0, 0, 0.5)',
            pointerEvents: 'none'
          }}
        />
      </div>

      {/* Instructions footer */}
      <div style={{ position: 'absolute', bottom: '8px', right: '12px', fontSize: '0.65rem', color: 'rgba(255,255,255,0.4)', pointerEvents: 'none' }}>
        Rueda: Zoom • Arrastrar: Mover
      </div>
    </div>
  );
};

const GmailMessageViewer = ({
  draft,
  metadata,
  onSwitchToAttachment,
  auditItems,
  activeItemKey,
  reviewedItemKeys,
  onSelectItemKey
}: {
  draft: any;
  metadata: any;
  onSwitchToAttachment?: (index?: number) => void;
  auditItems?: StagingAuditItemLike[];
  activeItemKey?: string | null;
  reviewedItemKeys?: Set<string>;
  onSelectItemKey?: (itemKey: string) => void;
}) => {
  const [showDetails, setShowDetails] = useState(false);
  const plainBodyScrollRef = useRef<HTMLDivElement>(null);
  const senderEmail = draft.source_email || 'desconocido';
  const clientName = draft.client_detected_name || 'Cliente';
  const subject = cleanSubject(draft.email_subject);
  const rawHtml = metadata?.emailHtml || draft?.extracted_items?.debug_payload?.html || null;
  const rawPlain = draft?.email_body || draft?.extracted_items?.debug_payload?.plain || null;
  const attachments = metadata?.attachments || [];

  const plainLineMatch = useMemo(
    () => (!rawHtml && rawPlain ? matchItemsToTextLines(auditItems || [], rawPlain) : { itemKeyToLineIndex: new Map<string, number>(), lineIndexToItemKey: new Map<number, string>() }),
    [rawHtml, rawPlain, auditItems]
  );
  const activePlainLineIndex = activeItemKey ? (plainLineMatch.itemKeyToLineIndex.get(activeItemKey) ?? null) : null;

  useEffect(() => {
    if (activePlainLineIndex === null || !plainBodyScrollRef.current) return;
    const targetEl = plainBodyScrollRef.current.querySelector(`[data-mail-line="${activePlainLineIndex}"]`) as HTMLElement | null;
    scrollChildIntoContainer(plainBodyScrollRef.current, targetEl);
  }, [activePlainLineIndex]);

  // Generate avatar initial and color
  const initial = (clientName || senderEmail || 'U').charAt(0).toUpperCase();
  const avatarColors = ['#EA4335', '#FBBC05', '#34A853', '#4285F4', '#9333EA', '#0D9488', '#E11D48'];
  const charCode = (clientName || 'U').charCodeAt(0);
  const avatarBg = avatarColors[charCode % avatarColors.length];

  // Resolve CID inline images in HTML
  const resolvedHtml = (() => {
    if (!rawHtml) return null;
    let html = rawHtml;
    const allAtts = [
      ...(Array.isArray(attachments) ? attachments : []),
      ...(metadata?.attachmentUrl ? [{ url: metadata.attachmentUrl, name: metadata.attachmentName || '' }] : [])
    ];
    if (allAtts.length > 0) {
      const escapeRegex = (s: string) => s.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
      allAtts.forEach((att: any) => {
        try {
          const name = att.name || att.file_name || att.filename;
          const contentId = att.content_id || att.contentId || att.cid;
          if (contentId && att.url) {
            const cleanCid = String(contentId).replace(/^<|>$/g, '').trim();
            const escapedCid = escapeRegex(cleanCid);
            if (escapedCid) {
              html = html.replace(new RegExp(`(src=["']?)cid:[^"'>\\s]*${escapedCid}[^"'>\\s]*(["']?)`, 'gi'), `$1${att.url}$2`);
            }
          }
          if (name && att.url) {
            const cleanName = String(name).replace(/[^a-zA-Z0-9.-]/g, '');
            if (cleanName) {
              const escapedClean = escapeRegex(cleanName);
              html = html.replace(new RegExp(`(src=["']?)cid:[^"'>\\s]*${escapedClean}[^"'>\\s]*(["']?)`, 'gi'), `$1${att.url}$2`);
            }
            const escapedName = escapeRegex(String(name));
            html = html.replace(new RegExp(`(src=["']?)cid:[^"'>\\s]*${escapedName}[^"'>\\s]*(["']?)`, 'gi'), `$1${att.url}$2`);
          }
        } catch (cidErr) {
          console.warn('Error al resolver CID en HTML:', cidErr);
        }
      });

      // Fallback: If there are image attachments and unresolved CIDs in the HTML, map them!
      const remainingCidMatches = html.match(/src=["']?cid:[^"'>\s]+["']?/gi);
      const imageAtts = allAtts.filter((a: any) => a.url && (String(a.name || '').match(/\.(png|jpe?g|gif|webp)$/i) || String(a.content_type || '').startsWith('image/')));
      if (remainingCidMatches && remainingCidMatches.length > 0 && imageAtts.length > 0) {
        if (imageAtts.length === 1) {
          // Si hay 1 único adjunto de imagen, mapearlo a la primera referencia CID
          let replacedFirst = false;
          html = html.replace(/src=["']?cid:[^"'>\s]+["']?/gi, (match) => {
            if (!replacedFirst) {
              replacedFirst = true;
              return `src="${imageAtts[0].url}"`;
            }
            return match;
          });
        } else {
          // Si hay múltiples imágenes adjuntas, mapearlas secuencialmente a los CIDs del HTML
          let imgIdx = 0;
          html = html.replace(/src=["']?cid:[^"'>\s]+["']?/gi, (match) => {
            if (imgIdx < imageAtts.length) {
              const u = imageAtts[imgIdx].url;
              imgIdx++;
              return `src="${u}"`;
            }
            return match;
          });
        }
      }
    }

    if (allAtts.length > 0) {
      // Si hay adjuntos disponibles en el pedido, las referencias inline no resueltas son firmas o gráficos secundarios
      html = html.replace(
        /<img[^>]*src=["']?cid:[^"'>\s]+["']?[^>]*>/gi,
        `<div style="display:inline-flex;align-items:center;gap:6px;padding:6px 12px;background:#F8FAFC;border:1px dashed #CBD5E1;border-radius:6px;font-size:11px;color:#64748B;font-family:sans-serif;margin:4px 0;"> <span>[Gráfico / Firma inline no disponible · Consulta la pestaña Adjunto para el documento principal]</span></div>`
      );
    } else {
      // Para cualquier CID huérfano restante (correos históricos recibidos antes de la actualización de ingesta sin bytes guardados):
      html = html.replace(
        /<img[^>]*src=["']?cid:[^"'>\s]+["']?[^>]*>/gi,
        `<div style="border:1.5px dashed #CBD5E1;background:#F8FAFC;border-radius:8px;padding:16px;margin:12px 0;text-align:center;color:#475569;font-family:-apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;max-width:540px;"><div style="font-size:12px;font-weight:700;color:#1E293B;">Imagen de pedido no disponible en este borrador histórico</div><div style="font-size:11px;color:#64748B;margin-top:4px;line-height:1.4;">Este correo se recibió antes de la actualización del servidor (los bytes no fueron guardados en su momento). Para visualizar la imagen y extraer los productos automáticamente, <strong>reenvía este correo a pedidos@frufresco.com</strong>.</div></div>`
      );
    }

    // Limpiar estilos rígidos de ancho/alto fijos de Outlook en etiquetas img para erradicar cualquier distorsión vertical
    html = html.replace(/<img\b([^>]*)>/gi, (match, attrs) => {
      let cleanAttrs = attrs
        .replace(/\b(?:width|height)=["']?[^"'\s>]+["']?/gi, '')
        .replace(/style=["']([^"']*)["']/gi, (_: string, styleContent: string) => {
          const stripped = styleContent
            .replace(/(?:^|;)\s*height\s*:[^;]+/gi, '')
            .replace(/(?:^|;)\s*width\s*:[^;]+/gi, '')
            .replace(/(?:^|;)\s*max-width\s*:[^;]+/gi, '')
            .trim();
          return `style="${stripped ? stripped + ';' : ''}max-width:100%;height:auto;object-fit:contain;"`;
        });
      if (!/style=["']/i.test(cleanAttrs)) {
        cleanAttrs += ' style="max-width:100%;height:auto;object-fit:contain;"';
      }
      return `<img ${cleanAttrs.trim()}>`;
    });

    return html;
  })();

  const dateStr = draft.created_at ? new Date(draft.created_at).toLocaleString('es-CO', {
    timeZone: 'America/Bogota',
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit'
  }) : '';

  return (
    <div style={{ flex: 1, display: 'flex', flexDirection: 'column', backgroundColor: '#FFFFFF', overflow: 'hidden', height: '100%' }}>
      {/* Gmail Top Subject Bar */}
      <div style={{ padding: '14px 20px 10px 20px', borderBottom: '1px solid #F1F5F9', backgroundColor: '#FFFFFF' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
          <h2 style={{ margin: 0, fontSize: '1.05rem', fontWeight: 800, color: '#1E293B', display: 'flex', alignItems: 'center', gap: '8px' }}>
            {subject}
          </h2>
          <span style={{ backgroundColor: '#E2E8F0', color: '#475569', padding: '1px 6px', borderRadius: '4px', fontSize: '0.68rem', fontWeight: 700 }}>
            Recibidos
          </span>
        </div>
      </div>

      {/* Gmail Sender Header Row */}
      <div style={{ padding: '12px 20px', borderBottom: '1px solid #F1F5F9', backgroundColor: '#FAFAFA' }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '12px' }}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '12px' }}>
            {/* Avatar Circle */}
            <div style={{ width: '38px', height: '38px', borderRadius: '50%', backgroundColor: avatarBg, color: '#FFFFFF', display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, fontSize: '1rem', flexShrink: 0, boxShadow: '0 2px 4px rgba(0,0,0,0.1)' }}>
              {initial}
            </div>

            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 800, fontSize: '0.88rem', color: '#0F172A' }}>
                  {clientName}
                </span>
                <span style={{ fontSize: '0.78rem', color: '#64748B' }}>
                  &lt;{senderEmail}&gt;
                </span>
              </div>

              <div 
                onClick={() => setShowDetails(!showDetails)}
                style={{ fontSize: '0.72rem', color: '#64748B', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '2px', marginTop: '2px' }}
              >
                <span>para mi</span>
                <ChevronDown size={12} style={{ transform: showDetails ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }} />
              </div>

              {/* Collapsible Email Details Card */}
              {showDetails && (
                <div style={{ marginTop: '8px', padding: '10px 14px', backgroundColor: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: '8px', fontSize: '0.75rem', color: '#334155', lineHeight: '1.6', boxShadow: '0 4px 12px rgba(0,0,0,0.05)' }}>
                  <div><strong>De:</strong> {clientName} &lt;{senderEmail}&gt;</div>
                  <div><strong>Para:</strong> pedidos@frufresco.com</div>
                  <div><strong>Fecha:</strong> {dateStr}</div>
                  <div><strong>Asunto:</strong> {draft.email_subject}</div>
                </div>
              )}
            </div>
          </div>

          {/* Date Stamp */}
          <div style={{ fontSize: '0.75rem', color: '#64748B', whiteSpace: 'nowrap', fontWeight: 600 }}>
            {dateStr}
          </div>
        </div>
      </div>

      {/* Document Notice Banner in Gmail viewer */}
      {(() => {
        const docAtt = (attachments || []).find((a: any) => isSpreadsheetFile(a.name, a.content_type) || isPdfAttachment(a, a.name));
        if (!docAtt) return null;
        const isSheet = isSpreadsheetFile(docAtt.name, docAtt.content_type);
        const docIdx = attachments.indexOf(docAtt);
        return (
          <div style={{
            margin: '12px 20px 0 20px',
            padding: '10px 14px',
            borderRadius: '8px',
            backgroundColor: isSheet ? '#ECFDF5' : '#EFF6FF',
            border: `1px solid ${isSheet ? '#A7F3D0' : '#BFDBFE'}`,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: '10px',
            boxShadow: '0 1px 3px rgba(0,0,0,0.04)'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.8rem', color: isSheet ? '#065F46' : '#1E40AF', fontWeight: 700 }}>
              <FileText size={16} color={isSheet ? '#059669' : '#2563EB'} />
              <span>Este pedido incluye el documento original adjunto: <strong>{docAtt.name}</strong></span>
            </div>
            <button
              type="button"
              onClick={() => onSwitchToAttachment && onSwitchToAttachment(docIdx !== -1 ? docIdx : 0)}
              style={{
                padding: '5px 12px',
                borderRadius: '6px',
                backgroundColor: isSheet ? '#059669' : '#2563EB',
                color: '#FFFFFF',
                border: 'none',
                fontSize: '0.74rem',
                fontWeight: 800,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '4px'
              }}
            >
              Ver Hoja en Pantalla →
            </button>
          </div>
        );
      })()}

      {/* Gmail Message Body Area */}
      <div ref={plainBodyScrollRef} className="premium-scrollbar" style={{ flex: 1, overflowY: 'auto', padding: '16px 20px', backgroundColor: '#FFFFFF' }}>
        {resolvedHtml ? (
          <div style={{ width: '100%', minHeight: '260px' }}>
            {(() => {
              const activeItem = activeItemKey ? (auditItems || []).find((it) => it.key === activeItemKey) : null;
              if (!activeItem) return null;
              return (
                <div style={{
                  marginBottom: '10px',
                  padding: '8px 12px',
                  backgroundColor: '#FEF3C7',
                  border: '1.5px solid #F59E0B',
                  borderLeft: '4px solid #D97706',
                  borderRadius: '8px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: '8px',
                  flexWrap: 'wrap'
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.74rem', color: '#78350F', fontWeight: 800 }}>
                    <span style={{ backgroundColor: '#FDE68A', padding: '2px 6px', borderRadius: '4px', fontSize: '0.66rem', textTransform: 'uppercase' }}>
                      Auditando ahora
                    </span>
                    <span>{activeItem.label || activeItem.productName || 'Ítem'}</span>
                    {activeItem.accountingId && (
                      <span style={{ color: '#92400E', fontWeight: 700 }}>#{activeItem.accountingId}</span>
                    )}
                  </div>
                  <span style={{ fontSize: '0.70rem', fontWeight: 800, color: '#065F46', backgroundColor: '#D1FAE5', padding: '2px 7px', borderRadius: '5px', border: '1px solid #6EE7B7' }}>
                    {reviewedItemKeys?.size || 0} / {(auditItems || []).length} revisadas
                  </span>
                </div>
              );
            })()}
            <iframe
              srcDoc={`<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;font-size:14px;color:#202124;line-height:1.6;margin:0;padding:12px;background:#FFFFFF;}table,div,p,span{max-width:100% !important;box-sizing:border-box !important;}img{max-width:100% !important;width:auto !important;height:auto !important;object-fit:contain !important;display:block !important;margin:8px auto !important;border-radius:4px !important;box-shadow:0 1px 3px rgba(0,0,0,0.08);}.img-broken-notice{display:inline-flex;align-items:center;gap:6px;padding:6px 12px;background:#F8FAFC;border:1px dashed #CBD5E1;border-radius:6px;font-size:11px;color:#64748B;font-family:sans-serif;margin:4px 0;}</style><script>document.addEventListener("DOMContentLoaded",function(){document.querySelectorAll("img").forEach(function(img){img.addEventListener("error",function(){if(!this.dataset.handled){this.dataset.handled="true";var span=document.createElement("div");span.className="img-broken-notice";span.innerHTML=" <span>[Imagen inline no disponible]</span>";this.parentNode.insertBefore(span,this);this.style.display="none";}});});});</script></head><body>${resolvedHtml}</body></html>`}
              style={{ width: '100%', minHeight: '380px', border: 'none', backgroundColor: 'transparent' }}
              sandbox="allow-same-origin allow-popups"
            />
          </div>
        ) : rawPlain ? (
          <div style={{ fontSize: '0.84rem', color: '#1E293B', lineHeight: '1.6', fontFamily: '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif' }}>
            {rawPlain.split('\n').map((line: string, lineIdx: number) => {
              const matchedKey = plainLineMatch.lineIndexToItemKey.get(lineIdx);
              const isActiveLine = Boolean(matchedKey && activeItemKey === matchedKey);
              const isReviewedLine = Boolean(matchedKey && !isActiveLine && reviewedItemKeys?.has(matchedKey));

              return (
                <div
                  key={lineIdx}
                  data-mail-line={lineIdx}
                  onClick={() => { if (matchedKey && onSelectItemKey) onSelectItemKey(matchedKey); }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    minHeight: '1.4em',
                    padding: '2px 8px',
                    marginBottom: '2px',
                    borderRadius: '6px',
                    whiteSpace: 'pre-wrap',
                    cursor: matchedKey && onSelectItemKey ? 'pointer' : 'default',
                    backgroundColor: isActiveLine ? '#FEF3C7' : isReviewedLine ? '#ECFDF5' : 'transparent',
                    border: isActiveLine ? '1.5px solid #F59E0B' : isReviewedLine ? '1px solid #A7F3D0' : '1px solid transparent',
                    borderLeft: isActiveLine ? '4px solid #D97706' : isReviewedLine ? '4px solid #10B981' : '4px solid transparent',
                    fontWeight: isActiveLine ? 700 : 400,
                    color: isActiveLine ? '#78350F' : isReviewedLine ? '#065F46' : '#1E293B',
                    transition: 'background-color 0.15s, border-color 0.15s'
                  }}
                >
                  {isReviewedLine && <Check size={12} color="#059669" style={{ flexShrink: 0 }} />}
                  <span style={{ flex: 1 }}>{line || ' '}</span>
                </div>
              );
            })}
          </div>
        ) : (
          <div style={{ padding: '30px', textAlign: 'center', color: '#94A3B8', fontSize: '0.85rem' }}>
            (Sin contenido en el cuerpo del correo)
          </div>
        )}

        {/* Gmail Attachment Chips Strip */}
        {attachments.length > 0 && (
          <div style={{ marginTop: '24px', paddingTop: '16px', borderTop: '1px solid #E2E8F0' }}>
            <div style={{ fontSize: '0.76rem', fontWeight: 800, color: '#475569', marginBottom: '10px', display: 'flex', alignItems: 'center', gap: '6px' }}>
              <Paperclip size={14} color="#64748B" />
              <span>{attachments.length} archivo{attachments.length > 1 ? 's' : ''} adjunto{attachments.length > 1 ? 's' : ''}</span>
            </div>

            <div style={{ display: 'flex', gap: '10px', flexWrap: 'wrap' }}>
              {attachments.map((att: any, attIdx: number) => {
                const name = att.name || att.file_name || att.filename || `Adjunto_${attIdx + 1}`;
                const lowerName = name.toLowerCase();
                const isImg = lowerName.endsWith('.png') || lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg') || lowerName.endsWith('.webp') || String(att?.content_type || '').toLowerCase().startsWith('image/');
                const isPdf = isPdfAttachment(att, name);
                const isSpreadsheet = isSpreadsheetFile(name, att?.content_type);

                return (
                  <div
                    key={attIdx}
                    onClick={() => onSwitchToAttachment && onSwitchToAttachment(attIdx)}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '8px 12px',
                      backgroundColor: '#F8FAFC',
                      border: '1px solid #CBD5E1',
                      borderRadius: '8px',
                      cursor: 'pointer',
                      transition: 'all 0.2s',
                      maxWidth: '260px'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.borderColor = '#3B82F6'; e.currentTarget.style.backgroundColor = '#EFF6FF'; }}
                    onMouseLeave={e => { e.currentTarget.style.borderColor = '#CBD5E1'; e.currentTarget.style.backgroundColor = '#F8FAFC'; }}
                    title={`Ver adjunto: ${name}`}
                  >
                    {isImg ? (
                      <span style={{ color: '#059669', display: 'flex', alignItems: 'center' }}><FileText size={18} /></span>
                    ) : isPdf ? (
                      <span style={{ color: '#DC2626', display: 'flex', alignItems: 'center' }}><FileText size={18} /></span>
                    ) : isSpreadsheet ? (
                      <span style={{ color: '#16A34A', display: 'flex', alignItems: 'center' }}><FileText size={18} /></span>
                    ) : (
                      <span style={{ color: '#64748B', display: 'flex', alignItems: 'center' }}><Paperclip size={18} /></span>
                    )}

                    <div style={{ overflow: 'hidden', flex: 1 }}>
                      <div style={{ fontSize: '0.78rem', fontWeight: 700, color: '#1E293B', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {name}
                      </div>
                      <div style={{ fontSize: '0.68rem', color: '#2563EB', fontWeight: 600 }}>
                        Click para ver en Visor
                      </div>
                    </div>

                    {att.url && (
                      <a
                        href={att.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        style={{
                          marginLeft: '4px',
                          padding: '4px 6px',
                          color: '#64748B',
                          backgroundColor: '#FFFFFF',
                          border: '1px solid #E2E8F0',
                          borderRadius: '6px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          textDecoration: 'none',
                          transition: 'all 0.15s'
                        }}
                        title="Abrir archivo original en pestaña nueva"
                        onMouseEnter={(e) => {
                          e.currentTarget.style.color = '#1D4ED8';
                          e.currentTarget.style.borderColor = '#93C5FD';
                          e.currentTarget.style.backgroundColor = '#EFF6FF';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.color = '#64748B';
                          e.currentTarget.style.borderColor = '#E2E8F0';
                          e.currentTarget.style.backgroundColor = '#FFFFFF';
                        }}
                      >
                        <ExternalLink size={13} />
                      </a>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};

const getBogotaTodayStr = () => {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
};

const formatFilterDateLabel = (dateStr: string) => {
  if (!dateStr) return 'Todas las fechas';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const year = parseInt(parts[0], 10);
  const day = parseInt(parts[2], 10);
  const isToday = dateStr === getBogotaTodayStr();
  const monthName = formatBogotaDate(dateStr, { month: 'short' }).replace('.', '');
  const currentYear = Number(getBogotaDateString().slice(0, 4));
  
  if (isToday) {
    return `Hoy (${day} ${monthName})`;
  }
  return `${day} ${monthName} ${year !== currentYear ? year : ''}`.trim();
};

const formatDeliveryDateLabel = (dateStr: string) => {
  if (!dateStr) return 'Seleccionar fecha';
  const parts = dateStr.split('-');
  if (parts.length !== 3) return dateStr;
  const day = parseInt(parts[2], 10);
  const diffDays = diffBogotaDays(getBogotaDateString(), dateStr);
  const isToday = diffDays === 0;
  const isTomorrow = diffDays === 1;

  const weekdayName = formatBogotaDate(dateStr, { weekday: 'short' }).replace('.', '');
  const monthName = formatBogotaDate(dateStr, { month: 'short' }).replace('.', '');
  const capitalizedWeekday = weekdayName.charAt(0).toUpperCase() + weekdayName.slice(1);

  if (isToday) return `Hoy (${day} ${monthName})`;
  if (isTomorrow) return `Mañana (${day} ${monthName})`;
  return `${capitalizedWeekday}, ${day} ${monthName}`;
};

interface ClientSearchComboboxProps {
  initialQuery?: string;
  profiles: any[];
  parentMatrixIds: Set<string>;
  matrixClientsMap: Map<string, any>;
  onSelectClient: (profile: any) => void;
  onClose: () => void;
}

const ClientSearchCombobox = React.memo(function ClientSearchCombobox({
  initialQuery = '',
  profiles,
  parentMatrixIds,
  matrixClientsMap,
  onSelectClient,
  onClose
}: ClientSearchComboboxProps) {
  const [query, setQuery] = useState(initialQuery);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, []);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [onClose]);

  const filteredClients = useMemo(() => {
    if (!query || query.trim().length < 2) {
      return profiles.filter(c => c.is_active !== false && !parentMatrixIds.has(c.id)).slice(0, 15);
    }
    const cleanQuery = (query || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const queryTokens = cleanQuery.split(/\s+/).filter(Boolean);

    const matchedParentMatrixIds = new Set<string>();
    profiles.forEach(c => {
      if (parentMatrixIds.has(c.id)) {
        const normName = (c.company_name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const normNit = (c.nit?.toString() || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
        const matchesTokens = queryTokens.every(t => normName.includes(t) || normNit.includes(t));
        if (matchesTokens || normName.includes(cleanQuery) || normNit.includes(cleanQuery)) {
          matchedParentMatrixIds.add(c.id);
        }
      }
    });

    const deliverableClients = profiles.filter(c => c.is_active !== false && !parentMatrixIds.has(c.id));
    const scoredResults: { client: any; score: number }[] = [];

    deliverableClients.forEach(c => {
      const parentMatrix = c.parent_id ? matrixClientsMap.get(c.parent_id) : null;
      const isDirectBranch = Boolean(c.parent_id && matchedParentMatrixIds.has(c.parent_id));

      const normName = (c.company_name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const normParentName = (parentMatrix?.company_name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const normNit = (c.nit?.toString() || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const normContact = (c.contact_name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const normAddress = (c.address || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const normPhone = (c.contact_phone?.toString() || c.phone?.toString() || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const normCity = (c.city || c.municipality || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const normEmail = (c.email || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const normRestrictions = (c.delivery_restrictions || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

      const combinedSearchBag = `${normName} ${normParentName} ${normNit} ${normContact} ${normAddress} ${normPhone} ${normCity} ${normEmail} ${normRestrictions}`;

      const allTokensMatch = queryTokens.length > 0 && queryTokens.every(tok => combinedSearchBag.includes(tok));
      const exactSubstringMatch = combinedSearchBag.includes(cleanQuery);

      if (!allTokensMatch && !exactSubstringMatch && !isDirectBranch) {
        return;
      }

      let score = 0;

      if (normNit && cleanQuery === normNit) score += 10000;
      if (normPhone && cleanQuery === normPhone) score += 9000;
      if (normName === cleanQuery) score += 8000;
      if (normName.startsWith(cleanQuery)) score += 4000;
      if (isDirectBranch) score += 3000;

      const tokensInName = queryTokens.filter(t => normName.includes(t)).length;
      score += tokensInName * 500;

      if (exactSubstringMatch) score += 1000;
      if (allTokensMatch) score += 800;

      scoredResults.push({
        client: { ...c, isDirectSearchedBranch: isDirectBranch },
        score
      });
    });

    scoredResults.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return (a.client.company_name || '').localeCompare(b.client.company_name || '', 'es', { sensitivity: 'base' });
    });

    return scoredResults.map(r => r.client).slice(0, 25);
  }, [profiles, query, parentMatrixIds, matrixClientsMap]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (filteredClients.length === 0) {
      if (e.key === 'Escape') {
        onClose();
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setFocusedIndex(prev => {
        const next = Math.min(prev + 1, filteredClients.length - 1);
        document.getElementById(`client-search-item-${next}`)?.scrollIntoView({ block: 'nearest' });
        return next;
      });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setFocusedIndex(prev => {
        const next = Math.max(prev - 1, 0);
        document.getElementById(`client-search-item-${next}`)?.scrollIntoView({ block: 'nearest' });
        return next;
      });
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      const target = filteredClients[focusedIndex >= 0 ? focusedIndex : 0];
      if (target) {
        e.preventDefault();
        onSelectClient(target);
      }
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  return (
    <div 
      ref={containerRef}
      style={{
        position: 'absolute',
        top: '100%',
        left: 0,
        marginTop: '8px',
        width: '460px',
        maxHeight: '390px',
        backgroundColor: 'white',
        borderRadius: '14px',
        boxShadow: '0 20px 40px -8px rgba(0,0,0,0.25), 0 0 0 1px rgba(0,0,0,0.08)',
        border: '1px solid #CBD5E1',
        zIndex: 10000,
        padding: '10px',
        display: 'flex',
        flexDirection: 'column',
        gap: '8px'
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', padding: '8px 12px', backgroundColor: '#F8FAFC', borderRadius: '10px', border: '1.5px solid #3B82F6' }}>
        <Search size={16} color="#3B82F6" />
        <input
          ref={inputRef}
          type="text"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          placeholder="Buscar Empresa, Sucursal, NIT, Dirección..."
          value={query}
          onChange={e => {
            setQuery(e.target.value);
            setFocusedIndex(0);
          }}
          onKeyDown={handleKeyDown}
          style={{ width: '100%', border: 'none', background: 'transparent', outline: 'none', fontSize: '0.88rem', fontWeight: 600, color: '#0F172A' }}
        />
        {query && (
          <button 
            type="button" 
            onClick={() => {
              setQuery('');
              setFocusedIndex(0);
              inputRef.current?.focus();
            }} 
            style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#94A3B8', display: 'flex', alignItems: 'center', padding: '2px' }}
          >
            <X size={14} />
          </button>
        )}
      </div>

      <div style={{ overflowY: 'auto', maxHeight: '310px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
        {filteredClients.length === 0 ? (
          <div style={{ padding: '20px 16px', textAlign: 'center', color: '#94A3B8', fontSize: '0.84rem' }}>
            No se encontraron clientes para &quot;{query}&quot;
          </div>
        ) : (
          filteredClients.map((p: any, pIdx: number) => {
            const isFocused = pIdx === focusedIndex;
            const parentMatrix = p.parent_id ? matrixClientsMap.get(p.parent_id) : null;
            const isDirectBranch = Boolean(p.isDirectSearchedBranch && parentMatrix);

            return (
              <div
                key={p.id}
                id={`client-search-item-${pIdx}`}
                onClick={() => onSelectClient(p)}
                onMouseEnter={() => setFocusedIndex(pIdx)}
                style={{
                  padding: '10px 12px',
                  borderRadius: '8px',
                  cursor: 'pointer',
                  backgroundColor: isFocused ? '#DBEAFE' : (isDirectBranch ? '#F0FDF4' : 'transparent'),
                  borderLeft: isFocused ? '4px solid #2563EB' : '4px solid transparent',
                  borderBottom: '1px solid #F1F5F9',
                  transition: 'all 0.1s ease'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: '8px' }}>
                  <div style={{ fontWeight: isFocused ? 800 : 700, color: isFocused ? '#1E3A8A' : '#0F172A', fontSize: '0.86rem' }}>
                    {p.company_name || p.contact_name}
                  </div>
                  <div style={{ display: 'flex', gap: '4px', alignItems: 'center' }}>
                    {p.is_active === false && (
                      <span style={{ fontSize: '0.66rem', backgroundColor: '#FEF2F2', color: '#991B1B', border: '1px solid #FCA5A5', padding: '2px 6px', borderRadius: '4px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                        Inactiva
                      </span>
                    )}
                    {parentMatrix && (
                      <span style={{ fontSize: '0.66rem', backgroundColor: '#DCFCE7', color: '#15803D', padding: '2px 6px', borderRadius: '4px', fontWeight: 800, whiteSpace: 'nowrap' }}>
                        Sucursal
                      </span>
                    )}
                  </div>
                </div>

                {parentMatrix && (
                  <div style={{ fontSize: '0.72rem', color: '#059669', fontWeight: 600, marginTop: '2px' }}>
                    Matriz: {parentMatrix.company_name}
                  </div>
                )}

                <div style={{ fontSize: '0.74rem', color: isFocused ? '#1E40AF' : '#64748B', marginTop: '3px', display: 'flex', gap: '8px', flexWrap: 'wrap', alignItems: 'center' }}>
                  {p.nit && <span><strong>NIT:</strong> {p.nit}</span>}
                  {p.address && <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}><MapPin size={11} color="#64748B" /> {p.address} {p.city ? `(${p.city})` : ''}</span>}
                  {p.phone && <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px' }}><Phone size={11} color="#64748B" /> {p.phone}</span>}
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
});

interface EmailDraftsModuleProps {
  onDraftsChange?: (count: number) => void;
  topOffset?: number;
}

export default function EmailDraftsModule({ onDraftsChange, topOffset }: EmailDraftsModuleProps = {}) {
  const { user } = useAuth();
  const [drafts, setDrafts] = useState<any[]>([]);
  const [products, setProducts] = useState<any[]>([]);
  const productByIdMap = useMemo(() => {
    const map = new Map<string, any>();
    for (let i = 0; i < products.length; i++) {
      map.set(products[i].id, products[i]);
    }
    return map;
  }, [products]);
  const [conversions, setConversions] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedDraft, setSelectedDraft] = useState<any>(null);
  const selectedDraftRef = useRef<any>(null);
  useEffect(() => {
    selectedDraftRef.current = selectedDraft;
  }, [selectedDraft]);
  const [draftCoordinates, setDraftCoordinates] = useState<{lat: number, lng: number} | null>(null);
  const matchCacheRef = useRef<Record<string, any>>({});
  const searchQueryCacheRef = useRef<Map<string, any[]>>(new Map());

  const bannerRef = useRef<HTMLDivElement>(null);
  const [bannerHeight, setBannerHeight] = useState(85);

  useEffect(() => {
    if (!bannerRef.current) return;
    const updateH = () => {
      if (bannerRef.current) {
        setBannerHeight(bannerRef.current.offsetHeight);
      }
    };
    updateH();
    const ro = new ResizeObserver(updateH);
    ro.observe(bannerRef.current);
    return () => ro.disconnect();
  }, []);

  const [showMapModal, setShowMapModal] = useState(false);
  const [geocoding, setGeocoding] = useState(false);
  const [aliases, setAliases] = useState<Record<string, string>>({});
  const [editableItems, setEditableItems] = useState<any[]>([]);
  const [recentlyDeletedItems, setRecentlyDeletedItems] = useState<string[]>([]);
  const [duplicateMatchConfirm, setDuplicateMatchConfirm] = useState<{
    isOpen: boolean;
    product: any;
    rowIndex: number;
    duplicateIndex: number;
    rowId?: string;
    duplicateId?: string;
  } | null>(null);
  const [showFloatingEmail, setShowFloatingEmail] = useState(true);
  const [activeTab, setActiveTab] = useState<'email' | 'attachment'>('email');
  const [attachmentViewMode, setAttachmentViewMode] = useState<'stacked' | 'zoom'>('stacked');
  const [attachmentHtml, setAttachmentHtml] = useState<string | null>(null);
  const [excelSheetsData, setExcelSheetsData] = useState<any[]>([]);
  const [selectedExcelSheetIndex, setSelectedExcelSheetIndex] = useState<number>(0);
  const [excelFilterOnlyWithQty, setExcelFilterOnlyWithQty] = useState<boolean>(true);
  const [excelSearchTerm, setExcelSearchTerm] = useState<string>('');
  const [excelZoomLevel, setExcelZoomLevel] = useState<number>(100);
  const [loadingAttachment, setLoadingAttachment] = useState(false);
  const [isReparsingDraft, setIsReparsingDraft] = useState(false);

  // Escenario 494: Sincronización Visual de Auditoría Lado a Lado (Fondo + Borde + Rastro de Revisadas)
  const [activeDraftAuditKey, setActiveDraftAuditKey] = useState<string | null>(null);
  const [reviewedDraftAuditKeys, setReviewedDraftAuditKeys] = useState<Set<string>>(new Set());
  const draftExcelScrollRef = useRef<HTMLDivElement>(null);

  const markDraftAuditReviewed = (key: string) => {
    if (!key) return;
    setReviewedDraftAuditKeys(prev => {
      if (prev.has(key)) return prev;
      const next = new Set(prev);
      next.add(key);
      return next;
    });
  };

  const focusDraftRowByAuditKey = (key: string) => {
    setActiveDraftAuditKey(key);
    const targetRow = document.querySelector(`[data-draft-audit-key="${key}"]`) as HTMLElement | null;
    const container = targetRow?.closest('.premium-scrollbar') as HTMLElement | null;
    scrollChildIntoContainer(container, targetRow);
  };

  const draftAuditItems = useMemo<StagingAuditItemLike[]>(() => {
    return editableItems
      .map((item: any, origIdx: number) => ({ item, origIdx }))
      .filter(({ item }) => item && !item.isDeleted && !item.isMetadata)
      .map(({ item, origIdx }) => {
        const matchedProd = item.matched_product_id ? productByIdMap.get(item.matched_product_id) : undefined;
        return {
          key: item.id || String(origIdx),
          label: item.originalName || item.name || item.producto || item.item || '',
          quantity: item.originalQuantity !== undefined && item.originalQuantity !== null ? item.originalQuantity : item.quantity,
          accountingId: matchedProd?.accounting_id || null,
          productName: matchedProd?.name || null
        };
      });
  }, [editableItems, productByIdMap]);

  const activeDraftSheetForMatch = excelSheetsData[selectedExcelSheetIndex] || excelSheetsData[0];
  const draftExcelMatch = useMemo(
    () => matchItemsToExcelRows(draftAuditItems, activeDraftSheetForMatch?.rows || []),
    [draftAuditItems, activeDraftSheetForMatch]
  );
  const activeDraftExcelRowIndex = activeDraftAuditKey
    ? (draftExcelMatch.itemKeyToRowIndex.get(activeDraftAuditKey) ?? null)
    : null;

  useEffect(() => {
    if (activeDraftExcelRowIndex === null || !draftExcelScrollRef.current) return;
    const targetEl = draftExcelScrollRef.current.querySelector(`[data-draft-excel-row="${activeDraftExcelRowIndex}"]`) as HTMLElement | null;
    scrollChildIntoContainer(draftExcelScrollRef.current, targetEl);
  }, [activeDraftExcelRowIndex, activeTab]);

  const [aiHealth, setAiHealth] = useState<{ ok: boolean; status: string; message?: string; code?: string } | null>(null);
  const [aiBannerDismissed, setAiBannerDismissed] = useState(false);

  const checkAiHealth = async () => {
    try {
      const res = await fetch('/api/ai/health');
      const data = await res.json();
      if (!data.ok) {
        setAiHealth(data);
      } else {
        setAiHealth(null);
      }
    } catch (e) {
      // Non-blocking
    }
  };

  useEffect(() => {
    checkAiHealth();
    const interval = setInterval(checkAiHealth, 5 * 60 * 1000);
    return () => clearInterval(interval);
  }, []);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const [isAttachmentZoomed, setIsAttachmentZoomed] = useState(false);
  const [pdfBlobUrl, setPdfBlobUrl] = useState<string | null>(null);

  const [selectedAttachmentIndex, setSelectedAttachmentIndex] = useState<number>(0);

  useEffect(() => {
    setActiveDraftAuditKey(null);
    setReviewedDraftAuditKeys(new Set());
  }, [selectedDraft?.id, selectedAttachmentIndex]);
  const [variantConfigProduct, setVariantConfigProduct] = useState<any | null>(null);
  const [manageConversionsProduct, setManageConversionsProduct] = useState<any | null>(null);

  // Inactive Client Gating & Unlock States
  const [unlockedInactiveDraftIds, setUnlockedInactiveDraftIds] = useState<Set<string>>(new Set());
  const [showInactiveUnlockModal, setShowInactiveUnlockModal] = useState<boolean>(false);
  const [isReactivatingProfile, setIsReactivatingProfile] = useState<boolean>(false);

  // Client Pareto & Selection States
  const [clientExceptions, setClientExceptions] = useState<any[]>([]);
  const clientExceptionsReqIdRef = useRef<number>(0);
  const lastExceptionsProfileIdRef = useRef<string | null>(null);
  const [clientFrequentProductMap, setClientFrequentProductMap] = useState<Record<string, { count: number; totalQty: number; nickname?: string }>>({});
  const [clientFrequentProductIds, setClientFrequentProductIds] = useState<string[]>([]);
  const [allowOffAgreementPurchases, setAllowOffAgreementPurchases] = useState<boolean>(true);
  const [agreementProductIds, setAgreementProductIds] = useState<Set<string>>(new Set());
  const [isClientSearchOpen, setIsClientSearchOpen] = useState(false);
  const [isClientDetailsExpanded, setIsClientDetailsExpanded] = useState(false);
  const [attachmentFilterIndex, setAttachmentFilterIndex] = useState<number | 'all'>('all');

  useEffect(() => {
    matchCacheRef.current = {};
    searchQueryCacheRef.current.clear();
  }, [products, aliases, clientExceptions]);

  // Custom Floating SKU Dropdown States
  const [activeDropdownRowIndex, setActiveDropdownRowIndex] = useState<number | null>(null);
  const [focusedDropdownItemIndex, setFocusedDropdownItemIndex] = useState<number>(0);
  const [activeRowSearchQuery, setActiveRowSearchQuery] = useState<string | null>(null);
  const [scarcityLockedMap, setScarcityLockedMap] = useState<Record<string, any>>({});
  const [savingPreference, setSavingPreference] = useState(false);

  useEffect(() => {
    const fetchScarcityMap = async () => {
      try {
        const { data } = await supabase
          .from('app_settings')
          .select('value')
          .eq('key', 'scarcity_locked_skus')
          .single();
        if (data?.value) {
          const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
          setScarcityLockedMap(parsed || {});
        }
      } catch (err) {
        console.error('Error fetching scarcity map in EmailDraftsModule:', err);
      }
    };
    fetchScarcityMap();
  }, []);

  // Product Customization Modal State (Image 1 replica)
  const [customizingModalItem, setCustomizingModalItem] = useState<{
    rowIndex: number;
    rowId?: string;
    product: any;
    originalText: string;
    originalQuantity: number;
    originalUnit: string;
    options: Record<string, string>;
    quantity: string;
    unit: string;
    factor: number;
  } | null>(null);

  const [isFloatingExpanded, setIsFloatingExpanded] = useState(false);

  useEffect(() => {
    setAttachmentHtml(null);
    setExcelSheetsData([]);
    setSelectedExcelSheetIndex(0);
    setExcelFilterOnlyWithQty(true);
    setExcelSearchTerm('');
    setExcelZoomLevel(100);
    setAttachmentError(null);
    setPdfBlobUrl(null);
    setIsFloatingExpanded(false);
    
    let defaultIndex = 0;
    let shouldDefaultToAttachment = false;

    if (selectedDraft) {
      const metadata = getDraftMetadata(selectedDraft);
      const attachments = (metadata.attachments && Array.isArray(metadata.attachments)) 
        ? metadata.attachments 
        : (metadata.attachmentUrl ? [{ name: metadata.attachmentName || 'documento.xlsx', url: metadata.attachmentUrl }] : []);

      if (attachments.length > 0) {
        const firstWithItems = attachments.findIndex((att: any) => att.items && Array.isArray(att.items) && att.items.length > 0 && att.processed !== true);
        if (firstWithItems !== -1) {
          defaultIndex = firstWithItems;
        } else {
          const firstSpreadsheet = attachments.findIndex((att: any) => isSpreadsheetFile(att.name, att.content_type));
          if (firstSpreadsheet !== -1) {
            defaultIndex = firstSpreadsheet;
          } else {
            const firstUnprocessed = attachments.findIndex((att: any) => att.processed !== true);
            if (firstUnprocessed !== -1) {
              defaultIndex = firstUnprocessed;
            }
          }
        }

        const selectedAtt = attachments[defaultIndex];
        const selectedAttName = selectedAtt?.name || metadata.attachmentName || '';
        const isSpreadsheet = isSpreadsheetFile(selectedAttName, selectedAtt?.content_type);
        const isPdf = isPdfAttachment(selectedAtt, selectedAttName);
        const emailBody = (selectedDraft.email_body || (metadata as any).rawText || '').trim();
        const isForwardOrBrief = emailBody.length < 80 || emailBody.includes('Gráfico / Firma inline no disponible') || emailBody.includes('Consulta la pestaña Adjunto');

        if (isSpreadsheet || isPdf || isForwardOrBrief) {
          shouldDefaultToAttachment = true;
        }
      }
    }
    
    setActiveTab(shouldDefaultToAttachment ? 'attachment' : 'email');
    setSelectedAttachmentIndex(defaultIndex);
    setAttachmentFilterIndex('all');
    setIsAttachmentZoomed(false);
  }, [selectedDraft?.id]);

  useEffect(() => {
    setIsAttachmentZoomed(false);
    if (activeTab === 'attachment' && selectedDraft) {
      const metadata = getDraftMetadata(selectedDraft);
      const currentAtt = metadata.attachments?.[selectedAttachmentIndex];
      if (currentAtt) {
        const itemIdx = editableItems.findIndex(i => !i.isDeleted && !i.isMetadata && (
          i.attachment_index === selectedAttachmentIndex ||
          (i.source_attachment_name && currentAtt.name && i.source_attachment_name.toLowerCase().includes(currentAtt.name.toLowerCase()))
        ));
        if (itemIdx >= 0) {
          scrollToDraftRow(itemIdx);
        }
      }
    }
  }, [selectedAttachmentIndex]);

  useEffect(() => {
    if (!selectedDraft) return;
    const metadata = getDraftMetadata(selectedDraft);
    
    // Choose correct attachment URL and Name based on selectedAttachmentIndex
    let currentUrl = metadata.attachmentUrl;
    let currentName = metadata.attachmentName;
    let currentAtt: any = null;
    if (metadata.attachments && Array.isArray(metadata.attachments) && metadata.attachments.length > 0) {
      const selectedAtt = metadata.attachments[selectedAttachmentIndex];
      if (selectedAtt) {
        currentAtt = selectedAtt;
        currentUrl = selectedAtt.url;
        currentName = selectedAtt.name;
      }
    }
    
    if (!currentUrl) return;
    
    const attachmentName = currentName || '';
    const ext = attachmentName.split('.').pop()?.toLowerCase() || '';
    
    let activeBlobUrl: string | null = null;

    if (isSpreadsheetFile(attachmentName, currentAtt?.content_type)) {
      setLoadingAttachment(true);
      setAttachmentError(null);
      setAttachmentHtml(null);
      setExcelSheetsData([]);
      
      fetch(currentUrl)
        .then(res => {
          if (!res.ok) throw new Error("No se pudo descargar el archivo Excel.");
          return res.arrayBuffer();
        })
        .then(async buffer => {
          const XLSX = await import('xlsx');
          const workbook = XLSX.read(buffer, { type: 'array' });
          const { parsedSheets } = parseSpreadsheetWorkbook(workbook, XLSX);
          setExcelSheetsData(parsedSheets);
          setAttachmentHtml(parsedSheets.length > 0 ? 'parsed' : null);
        })
        .catch(err => {
          console.error("Error loading attachment:", err);
          setAttachmentError(err.message || "Error al procesar el archivo Excel.");
        })
        .finally(() => {
          setLoadingAttachment(false);
        });
    } else if (isPdfAttachment(currentAtt, attachmentName)) {
      setLoadingAttachment(true);
      setAttachmentError(null);
      setPdfBlobUrl(null);
      
      fetch(currentUrl)
        .then(res => {
          if (!res.ok) throw new Error("No se pudo descargar el archivo PDF.");
          return res.arrayBuffer();
        })
        .then(buffer => {
          const uint8 = new Uint8Array(buffer);
          let binary = "";
          const len = uint8.length;
          for (let i = 0; i < len; i++) {
            binary += String.fromCharCode(uint8[i]);
          }
          
          // Replace auto-print actions 1-to-1 to keep PDF offsets intact
          binary = binary.replace(/\/S\s*\/Named\s*\/N\s*\/Print/g, '/S /Named /N /P_int');
          binary = binary.replace(/\/S\s*\/JavaScript\s*\/JS\s*\(([^)]*this\.print[^)]*)\)/gi, (match) => {
            return match.replace(/this\.print/g, 'this.p_int');
          });
          binary = binary.replace(/this\.print\s*\(/g, 'this.p_int(');
          binary = binary.replace(/\/Print\b/g, '/P_int');
          
          const newUint8 = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i++) {
            newUint8[i] = binary.charCodeAt(i);
          }
          
          const blob = new Blob([newUint8], { type: 'application/pdf' });
          const blobUrl = URL.createObjectURL(blob);
          activeBlobUrl = blobUrl;
          setPdfBlobUrl(blobUrl);
          setLoadingAttachment(false);
        })
        .catch(err => {
          console.error("Error loading PDF:", err);
          // Fallback to direct URL (ensures PDF remains visible even if fetch fails due to CORS)
          setPdfBlobUrl(currentUrl);
          setLoadingAttachment(false);
        });
    }

    return () => {
      if (activeBlobUrl) {
        URL.revokeObjectURL(activeBlobUrl);
      }
    };
  }, [selectedDraft, activeTab, selectedAttachmentIndex]);

  const serializeDraftItemForStorage = (itm: any) => ({
    id: itm.id || undefined,
    name: itm.name || itm.originalName,
    originalName: itm.originalName,
    quantity: itm.quantity,
    originalQuantity: itm.originalQuantity !== undefined ? itm.originalQuantity : itm.quantity,
    unit: itm.unit,
    originalUnit: itm.originalUnit || itm.unit,
    rawDocumentUnit: itm.rawDocumentUnit !== undefined ? itm.rawDocumentUnit : null,
    conversion_factor: 1,
    _conversionApplied: true,
    isManuallyEditedQty: Boolean(itm.isManuallyEditedQty),
    needsUnitReview: Boolean(itm.needsUnitReview),
    unitReviewConfirmed: Boolean(itm.unitReviewConfirmed),
    unitReviewReason: itm.unitReviewReason || null,
    reviewPackWeightKg: itm.reviewPackWeightKg ?? null,
    matched_product_id: itm.matched_product_id,
    isManuallyMatched: Boolean(itm.isManuallyMatched),
    observations: itm.observations,
    selected_options: itm.selected_options,
    variant_label: itm.variant_label,
    isDeleted: itm.isDeleted,
    deliveryDate: itm.deliveryDate || null,
    source_attachment_name: itm.source_attachment_name,
    purchase_order: itm.purchase_order,
    attachment_index: itm.attachment_index
  });

  const handleSelectAttachment = (idx: number) => {
    if (!selectedDraft) return;
    
    // Save current changes to the previous index
    const metadata = getDraftMetadata(selectedDraft);
    if (metadata.attachments && Array.isArray(metadata.attachments)) {
      const updatedAttachments = [...metadata.attachments];
      if (updatedAttachments[selectedAttachmentIndex]) {
        updatedAttachments[selectedAttachmentIndex] = {
          ...updatedAttachments[selectedAttachmentIndex],
          deliveryDate: deliveryDate,
          deliverySlot: editableDeliverySlot,
          items: editableItems.map(serializeDraftItemForStorage)
        };
      }
      
      const updatedExtractedItems = selectedDraft.extracted_items.map((itm: any) => {
        if (itm.isMetadata) {
          return {
            ...itm,
            attachments: updatedAttachments
          };
        }
        return itm;
      });
      
      // Update local state without hitting DB yet (we will persist when they approve the order)
      setSelectedDraft((prev: any) => ({
        ...prev,
        extracted_items: updatedExtractedItems
      }));
      setDrafts(prev => prev.map(d => d.id === selectedDraft.id ? { ...d, extracted_items: updatedExtractedItems } : d));
    }
    
    // Switch to new attachment index
    setSelectedAttachmentIndex(idx);
  };

  const handleSplitAttachmentByDate = () => {
    if (!selectedDraft) return;
    const metadata = getDraftMetadata(selectedDraft);
    const meta = selectedDraft.extracted_items?.find((i: any) => i.isMetadata) || {};
    
    // Get currently loaded items in editableItems (which includes user edits)
    const activeItems = editableItems.filter(itm => !itm.isDeleted);
    
    // Group activeItems by item.deliveryDate (fall back to the global deliveryDate)
    const groups: Record<string, any[]> = {};
    for (const item of activeItems) {
      const validItemDate = (item.deliveryDate && /^\d{4}-\d{2}-\d{2}$/.test(item.deliveryDate) && item.deliveryDate >= minDeliveryDate)
        ? item.deliveryDate
        : null;
      const itemDate = validItemDate || deliveryDate;
      if (!groups[itemDate]) {
        groups[itemDate] = [];
      }
      groups[itemDate].push(item);
    }
    
    const uniqueDates = Object.keys(groups);
    if (uniqueDates.length <= 1) {
      showToast('No se encontraron múltiples fechas de entrega distintas entre los productos para dividir.', 'info');
      return;
    }
    
    // We will build a list of virtual attachments
    let currentUrl = metadata.attachmentUrl;
    let currentName = metadata.attachmentName || 'documento.pdf';
    if (metadata.attachments && Array.isArray(metadata.attachments) && metadata.attachments.length > 0) {
      const selectedAtt = metadata.attachments[selectedAttachmentIndex];
      if (selectedAtt) {
        currentUrl = selectedAtt.url;
        currentName = selectedAtt.name;
      }
    }
    
    const nameWithoutExt = currentName.replace(/\.[^/.]+$/, "");
    const ext = currentName.split('.').pop()?.toLowerCase() || 'pdf';
    
    const newVirtualAttachments = uniqueDates.map((groupDate) => {
      const groupItems = groups[groupDate];
      return {
        name: `${nameWithoutExt} [${groupDate}].${ext}`,
        url: currentUrl,
        processed: false,
        orderId: null,
        deliveryDate: groupDate,
        deliverySlot: editableDeliverySlot || metadata.deliverySlot || 'AM',
        clientInDocument: selectedDraft.client_detected_name || meta.clientInDocument || null,
        documentType: meta.documentType || 'PDF',
        address: editableAddress || metadata.address,
        phone: editableClientPhone || metadata.phone,
        nit: editableClientNit || metadata.nit,
        clientType: editableClientType || metadata.clientType,
        items: groupItems.map(itm => ({
          ...serializeDraftItemForStorage(itm),
          deliveryDate: groupDate
        }))
      };
    });
    
    // We will replace the attachments list in metadata with this new list of virtual attachments
    const updatedExtractedItems = selectedDraft.extracted_items.map((itm: any) => {
      if (itm.isMetadata) {
        return {
          ...itm,
          attachments: newVirtualAttachments
        };
      }
      return itm;
    });
    
    // Save to local state
    const localDraftUpdated = {
      ...selectedDraft,
      extracted_items: updatedExtractedItems
    };
    forceRehydrateRef.current = true;
    setSelectedDraft(localDraftUpdated);
    setDrafts(prev => prev.map(d => d.id === selectedDraft.id ? localDraftUpdated : d));
    
    // Reset selectedAttachmentIndex to the first new virtual attachment
    setSelectedAttachmentIndex(0);
    showToast(`¡Se dividió el documento en ${newVirtualAttachments.length} adjuntos virtuales según sus fechas de entrega!`, 'success');
  };

  // Carga dinámica de gobernanza de corte desde app_settings (SDD Escenario 122 / 291)
  const [cutoffSettings, setCutoffSettings] = useState<{
    enabled: boolean;
    cutoffHour: number;
    allowSundays: boolean;
    allowHolidays: boolean;
    vacationConfig: any;
  }>({
    enabled: true,
    cutoffHour: 20,
    allowSundays: false,
    allowHolidays: false,
    vacationConfig: null
  });

  useEffect(() => {
    async function loadCutoffSettings() {
      try {
        const { data } = await supabase
          .from('app_settings')
          .select('key, value')
          .in('key', ['enable_cutoff_rules', 'cutoff_hour_admin', 'allow_sunday_deliveries', 'allow_holiday_deliveries', 'store_vacation_config']);
        if (data && data.length > 0) {
          const enabled = data.find((s: any) => s.key === 'enable_cutoff_rules')?.value !== 'false';
          const hourVal = data.find((s: any) => s.key === 'cutoff_hour_admin')?.value;
          const cutoffHour = hourVal ? parseInt(hourVal, 10) : 20;
          const allowSundays = data.find((s: any) => s.key === 'allow_sunday_deliveries')?.value === 'true';
          const allowHolidays = data.find((s: any) => s.key === 'allow_holiday_deliveries')?.value === 'true';
          const vacVal = data.find((s: any) => s.key === 'store_vacation_config')?.value;
          setCutoffSettings({
            enabled,
            cutoffHour,
            allowSundays,
            allowHolidays,
            vacationConfig: vacVal ? parseStoreVacationConfig(vacVal) : null
          });
        }
      } catch (err) {
        console.error('Error fetching cutoff settings in EmailDraftsModule:', err);
      }
    }
    loadCutoffSettings();
  }, []);

  const minDeliveryDate = useMemo(() => {
    return calculateStandardMinDeliveryDate(
      cutoffSettings.enabled,
      cutoffSettings.cutoffHour,
      cutoffSettings.allowSundays,
      cutoffSettings.allowHolidays,
      cutoffSettings.vacationConfig
    );
  }, [cutoffSettings]);
  const getMinDeliveryDate = () => minDeliveryDate;
  const lastDraftIdRef = useRef<string | null>(null);
  const lastHydratedScopeKeyRef = useRef<string | null>(null);
  const lastHydratedHadProductsRef = useRef<boolean>(false);
  const forceRehydrateRef = useRef<boolean>(false);
  const skipNextSkuBlurRef = useRef<number | null>(null);
  const skipNextQtyBlurRef = useRef<string | number | null>(null);
  const [deliveryDate, setDeliveryDate] = useState<string>(minDeliveryDate);
  const [deliveryDateSource, setDeliveryDateSource] = useState<'email' | 'frequency_suggested' | 'manual' | 'default'>('default');
  const [deliveryDateSourcePhrase, setDeliveryDateSourcePhrase] = useState<string | null>(null);
  const [dateConflictModal, setDateConflictModal] = useState<{
    isOpen: boolean;
    message: string;
    currentDate: string;
    suggestedNextDate: string;
    onChoose: (chosenDate: string, mode: 'exceptional' | 'rescheduled') => void;
  } | null>(null);
  const dateDecisionTraceRef = useRef<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [b2cPolygon, setB2cPolygon] = useState<any[]>([]);
  const [editableAddress, setEditableAddress] = useState<string>('');
  const [editableClientName, setEditableClientName] = useState<string>('');
  const [editableClientPhone, setEditableClientPhone] = useState<string>('');
  const [editableClientNit, setEditableClientNit] = useState<string>('');
  const [editableClientEmail, setEditableClientEmail] = useState<string>('');
  const [editableClientType, setEditableClientType] = useState<'b2b_client' | 'b2c_client'>('b2c_client');
  const [editableDeliverySlot, setEditableDeliverySlot] = useState<string>('');
  const [priceList, setPriceList] = useState<string>('');
  const [orderDocument, setOrderDocument] = useState<string>('Remisión');
  const [purchaseOrder, setPurchaseOrder] = useState<string>('');
  const [selectedStatus, setSelectedStatus] = useState<string>('pending');
  const selectedStatusRef = useRef<string>('pending');
  selectedStatusRef.current = selectedStatus;
  const [searchQuery, setSearchQuery] = useState('');
  const [dbTabCounts, setDbTabCounts] = useState<DraftTabCounts | null>(null);
  const [serverSearchResults, setServerSearchResults] = useState<any[] | null>(null);
  const [isServerSearching, setIsServerSearching] = useState(false);
  const [hasMoreTabRows, setHasMoreTabRows] = useState(false);
  const [loadingMoreTabRows, setLoadingMoreTabRows] = useState(false);
  const [approvedOffset, setApprovedOffset] = useState(0);
  const [rejectedOffset, setRejectedOffset] = useState(0);
  const fetchDraftsInFlightRef = useRef(false);
  const realtimeDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const drainTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [watchdogStatus, setWatchdogStatus] = useState<any | null>(null);
  const [runningWatchdog, setRunningWatchdog] = useState(false);

  const runImapWatchdog = async (force = false) => {
    if (runningWatchdog) return;
    setRunningWatchdog(true);
    try {
      const res = await fetch(`/api/orders/imap-watchdog${force ? '?force=true' : ''}`, { method: 'POST' });
      const data = await res.json();
      setWatchdogStatus(data);
      if (data?.recoveredCount > 0) {
        showToast(`Watchdog recuperó ${data.recoveredCount} correo(s) faltante(s) desde Hostinger.`, 'success');
        fetchDrafts(true);
      } else if (force && !data?.error && data?.missingCount === 0) {
        showToast(`Buzón auditado (${data.mailboxCount7d || 0} correos últimos 7d): 0 faltantes.`, 'success');
      }
    } catch (err: any) {
      if (force) showToast('Error al auditar buzón Hostinger.', 'error');
    } finally {
      setRunningWatchdog(false);
    }
  };
  const [selectedDate, setSelectedDate] = useState('');
  const todayBogotaStr = useMemo(() => getBogotaTodayStr(), []);
  const todayDraftsCount = useMemo(() => {
    return drafts.filter(d => {
      if (!d.created_at) return false;
      const dDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(d.created_at));
      return dDate === todayBogotaStr;
    }).length;
  }, [drafts, todayBogotaStr]);
  const [selectedChannel, setSelectedChannel] = useState('all');
  const [isChannelDropdownOpen, setIsChannelDropdownOpen] = useState(false);
  const [isStatusDropdownOpen, setIsStatusDropdownOpen] = useState(false);
  const [viewMode, setViewMode] = useState<'list' | 'grid'>('list');

  // Estados para organizadores de ordenamiento en la tabla de bandeja (Protocolo Oficial de Galerías FruFresco)
  const [sortField, setSortField] = useState<'date' | 'subject' | 'customer' | 'address' | 'items' | 'total' | 'status' | null>(null);
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const handleSort = (field: 'date' | 'subject' | 'customer' | 'address' | 'items' | 'total' | 'status') => {
    if (sortField === field) {
      const defaultOrder = (field === 'customer' || field === 'address' || field === 'subject') ? 'asc' : 'desc';
      if (sortOrder === defaultOrder) {
        setSortOrder(defaultOrder === 'asc' ? 'desc' : 'asc');
      } else {
        setSortField(null);
        setSortOrder('asc');
      }
    } else {
      setSortField(field);
      setSortOrder((field === 'customer' || field === 'address' || field === 'subject') ? 'asc' : 'desc');
    }
  };
  const [profiles, setProfiles] = useState<any[]>([]);
  const mainDateInputRef = useRef<HTMLInputElement>(null);
  const deliveryDateInputRef = useRef<HTMLInputElement>(null);

  // Estados para notificación sonora al recibir nuevos pedidos
  const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const stored = localStorage.getItem('email_drafts_sound_enabled');
    return stored !== null ? stored === 'true' : true;
  });
  const knownDraftIdsRef = useRef<Set<string>>(new Set());

  // Estados para Modal Liviano de Reasignación de Fecha
  const [reassignModalDraft, setReassignModalDraft] = useState<any | null>(null);
  const [reassignTargetDeliveryDate, setReassignTargetDeliveryDate] = useState<string>('');
  const [isSavingReassignDate, setIsSavingReassignDate] = useState<boolean>(false);

  const matchedProfile = selectedDraft ? profiles.find(p => p.id === selectedDraft.profile_id) : null;

  const parentMatrixIds = useMemo(() => {
    const set = new Set<string>();
    profiles.forEach(c => {
      if (c.parent_id) set.add(c.parent_id);
    });
    return set;
  }, [profiles]);

  const matrixClientsMap = useMemo(() => {
    const map = new Map<string, any>();
    profiles.forEach(c => {
      map.set(c.id, c);
    });
    return map;
  }, [profiles]);

  const evaluateDeliveryRestriction = (client: any, deliveryDateStr: string) => {
    if (!client || !deliveryDateStr) return { isValid: true, message: null, allowedDaysNames: '', isDayViolation: false, targetDayName: '' };

    const dateOnly = deliveryDateStr.split('T')[0];
    const parts = dateOnly.split('-');
    if (parts.length !== 3) return { isValid: true, message: null, allowedDaysNames: '', isDayViolation: false, targetDayName: '' };

    const year = parseInt(parts[0], 10);
    const month = parseInt(parts[1], 10) - 1;
    const day = parseInt(parts[2], 10);
    const targetDate = new Date(year, month, day);

    const jsDay = targetDate.getDay();
    const isoDay = jsDay === 0 ? 7 : jsDay;

    const DAY_NAMES: Record<number, string> = {
      1: 'Lunes',
      2: 'Martes',
      3: 'Miércoles',
      4: 'Jueves',
      5: 'Viernes',
      6: 'Sábado',
      7: 'Domingo'
    };

    const targetDayName = DAY_NAMES[isoDay] || 'Día';
    const logisticsData = client.logistics_data;
    if (!logisticsData) return { isValid: true, message: null, allowedDaysNames: '', isDayViolation: false, targetDayName };

    let allowedIsoDays: number[] = [];
    if (Array.isArray(logisticsData.allowed_days) && logisticsData.allowed_days.length > 0) {
      allowedIsoDays = logisticsData.allowed_days;
    } else if (Array.isArray(logisticsData.days) && logisticsData.days.length > 0) {
      allowedIsoDays = logisticsData.days.map((d: number) => d === 0 ? 7 : d);
    }

    if (allowedIsoDays.length > 0 && !allowedIsoDays.includes(isoDay)) {
      const allowedDaysNames = allowedIsoDays.sort().map(d => DAY_NAMES[d] || `Día ${d}`).join(', ');
      const timeWindow = (logisticsData.start_time && logisticsData.end_time) ? ` (${logisticsData.start_time} - ${logisticsData.end_time})` : '';
      return {
        isValid: false,
        isDayViolation: true,
        targetDayName,
        allowedDaysNames,
        timeWindow,
        message: `Esta sede solo recibe entregas los ${allowedDaysNames}${timeWindow}. La fecha seleccionada corresponde a un ${targetDayName}.`
      };
    }

    return { isValid: true, message: null, allowedDaysNames: '', isDayViolation: false, targetDayName };
  };

  const deliveryRestrictionStatus = useMemo(() => {
    return evaluateDeliveryRestriction(matchedProfile, deliveryDate);
  }, [matchedProfile, deliveryDate]);
  const productInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const quantityInputRefs = useRef<(HTMLInputElement | null)[]>([]);
  const firstModalSelectRef = useRef<HTMLSelectElement | null>(null);
  const [selectedDraftIds, setSelectedDraftIds] = useState<string[]>([]);
  const [obsModal, setObsModal] = useState<{
    isOpen: boolean;
    rowIndex: number;
    text: string;
  } | null>(null);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [sendingReceipt, setSendingReceipt] = useState(false);
  const [receiptSent, setReceiptSent] = useState(false);
  const [isManualDelivery, setIsManualDelivery] = useState(false);
  const [manualDeliveryTime, setManualDeliveryTime] = useState('');
  const [manualDeliveryMargin, setManualDeliveryMargin] = useState(30);
  const [showDeliveryTimeModal, setShowDeliveryTimeModal] = useState(false);
  const [tempDeliveryTime, setTempDeliveryTime] = useState('07:30');
  const [tempDeliveryMargin, setTempDeliveryMargin] = useState(30);
  const [showFormulaTooltip, setShowFormulaTooltip] = useState(false);
  const [sortDraftAlpha, setSortDraftAlpha] = useState(false);

  // Auto-scroll anclado: Fija siempre el SKU activo en el Renglón 2 (dejando 1 fila de contexto arriba)
  const scrollToDraftRow = (targetIdx: number) => {
    setTimeout(() => {
      const container = document.getElementById('email-draft-scroll-container');
      const row = document.getElementById(`draft-row-${targetIdx}`);
      if (!container || !row) return;

      if (targetIdx === 0) {
        container.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }

      // Anclaje al Renglón 2 (dejando 1 fila de contexto arriba para ergonomía operativa)
      const thead = container.querySelector('thead');
      const theadHeight = thead ? thead.clientHeight : 35;
      const prevRow = document.getElementById(`draft-row-${targetIdx - 1}`);
      const slotOffset = prevRow ? prevRow.offsetHeight : 68;
      const targetScroll = Math.max(0, row.offsetTop - theadHeight - slotOffset);

      container.scrollTo({
        top: targetScroll,
        behavior: 'smooth'
      });
    }, 15);
  };

  // Auto-scroll dropdown items when navigating with Arrow Up / Down keys
  useEffect(() => {
    if (activeDropdownRowIndex !== null && focusedDropdownItemIndex >= 0) {
      const itemEl = document.getElementById(`dropdown-item-${activeDropdownRowIndex}-${focusedDropdownItemIndex}`);
      const dropdownContainer = document.getElementById(`dropdown-container-${activeDropdownRowIndex}`);
      if (itemEl && dropdownContainer) {
        const itemTop = itemEl.offsetTop;
        const itemBottom = itemTop + itemEl.offsetHeight;
        const containerScrollTop = dropdownContainer.scrollTop;
        const containerHeight = dropdownContainer.clientHeight;

        if (itemTop < containerScrollTop) {
          dropdownContainer.scrollTop = itemTop;
        } else if (itemBottom > containerScrollTop + containerHeight) {
          dropdownContainer.scrollTop = itemBottom - containerHeight;
        }
      }
    }
  }, [activeDropdownRowIndex, focusedDropdownItemIndex]);


  useEffect(() => {
    if (selectedDraft) {
      const metadata = getDraftMetadata(selectedDraft);
      setReceiptSent(metadata?.receiptEmailSent || false);
    }
  }, [selectedDraft]);

  useEffect(() => {
    setRecentlyDeletedItems([]);
    setScrollPercent(0);
    setIsScrolled(false);
    setActiveVariantRow(null);
    setActiveEquivalenceRow(null);
  }, [selectedDraft?.id]);

  const [deleteConfirm, setDeleteConfirm] = useState<{
    isOpen: boolean;
    step: 1 | 2;
    productName: string;
    onConfirmNotify: () => Promise<void>;
    onConfirmOnlyDelete: () => Promise<void>;
  } | null>(null);
  const [actionConfirm, setActionConfirm] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    isDanger?: boolean;
    onConfirm: () => void;
  } | null>(null);

  const [isEditing, setIsEditing] = useState(false);
  const [selectedRowIndices, setSelectedRowIndices] = useState<number[]>([]);
  const [scrollPercent, setScrollPercent] = useState(0);
  const [isScrolled, setIsScrolled] = useState(false);
  const [activeVariantRow, setActiveVariantRow] = useState<number | null>(null);
  const [activeEquivalenceRow, setActiveEquivalenceRow] = useState<number | null>(null);

  const [activeSearchRowIndex, setActiveSearchRowIndex] = useState<number | null>(null);
  const [focusedProductIndex, setFocusedProductIndex] = useState<number>(-1);
  const [selectedProductForVariant, setSelectedProductForVariant] = useState<any | null>(null);
  const [selectedRowForVariant, setSelectedRowForVariant] = useState<number | null>(null);
  const [selectedRowIdForVariant, setSelectedRowIdForVariant] = useState<string | null>(null);
  const [selectedOptions, setSelectedOptions] = useState<Record<string, string>>({});
  const [variantQuantity, setVariantQuantity] = useState<string>('1');
  const [selectedUnit, setSelectedUnit] = useState<string>('Kg');
  const [selectedConversionFactor, setSelectedConversionFactor] = useState<number>(1);

  useEffect(() => {
    if (selectedProductForVariant) {
      const timer = setTimeout(() => {
        if (selectedProductForVariant.options_config && selectedProductForVariant.options_config.length > 0) {
          const firstSelect = document.getElementById('modal-select-0');
          if (firstSelect) firstSelect.focus();
        } else {
          const qtyInput = document.getElementById('modal-qty-input');
          if (qtyInput) {
            qtyInput.focus();
            (qtyInput as HTMLInputElement).select();
          }
        }
      }, 80);
      return () => clearTimeout(timer);
    }
  }, [selectedProductForVariant]);

  const normalizeUnitName = (u: string): string => {
    const normalized = (u || '').toLowerCase().trim();
    if (['libra', 'libras', 'lb', 'lbs', 'libra.', 'libras.'].includes(normalized)) return 'libra';
    if (['kg', 'kilo', 'kilos', 'kilogramo', 'kilogramos'].includes(normalized)) return 'kg';
    if (['unidad', 'unidades', 'und', 'unds', 'ud', 'uds'].includes(normalized)) return 'unidad';
    if (['litro', 'litros', 'lt', 'lts', 'l'].includes(normalized)) return 'litro';
    return normalized;
  };

  const formatQuantity = (val: number | string | null | undefined): string => {
    if (val === undefined || val === null || val === '') return '';
    const num = typeof val === 'string' ? parseFloat(val.replace(',', '.')) : val;
    if (isNaN(num)) return '';
    const rounded = Math.round(num * 1000) / 1000;
    return rounded.toLocaleString('es-CO', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 3
    });
  };

  const parseQuantity = (val: string | number | null | undefined): number => {
    if (val === undefined || val === null || val === '') return 0;
    if (typeof val === 'number') return isNaN(val) ? 0 : val;
    
    let str = String(val).trim();
    if (!str) return 0;

    // Remove leading Excel formula markers like '=' or '+'
    if (str.startsWith('=') || str.startsWith('+')) {
      str = str.substring(1).trim();
    }

    // Replace comma with dot for decimals, and 'x' / 'X' with '*'
    str = str.replace(/,/g, '.').replace(/x/gi, '*');

    // Validate allowed characters: numbers, whitespace, and operators +, -, *, /, (, )
    if (!/^[\d\s.+\-*/()]+$/.test(str)) {
      const fallback = parseFloat(str.replace(/[^0-9.]/g, ''));
      return isNaN(fallback) ? 0 : fallback;
    }

    try {
      const result = new Function(`'use strict'; return (${str});`)();
      if (typeof result === 'number' && !isNaN(result) && isFinite(result)) {
        return parseFloat(result.toFixed(4));
      }
    } catch {
      const sanitized = str.replace(/[+\-*/]+$/, '');
      try {
        const result = new Function(`'use strict'; return (${sanitized});`)();
        if (typeof result === 'number' && !isNaN(result) && isFinite(result)) {
          return parseFloat(result.toFixed(4));
        }
      } catch {
        const fallback = parseFloat(str);
        return isNaN(fallback) ? 0 : fallback;
      }
    }

    const fallback = parseFloat(str);
    return isNaN(fallback) ? 0 : fallback;
  };

  const safeFetchJson = async (res: Response) => {
    const text = await res.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch (e) {
      if (!res.ok) {
        throw new Error(text || `Error de servidor (${res.status})`);
      }
      throw new Error(`Respuesta no válida del servidor: ${text.slice(0, 100)}`);
    }
    
    if (!res.ok) {
      throw new Error(json.error || `Error del servidor (${res.status})`);
    }
    
    return json;
  };

  const handleSaveVariantsFromEmail = async (productId: string, optionsConfig: any[] | null, variants: any[] | null): Promise<boolean> => {
    try {
      const { error: prodError } = await supabase
        .from('products')
        .update({
          options_config: optionsConfig,
          variants: variants
        })
        .eq('id', productId);
      
      if (prodError) throw prodError;
      return true;
    } catch (e: any) {
      console.error('Error saving variants:', e);
      return false;
    }
  };

  const handleVariantImageUploadFromEmail = async (file: File): Promise<string | null> => {
    try {
      const fileExt = file.name.split('.').pop();
      const fileName = `${Math.random()}.${fileExt}`;
      const filePath = `${fileName}`;

      const { error: uploadError } = await supabase.storage
        .from('product-images')
        .upload(filePath, file);

      if (uploadError) throw uploadError;

      const { data } = supabase.storage
        .from('product-images')
        .getPublicUrl(filePath);

      return data.publicUrl;
    } catch (e: any) {
      console.error('Error uploading variant image:', e);
      return null;
    }
  };

  const openVariantModalForItem = (product: any, rowIndex: number) => {
    const freshProduct = products.find(p => p.id === product.id) || product;
    const item = editableItems[rowIndex] || {};
    setSelectedProductForVariant(freshProduct);
    setSelectedRowForVariant(rowIndex);
    setSelectedRowIdForVariant(item.id || null);
    
    const opts = { ...(item.selected_options || {}) };
    const validOptionNames = new Set((freshProduct.options_config || []).map((o: any) => o.name.toLowerCase()));
    
    const exc = clientExceptions.find(e => e.product_id === freshProduct.id);
    if (opts._preferred_applied !== true && exc?.preferred_options && typeof exc.preferred_options === 'object') {
      Object.entries(exc.preferred_options).forEach(([k, v]) => {
        if (v && validOptionNames.has(k.toLowerCase()) && opts[k] === undefined) opts[k] = String(v);
      });
    }
    if (opts.nota_alistamiento === undefined && exc?.picking_note && typeof exc.picking_note === 'string' && exc.picking_note.trim()) {
      opts.nota_alistamiento = exc.picking_note.trim();
    }

    const presOpt = (freshProduct.options_config || []).find((opt: any) =>
      opt.name && (opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad'))
    );
    if (presOpt) {
      const isKg = isKgUnitName(freshProduct.unit_of_measure || 'Kg');
      const kgVal = (presOpt.values || []).find((v: string) => {
        const clean = (v.includes('|') ? v.split('|')[0] : v).trim().toLowerCase();
        return isKgUnitName(clean);
      }) || (isKg ? 'Kg' : (presOpt.values?.[0] || ''));

      const hasClientPref = exc?.preferred_options && (
        exc.preferred_options[presOpt.name] || 
        exc.preferred_options['Presentación'] || 
        exc.preferred_options['Presentacion']
      );

      if (!opts[presOpt.name] || opts[presOpt.name] === '' || (!hasClientPref && !item.isConfirmed)) {
        opts[presOpt.name] = hasClientPref ? (exc.preferred_options[presOpt.name] || exc.preferred_options['Presentación'] || exc.preferred_options['Presentacion']) : kgVal;
      }
    }
    // SDD v1.9.177 / v1.9.305 (Escenario 324): 'Maduro'/'Madura' es la maduración implícita por defecto; nunca se preselecciona ni se persiste como variante
    Object.keys(opts).forEach(k => {
      const cleanK = (String(opts[k]).includes('|') ? String(opts[k]).split('|')[0] : String(opts[k])).toLowerCase().trim();
      if (k.toLowerCase().includes('madura') && (cleanK === 'maduro' || cleanK === 'madura')) {
        delete opts[k];
      }
    });

    setVariantQuantity(item.quantity ? Number(Number(item.quantity).toFixed(3)).toString().replace('.', ',') : '1');
    setSelectedUnit(item.unit || freshProduct.unit_of_measure || 'Kg');
    setSelectedConversionFactor(item.conversion_factor || 1);
    setSelectedOptions(opts);
  };

  const focusDraftSkuByOrigIdx = (origIdx: number, stepOffset: 0 | 1 = 0) => {
    const inputs = Array.from(document.querySelectorAll<HTMLInputElement>('.sku-search-input'));
    const pos = inputs.findIndex(el => Number(el.dataset.origIdx) === origIdx);
    const target = pos >= 0 ? inputs[pos + stepOffset] : null;
    if (target) {
      target.focus();
      target.select();
      const targetOrig = Number(target.dataset.origIdx);
      if (!isNaN(targetOrig)) scrollToDraftRow(targetOrig);
    } else if (stepOffset === 1) {
      const approveBtn = document.getElementById('btn-approve-draft');
      if (approveBtn) approveBtn.focus();
    }
  };

  const closeVariantModal = () => {
    const idx = selectedRowForVariant;
    setSelectedProductForVariant(null);
    setSelectedRowForVariant(null);
    setSelectedRowIdForVariant(null);
    if (idx !== null) {
      setTimeout(() => {
        focusDraftSkuByOrigIdx(idx, 0);
      }, 80);
    }
  };

  const confirmVariantAdd = () => {
    if (selectedRowForVariant === null || !selectedProductForVariant) return;
    
    const idx = selectedRowForVariant;
    const rowId = selectedRowIdForVariant;
    const targetProduct = selectedProductForVariant;
    const qty = parseQuantity(variantQuantity) || 0;
    
    const dual = buildDualUnitMetadata({
      quantity: qty,
      unit: selectedUnit,
      selectedOptions,
      product: targetProduct
    });

    setEditableItems(prev => prev.map((it, i) => {
      const isTarget = rowId ? it.id === rowId : i === idx;
      if (!isTarget) return it;
      if (dual) {
        return {
          ...it,
          quantity: dual.billingQuantity,
          quantity_text: undefined,
          originalQuantity: dual.originalQty,
          originalUnit: dual.originalUnit,
          unit: dual.billingUnit,
          conversion_factor: 1,
          _conversionApplied: true,
          isManuallyEditedQty: true,
          selected_options: {
            ...selectedOptions,
            _preferred_applied: true,
            _original_qty: dual.originalQty,
            _original_unit: dual.originalUnit,
            _unit_weight_gr: dual.unitWeightGr,
            _conversion_factor: dual.conversionFactor,
            _physical_instruction: dual.physicalInstruction
          },
          isConfirmed: true
        };
      }
      const canonicalBillingUnit = targetProduct.unit_of_measure || selectedUnit || 'Kg';
      return {
        ...it,
        quantity: qty,
        quantity_text: undefined,
        originalQuantity: qty,
        originalUnit: canonicalBillingUnit,
        unit: canonicalBillingUnit,
        conversion_factor: 1,
        _conversionApplied: true,
        isManuallyEditedQty: true,
        selected_options: {
          ...selectedOptions,
          _preferred_applied: true,
        },
        isConfirmed: true
      };
    }));
    setSelectedProductForVariant(null);
    setSelectedRowForVariant(null);
    setSelectedRowIdForVariant(null);

    // Auto-focus next row's product input
    setTimeout(() => {
      focusDraftSkuByOrigIdx(idx, 1);
    }, 80);
  };

  const selectProduct = (product: any, rowIndex: number, rowId?: string): any => {
    const targetIdx = rowId ? editableItems.findIndex(item => item.id === rowId) : rowIndex;
    const resolvedRowIdx = targetIdx >= 0 ? targetIdx : rowIndex;
    // Check if product is already matched in another row (strictly excluding by id first)
    const duplicateIndex = editableItems.findIndex((item, idx) =>
      (rowId ? item.id !== rowId : idx !== resolvedRowIdx) &&
      !item.isDeleted &&
      !item.isMetadata &&
      item.matched_product_id === product.id
    );

    if (duplicateIndex >= 0) {
      setDuplicateMatchConfirm({
        isOpen: true,
        product,
        rowIndex: resolvedRowIdx,
        duplicateIndex,
        rowId: rowId || editableItems[resolvedRowIdx]?.id,
        duplicateId: editableItems[duplicateIndex]?.id
      });
      return null;
    }

    return executeSelectProduct(product, resolvedRowIdx, rowId || editableItems[resolvedRowIdx]?.id);
  };

  const executeSelectProduct = (product: any, rowIndex: number, rowId?: string): any => {
    const newEdits = [...editableItems];
    const targetIdx = rowId ? newEdits.findIndex(r => r.id === rowId) : rowIndex;
    const resolvedIdx = targetIdx >= 0 ? targetIdx : rowIndex;
    const currentRow = newEdits[resolvedIdx];
    if (!currentRow) return null;

    // Idempotencia: si el producto NO cambió y la fila ya pasó por conversión canónica,
    // no recalcular ni multiplicar nuevamente la cantidad.
    if (currentRow.matched_product_id === product.id && currentRow._conversionApplied) {
      newEdits[resolvedIdx] = {
        ...currentRow,
        name: product.name,
        searchQuery: `${product.name} (${getAccountingIdDisplay(product)})`,
        skuQuery: product.sku || '',
        conversion_factor: 1,
        isConfirmed: true,
        isManuallyMatched: true
      };
      setEditableItems(newEdits);
      setActiveSearchRowIndex(null);
      return newEdits[resolvedIdx];
    }

    newEdits[resolvedIdx].matched_product_id = product.id;
    newEdits[resolvedIdx].name = product.name;
    newEdits[resolvedIdx].searchQuery = `${product.name} (${getAccountingIdDisplay(product)})`;
    newEdits[resolvedIdx].skuQuery = product.sku || '';
    newEdits[resolvedIdx].isConfirmed = true;
    newEdits[resolvedIdx].isManuallyMatched = true;

    const prodConvs = (conversions || []).filter(c => c.product_id === product.id);
    const rawNameForConv = newEdits[resolvedIdx].originalName || product.name || '';
    const rawDocUnitForConv =
      newEdits[resolvedIdx].rawDocumentUnit !== undefined
        ? newEdits[resolvedIdx].rawDocumentUnit
        : (newEdits[resolvedIdx].originalUnit || newEdits[resolvedIdx].unit || null);
    const qtySourceForConv = newEdits[resolvedIdx].isManuallyEditedQty
      ? Number(newEdits[resolvedIdx].quantity || 0)
      : Number(newEdits[resolvedIdx].originalQuantity ?? newEdits[resolvedIdx].quantity ?? 0);

    const conv = resolveCanonicalConversion({
      rawName: rawNameForConv,
      rawDocumentUnit: rawDocUnitForConv,
      currentUnit: newEdits[resolvedIdx].unit,
      observations: newEdits[resolvedIdx].initial_observations ?? newEdits[resolvedIdx].originalObservations ?? newEdits[resolvedIdx].observations,
      quantity: qtySourceForConv,
      product,
      productConversions: prodConvs,
      isManuallyEditedQty: Boolean(newEdits[resolvedIdx].isManuallyEditedQty)
    });

    newEdits[resolvedIdx].rawDocumentUnit = conv.rawDocumentUnit;
    newEdits[resolvedIdx].originalQuantity = conv.originalQty;
    newEdits[resolvedIdx].originalUnit = conv.originalUnit;
    newEdits[resolvedIdx].conversion_factor = 1;
    newEdits[resolvedIdx].unit = conv.billingUnit;
    newEdits[resolvedIdx].quantity = conv.billingQty;
    newEdits[resolvedIdx]._conversionApplied = true;
    newEdits[resolvedIdx].needsUnitReview = Boolean(conv.needsUnitReview);
    newEdits[resolvedIdx].unitReviewReason = conv.unitReviewReason || null;
    newEdits[resolvedIdx].reviewPackWeightKg = conv.reviewPackWeightKg ?? null;
    if (!newEdits[resolvedIdx].isManuallyEditedQty) {
      newEdits[resolvedIdx].unitReviewConfirmed = false;
    }
    
    const autoSelectedOptions: Record<string, string> = {};
    const rawOriginalName = newEdits[resolvedIdx].originalName || '';
    let extraDescription = '';
    if (product && product.name) {
      const origClean = rawOriginalName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, "").trim();
      const prodClean = product.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, "").trim();
      const origWords = origClean.split(/\s+/).filter(w => w.length > 0);
      const prodWords = prodClean.split(/\s+/).filter(w => w.length > 0);
      const extraWords = origWords.filter(w => !prodWords.includes(w) && !['de', 'para', 'con', 'el', 'la', 'los', 'las', 'un', 'una', 'en'].includes(w));
      extraDescription = extraWords.join(' ');
    }
    const baseObs = newEdits[resolvedIdx].initial_observations !== undefined 
      ? newEdits[resolvedIdx].initial_observations 
      : (newEdits[resolvedIdx].originalObservations || '');
    let finalObservations = dedupeObservationsPreservingNegations(baseObs, extraDescription);
    const variantOptionsList = extractVariantOptionGroups(product);
    if (variantOptionsList.length > 0) {
      const searchText = `${rawOriginalName} ${finalObservations}`;
      variantOptionsList.forEach((v) => {
        if (Array.isArray(v.options)) {
          for (const optVal of v.options) {
            const matchResult = matchVariantOption(searchText, String(optVal));
            if (matchResult.matched) {
              autoSelectedOptions[v.name] = optVal;
              // Remove ONLY the positive match span inside finalObservations (never touch negated words)
              const obsMatch = matchVariantOption(finalObservations, String(optVal));
              if (obsMatch.matched) {
                finalObservations = removePositiveMatchSpan(finalObservations, obsMatch.matchStart, obsMatch.matchEnd);
              }
              break;
            }
          }
        }
      });
    }

    const excForRipeness = clientExceptions.find(e => e.product_id === product?.id);
    const guardedOptions = applyRipenessPreferenceGuard({
      selectedOptions: autoSelectedOptions,
      searchText: `${rawOriginalName} ${baseObs}`,
      preferredOptions: excForRipeness?.preferred_options,
    });

    newEdits[resolvedIdx].selected_options = guardedOptions;
    newEdits[resolvedIdx].observations = finalObservations;
    
    // Guardar preferencia inmediata para este cliente y término
    if (typeof window !== 'undefined' && product?.id) {
      const clientName = selectedDraft?.client_detected_name || 'default';
      let cleanName = rawOriginalName;
      if (cleanName) {
        cleanName = cleanName
          .replace(/^[0-9]+(?:[\.,][0-9]+)?(?:\s*(?:kg|kls?|kilos?|g|gr|gramos?|litros?|l|lbs?|libras?|unidades?|uds?|unds?|paquetes?))?\s+(?:de\s+)?/i, '')
          .replace(/^(libras?\s+de\s+|libra\s+de\s+|unidades?\s+de\s+|litros?\s+de\s+|paquetes?\s+de\s+)/i, '')
          .trim();
      }
      if (cleanName) {
        localStorage.setItem(`frufresco_pref_${clientName}_${cleanName}`, product.id);
        localStorage.setItem(`frufresco_pref_${clientName}_${rawOriginalName.toLowerCase().trim()}`, product.id);
      }
    }

    setEditableItems(newEdits);
    setActiveSearchRowIndex(null);
    return newEdits[resolvedIdx];
  };

  const handleMergeDuplicateMatch = () => {
    if (!duplicateMatchConfirm) return;
    const { product, rowIndex, duplicateIndex, rowId, duplicateId } = duplicateMatchConfirm;
    
    setEditableItems(prev => {
      const newEdits = [...prev];
      const currIdx = rowId ? newEdits.findIndex(r => r.id === rowId) : rowIndex;
      const dupIdx = duplicateId ? newEdits.findIndex(r => r.id === duplicateId) : duplicateIndex;
      if (currIdx < 0 || dupIdx < 0 || !newEdits[currIdx] || !newEdits[dupIdx]) return prev;

      const resolvedProduct = product || products.find(p => p.id === newEdits[dupIdx].matched_product_id);
      const prodConvs = resolvedProduct ? (conversions || []).filter(c => c.product_id === resolvedProduct.id) : [];

      let currentQty = parseFloat(String(newEdits[currIdx].quantity ?? newEdits[currIdx].originalQuantity ?? 0).replace(',', '.')) || 0;
      if (resolvedProduct && (!newEdits[currIdx]._conversionApplied || newEdits[currIdx].matched_product_id !== resolvedProduct.id) && !newEdits[currIdx].isManuallyEditedQty) {
        const rawDocUnitCurr = newEdits[currIdx].rawDocumentUnit !== undefined
          ? newEdits[currIdx].rawDocumentUnit
          : (newEdits[currIdx].originalUnit || newEdits[currIdx].unit || null);
        const qtySrcCurr = Number(newEdits[currIdx].originalQuantity ?? newEdits[currIdx].quantity ?? 0);
        currentQty = resolveCanonicalConversion({
          rawName: newEdits[currIdx].originalName || resolvedProduct.name || '',
          rawDocumentUnit: rawDocUnitCurr,
          currentUnit: newEdits[currIdx].unit,
          observations: newEdits[currIdx].initial_observations ?? newEdits[currIdx].originalObservations ?? newEdits[currIdx].observations,
          quantity: qtySrcCurr,
          product: resolvedProduct,
          productConversions: prodConvs,
          alreadyNormalized: false,
          isManuallyEditedQty: false
        }).billingQty;
      }

      let existingQty = parseFloat(String(newEdits[dupIdx].quantity ?? newEdits[dupIdx].originalQuantity ?? 0).replace(',', '.')) || 0;
      if (resolvedProduct && !newEdits[dupIdx]._conversionApplied && !newEdits[dupIdx].isManuallyEditedQty) {
        const rawDocUnitDup = newEdits[dupIdx].rawDocumentUnit !== undefined
          ? newEdits[dupIdx].rawDocumentUnit
          : (newEdits[dupIdx].originalUnit || newEdits[dupIdx].unit || null);
        const qtySrcDup = Number(newEdits[dupIdx].originalQuantity ?? newEdits[dupIdx].quantity ?? 0);
        existingQty = resolveCanonicalConversion({
          rawName: newEdits[dupIdx].originalName || resolvedProduct.name || '',
          rawDocumentUnit: rawDocUnitDup,
          currentUnit: newEdits[dupIdx].unit,
          observations: newEdits[dupIdx].initial_observations ?? newEdits[dupIdx].originalObservations ?? newEdits[dupIdx].observations,
          quantity: qtySrcDup,
          product: resolvedProduct,
          productConversions: prodConvs,
          alreadyNormalized: false,
          isManuallyEditedQty: false
        }).billingQty;
      }

      const sumQty = parseFloat((existingQty + currentQty).toFixed(3));
      const billingUnit = resolvedProduct?.unit_of_measure || newEdits[dupIdx].unit || 'Kg';
      const dupNeedsReview = Boolean(newEdits[dupIdx].needsUnitReview && !newEdits[dupIdx].unitReviewConfirmed);
      const currNeedsReview = Boolean(newEdits[currIdx].needsUnitReview && !newEdits[currIdx].unitReviewConfirmed);
      const mergedNeedsReview = dupNeedsReview || currNeedsReview;

      newEdits[dupIdx] = {
        ...newEdits[dupIdx],
        quantity: sumQty,
        originalQuantity: sumQty,
        unit: billingUnit,
        originalUnit: billingUnit,
        conversion_factor: 1,
        _conversionApplied: true,
        isManuallyEditedQty: !mergedNeedsReview,
        needsUnitReview: mergedNeedsReview,
        unitReviewConfirmed: !mergedNeedsReview,
        unitReviewReason: mergedNeedsReview ? (newEdits[dupIdx].unitReviewReason || newEdits[currIdx].unitReviewReason || null) : null,
        reviewPackWeightKg: mergedNeedsReview ? (newEdits[dupIdx].reviewPackWeightKg ?? newEdits[currIdx].reviewPackWeightKg ?? null) : null,
        isConfirmed: true,
        observations: newEdits[currIdx].observations
          ? [newEdits[dupIdx].observations, newEdits[currIdx].observations].filter(Boolean).join(' | ')
          : newEdits[dupIdx].observations
      };

      newEdits[currIdx] = {
        ...newEdits[currIdx],
        isDeleted: true,
        matched_product_id: null
      };
      return newEdits;
    });
    setDuplicateMatchConfirm(null);
    setActiveSearchRowIndex(null);
    showToast('Cantidad acumulada en la línea existente y fila duplicada descartada.', 'success');
  };

  const handleKeepBothMatches = () => {
    if (!duplicateMatchConfirm) return;
    const { product, rowIndex, rowId } = duplicateMatchConfirm;
    executeSelectProduct(product, rowIndex, rowId);
    setDuplicateMatchConfirm(null);
  };

  // Helper canónico para detectar duplicados residuales en editableItems
  const hasDuplicates = useMemo(() => {
    const seen = new Set<string>();
    for (const item of editableItems) {
      if (!item || item.isDeleted || item.isMetadata || !item.matched_product_id) continue;
      const cleanLabel = (item.variant_label || '').trim().toLowerCase();
      const cleanUnit = (item.unit || item.originalUnit || 'Kg').trim().toLowerCase();
      const key = `${item.matched_product_id}_${cleanLabel}_${cleanUnit}`;
      if (seen.has(key)) return true;
      seen.add(key);
    }
    return false;
  }, [editableItems]);

  // Consolidación idempotente en lote a 1 clic para la mesa de trabajo de EmailDraftsModule
  const handleConsolidateAllDuplicates = () => {
    setEditableItems(prev => {
      const map = new Map<string, any>();
      let mergedCount = 0;
      prev.forEach(item => {
        if (!item || item.isDeleted || item.isMetadata || !item.matched_product_id) {
          const uniqueKey = item?.id ? `id_${item.id}` : `raw_${Math.random()}`;
          map.set(uniqueKey, { ...item });
          return;
        }
        const cleanLabel = (item.variant_label || '').trim().toLowerCase();
        const cleanUnit = (item.unit || item.originalUnit || 'Kg').trim().toLowerCase();
        const key = `${item.matched_product_id}_${cleanLabel}_${cleanUnit}`;

        if (map.has(key)) {
          const existing = { ...map.get(key) };
          const currentQty = parseFloat(String(item.quantity ?? item.originalQuantity ?? 0).replace(',', '.')) || 0;
          const existingQty = parseFloat(String(existing.quantity ?? existing.originalQuantity ?? 0).replace(',', '.')) || 0;
          const sumQty = parseFloat((existingQty + currentQty).toFixed(3));
          const billingUnit = existing.unit || item.unit || 'Kg';

          existing.quantity = sumQty;
          existing.originalQuantity = sumQty;
          existing.unit = billingUnit;
          existing.originalUnit = billingUnit;
          existing.conversion_factor = 1;
          existing._conversionApplied = true;
          existing.isConfirmed = true;

          if (item.observations) {
            existing.observations = [existing.observations, item.observations].filter(Boolean).join(' | ');
          }

          map.set(key, existing);
          mergedCount++;
        } else {
          map.set(key, { ...item });
        }
      });

      if (mergedCount > 0) {
        showToast(`Se consolidaron ${mergedCount} líneas duplicadas en el pedido.`, 'success');
      } else {
        showToast('No se encontraron líneas duplicadas para consolidar.', 'info');
      }

      return Array.from(map.values());
    });
  };

  const handleAddManualItem = () => {
    setEditableItems(prev => [
      ...prev,
      {
        id: crypto.randomUUID(),
        originalName: '',
        name: '',
        quantity: 1,
        matched_product_id: null,
        searchQuery: '',
        skuQuery: '',
        unit: 'Kg',
        conversion_factor: 1,
        _conversionApplied: false,
        observations: '',
        isConfirmed: false
      }
    ]);
    setTimeout(() => {
      const nextIdx = editableItems.length;
      focusDraftSkuByOrigIdx(nextIdx, 0);
    }, 50);
  };

  const handleOpenExcelInNewTab = async (currentUrl: string, currentName: string) => {
    let sheetsToRender = excelSheetsData;

    if (!sheetsToRender || sheetsToRender.length === 0) {
      try {
        const res = await fetch(currentUrl);
        if (res.ok) {
          const buffer = await res.arrayBuffer();
          const XLSX = await import('xlsx');
          const workbook = XLSX.read(buffer, { type: 'array' });
          const { parsedSheets } = parseSpreadsheetWorkbook(workbook, XLSX);
          sheetsToRender = parsedSheets;
          setExcelSheetsData(parsedSheets);
          setAttachmentHtml(parsedSheets.length > 0 ? 'parsed' : null);
        }
      } catch (err) {
        console.error("Error parsing spreadsheet for new tab:", err);
      }
    }

    if (!sheetsToRender || sheetsToRender.length === 0) {
      window.open(currentUrl, '_blank');
      return;
    }

    const win = window.open('', '_blank');
    if (!win) {
      window.open(currentUrl, '_blank');
      return;
    }

    const clientName = selectedDraft?.client_detected_name || 'Cliente';
    const sheetHtml = sheetsToRender.map((sheet: any, sIdx: number) => {
      return `
        <div class="sheet-container" id="sheet-${sIdx}" style="${sIdx > 0 ? 'display: none;' : ''}">
          <div style="margin-bottom: 12px; display: flex; justify-content: space-between; align-items: center;">
            <div style="font-size: 0.95rem; font-weight: 800; color: #0D7A57;">
              Hoja: ${sheet.sheetName} · <span style="color: #10B981;">${sheet.countWithQty} ítems con pedido</span> / ${sheet.totalRows} filas
            </div>
            <div style="font-size: 0.8rem; color: #64748B;">
              ${sheet.countWithQty > 0 ? 'Filas con cantidad resaltadas en verde' : ''}
            </div>
          </div>
          <table class="sheets-table">
            <tbody>
              ${sheet.rows.map((r: any) => `
                <tr class="${r.isHeader ? 'header-row' : ''} ${r.hasQty ? 'qty-row' : ''} ${r.isMeta ? 'meta-row' : ''}">
                  <td class="row-num">${r.rowIndex}</td>
                  ${r.cells.map((c: string, cIdx: number) => {
                    const isQty = cIdx === sheet.qtyCol && !r.isHeader && !r.isMeta;
                    const isName = cIdx === sheet.nameCol && !r.isHeader && !r.isMeta;
                    const hasValidQty = isQty && r.hasQty && r.qtyVal;
                    return `
                      <td class="${hasValidQty ? 'qty-cell' : ''} ${isName && r.hasQty ? 'name-cell' : ''}">
                        ${hasValidQty ? `<span class="badge-qty">${[r.qtyVal, r.unitVal].filter(Boolean).join(' ')}</span>` : c}
                      </td>
                    `;
                  }).join('')}
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      `;
    }).join('');

    win.document.write(`
      <!DOCTYPE html>
      <html lang="es">
      <head>
        <meta charset="UTF-8">
        <title>${currentName} - ${clientName} | FruFresco</title>
        <style>
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background-color: #F8FAFC; color: #1E293B; }
          .topbar { background: linear-gradient(135deg, #0D7A57, #15803D); color: white; padding: 14px 28px; display: flex; justify-content: space-between; align-items: center; position: sticky; top: 0; z-index: 100; box-shadow: 0 4px 15px rgba(0,0,0,0.12); }
          .topbar h1 { font-size: 1.15rem; font-weight: 800; display: flex; align-items: center; gap: 10px; letter-spacing: -0.02em; }
          .topbar-actions { display: flex; align-items: center; gap: 10px; }
          .btn { padding: 7px 16px; border-radius: 8px; font-weight: 800; font-size: 0.82rem; cursor: pointer; border: none; transition: all 0.15s; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
          .btn-white { background: white; color: #0D7A57; box-shadow: 0 2px 6px rgba(0,0,0,0.1); }
          .btn-white:hover { background: #ECFDF5; transform: translateY(-1px); }
          .btn-outline { background: rgba(255,255,255,0.15); border: 1px solid rgba(255,255,255,0.4); color: white; }
          .btn-outline:hover { background: rgba(255,255,255,0.25); }
          .tabs-bar { background-color: #F1F5F9; padding: 10px 28px; display: flex; gap: 8px; border-bottom: 1px solid #CBD5E1; }
          .tab-btn { padding: 6px 18px; border-radius: 6px; font-size: 0.82rem; font-weight: 700; border: 1px solid #CBD5E1; background: white; cursor: pointer; color: #475569; transition: all 0.15s; }
          .tab-btn.active { background: #0D7A57; color: white; border-color: #0D7A57; box-shadow: 0 2px 6px rgba(13,122,87,0.2); }
          .content { padding: 24px 28px; overflow-x: auto; }
          .sheets-table { border-collapse: collapse; width: 100%; min-width: max-content; background: white; border-radius: 10px; overflow: hidden; box-shadow: 0 2px 8px rgba(0,0,0,0.06); font-size: 0.82rem; font-family: "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace; border: 1px solid #E2E8F0; }
          .sheets-table td, .sheets-table th { border: 1px solid #E2E8F0; padding: 8px 12px; text-align: left; }
          .header-row { background-color: #E2E8F0; font-weight: 800; color: #0F172A; position: sticky; top: 60px; z-index: 10; }
          .meta-row { background-color: #F8FAFC; color: #64748B; font-weight: 600; }
          .row-num { background-color: #F1F5F9; color: #64748B; text-align: center; font-weight: 700; width: 44px; font-size: 0.72rem; border-right: 1px solid #CBD5E1; user-select: none; }
          .qty-row { background-color: #ECFDF5 !important; border-bottom: 1.5px solid #86EFAC !important; }
          .name-cell { font-weight: 800; color: #065F46; }
          .qty-cell { text-align: center; }
          .badge-qty { background-color: #FEF3C7; color: #B45309; border: 1.5px solid #FCD34D; padding: 2px 8px; border-radius: 6px; font-weight: 900; font-size: 0.85rem; display: inline-block; }
          @media print {
            .topbar, .tabs-bar { display: none !important; }
            .content { padding: 0 !important; }
          }
        </style>
      </head>
      <body>
        <div class="topbar">
          <h1>Documento Excel: ${currentName} · <span style="font-weight: 500; font-size: 0.95rem; opacity: 0.9;">${clientName}</span></h1>
          <div class="topbar-actions">
            <button class="btn btn-outline" onclick="window.print()">Imprimir Hoja</button>
            <a class="btn btn-white" href="${currentUrl}" download="${currentName}">⬇️ Descargar .xlsx Original</a>
          </div>
        </div>
        ${sheetsToRender.length > 1 ? `
          <div class="tabs-bar">
            ${sheetsToRender.map((s: any, idx: number) => `
              <button class="tab-btn ${idx === 0 ? 'active' : ''}" onclick="showSheet(${idx})">${s.sheetName} (${s.countWithQty} pedidos)</button>
            `).join('')}
          </div>
        ` : ''}
        <div class="content">
          ${sheetHtml}
        </div>
        <script>
          function showSheet(idx) {
            document.querySelectorAll('.sheet-container').forEach((el, i) => {
              el.style.display = i === idx ? 'block' : 'none';
            });
            document.querySelectorAll('.tab-btn').forEach((btn, i) => {
              if (i === idx) btn.classList.add('active');
              else btn.classList.remove('active');
            });
          }
        </script>
      </body>
      </html>
    `);
    win.document.close();
  };

  const handleProductSearchKeyDown = (e: React.KeyboardEvent, rowIndex: number, filtered: any[]) => {
    if (filtered.length === 0) return;
    
    let nextIndex = focusedProductIndex;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      nextIndex = focusedProductIndex < filtered.length - 1 ? focusedProductIndex + 1 : focusedProductIndex;
      setFocusedProductIndex(nextIndex);
      setTimeout(() => {
        const el = document.getElementById(`search-item-${rowIndex}-${nextIndex}`);
        if (el) el.scrollIntoView({ block: 'nearest' });
      }, 10);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      nextIndex = focusedProductIndex > 0 ? focusedProductIndex - 1 : focusedProductIndex;
      setFocusedProductIndex(nextIndex);
      setTimeout(() => {
        const el = document.getElementById(`search-item-${rowIndex}-${nextIndex}`);
        if (el) el.scrollIntoView({ block: 'nearest' });
      }, 10);
    } else if (e.key === 'Enter' || e.key === 'Tab') {
      if (focusedProductIndex >= 0 && focusedProductIndex < filtered.length) {
        e.preventDefault();
        selectProduct(filtered[focusedProductIndex], rowIndex);
        setFocusedProductIndex(-1);
      }
    } else if (e.key === 'Escape') {
      setActiveSearchRowIndex(null);
      setFocusedProductIndex(-1);
    }
  };

  const handleReparseDraft = async () => {
    if (!selectedDraft) return;
    setIsReparsingDraft(true);
    try {
      showToast("Extrayendo productos con Gemini...", "info");
      const rawMeta = Array.isArray(selectedDraft.extracted_items)
        ? selectedDraft.extracted_items.find((it: any) => it?.isMetadata || it?.attachmentUrl || it?.attachments)
        : null;
      const attachments = rawMeta?.attachments || [];
      const attachmentUrl = rawMeta?.attachmentUrl || (selectedDraft as any)?.document_url;
      const attachmentName = rawMeta?.attachmentName || (selectedDraft as any)?.document_name;

      const res = await fetch('/api/orders/reparse-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draftId: selectedDraft.id,
          attachmentUrl,
          attachmentName,
          attachments
        })
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || "No se pudo re-extraer el documento");
      }
      
      if (Array.isArray(data.items) && data.items.length > 0) {
        forceRehydrateRef.current = true;
        setEditableItems(data.items);
        setSelectedDraft(prev => {
          if (!prev) return null;
          const raw = prev.extracted_items || [];
          const meta = (
            Array.isArray(raw)
              ? raw.find((it: any) => it && it.isMetadata)
              : raw && typeof raw === 'object'
                ? { ...raw, isMetadata: true }
                : {}
          ) || { isMetadata: true };
          if (data.clientName) meta.clientInDocument = data.clientName;
          if (data.address) meta.address = data.address;
          if (data.nit) meta.nit = data.nit;
          return {
            ...prev,
            client_detected_name: data.clientName || prev.client_detected_name,
            extracted_items: [meta, ...data.items]
          };
        });
        if (data.clientName) {
          setEditableClientName(data.clientName);
        }
        if (data.address) {
          setEditableAddress(data.address);
        }
        showToast(`¡Éxito! Se extrajeron ${data.items.length} productos con IA`, "success");
      } else {
        showToast("No se detectaron productos en el documento o correo", "info");
      }
    } catch (err: any) {
      console.error("Error reparsing draft:", err);
      showToast(err.message || "Error al re-extraer con IA", "error");
    } finally {
      setIsReparsingDraft(false);
    }
  };

  const handleQuickRejectNonOrder = async (draftToReject?: any) => {
    const targetDraft = draftToReject || selectedDraft;
    if (!targetDraft) return;

    setSaving(true);
    try {
      const res = await fetch('/api/orders/reject-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          draftId: targetDraft.id,
          address: editableAddress || '',
          sourceEmail: targetDraft.source_email || '',
          reason: 'no_es_pedido'
        })
      });

      const data = await safeFetchJson(res);
      if (res.ok && data.success) {
        showToast('Correo descartado como "No es Pedido".', 'info');
        if (selectedDraft?.id === targetDraft.id) {
          setSelectedDraft(null);
        }
        fetchDrafts();
      } else {
        showToast(data.error || 'Error al descartar el correo', 'error');
      }
    } catch (e: any) {
      showToast(`Error al descartar: ${e.message}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const optionsList = (() => {
    if (!selectedProductForVariant) return [];
    const list = [{ unit: selectedProductForVariant.unit_of_measure || 'Kg', factor: 1, label: `${selectedProductForVariant.unit_of_measure || 'Kg'} (Base)` }];
    const prodConvs = conversions ? conversions.filter(c => c.product_id === selectedProductForVariant.id) : [];
    prodConvs.forEach(c => {
      let displayUnit = c.from_unit || '';
      const norm = normalizeUnitName(displayUnit);
      if (norm === 'libra') displayUnit = 'libra';
      else if (norm === 'kg') displayUnit = 'Kg';
      else if (norm === 'unidad') displayUnit = 'Unidad';
      else if (norm === 'litro') displayUnit = 'Litro';

      if (!list.some(l => normalizeUnitName(l.unit) === norm)) {
        list.push({
          unit: displayUnit,
          factor: parseFloat(c.conversion_factor) || 1,
          label: `${displayUnit} (${parseFloat(c.conversion_factor)} ${selectedProductForVariant.unit_of_measure || 'Kg'})`
        });
      }
    });
    return list;
  })();

  const fetchClientFrequentProducts = async (profileId: string) => {
    if (!profileId) {
      clientExceptionsReqIdRef.current += 1;
      lastExceptionsProfileIdRef.current = null;
      setClientExceptions([]);
      setClientFrequentProductMap({});
      setClientFrequentProductIds([]);
      return;
    }
    const reqId = ++clientExceptionsReqIdRef.current;
    if (lastExceptionsProfileIdRef.current !== profileId) {
      lastExceptionsProfileIdRef.current = profileId;
      setClientExceptions([]);
      setClientFrequentProductMap({});
      setClientFrequentProductIds([]);
    }
    try {
      const targetProfile = profiles.find(p => p.id === profileId);
      const resolvedParentId: string | null =
        targetProfile?.parent_id ||
        (selectedDraft?.profile_id === profileId ? (selectedDraft?.profiles as any)?.parent_id : null) ||
        null;

      // Escenario 673: Excepciones estrictamente aisladas a sucursal -> Casa Matriz (cero hermanas)
      const exceptionCustomerIds =
        resolvedParentId && resolvedParentId !== profileId ? [profileId, resolvedParentId] : [profileId];

      // Ranking Pareto histórico sí puede apoyarse en la familia multi-sede sin contaminar excepciones
      const relevantCustomerIds = [profileId];
      if (resolvedParentId) {
        if (!relevantCustomerIds.includes(resolvedParentId)) {
          relevantCustomerIds.push(resolvedParentId);
        }
        profiles.filter(p => p.parent_id === resolvedParentId).forEach(p => {
          if (!relevantCustomerIds.includes(p.id)) relevantCustomerIds.push(p.id);
        });
      }

      // 1. Nicknames & Exceptions (solo sucursal + Casa Matriz con precedencia sucursal > matriz)
      const { data: nicknames } = await supabase
        .from('product_nicknames')
        .select('*')
        .in('customer_id', exceptionCustomerIds);
      if (reqId !== clientExceptionsReqIdRef.current) return;
      setClientExceptions(resolveEffectiveClientExceptions(nicknames, profileId, resolvedParentId));

      // 2. Client recent orders & Pareto frequencies
      const { data: recentOrders } = await supabase
        .from('orders')
        .select('id')
        .in('profile_id', relevantCustomerIds)
        .neq('status', 'cancelled')
        .order('created_at', { ascending: false })
        .limit(60);
      if (reqId !== clientExceptionsReqIdRef.current) return;

      if (recentOrders && recentOrders.length > 0) {
        const orderIds = recentOrders.map(o => o.id);
        const { data: items } = await supabase
          .from('order_items')
          .select('product_id, quantity, nickname')
          .in('order_id', orderIds);
        if (reqId !== clientExceptionsReqIdRef.current) return;

        if (items && items.length > 0) {
          const freqMap: Record<string, { count: number; totalQty: number; nickname?: string }> = {};
          items.forEach(it => {
            if (!it.product_id) return;
            if (!freqMap[it.product_id]) {
              freqMap[it.product_id] = { count: 0, totalQty: 0, nickname: it.nickname || undefined };
            }
            freqMap[it.product_id].count += 1;
            freqMap[it.product_id].totalQty += (Number(it.quantity) || 0);
          });
          setClientFrequentProductMap(freqMap);
          const sortedIds = Object.keys(freqMap).sort((a, b) => freqMap[b].count - freqMap[a].count);
          setClientFrequentProductIds(sortedIds);
          return;
        }
      }
      if (reqId !== clientExceptionsReqIdRef.current) return;
      setClientFrequentProductMap({});
      setClientFrequentProductIds([]);
    } catch (err) {
      if (reqId !== clientExceptionsReqIdRef.current) return;
      console.warn('Error fetching client frequent products & exceptions:', err);
      setClientExceptions([]);
      setClientFrequentProductMap({});
      setClientFrequentProductIds([]);
    }
  };

  const getScoredProductsForQuery = (query: string) => {
    let raw = (query || '').trim();
    let extractedId = '';
    const idMatch = raw.match(/\(([^)]+)\)$/);
    if (idMatch) {
      extractedId = idMatch[1].trim().replace(/^#/, '').toLowerCase();
    }
    const cleanQuery = raw.replace(/\s*\([^)]*\)$/, '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
    const directIdQuery = !extractedId && /^#?\d{1,6}$/.test(raw)
      ? raw.replace(/^#/, '').toLowerCase()
      : '';

    const isStrictAgreement = !allowOffAgreementPurchases && agreementProductIds.size > 0;
    const eligibleProducts = isStrictAgreement
      ? products.filter(p => agreementProductIds.has(p.id))
      : products;

    const cacheKey = `${cleanQuery}_${extractedId}_${eligibleProducts.length}_${clientExceptions.length}_${isStrictAgreement ? 'strict' : 'open'}`;
    if (searchQueryCacheRef.current.has(cacheKey)) {
      return searchQueryCacheRef.current.get(cacheKey)!;
    }

    if (!cleanQuery && !extractedId) {
      const defaultResults = [...eligibleProducts].sort((a, b) => {
        const freqA = clientFrequentProductMap[a.id]?.count || 0;
        const freqB = clientFrequentProductMap[b.id]?.count || 0;
        if (freqB !== freqA) return freqB - freqA;
        return (a.name || '').localeCompare(b.name || '');
      }).slice(0, 12);
      searchQueryCacheRef.current.set(cacheKey, defaultResults);
      return defaultResults;
    }

    const phoneticQuery = cleanQuery.replace(/z/g, 's').replace(/ce/g, 'se').replace(/ci/g, 'si');
    const queryTokens = phoneticQuery.split(/\s+/).filter(Boolean);

    const matched = eligibleProducts.filter(p => {
      const normName = (p.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const phoneticName = normName.replace(/z/g, 's').replace(/ce/g, 'se').replace(/ci/g, 'si');
      const normSku = (p.sku || '').toLowerCase();
      const normAcc = (getAccountingIdDisplay(p) || '').toLowerCase();
      const normKeywords = ((p as any).keywords || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/z/g, 's');
      const exc = clientExceptions.find(e => e.product_id === p.id);
      const normNickname = exc?.nickname ? exc.nickname.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "") : '';
      const phoneticNickname = normNickname.replace(/z/g, 's').replace(/ce/g, 'se').replace(/ci/g, 'si');

      if (extractedId && (normAcc === extractedId || normSku === extractedId)) {
        return true;
      }

      if (directIdQuery && (normAcc === directIdQuery || normAcc.startsWith(directIdQuery) || normSku === directIdQuery)) {
        return true;
      }

      if (!cleanQuery) return false;

      // 1. Coincidencia contigua directa
      if (
        normName.includes(cleanQuery) ||
        normSku.includes(cleanQuery) ||
        normAcc.includes(cleanQuery) ||
        normNickname.includes(cleanQuery)
      ) {
        return true;
      }

      // 2. Coincidencia fonética (ej. tusa <-> tuza)
      if (
        phoneticName.includes(phoneticQuery) ||
        phoneticNickname.includes(phoneticQuery) ||
        normKeywords.includes(phoneticQuery)
      ) {
        return true;
      }

      // 3. Coincidencia multi-token (todas las palabras coinciden en cualquier orden)
      if (queryTokens.length > 0) {
        const matchesAll = queryTokens.every(tok => 
          phoneticName.includes(tok) ||
          phoneticNickname.includes(tok) ||
          normKeywords.includes(tok) ||
          normSku.includes(tok) ||
          normAcc.includes(tok)
        );
        if (matchesAll) return true;
      }

      return false;
    });

    if (matched.length === 0) {
      return [];
    }

    const finalResults = matched.sort((a, b) => {
      const excA = clientExceptions.find(e => e.product_id === a.id);
      const excB = clientExceptions.find(e => e.product_id === b.id);
      const freqA = clientFrequentProductMap[a.id];
      const freqB = clientFrequentProductMap[b.id];

      let scoreA = 0;
      let scoreB = 0;

      const normNameA = (a.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
      const normNameB = (b.name || '').toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");

      const wordsA = normNameA.split(/\s+/).filter(Boolean);
      const wordsB = normNameB.split(/\s+/).filter(Boolean);
      const queryWords = cleanQuery.split(/\s+/).filter(Boolean);

      const phoneticA = normNameA.replace(/z/g, 's').replace(/ce/g, 'se').replace(/ci/g, 'si');
      const phoneticB = normNameB.replace(/z/g, 's').replace(/ce/g, 'se').replace(/ci/g, 'si');
      const phoneticWordsA = phoneticA.split(/\s+/).filter(Boolean);
      const phoneticWordsB = phoneticB.split(/\s+/).filter(Boolean);

      // Exact whole word token match gets maximum priority (e.g. 'papa' matches 'papa pastusa' not 'papaya')
      if (queryWords.length > 0) {
        const hasAllWordsA = queryWords.every(qw => wordsA.includes(qw)) || queryTokens.every(qt => phoneticWordsA.includes(qt));
        const hasAllWordsB = queryWords.every(qw => wordsB.includes(qw)) || queryTokens.every(qt => phoneticWordsB.includes(qt));
        if (hasAllWordsA) scoreA += 10000;
        if (hasAllWordsB) scoreB += 10000;

        if (wordsA[0] === queryWords[0] || (phoneticWordsA[0] && phoneticWordsA[0] === queryTokens[0])) scoreA += 5000;
        if (wordsB[0] === queryWords[0] || (phoneticWordsB[0] && phoneticWordsB[0] === queryTokens[0])) scoreB += 5000;
      }

      // Soberanía absoluta accounting_id (Escenario 515): +100.000 pts supera cualquier coincidencia por nombre
      const targetIdMatch = extractedId || directIdQuery || (/^\d{1,6}$/.test(cleanQuery) ? cleanQuery : '');
      if (targetIdMatch) {
        const accA = (getAccountingIdDisplay(a) || '').toLowerCase();
        const accB = (getAccountingIdDisplay(b) || '').toLowerCase();
        const skuA = (a.sku || '').toLowerCase();
        const skuB = (b.sku || '').toLowerCase();
        if (accA === targetIdMatch || skuA === targetIdMatch) scoreA += 100000;
        if (accB === targetIdMatch || skuB === targetIdMatch) scoreB += 100000;
      }

      // Prioritize items in active agreement
      if (agreementProductIds.has(a.id)) scoreA += 4000;
      if (agreementProductIds.has(b.id)) scoreB += 4000;

      // Exact full name match
      if (cleanQuery && normNameA === cleanQuery) scoreA += 3000;
      if (cleanQuery && normNameB === cleanQuery) scoreB += 3000;

      // Prefix match on whole product name
      if (cleanQuery && normNameA.startsWith(cleanQuery)) scoreA += 1000;
      if (cleanQuery && normNameB.startsWith(cleanQuery)) scoreB += 1000;

      // Prioritize client exceptions/nicknames
      if (excA) scoreA += 500;
      if (excB) scoreB += 500;

      // Prioritize historical purchase frequency and volume
      if (freqA) scoreA += Math.min(freqA.count * 20, 300) + Math.min(freqA.totalQty, 100);
      if (freqB) scoreB += Math.min(freqB.count * 20, 300) + Math.min(freqB.totalQty, 100);

      if (scoreB !== scoreA) {
        return scoreB - scoreA;
      }
      return normNameA.localeCompare(normNameB);
    }).slice(0, 12);

    searchQueryCacheRef.current.set(cacheKey, finalResults);
    return finalResults;
  };

  useEffect(() => {
    if (selectedDraft?.profile_id) {
      fetchClientFrequentProducts(selectedDraft.profile_id);
    } else {
      clientExceptionsReqIdRef.current += 1;
      lastExceptionsProfileIdRef.current = null;
      setClientExceptions([]);
      setClientFrequentProductMap({});
      setClientFrequentProductIds([]);
    }
  }, [selectedDraft?.profile_id, profiles]);

  const handleSelectClientProfile = async (profile: any) => {
    if (!selectedDraft) return;
    const clientName = profile.company_name || profile.contact_name || profile.name || 'Cliente';
    const updatedDraft = {
      ...selectedDraft,
      profile_id: profile.id,
      client_detected_name: clientName,
      profiles: profile
    };
    setSelectedDraft(updatedDraft);
    setDrafts(prev => prev.map(d => d.id === selectedDraft.id ? updatedDraft : d));

    // Persist immediately in Supabase
    try {
      await supabase.from('order_drafts').update({
        profile_id: profile.id,
        client_detected_name: clientName
      }).eq('id', selectedDraft.id);
    } catch (e) {
      console.warn('Error persisting profile_id to draft:', e);
    }

    if (profile.address) {
      setEditableAddress(profile.address);
    }
    if (profile.phone || profile.contact_phone) {
      setEditableClientPhone(profile.phone || profile.contact_phone);
    }
    if (profile.nit) {
      setEditableClientNit(profile.nit);
    }
    if (profile.email || profile.contact_email) {
      setEditableClientEmail(profile.email || profile.contact_email || '');
    }
    setIsClientSearchOpen(false);
    showToast(`Cliente asignado: ${clientName}`, 'success');
  };

  const handleSaveCustomerOptionPreference = async (productId: string, optionsToSave: Record<string, string>, clear: boolean = false) => {
    const profileId = selectedDraft?.profile_id;
    if (!profileId) {
      alert('Debe asignar un cliente antes de fijar una preferencia.');
      return;
    }
    const targetProduct =
      (customizingModalItem?.product?.id === productId ? customizingModalItem.product : null) ||
      products.find(p => p.id === productId) ||
      null;
    const optionsPayload = clear
      ? {}
      : sanitizePreferredOptionsForSave(
          optionsToSave,
          targetProduct?.options_config,
          targetProduct?.unit_of_measure || 'Kg'
        );

    if (!clear && Object.keys(optionsPayload).length === 0) {
      showToast('Selecciona al menos una característica diferencial (ej. Pintón, Verde o empaque distinto a Kg) para fijar.', 'info');
      return;
    }

    const prevExc = clientExceptions.find(e => e.product_id === productId) || null;
    const wasInherited = Boolean(prevExc && prevExc.customer_id && prevExc.customer_id !== profileId);
    const redundantNoteRegex = /^(madur[oa]s?|pint[oó]n[ae]?s?|verdes?|muy\s*verde|grandes?|muy\s*grande|med|median[oa]s?|peq|peque[ñn][oa]s?|jumbo|bandeja|a\s*granel|unidad|(?:und(?:\.|idad)?\s*[x*]?\s*|de\s*|[x*]\s*)?\d{2,4}\s*(?:grs?\.?|gramos?|g)?|(?:mad\s*)?und\s*x\s*1\.8\s*kg)$/i;

    setSavingPreference(true);
    try {
      const { data: dbOwnRow, error: lookupError } = await supabase
        .from('product_nicknames')
        .select('*')
        .eq('customer_id', profileId)
        .eq('product_id', productId)
        .maybeSingle();
      if (lookupError) throw lookupError;

      let newRecord: any = null;
      if (dbOwnRow?.id) {
        const rawNote = (dbOwnRow.picking_note || '').trim();
        const shouldClearRedundantNote = !clear && Object.keys(optionsPayload).length > 0 && redundantNoteRegex.test(rawNote);
        const updateFields: any = { preferred_options: optionsPayload };
        if (shouldClearRedundantNote) updateFields.picking_note = null;
        const { data, error } = await supabase
          .from('product_nicknames')
          .update(updateFields)
          .eq('id', dbOwnRow.id)
          .eq('customer_id', profileId)
          .select()
          .single();
        if (error) throw error;
        newRecord = data;
      } else {
        const inheritedExc = wasInherited ? prevExc : null;
        const inheritedRawNote = (inheritedExc?.picking_note || '').trim();
        const clearInheritedRedundantNote = !clear && Object.keys(optionsPayload).length > 0 && redundantNoteRegex.test(inheritedRawNote);
        const { data, error } = await supabase
          .from('product_nicknames')
          .insert({
            customer_id: profileId,
            product_id: productId,
            preferred_options: optionsPayload,
            nickname: inheritedExc?.nickname ?? targetProduct?.name ?? 'Producto',
            picking_note: clearInheritedRedundantNote ? null : (inheritedExc?.picking_note ?? null),
            delivery_note: inheritedExc?.delivery_note ?? null,
            substitution_product_id: inheritedExc?.substitution_product_id ?? null
          })
          .select()
          .single();
        if (error) throw error;
        newRecord = data;
      }

      clientExceptionsReqIdRef.current += 1;
      setClientExceptions(prev => {
        const filtered = prev.filter(e => e.product_id !== productId);
        const nextRow = newRecord || {
          customer_id: profileId,
          product_id: productId,
          preferred_options: optionsPayload
        };
        return [...filtered, nextRow];
      });

      if (clear) {
        const keysToClear = Object.keys(
          prevExc?.preferred_options && typeof prevExc.preferred_options === 'object'
            ? prevExc.preferred_options
            : {}
        );
        if (keysToClear.length > 0) {
          setCustomizingModalItem((prev: any) => {
            if (!prev || prev.product?.id !== productId) return prev;
            const nextOpts = { ...(prev.options || {}) };
            let clearedPresentation = false;
            for (const rawK of keysToClear) {
              delete nextOpts[rawK];
              if (rawK.toLowerCase().trim() === 'gramaje frutas') {
                delete nextOpts['Gramaje'];
              } else if (rawK.toLowerCase().trim() === 'gramaje') {
                delete nextOpts['Gramaje frutas'];
              }
              const kLow = rawK.toLowerCase();
              if (kLow.includes('presentaci') || kLow.includes('unidad')) {
                clearedPresentation = true;
              }
            }
            const baseUnit = prev.product.unit_of_measure || 'Kg';
            const isBaseKg = isKgUnitName(baseUnit);
            const nominalBaseWeight = !isBaseKg && prev.product.weight_kg && Number(prev.product.weight_kg) > 0
              ? Number(prev.product.weight_kg)
              : 1;
            if (clearedPresentation && isBaseKg) {
              const presCfg = (prev.product.options_config || []).find((opt: any) =>
                opt?.name && (opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad'))
              );
              if (presCfg?.name) {
                const kgVal = (presCfg.values || []).find((v: string) => {
                  const clean = (v.includes('|') ? v.split('|')[0] : v).trim().toLowerCase();
                  return clean === 'kg' || clean === 'kilo' || clean === 'kilogramo';
                }) || 'Kg';
                nextOpts[presCfg.name] = kgVal;
              }
            }
            return {
              ...prev,
              options: nextOpts,
              ...(clearedPresentation ? { unit: baseUnit, factor: isBaseKg ? 1 : nominalBaseWeight } : {})
            };
          });
        }
      }

      if (clear && wasInherited) {
        showToast('Preferencia desactivada solo para esta sucursal (Casa Matriz sin cambios)', 'success');
      } else {
        showToast(clear ? 'Preferencia de combinación eliminada' : 'Preferencia fijada para este cliente', 'success');
      }
    } catch (err: any) {
      console.error('Error saving customer preference:', err);
      alert('Error al guardar preferencia de cliente: ' + (err.message || err));
    } finally {
      setSavingPreference(false);
    }
  };

  const openCustomizingModal = (product: any, rowIndex: number, itemOverride?: any) => {
    if (!product) return;
    const freshProduct = products.find(p => p.id === product.id) || product;
    const item = itemOverride || editableItems[rowIndex] || {};
    const defaultUnit = freshProduct.unit_of_measure || 'Kg';
    const isKg = isKgUnitName(defaultUnit);
    const nominalBaseWeight = !isKg && freshProduct.weight_kg && Number(freshProduct.weight_kg) > 0 ? Number(freshProduct.weight_kg) : 1;
    const opts = { ...(item.selected_options || {}) };

    // Determinar si el ítem conserva instrucción discreta explícita (ej. "10 Unidades 700 gr = 7 Kg")
    const hasExplicitDualCount = Boolean(
      opts._original_qty &&
      opts._conversion_factor &&
      Number(opts._conversion_factor) !== 1 &&
      !item.isManuallyEditedQty
    );

    const currQtyNum = Number(hasExplicitDualCount ? opts._original_qty : item.quantity);
    const origQtyNum = Number(item.originalQuantity);
    let initialQtyStr = '1';
    if (!isNaN(currQtyNum) && currQtyNum > 0) {
      initialQtyStr = Number(currQtyNum.toFixed(3)).toString().replace('.', ',');
    } else if (!isNaN(origQtyNum) && origQtyNum > 0) {
      initialQtyStr = Number(origQtyNum.toFixed(3)).toString().replace('.', ',');
    }

    // Purge obsolete options not in freshProduct.options_config (preserving internal metadata and nota_alistamiento)
    const validOptionNames = new Set((freshProduct.options_config || []).map((o: any) => o.name.toLowerCase()));
    if (validOptionNames.has('gramaje frutas')) validOptionNames.add('gramaje');
    if (validOptionNames.has('gramaje')) validOptionNames.add('gramaje frutas');
    if (opts['Gramaje frutas'] !== undefined && opts['Gramaje'] === undefined) {
      opts['Gramaje'] = opts['Gramaje frutas'];
      delete opts['Gramaje frutas'];
    }
    Object.keys(opts).forEach(k => {
      if (!k.startsWith('_') && k !== 'nota_alistamiento' && !validOptionNames.has(k.toLowerCase())) {
        delete opts[k];
      }
    });

    // Pre-populate structured preferred options and punctual picking_note if exist (sin descartar si ya hay Presentación)
    const exc = clientExceptions.find(e => e.product_id === freshProduct.id);
    if (opts._preferred_applied !== true && exc?.preferred_options && typeof exc.preferred_options === 'object') {
      Object.entries(exc.preferred_options).forEach(([k, v]) => {
        if (!v || !validOptionNames.has(k.toLowerCase())) return;
        const normalizedKey = k.toLowerCase().trim() === 'gramaje frutas' ? 'Gramaje' : k;
        if (opts[normalizedKey] === undefined) opts[normalizedKey] = String(v);
      });
    }
    if (opts.nota_alistamiento === undefined && exc?.picking_note && typeof exc.picking_note === 'string' && exc.picking_note.trim()) {
      opts.nota_alistamiento = exc.picking_note.trim();
    }

    // Siempre alinear Presentación con la unidad actual de `initialQtyStr`:
    // cuando la fila ya viene convertida a Kg y no tiene _original_qty discreto,
    // evitar preseleccionar valores web/pesados ("Libra 500g|500", "Unidad 700 gr") que causarían doble multiplicación al dar Enter.
    const itemIsAlreadyBillingUnit = Boolean(item._conversionApplied || isKgUnitName(item.unit)) && !hasExplicitDualCount;
    let unit = defaultUnit;
    let factor = isKg ? 1 : nominalBaseWeight;

    const presOpt = (freshProduct.options_config || []).find((opt: any) =>
      opt.name && (opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad'))
    );
    if (presOpt) {
      const kgVal = (presOpt.values || []).find((v: string) => {
        const clean = (v.includes('|') ? v.split('|')[0] : v).trim().toLowerCase();
        return clean === 'kg' || clean === 'kilo' || clean === 'kilogramo';
      }) || (isKg ? 'Kg' : (presOpt.values?.[0] || ''));

      const existingPres = String(opts[presOpt.name] || '').toLowerCase();
      const isFilteredWebPres = existingPres.includes('libra') || existingPres.includes('pound') || existingPres.includes('unidad web');

      if (isKg && (itemIsAlreadyBillingUnit || isFilteredWebPres || !opts[presOpt.name])) {
        opts[presOpt.name] = kgVal;
      }
    }

    if (!itemIsAlreadyBillingUnit || hasExplicitDualCount) {
      (freshProduct.options_config || []).forEach((opt: any) => {
        if (opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad')) {
          const optVal = opts[opt.name];
          if (optVal) {
            const clean = (optVal.includes('|') ? optVal.split('|')[0] : optVal).trim();
            const cleanLower = clean.toLowerCase();
            if (cleanLower === 'kg' || cleanLower === 'kilo' || cleanLower === 'kilogramo') {
              unit = defaultUnit;
              factor = 1;
            } else if (cleanLower === defaultUnit.toLowerCase()) {
              unit = defaultUnit;
              factor = nominalBaseWeight;
            } else {
              unit = clean;
              const pw = getParsedWeight(optVal);
              if (pw !== null) factor = pw;
            }
          }
        }
      });
    }

    // SDD v1.9.177 / v1.9.305 (Escenario 324): 'Maduro'/'Madura' es la maduración implícita por defecto
    Object.keys(opts).forEach(k => {
      const cleanK = (String(opts[k]).includes('|') ? String(opts[k]).split('|')[0] : String(opts[k])).toLowerCase().trim();
      if (k.toLowerCase().includes('madura') && (cleanK === 'maduro' || cleanK === 'madura')) {
        delete opts[k];
      }
    });

    // Poka-Yoke: Discrete unit items (like whole watermelon) cannot have fractional count < 1
    if (factor > 1 && parseFloat(initialQtyStr.replace(',', '.')) < 1) {
      initialQtyStr = '1';
    }

    setCustomizingModalItem({
      rowIndex,
      rowId: item.id,
      product: freshProduct,
      originalText: item.originalName || item.name || freshProduct.name,
      originalQuantity: item.originalQuantity !== undefined && item.originalQuantity !== null ? item.originalQuantity : (item.quantity || 0),
      originalUnit: unit,
      options: opts,
      quantity: initialQtyStr,
      unit,
      factor
    });
  };

  const modalOpenedKeyRef = useRef<string | null>(null);

  useEffect(() => {
    if (customizingModalItem) {
      const currentModalKey = `${customizingModalItem.rowIndex}-${customizingModalItem.product?.id}`;
      if (modalOpenedKeyRef.current !== currentModalKey) {
        modalOpenedKeyRef.current = currentModalKey;
        setTimeout(() => {
          if (firstModalSelectRef.current) {
            firstModalSelectRef.current.focus();
          } else {
            const firstSelect = document.getElementById('modal-opt-select-0') as HTMLSelectElement | null;
            if (firstSelect) {
              firstSelect.focus();
            } else {
              const qtyInput = document.getElementById('modal-qty-input') as HTMLInputElement | null;
              if (qtyInput) {
                qtyInput.focus();
                qtyInput.select();
              }
            }
          }
        }, 50);
      }
    } else {
      modalOpenedKeyRef.current = null;
    }
  }, [customizingModalItem?.rowIndex, customizingModalItem?.product?.id]);

  const saveCustomizingModal = () => {
    if (!customizingModalItem) return;
    const { rowIndex, rowId, product, options, quantity, unit, factor } = customizingModalItem;
    const evaluatedQty = evaluateMathExpression(quantity);
    const parsedQty = evaluatedQty > 0 ? evaluatedQty : (parseFloat(String(quantity).replace(',', '.')) || 1);
    const cleanQty = parseFloat(parsedQty.toFixed(3));
    
    // Poka-Yoke: Validar cantidad mínima de venta para productos por peso
    const minAllowedKg = getProductMinSaleKg(product);
    const baseQty = parseFloat((cleanQty * factor).toFixed(3));
    if (minAllowedKg !== null && baseQty < minAllowedKg - 0.0001) {
      showToast(`La cantidad mínima de venta para ${product.name} es de ${formatWeightKg(minAllowedKg)} kg`, 'error');
      const qtyInput = document.getElementById('modal-qty-input') as HTMLInputElement | null;
      if (qtyInput) {
        qtyInput.focus();
        qtyInput.select();
      }
      return;
    }

    const dual = buildDualUnitMetadata({
      quantity: cleanQty,
      unit: unit,
      selectedOptions: options,
      product: product
    });

    const billingUnit = product.unit_of_measure || 'Kg';
    const isBillingKg = isKgUnitName(billingUnit);
    const calculatedBillingQty = isBillingKg ? parseFloat((cleanQty * factor).toFixed(3)) : cleanQty;

    const finalOptions: Record<string, any> = dual
      ? {
          ...options,
          _preferred_applied: true,
          _original_qty: dual.originalQty,
          _original_unit: dual.originalUnit,
          _unit_weight_gr: dual.unitWeightGr,
          _conversion_factor: dual.conversionFactor,
          _physical_instruction: dual.physicalInstruction
        }
      : { ...options, _preferred_applied: true };

    if (!dual) {
      delete finalOptions._original_qty;
      delete finalOptions._original_unit;
      delete finalOptions._unit_weight_gr;
      delete finalOptions._conversion_factor;
      delete finalOptions._physical_instruction;
    }

    const finalBillingQty = dual ? dual.billingQuantity : calculatedBillingQty;
    const finalBillingUnit = dual ? dual.billingUnit : billingUnit;

    const optionValues = Object.entries(options)
      .filter(([k, v]) => !k.startsWith('_') && k !== 'nota_alistamiento' && k !== 'Nota alistamiento' && k !== 'Nota de alistamiento' && v && typeof v === 'string')
      .map(([, v]) => String(v));
    const variantLabel = dual?.physicalInstruction || optionValues.join(' - ');

    setEditableItems(prev => prev.map((it, idx) => {
      const isTarget = rowId ? it.id === rowId : idx === rowIndex;
      if (!isTarget) return it;
      return {
        ...it,
        matched_product_id: product.id,
        isManuallyMatched: true,
        name: product.name,
        searchQuery: `${product.name} (${getAccountingIdDisplay(product)})`,
        skuQuery: product.sku || '',
        quantity: finalBillingQty,
        quantity_text: undefined,
        originalQuantity: dual ? dual.originalQty : finalBillingQty,
        unit: finalBillingUnit,
        originalUnit: dual ? dual.originalUnit : finalBillingUnit,
        conversion_factor: 1,
        _conversionApplied: true,
        isManuallyEditedQty: true,
        selected_options: finalOptions,
        variant_label: variantLabel || it.observations || undefined,
        isConfirmed: true
      };
    }));
    setCustomizingModalItem(null);
    showToast(`Producto ${product.name} actualizado`, 'success');

    setTimeout(() => {
      const allInputs = Array.from(document.querySelectorAll<HTMLInputElement>('.sku-search-input'));
      const curPos = allInputs.findIndex(el => Number(el.dataset.origIdx) === rowIndex);
      const nextInput = curPos >= 0 ? (allInputs[curPos + 1] || null) : null;
      if (nextInput) {
        nextInput.focus();
        nextInput.select();
        const nextOrig = Number(nextInput.dataset.origIdx);
        if (!isNaN(nextOrig)) scrollToDraftRow(nextOrig);
      }
    }, 50);
  };

  const [pricingModels, setPricingModels] = useState<any[]>([]);
  const [allModelPrices, setAllModelPrices] = useState<Record<string, Record<string, number>>>({});
  const [agreements, setAgreements] = useState<any[]>([]);
  const [agreementPrices, setAgreementPrices] = useState<Record<string, Record<string, number>>>({});
  const [sharedAgreementLinks, setSharedAgreementLinks] = useState<Record<string, string[]>>({});
  const [authoritativeMasterQuoteIds, setAuthoritativeMasterQuoteIds] = useState<Set<string>>(new Set());
  const [campaigns, setCampaigns] = useState<any[]>([]);
  const [campaignTargets, setCampaignTargets] = useState<any[]>([]);
  const [campaignItems, setCampaignItems] = useState<any[]>([]);

  const formatAgreementNumber = (seq: number, dateStr?: string) => {
    const date = dateStr ? new Date(dateStr) : new Date();
    const day = String(date.getDate()).padStart(2, '0');
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const paddedSeq = String(seq).padStart(4, '0');
    return `ACI ${day}${month} ${paddedSeq}`;
  };

  // Candado 3 (Escenario 627 F4): (1) branchId C3 -> (2) branchId C2 -> (3) parentId C3 -> (4) parentId C2 -> (5) app_settings branchId -> (6) app_settings parentId
  const resolveActiveAgreementForClient = (
    branchId: string | null | undefined, 
    parentId: string | null | undefined,
    _profileObj?: unknown,
    _parentObj?: unknown
  ) => {
    const findMasterQuoteForClient = (cid: string, authoritativeOnly: boolean) => {
      for (const [quoteId, clientIds] of Object.entries(sharedAgreementLinks)) {
        const isAuth = authoritativeMasterQuoteIds.has(quoteId);
        if (authoritativeOnly ? !isAuth : isAuth) continue;
        if (clientIds.includes(cid)) {
          const sAgr = agreements.find(q => q.id === quoteId);
          if (sAgr) return sAgr;
        }
      }
      return null;
    };

    // (1) Nivel 1 C3: Sucursal directa en quotes
    if (branchId) {
      const bAgrs = agreements
        .filter(q => q.client_id === branchId)
        .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      if (bAgrs.length > 0) return bAgrs[0];
    }

    // (2) Nivel 2 C2: Sucursal directa en special_agreement_model_clients (autoritativo)
    if (branchId) {
      const bC2 = findMasterQuoteForClient(branchId, true);
      if (bC2) return bC2;
    }

    // (3) Nivel 3 C3: Matriz directa en quotes
    if (parentId) {
      const mAgrs = agreements
        .filter(q => q.client_id === parentId)
        .sort((a, b) => new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime());
      if (mAgrs.length > 0) return mAgrs[0];
    }

    // (4) Nivel 4 C2: Matriz en special_agreement_model_clients (autoritativo)
    if (parentId) {
      const pC2 = findMasterQuoteForClient(parentId, true);
      if (pC2) return pC2;
    }

    // (5) Fallback app_settings branchId (solo acuerdos sin modelo C2)
    if (branchId) {
      const bApp = findMasterQuoteForClient(branchId, false);
      if (bApp) return bApp;
    }

    // (6) Fallback app_settings parentId (solo acuerdos sin modelo C2)
    if (parentId) {
      const pApp = findMasterQuoteForClient(parentId, false);
      if (pApp) return pApp;
    }

    return null;
  };

  const [contractPrices, setContractPrices] = useState<Record<string, number>>({});
  const [activePricingModel, setActivePricingModel] = useState<any>(null);
  const [isB2CDefault, setIsB2CDefault] = useState(false);
  const [isContractExpired, setIsContractExpired] = useState(false);

  const currentProfileForContract = selectedDraft ? profiles.find(p => p.id === selectedDraft.profile_id) : null;
  const contractModelId = currentProfileForContract?.pricing_model_id || null;

  useEffect(() => {
    async function resolveContract() {
      if (!selectedDraft) {
        setContractPrices({});
        setActivePricingModel(null);
        setIsB2CDefault(false);
        setIsContractExpired(false);
        return;
      }

      let resolvedModel: any = null;
      let expired = false;
      let b2cFallback = false;
      let loadedPrices: Record<string, number> = {};

      const branchId = currentProfileForContract?.id || null;
      const parentId = currentProfileForContract?.parent_id || null;
      const parentProfile = parentId ? profiles.find(p => p.id === parentId) : null;

      // Evaluación de permiso de compras fuera de convenio (con herencia de matriz)
      let allowOff = true;
      if (currentProfileForContract) {
        if (currentProfileForContract.override_parent_off_agreement && currentProfileForContract.allow_off_agreement_purchases !== undefined && currentProfileForContract.allow_off_agreement_purchases !== null) {
          allowOff = currentProfileForContract.allow_off_agreement_purchases !== false;
        } else if (parentProfile && parentProfile.allow_off_agreement_purchases !== undefined && parentProfile.allow_off_agreement_purchases !== null) {
          allowOff = parentProfile.allow_off_agreement_purchases !== false;
        } else if (currentProfileForContract.allow_off_agreement_purchases !== undefined && currentProfileForContract.allow_off_agreement_purchases !== null) {
          allowOff = currentProfileForContract.allow_off_agreement_purchases !== false;
        }
      }
      setAllowOffAgreementPurchases(allowOff);

      const agrProdIds = new Set<string>();

      // SPEC.md Secc. 7.5.6: Jerarquía Canónica (Nivel 1: Sucursal > Nivel 2: Matriz > Nivel 3: Lista Maestra Compartida)
      const activeAgreement = resolveActiveAgreementForClient(branchId, parentId, currentProfileForContract, parentProfile);

      if (activeAgreement) {
        resolvedModel = {
          id: activeAgreement.id,
          name: activeAgreement.model_snapshot_name || `Acuerdo ${activeAgreement.quote_number}`,
          is_agreement: true
        };

        // Check expiration
        if (deliveryDate) {
          const delivery = deliveryDate.split('T')[0];
          const start = activeAgreement.start_date?.split('T')[0];
          const end = activeAgreement.valid_until?.split('T')[0];
          if (start && start > delivery) {
            expired = true;
          }
          if (end && end < delivery) {
            expired = true;
          }
        }

        let agreementMap = agreementPrices[activeAgreement.id];
        // Resiliencia y frescura: si no está cargado o está vacío, consultar directamente quote_items
        if (!agreementMap || Object.keys(agreementMap).length === 0) {
          try {
            let directItems: any[] = [];
            let p = 0;
            const limit = 1000;
            while (true) {
              const { data: chunk, error: cErr } = await supabase
                .from('quote_items')
                .select('product_id, unit_price')
                .eq('quote_id', activeAgreement.id)
                .range(p * limit, (p + 1) * limit - 1);
              if (cErr || !chunk || chunk.length === 0) break;
              directItems = directItems.concat(chunk);
              if (chunk.length < limit) break;
              p++;
            }
            if (directItems.length > 0) {
              agreementMap = {};
              directItems.forEach((row: any) => {
                agreementMap[row.product_id] = row.unit_price;
              });
              setAgreementPrices(prev => ({ ...prev, [activeAgreement.id]: agreementMap }));
            }
          } catch (fetchErr) {
            console.error('Error fetching agreement items on demand:', fetchErr);
          }
        }

        if (agreementMap) {
          loadedPrices = { ...agreementMap };
          Object.keys(agreementMap).forEach(id => agrProdIds.add(id));
        }
      } else {
        // Escenario 626 (SDD 482 / 521 F5): B2B sin acuerdo vigente resuelve estrictamente a $0 COP (sin General Institucional ni pricing_model_id residual)
        const isB2CProfile = currentProfileForContract?.role === 'b2c_client';
        const isGift = isGiftRemissionProfile(currentProfileForContract, parentProfile);

        if (!isB2CProfile && !isGift) {
          resolvedModel = null;
          expired = false;
          b2cFallback = false;
          loadedPrices = {};
        } else {
          const resolvedModelId = currentProfileForContract?.pricing_model_id || parentProfile?.pricing_model_id || null;

          if (resolvedModelId) {
            const pm = pricingModels.find(m => m.id === resolvedModelId);
            if (pm) {
              resolvedModel = pm;
              if (deliveryDate) {
                const delivery = deliveryDate.split('T')[0];
                const start = pm.start_date?.split('T')[0];
                const end = pm.end_date?.split('T')[0];
                if (start && start > delivery) expired = true;
                if (end && end < delivery) expired = true;
              }
            }
          }

          if (isB2CProfile && (!resolvedModel || expired)) {
            b2cFallback = true;
            const hogarModel = pricingModels.find(m => m.name === 'Clientes Hogar');
            if (hogarModel) {
              resolvedModel = hogarModel;
              expired = false;
            }
          }

          if (resolvedModel) {
            const pmPrices = allModelPrices[resolvedModel.id];
            if (pmPrices) {
              loadedPrices = { ...pmPrices };
            }
          }

          if (isB2CProfile) {
            const hogarModel = pricingModels.find(m => m.name === 'Clientes Hogar');
            const hogarPrices = hogarModel ? allModelPrices[hogarModel.id] : null;
            products.forEach(p => {
              if ((loadedPrices[p.id] === undefined || loadedPrices[p.id] === null || loadedPrices[p.id] <= 0) && hogarPrices && hogarPrices[p.id] > 0) {
                loadedPrices[p.id] = hogarPrices[p.id];
              }
            });
          }
        }
      }

      setAgreementProductIds(agrProdIds);
      setActivePricingModel(resolvedModel);
      setIsB2CDefault(b2cFallback);
      setIsContractExpired(expired);
      setContractPrices(loadedPrices);

      if (!allowOff && agrProdIds.size > 0) {
        setEditableItems(prev => {
          if (!prev || prev.length === 0) return prev;
          const hasInvalid = prev.some(item => !item.isDeleted && item.matched_product_id && !agrProdIds.has(item.matched_product_id));
          if (!hasInvalid) return prev;
          return prev.map(item => {
            if (!item.isDeleted && item.matched_product_id && !agrProdIds.has(item.matched_product_id)) {
              return { ...item, matched_product_id: null, matched_product_name: null };
            }
            return item;
          });
        });
      }
    }

    resolveContract();
  }, [selectedDraft?.id, currentProfileForContract?.id, currentProfileForContract?.parent_id, deliveryDate, agreements, agreementPrices, pricingModels, allModelPrices, sharedAgreementLinks, authoritativeMasterQuoteIds]);
  useEffect(() => {
    setSelectedRowIndices([]);
  }, [isEditing, selectedDraft?.id]);
  const [rejectReason, setRejectReason] = useState<string>('');
  const [rejectModal, setRejectModal] = useState<{
    isOpen: boolean;
    draftId: string;
    address: string;
    sourceEmail: string;
    totalValue: number;
    subject?: string;
    itemsCount?: number;
    matchedItemsCount?: number;
    draftObj?: any;
  } | null>(null);

  const REJECT_REASON_LABELS: Record<string, string> = {
    no_es_pedido: 'NO ES PEDIDO',
    spam: 'NO ES PEDIDO',
    cliente_solicita_cancelacion: 'CANCELADO POR CLIENTE',
    cancelado_por_cliente: 'CANCELADO POR CLIENTE',
    pedido_duplicado: 'DUPLICADO',
    cobertura: 'SIN COBERTURA',
    monto_minimo: 'MONTO MÍNIMO',
    no_comercializado: 'NO COMERCIALIZADO',
    datos_incompletos: 'DATOS INCOMPLETOS',
    bloqueo_cartera: 'CARTERA / MORA',
    sin_stock: 'SIN STOCK',
    fuera_de_horario: 'FUERA DE HORARIO'
  };
  const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'info' } | null>(null);
  const [focusedRowIndex, setFocusedRowIndex] = useState<number | null>(null);
  const showToast = (message: string, type: 'success' | 'error' | 'info' = 'info') => { setToast({ message, type }); };



  const getRowBgColor = (idx: number) => {
    if (editableItems[idx]?.isConfirmed) return '#F0FDF4'; // Soft green for confirmed row
    if (focusedRowIndex === idx) return THEME.colors.primaryLight; // Soft brand green for currently focused/edited row
    if (activeEquivalenceRow === idx) return THEME.colors.primaryLight; // Soft brand green for equivalence row
    if (activeVariantRow === idx) return '#F0FDF4'; // Soft green for variant row
    return null;
  };

  const getCellBgColor = (idx: number, isLightGrayCol = false) => {
    const rowBg = getRowBgColor(idx);
    if (rowBg) return rowBg;
    return isLightGrayCol ? '#F9FAFB' : 'transparent';
  };
  useEffect(() => {
    if (toast) {
      const timer = setTimeout(() => setToast(null), 5000);
      return () => clearTimeout(timer);
    }
  }, [toast]);

  const DEFAULT_B2C_POLYGON = [
    { lat: 4.647, lng: -74.062 },
    { lat: 4.685, lng: -74.030 },
    { lat: 4.760, lng: -74.045 },
    { lat: 4.720, lng: -74.095 },
    { lat: 4.665, lng: -74.080 }
  ];

  const checkIsNewClient = (draft: any) => {
    if (!draft) return false;
    if (draft.profile_id === null) return true;
    
    if (draft.profiles) {
      if (draft.profiles.is_active === false) return true;
      if (draft.profiles.role === 'b2c_client') {
        const detectedName = draft.client_detected_name || '';
        const profileName = draft.profiles.contact_name || draft.profiles.company_name || '';
        if (!detectedName) return false;
        
        const norm1 = detectedName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        const norm2 = profileName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim();
        
        const words1 = norm1.split(/\s+/).filter(w => w.length > 2);
        const words2 = norm2.split(/\s+/).filter(w => w.length > 2);
        
        if (words1.length > 0 && words2.length > 0) {
          const shareWord = words1.some(w => words2.includes(w));
          if (!shareWord) return true;
        }
      }
    }
    return false;
  };

  useEffect(() => {
    fetchDrafts();
    runImapWatchdog(false);
    fetchProducts();
    fetchConversions();
    fetchAliases();
    fetchGeofence();
    fetchProfiles();
    fetchPricingData();

    const channel = supabase.channel('realtime-drafts')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'order_drafts' },
        (payload) => {
          console.log('[Email Inbound] Realtime update received:', payload);
          // Si es una inserción de un nuevo pedido, reproducir Ping sonoro si está habilitado
          if (payload.eventType === 'INSERT') {
            const newId = (payload.new as any)?.id;
            if (newId && !knownDraftIdsRef.current.has(newId)) {
              knownDraftIdsRef.current.add(newId);
              if (soundEnabled) {
                playInboundOrderPing();
              }
            }
          }
          if (realtimeDebounceRef.current) clearTimeout(realtimeDebounceRef.current);
          realtimeDebounceRef.current = setTimeout(() => {
            if (selectedDraftRef.current) return;
            fetchDrafts(true);
          }, 450);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // Escenario 428: El conteo reactivo de borradores pendientes ahora se emite tras el cálculo contextual de countPending en línea 6835+

  useEffect(() => {
    // Refresh every 30s only when modal is not open to avoid any interruption
    if (selectedDraft) return;

    const interval = setInterval(() => {
      fetchDrafts(true);
      // SPEC.md Escenario 430: Drenar la cola de correos salientes cuyo buffer de 2 min haya vencido
      fetch('/api/mail/process', { method: 'POST' }).catch(() => {});
    }, 30000);

    return () => clearInterval(interval);
  }, [selectedDraft]);



  const fetchGeofence = async () => {
    try {
      const { data } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'geofence_b2c_poly')
        .single();
      if (data && data.value) {
        const parsed = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
        if (Array.isArray(parsed)) {
          setB2cPolygon(parsed);
        }
      }
    } catch (e) {
      console.error('Error fetching geofence', e);
    }
  };

  const checkIfInCoverage = (lat: number, lng: number) => {
    const polygon = b2cPolygon.length > 0 ? b2cPolygon : DEFAULT_B2C_POLYGON;
    let inside = false;
    for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
      const xi = polygon[i].lng;
      const yi = polygon[i].lat;
      const xj = polygon[j].lng;
      const yj = polygon[j].lat;

      const intersect = ((yi > lat) !== (yj > lat))
          && (lng < (xj - xi) * (lat - yi) / (yj - yi) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  };

  const handleRejectForCoverage = () => {
    if (!selectedDraft) return;
    setActionConfirm({
      isOpen: true,
      title: '¿Rechazar por falta de cobertura?',
      message: '¿Estás seguro de que deseas rechazar este pedido por falta de cobertura? Se enviará un correo electrónico de notificación al cliente.',
      confirmText: 'Rechazar',
      cancelText: 'Cancelar',
      isDanger: true,
      onConfirm: async () => {
        setSaving(true);
        try {
          const addressStr = getDraftMetadata(selectedDraft).address || 'No especificada';
          const res = await fetch('/api/orders/reject-draft', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              draftId: selectedDraft.id,
              address: addressStr,
              sourceEmail: selectedDraft.source_email,
              reason: 'cobertura'
            })
          });

          await safeFetchJson(res);

          showToast('Borrador de pedido rechazado. Se ha enviado el correo electrónico de notificación al cliente.', 'success');
          setSelectedDraft(null);
          fetchDrafts();
        } catch (e: any) {
          console.error('Error in handleRejectForCoverage:', e);
          showToast(`Error al rechazar el borrador: ${e.message}. Por favor intenta de nuevo.`, 'error');
        } finally {
          setSaving(false);
        }
      }
    });
  };

  const handleApproveDraft = async () => {
    if (!selectedDraft) return;
    const clientId = selectedDraft.profile_id;
    if (!clientId) {
      showToast('Por favor selecciona un cliente antes de aprobar la orden.', 'error');
      return;
    }
    if (hasUnmatchedItems) {
      showToast('Debe mapear todos los productos antes de aprobar la orden.', 'error');
      return;
    }
    const blockingReview = findBlockingUnitReviewItem(editableItems, products);
    if (blockingReview) {
      showToast(formatBlockingUnitReviewMessage(blockingReview), 'error');
      return;
    }

    setSaving(true);
    try {
      const validItems = editableItems
        .filter(itm => !itm.isDeleted && itm.matched_product_id)
        .map(itm => {
          const mProd = products.find(p => p.id === itm.matched_product_id);
          const resolvedPrice = mProd ? getResolvedPriceForDraft(selectedDraft, mProd.id) : (itm.unitPrice || 0);
          return {
            productId: itm.matched_product_id,
            productName: mProd?.name || itm.searchQuery || itm.originalName,
            quantity: itm.quantity,
            unit: mProd?.unit_of_measure || itm.unit || 'Kg',
            unitPrice: resolvedPrice,
            observations: itm.observations || null,
            deliveryDate: itm.deliveryDate || null
          };
        });

      const matchedProfile = profiles.find(p => p.id === clientId);
      const isB2C = matchedProfile?.role === 'b2c_client' || editableClientType === 'b2c_client';

      const draftMeta = getDraftMetadata(selectedDraft);
      const draftAttachmentUrl =
        (draftMeta?.attachments && draftMeta.attachments[selectedAttachmentIndex]?.url) ||
        draftMeta?.attachmentUrl ||
        (draftMeta?.attachments && draftMeta.attachments[0]?.url) ||
        null;

      const payload = {
        draftId: selectedDraft.id,
        clientId: clientId,
        clientType: isB2C ? 'b2c_client' : 'b2b_client',
        deliveryDate: deliveryDate,
        deliverySlot: isManualDelivery ? manualDeliveryTime : (editableDeliverySlot || 'AM'),
        manual_delivery_time: isManualDelivery ? manualDeliveryTime : null,
        manual_delivery_margin: isManualDelivery ? manualDeliveryMargin : null,
        address: editableAddress || selectedDraft.address || 'Bogotá',
        notes: (selectedDraft as any)?.admin_notes || '',
        items: validItems,
        channel: 'email',
        originSource: 'email',
        documentUrl: draftAttachmentUrl
      };

      const { data: { session } } = await supabase.auth.getSession();
      const res = await fetch('/api/orders/email-drafts/approve', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(session?.access_token ? { Authorization: `Bearer ${session.access_token}` } : {})
        },
        body: JSON.stringify(payload)
      });

      const data = await res.json();
      if (!res.ok || data.error) {
        throw new Error(data.error || 'Error al aprobar borrador');
      }

      showToast(`¡Pedido #${data.orderNumber || data.orderId} aprobado y procesado exitosamente!`, 'success');
      setSelectedDraft(null);
      fetchDrafts(true);

    } catch (err: any) {
      console.error('Error al aprobar el borrador de correo:', err);
      showToast(`Error al aprobar borrador: ${err.message || 'Error desconocido'}`, 'error');
    } finally {
      setSaving(false);
    }
  };

  const fetchProducts = async () => {
    try {
      const { data } = await supabase.from('products').select('*').eq('is_active', true);
      if (data) setProducts(data);
    } catch (e) {
      console.error(e);
    }
  };

  const fetchConversions = async () => {
    try {
      let allConvs: any[] = [];
      let hasMoreConvs = true;
      let fromConv = 0;
      const limitConv = 1000;
      while (hasMoreConvs) {
        const { data: convData } = await supabase
          .from('product_conversions')
          .select('*')
          .range(fromConv, fromConv + limitConv - 1);
        if (convData && convData.length > 0) {
          allConvs = [...allConvs, ...convData];
          fromConv += limitConv;
          if (convData.length < limitConv) hasMoreConvs = false;
        } else {
          hasMoreConvs = false;
        }
      }
      setConversions(allConvs);
    } catch (e) {
      console.error('Error loading product conversions:', e);
    }
  };

  const fetchProfiles = async () => {
    try {
      const { data } = await supabase
        .from('profiles')
        .select('id, company_name, contact_name, address, nit, role, phone, logistics_data, city, municipality, department, pricing_model_id, parent_id, is_corporate_parent, allow_off_agreement_purchases, override_parent_off_agreement, is_active')
        .in('role', ['b2b_client', 'b2c_client', 'client'])
        .order('company_name', { ascending: true });
      if (data) setProfiles(data);
    } catch (e) {
      console.error(e);
    }
  };

  const fetchPricingData = async () => {
    try {
      // 1. Cargar modelos y precios completos mediante endpoint administrativo (evita bloqueo RLS de Supabase)
      let loadedFromApi = false;
      try {
        const res = await fetch('/api/orders/pricing-models');
        if (res.ok) {
          const json = await res.json();
          if (json.models && json.models.length > 0) setPricingModels(json.models);
          if (json.modelPrices && Object.keys(json.modelPrices).length > 0) {
            setAllModelPrices(json.modelPrices);
            loadedFromApi = true;
          }
        }
      } catch (apiErr) {
        console.warn('Fallback a consulta directa Supabase:', apiErr);
      }

      if (!loadedFromApi) {
        const { data: models } = await supabase.from('pricing_models').select('*');
        if (models) setPricingModels(models);

        // Paginar pricing_model_prices para superar límite estricto de 1000 filas de PostgREST
        let allPrices: any[] = [];
        let pPage = 0;
        const pPageSize = 1000;
        while (true) {
          const { data: chunk, error } = await supabase
            .from('pricing_model_prices')
            .select('model_id, product_id, price')
            .range(pPage * pPageSize, (pPage + 1) * pPageSize - 1);
          if (error || !chunk || chunk.length === 0) break;
          allPrices = allPrices.concat(chunk);
          if (chunk.length < pPageSize) break;
          pPage++;
        }

        const map: Record<string, Record<string, number>> = {};
        allPrices.forEach((row: any) => {
          if (!map[row.model_id]) {
            map[row.model_id] = {};
          }
          map[row.model_id][row.product_id] = row.price;
        });
        setAllModelPrices(map);
      }

      // Fetch all active agreement quotes
      const { data: quotesData } = await supabase
        .from('quotes')
        .select('id, client_id, quote_number, start_date, valid_until, model_snapshot_name, created_at')
        .eq('status', 'agreement');

      if (quotesData && quotesData.length > 0) {
        setAgreements(quotesData);
        const quoteIds = quotesData.map(q => q.id);

        // Paginar quote_items de todos los acuerdos para superar el límite de 1000 filas de PostgREST
        let allItems: any[] = [];
        let iPage = 0;
        const iPageSize = 1000;
        while (true) {
          const { data: chunk, error } = await supabase
            .from('quote_items')
            .select('quote_id, product_id, unit_price')
            .in('quote_id', quoteIds)
            .range(iPage * iPageSize, (iPage + 1) * iPageSize - 1);
          if (error || !chunk || chunk.length === 0) break;
          allItems = allItems.concat(chunk);
          if (chunk.length < iPageSize) break;
          iPage++;
        }

        const aMap: Record<string, Record<string, number>> = {};
        allItems.forEach((row: any) => {
          if (!aMap[row.quote_id]) {
            aMap[row.quote_id] = {};
          }
          aMap[row.quote_id][row.product_id] = row.unit_price;
        });
        setAgreementPrices(aMap);
      } else {
        setAgreements([]);
        setAgreementPrices({});
      }

      // Escenario 627: Fuente única Camino 2 (special_agreement_model_clients) + fallback app_settings
      const [samRes, samClientsRes, linkSettingsRes] = await Promise.all([
        supabase.from('special_agreement_models').select('id, master_quote_id'),
        supabase.from('special_agreement_model_clients').select('model_id, client_id'),
        supabase.from('app_settings').select('key, value').ilike('key', 'agreement_clients:%')
      ]);

      const { linksByQuoteId, authoritativeQuoteIds } = buildUnifiedMasterClientLinks({
        models: samRes.data || [],
        modelClients: samClientsRes.data || [],
        appSettingsRows: linkSettingsRes.data || []
      });
      setSharedAgreementLinks(linksByQuoteId);
      setAuthoritativeMasterQuoteIds(authoritativeQuoteIds);

      // Fetch commercial campaigns
      const { data: campaignData } = await supabase
        .from('commercial_campaigns')
        .select('*')
        .eq('status', 'active');
      if (campaignData) setCampaigns(campaignData);

      if (campaignData && campaignData.length > 0) {
        const campaignIds = campaignData.map(c => c.id);
        
        const { data: targetData } = await supabase
          .from('campaign_targets')
          .select('*')
          .in('campaign_id', campaignIds);
        if (targetData) setCampaignTargets(targetData);

        const { data: itemData } = await supabase
          .from('campaign_items')
          .select('*')
          .in('campaign_id', campaignIds);
        if (itemData) setCampaignItems(itemData);
      } else {
        setCampaigns([]);
        setCampaignTargets([]);
        setCampaignItems([]);
      }
    } catch (e) {
      console.error('Error fetching pricing data:', e);
    }
  };

  const getResolvedPriceForDraft = (draft: any, productId: string) => {
    const profile = profiles.find(p => p.id === draft.profile_id);
    const branchId = profile?.id || null;
    const parentId = profile?.parent_id || null;
    const effectiveClientId = branchId || parentId;

    let basePrice = 0;
    let foundBase = false;
    let isFromAgreement = false;

    // SPEC.md Secc. 7.5.6: Jerarquía Canónica (Nivel 1: Sucursal > Nivel 2: Matriz > Nivel 3: Lista Maestra Compartida)
    const activeAgreement = resolveActiveAgreementForClient(branchId, parentId, profile);

    let hasValidAgreement = false;
    if (activeAgreement) {
      let expired = false;
      const metadata = getDraftMetadata(draft);
      const deliveryDateStr = deliveryDate || metadata?.deliveryDate;
      if (deliveryDateStr) {
        const delivery = deliveryDateStr.split('T')[0];
        const start = activeAgreement.start_date?.split('T')[0];
        const end = activeAgreement.valid_until?.split('T')[0];
        if (start && start > delivery) expired = true;
        if (end && end < delivery) expired = true;
      }

      if (!expired) {
        hasValidAgreement = true;
        const agreementMap = agreementPrices[activeAgreement.id];
        if (agreementMap) {
          const pr = agreementMap[productId];
          if (pr !== undefined && pr !== null) {
            basePrice = pr;
            foundBase = true;
            isFromAgreement = true;
          }
        }
      }
    }

    // SDD Escenario 466: Cliente con acuerdo vigente nunca hereda General Institucional; fuera de acuerdo = $0 COP
    if (!foundBase && hasValidAgreement) {
      return 0;
    }

    if (!foundBase) {
      const parentProf = profile?.parent_id ? profiles.find(p => p.id === profile.parent_id) : null;
      const isB2CClient = profile?.role === 'b2c_client';
      const isGiftClient = isGiftRemissionProfile(profile, parentProf);

      // Escenario 626: B2B sin acuerdo vigente jamás hereda General Institucional, pricing_model_id residual ni allModelPrices
      if (!isB2CClient && !isGiftClient) {
        return 0;
      }

      let modelId = profile?.pricing_model_id || parentProf?.pricing_model_id || null;
      let resolvedModelId = modelId;
      let expiredModel = false;

      if (modelId && pricingModels.length > 0) {
        const pm = pricingModels.find(m => m.id === modelId);
        if (pm) {
          const metadata = getDraftMetadata(draft);
          const deliveryDateStr = deliveryDate || metadata?.deliveryDate;
          if (deliveryDateStr) {
            const delivery = deliveryDateStr.split('T')[0];
            const start = pm.start_date?.split('T')[0];
            const end = pm.end_date?.split('T')[0];
            if (start && start > delivery) expiredModel = true;
            if (end && end < delivery) expiredModel = true;
          }
        }
      }

      if (isB2CClient && (!resolvedModelId || expiredModel)) {
        const hogarModel = pricingModels.find(m => m.name === 'Clientes Hogar');
        resolvedModelId = hogarModel?.id || null;
      }

      if (resolvedModelId && allModelPrices[resolvedModelId]) {
        const pr = allModelPrices[resolvedModelId][productId];
        if (pr !== undefined && pr !== null) {
          basePrice = pr;
          foundBase = true;
        }
      }
    }

    // SPEC.md Secc. 7.2: Inmunidad Contractual - Campañas aplican a catálogo/modelos, NO a SKUs congelados en Acuerdo Comercial
    if (!isFromAgreement && effectiveClientId && campaigns.length > 0) {
      const metadata = getDraftMetadata(draft);
      const deliveryDateStr = deliveryDate || metadata?.deliveryDate;
      const delivery = deliveryDateStr ? deliveryDateStr.split('T')[0] : getBogotaDateString();

      // Find targets mapping this client/parent to active campaigns
      const clientTargets = campaignTargets.filter(t => t.profile_id === effectiveClientId);
      const clientCampaignIds = clientTargets.map(t => t.campaign_id);

      // Find active campaigns that are currently valid on the delivery date
      const activeCamps = campaigns.filter(c => {
        if (!clientCampaignIds.includes(c.id)) return false;
        if (c.status !== 'active') return false;
        const start = c.start_date?.split('T')[0];
        const end = c.end_date?.split('T')[0];
        if (start && start > delivery) return false;
        if (end && end < delivery) return false;
        return true;
      });

      if (activeCamps.length > 0) {
        const activeCampIds = activeCamps.map(c => c.id);
        // Find campaign items for this product
        const items = campaignItems.filter(item => item.product_id === productId && activeCampIds.includes(item.campaign_id));
        
        if (items.length > 0) {
          const item = items[0];
          const camp = activeCamps.find(c => c.id === item.campaign_id);
          if (camp) {
            if (camp.type === 'fixed_price') {
              return item.adjustment_value;
            } else if (camp.type === 'margin_adjustment') {
              return basePrice * (1 + item.adjustment_value / 100);
            }
          }
        }
      }
    }

    return basePrice;
  };
  const handleToggleEdit = async () => {
    if (isEditing) {
      setSaving(true);
      try {
        const rawMetaItem = selectedDraft.extracted_items?.find((i: any) => i.isMetadata) || { isMetadata: true };
      const metaItem = { ...rawMetaItem };
      delete (metaItem as any).debug_payload;
        const selectedProfile = profiles.find(p => p.id === selectedDraft.profile_id);
        const updatedMetaItem = {
          ...metaItem,
          address: editableAddress,
          deliverySlot: editableDeliverySlot || null,
          deliveryDate: deliveryDate,
          priceList: priceList,
          orderDocument: orderDocument,
          purchaseOrder: purchaseOrder,
          latitude: draftCoordinates?.lat || metaItem.latitude || null,
          longitude: draftCoordinates?.lng || metaItem.longitude || null,
          nit: selectedProfile ? selectedProfile.nit : metaItem.nit,
          phone: selectedProfile ? selectedProfile.phone : metaItem.phone,
          clientType: selectedProfile ? selectedProfile.role : metaItem.clientType
        };
        const updatedExtractedItems = [
          updatedMetaItem,
          ...editableItems.map(serializeDraftItemForStorage)
        ];

        const { error } = await supabase
          .from('order_drafts')
          .update({ 
            extracted_items: updatedExtractedItems,
            profile_id: selectedDraft.profile_id,
            client_detected_name: selectedDraft.client_detected_name
          })
          .eq('id', selectedDraft.id);

        if (error) throw error;
        
        setSelectedDraft((prev: any) => ({
          ...prev,
          profile_id: selectedDraft.profile_id,
          client_detected_name: selectedDraft.client_detected_name,
          extracted_items: updatedExtractedItems
        }));
        setDrafts(prev => prev.map(d => d.id === selectedDraft.id ? { 
          ...d, 
          profile_id: selectedDraft.profile_id,
          client_detected_name: selectedDraft.client_detected_name,
          extracted_items: updatedExtractedItems 
        } : d));
        showToast('Borrador de pedido guardado exitosamente.', 'success');
      } catch (e: any) {
        console.warn('Error saving edits:', e?.message || e);
        showToast('Error al guardar las modificaciones del borrador: ' + (e?.message || e), 'error');
        return;
      } finally {
        setSaving(false);
      }
    }
    setIsEditing(!isEditing);
  };

  const handleDeleteSpecificRow = (index: number, rowId?: string) => {
    const resolvedIdx = rowId ? editableItems.findIndex(it => it.id === rowId) : index;
    const targetIdx = resolvedIdx >= 0 ? resolvedIdx : index;
    const itemToDelete = editableItems[targetIdx];
    if (!itemToDelete) return;
    
    const prodName = itemToDelete.originalName || itemToDelete.name || 'Producto';
    const idToDelete = rowId || itemToDelete.id;
    setRecentlyDeletedItems(prev => [...prev, prodName]);
    setEditableItems(prev => prev.filter((it, idx) => (idToDelete ? it.id !== idToDelete : idx !== targetIdx)));
    setSelectedRowIndices(prev => prev.filter(idx => idx !== targetIdx).map(idx => idx > targetIdx ? idx - 1 : idx));
    showToast(`"${prodName}" eliminado de la orden`, 'info');
  };

  const handleBatchDelete = () => {
    if (selectedRowIndices.length === 0) return;
    const namesToDelete = selectedRowIndices.map(idx => {
      const item = editableItems[idx];
      if (!item) return '';
      const mProd = products.find(p => p.id === item.matched_product_id);
      return mProd ? mProd.name : (item.searchQuery || item.originalName || 'Producto sin nombre');
    }).filter(Boolean);

    setDeleteConfirm({
      isOpen: true,
      step: 1,
      productName: namesToDelete.join(', '),
      onConfirmNotify: async () => {
        setSaving(true);
        try {
          const updatedDeleted = [...recentlyDeletedItems, ...namesToDelete];
          setRecentlyDeletedItems(updatedDeleted);

          const remainingItems = editableItems.filter((_, idx) => !selectedRowIndices.includes(idx));
          setEditableItems(remainingItems);
          setSelectedRowIndices([]);

          const emailItems = remainingItems.map(itm => {
            const mProd = products.find(p => p.id === itm.matched_product_id);
            return {
              productName: mProd ? mProd.name : (itm.searchQuery || itm.originalName || 'No especificado'),
              quantity: itm.quantity,
              unitPrice: mProd ? (contractPrices[mProd.id] || 0) : 0,
              unitOfMeasure: itm.unit || (mProd ? mProd.unit_of_measure : 'und')
            };
          });

          const metaItem = selectedDraft.extracted_items?.find((itm: any) => itm.isMetadata) || { isMetadata: true };
          const dbItems = [
            { ...metaItem, deliveryDate: deliveryDate },
            ...remainingItems.map(serializeDraftItemForStorage)
          ];

          const res = await fetch('/api/orders/notify-deleted-item', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              draftId: selectedDraft.id,
              deletedItem: updatedDeleted,
              sourceEmail: selectedDraft.source_email,
              clientName: selectedDraft.client_detected_name || 'Cliente',
              dbItems,
              emailItems
            })
          });

          await safeFetchJson(res);

          setRecentlyDeletedItems([]);
          setSelectedDraft((prev: any) => ({
            ...prev,
            extracted_items: dbItems
          }));
          setDrafts(prev => prev.map(d => d.id === selectedDraft.id ? { ...d, extracted_items: dbItems } : d));
          showToast('Productos eliminados y novedades notificadas por correo.', 'success');
        } catch (err: any) {
          console.warn('Error deleting and notifying:', err);
          showToast(`Error al notificar al cliente: ${err.message || 'Error de conexión'}`, 'error');
        } finally {
          setSaving(false);
        }
      },
      onConfirmOnlyDelete: async () => {
        const updatedDeleted = [...recentlyDeletedItems, ...namesToDelete];
        setRecentlyDeletedItems(updatedDeleted);
        
        const remainingItems = editableItems.filter((_, idx) => !selectedRowIndices.includes(idx));
        setEditableItems(remainingItems);
        setSelectedRowIndices([]);
        showToast('Productos eliminados de la lista (novedades pendientes de notificar).', 'success');
      }
    });
  };

  /**
   * Abre el modal liviano para reasignar la fecha de entrega y la bandeja operativa de un borrador
   */
  const handleOpenReassignDateModal = (draft: any, e: React.MouseEvent) => {
    e.stopPropagation();
    const meta = getDraftMetadata(draft);
    // Tomar la fecha de entrega existente, o por defecto mañana
    const currentDelivery = meta.deliveryDate || getNextBogotaDateStr(1);
    setReassignModalDraft(draft);
    setReassignTargetDeliveryDate(currentDelivery);
  };

  /**
   * Confirma la reasignación de fecha en BD y actualiza el estado local
   */
  const handleConfirmReassignDate = async () => {
    if (!reassignModalDraft || !reassignTargetDeliveryDate) return;
    setIsSavingReassignDate(true);

    try {
      // 1. Calcular la fecha operativa de bandeja (T-1, día hábil anterior a la entrega)
      const opDateStr = getOperationalDateFromDelivery(reassignTargetDeliveryDate);

      // 2. Extraer o actualizar los metadatos en extracted_items
      const rawItems = Array.isArray(reassignModalDraft.extracted_items) ? [...reassignModalDraft.extracted_items] : [];
      let metaIdx = rawItems.findIndex((x: any) => x && x.isMetadata);

      let updatedMeta: any;
      if (metaIdx >= 0) {
        updatedMeta = {
          ...rawItems[metaIdx],
          deliveryDate: reassignTargetDeliveryDate,
          targetOperationalDate: null,
          dateReassignedAt: new Date().toISOString()
        };
        rawItems[metaIdx] = updatedMeta;
      } else {
        updatedMeta = {
          isMetadata: true,
          deliveryDate: reassignTargetDeliveryDate,
          targetOperationalDate: null,
          dateReassignedAt: new Date().toISOString()
        };
        rawItems.unshift(updatedMeta);
      }

      // 3. Persistir en la tabla order_drafts en Supabase
      const { error } = await supabase
        .from('order_drafts')
        .update({
          extracted_items: rawItems
        })
        .eq('id', reassignModalDraft.id);

      if (error) {
        throw new Error('Error al actualizar fecha en base de datos: ' + error.message);
      }

      // 4. Actualizar estado en memoria
      const updatedDraft = {
        ...reassignModalDraft,
        extracted_items: rawItems
      };

      setDrafts(prev => prev.map(d => d.id === reassignModalDraft.id ? updatedDraft : d));
      if (selectedDraft?.id === reassignModalDraft.id) {
        setSelectedDraft(updatedDraft);
        setDeliveryDate(reassignTargetDeliveryDate);
      }

      showToast(`Fecha de entrega actualizada para el ${reassignTargetDeliveryDate}. Recuerda aprobar el pedido para dejarlo en firme.`, 'success');
      setReassignModalDraft(null);
    } catch (err: any) {
      console.error('Error reasignando fecha:', err);
      showToast(err.message || 'Error al reasignar fecha', 'error');
    } finally {
      setIsSavingReassignDate(false);
    }
  };

  const fetchAliases = async () => {
    try {
      const { data } = await supabase.from('app_settings').select('value').eq('key', 'ai_product_aliases').single();
      if (data && data.value) {
        const rawAliases = typeof data.value === 'string' ? JSON.parse(data.value) : data.value;
        setAliases(normalizeAliasesMap(rawAliases));
      }
    } catch (e) {
      console.error('Error fetching aliases', e);
    }
  };

  const mergeDraftCollections = (collections: any[][]) => {
    const map = new Map<string, any>();
    for (const list of collections) {
      for (const row of list) {
        if (row?.id && !map.has(row.id)) {
          map.set(row.id, row);
        }
      }
    }
    return Array.from(map.values()).sort(
      (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
    );
  };

  const loadActiveTabArchive = async (status: string, append = false) => {
    if (status !== 'approved' && status !== 'rejected' && status !== 'all') {
      setHasMoreTabRows(false);
      return;
    }
    if (append) setLoadingMoreTabRows(true);
    try {
      if (status === 'approved' || status === 'all') {
        const nextOffset = append ? approvedOffset : 0;
        const res = await fetchDraftsByStatusPage(supabase, 'approved', 200, nextOffset);
        setApprovedOffset(nextOffset + res.rows.length);
        setHasMoreTabRows(status === 'approved' ? res.hasMore : false);
        setDrafts((prev) => mergeDraftCollections(append ? [prev, res.rows] : [prev.filter((d) => d.status === 'pending'), res.rows]));
      }
      if (status === 'rejected' || status === 'all') {
        const nextOffset = append ? rejectedOffset : 0;
        const res = await fetchDraftsByStatusPage(supabase, 'rejected', 200, nextOffset);
        setRejectedOffset(nextOffset + res.rows.length);
        if (status === 'rejected') setHasMoreTabRows(res.hasMore);
        setDrafts((prev) => mergeDraftCollections([prev, res.rows]));
      }
    } catch (err) {
      console.error('Error loading archive tab drafts:', err);
    } finally {
      if (append) setLoadingMoreTabRows(false);
    }
  };

  const triggerHostingerDrain = () => {
    fetch('/api/orders/sync-hostinger', { method: 'POST' })
      .then((res) => res.json())
      .then(async (syncData) => {
        if (syncData?.ingestedCount > 0) {
          const [pendingRows, counts] = await Promise.all([
            fetchPendingDraftsComplete(supabase),
            fetchDraftTabCounts(supabase),
          ]);
          setDrafts((prev) => mergeDraftCollections([pendingRows, prev.filter((d) => d.status !== 'pending')]));
          setDbTabCounts(counts);
        }
        if (syncData?.hasMoreInMailbox) {
          if (drainTimerRef.current) clearTimeout(drainTimerRef.current);
          drainTimerRef.current = setTimeout(() => {
            triggerHostingerDrain();
          }, 22_000);
        }
      })
      .catch(() => {});
  };

  const fetchDrafts = async (quiet = false) => {
    if (fetchDraftsInFlightRef.current) return;
    fetchDraftsInFlightRef.current = true;
    if (!quiet) setLoading(true);
    try {
      // Escenario 671: Evita tormenta multi-pestaña/Realtime (solo dispara sync en carga inicial o refresco manual)
      if (!quiet) {
        triggerHostingerDrain();
      }

      const activeTab = selectedStatusRef.current;
      const [pendingRows, counts] = await Promise.all([
        fetchPendingDraftsComplete(supabase),
        fetchDraftTabCounts(supabase),
      ]);

      let archiveRows: any[] = [];
      let moreArchive = false;
      if (activeTab === 'approved' || activeTab === 'all') {
        const aPage = await fetchDraftsByStatusPage(supabase, 'approved', 200, 0);
        archiveRows = [...archiveRows, ...aPage.rows];
        setApprovedOffset(aPage.rows.length);
        if (activeTab === 'approved') moreArchive = aPage.hasMore;
      }
      if (activeTab === 'rejected' || activeTab === 'all') {
        const rPage = await fetchDraftsByStatusPage(supabase, 'rejected', 200, 0);
        archiveRows = [...archiveRows, ...rPage.rows];
        setRejectedOffset(rPage.rows.length);
        if (activeTab === 'rejected') moreArchive = rPage.hasMore;
      }

      setDbTabCounts(counts);
      setHasMoreTabRows(moreArchive);
      setDrafts(mergeDraftCollections([pendingRows, archiveRows]));
    } catch (err: any) {
      console.error('Error fetching drafts:', err);
    } finally {
      fetchDraftsInFlightRef.current = false;
      if (!quiet) setLoading(false);
    }
  };

  useEffect(() => {
    if (selectedStatus === 'pending') {
      setHasMoreTabRows(false);
      return;
    }
    loadActiveTabArchive(selectedStatus, false);
  }, [selectedStatus]);

  useEffect(() => {
    const q = searchQuery.trim();
    if (q.length < 2) {
      setServerSearchResults(null);
      setIsServerSearching(false);
      return;
    }
    let cancelled = false;
    setIsServerSearching(true);
    const timer = setTimeout(async () => {
      try {
        const rows = await searchOrderDraftsServer(supabase, q, 150);
        if (!cancelled) setServerSearchResults(rows);
      } catch (err) {
        if (!cancelled) console.error('Error searching drafts on server:', err);
      } finally {
        if (!cancelled) setIsServerSearching(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [searchQuery]);

  const handleRestoreDraft = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const draftToRestore = drafts.find(d => d.id === id);
    if (!draftToRestore) return;

    setActionConfirm({
      isOpen: true,
      title: '¿Restaurar correo a Pendientes?',
      message: `¿Deseas devolver el correo "${cleanSubject(draftToRestore.email_subject) || draftToRestore.source_email}" a la bandeja de Pendientes para poder procesarlo?`,
      confirmText: 'Restaurar a Pendiente',
      cancelText: 'Cancelar',
      isDanger: false,
      onConfirm: async () => {
        try {
          const res = await fetch('/api/orders/reject-draft', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              draftId: id,
              action: 'restore'
            })
          });
          const data = await safeFetchJson(res);
          setDrafts(prev => prev.map(d => d.id === id ? {
            ...d,
            status: 'pending',
            extracted_items: data.extracted_items || d.extracted_items
          } : d));
          if (selectedDraft?.id === id) {
            setSelectedDraft((prev: any) => prev ? {
              ...prev,
              status: 'pending',
              extracted_items: data.extracted_items || prev.extracted_items
            } : null);
          }
          showToast('Correo restaurado a la bandeja de Pendientes.', 'success');
        } catch (err: any) {
          console.error('Error restoring draft:', err);
          showToast(err.message || 'Error al restaurar el correo.', 'error');
        }
      }
    });
  };

  const handleDelete = (id: string, e?: React.MouseEvent) => {
    if (e) e.stopPropagation();
    const draftToModify = drafts.find(d => d.id === id) || (selectedDraft?.id === id ? selectedDraft : null);
    if (!draftToModify) return;

    const meta = getDraftMetadata(draftToModify);
    if (draftToModify.status === 'approved' || Boolean(meta.orderId)) {
      showToast('Protección activa: No se puede rechazar un correo que ya fue convertido en pedido.', 'error');
      return;
    }

    if (draftToModify.status === 'rejected') {
      handleRestoreDraft(id, e);
      return;
    }

    const rawItems = getDraftItems(draftToModify);
    const activeRawItems = (selectedDraft?.id === id ? editableItems : rawItems).filter((itm: any) => !itm.isDeleted && !itm.isMetadata);
    const matchedCount = activeRawItems.filter((itm: any) => Boolean(itm.matched_product_id || (itm.originalName && findMatchedProduct(itm.originalName)))).length;
    const draftTotals = draftTotalsMap.get(id);
    const estimatedTotal = selectedDraft?.id === id ? totalPayable : (draftTotals?.total || 0);
    const addressStr = (selectedDraft?.id === id ? editableAddress : meta.address) || 'No detectada';

    setRejectReason(activeRawItems.length === 0 ? 'no_es_pedido' : '');
    setRejectModal({
      isOpen: true,
      draftId: id,
      address: addressStr,
      sourceEmail: draftToModify.source_email || '',
      totalValue: estimatedTotal,
      subject: cleanSubject(draftToModify.email_subject) || 'Sin Asunto',
      itemsCount: activeRawItems.length,
      matchedItemsCount: matchedCount,
      draftObj: draftToModify
    });
  };

  const triggerGeocoding = (addressVal: string) => {
    if (addressVal && addressVal !== 'No detectado') {
      setGeocoding(true);
      setDraftCoordinates(null);
      fetch(`/api/geocode?address=${encodeURIComponent(addressVal)}&city=Bogotá`)
        .then(async res => {
          const text = await res.text();
          try {
            const data = JSON.parse(text);
            if (!res.ok) throw new Error(data.error || `Error (${res.status})`);
            return data;
          } catch {
            if (!res.ok) throw new Error(text || `Error (${res.status})`);
            throw new Error('Respuesta no válida del geocodificador');
          }
        })
        .then(data => {
          if (data.status === 'OK' && data.results && data.results.length > 0) {
            const loc = data.results[0].geometry.location;
            setDraftCoordinates({ lat: loc.lat, lng: loc.lng });
          }
        })
        .catch(err => console.error("Geocode error", err))
        .finally(() => setGeocoding(false));
    } else {
      setDraftCoordinates(null);
      setGeocoding(false);
    }
  };

  useEffect(() => {
    if (selectedDraft) {
      const hydrationScopeKey = `${selectedDraft.id}::${selectedAttachmentIndex}`;
      const shouldHydrateForLoadedProducts = !lastHydratedHadProductsRef.current && products.length > 0;
      const isForcedRehydrate = forceRehydrateRef.current;

      // Idempotencia absoluta: si es el mismo borrador y mismo adjunto ya hidratado (por ejemplo tras
      // handleApprove, handleToggleEdit, handleSelectClientProfile, handleBatchDelete o handleSendManualReceipt),
      // NO reiniciar ni re-convertir editableItems para evitar saltos o borrado de ediciones manuales.
      if (
        lastHydratedScopeKeyRef.current === hydrationScopeKey &&
        !shouldHydrateForLoadedProducts &&
        !isForcedRehydrate
      ) {
        return;
      }

      lastHydratedScopeKeyRef.current = hydrationScopeKey;
      lastHydratedHadProductsRef.current = products.length > 0;
      forceRehydrateRef.current = false;

      const isNewDraft = lastDraftIdRef.current !== selectedDraft.id;
      lastDraftIdRef.current = selectedDraft.id;
      setIsEditing(true);
      const meta = getDraftMetadata(selectedDraft);
      const currentAtt = meta.attachments && Array.isArray(meta.attachments) ? meta.attachments[selectedAttachmentIndex] : null;
      const matchedProfile = profiles.find(p => p.id === selectedDraft.profile_id);
      
      if (matchedProfile && matchedProfile.address) {
        const cleanBaseAddress = matchedProfile.address
          .replace(/(?:,\s*Bogot[aá](?:\s*D\.?C\.?)?\s*,\s*Cundinamarca)+/gi, '')
          .replace(/(?:,\s*Bogot[aá](?:\s*D\.?C\.?)?)+$/gi, '')
          .replace(/(?:,\s*Cundinamarca)+$/gi, '')
          .trim();
        setEditableAddress(cleanBaseAddress);
      } else {
        setEditableAddress(meta.address || '');
      }
      
      setEditableClientName(selectedDraft.client_detected_name || '');
      setEditableClientPhone(meta.phone && meta.phone !== 'No detectado' ? meta.phone : '');
      setEditableClientNit(meta.nit && meta.nit !== 'No detectado' ? meta.nit : '');
      setEditableClientEmail(matchedProfile?.email || matchedProfile?.contact_email || (selectedDraft.source_email && !selectedDraft.source_email.includes('@frufresco.com') ? selectedDraft.source_email : ''));
      setEditableClientType(meta.clientType || 'b2c_client');
      
      if (meta.latitude && meta.longitude) {
        setDraftCoordinates({ lat: meta.latitude, lng: meta.longitude });
      } else {
        triggerGeocoding(meta.address);
      }
      
      // Initialize editable items with all products consolidated (Poka-Yoke Escenario 433 SDD: purgar filas con cantidad <= 0 o vacías)
      const rawItems = getDraftItems(selectedDraft).filter((it: any) => {
        if (!it || it.isDeleted || it.isMetadata) return false;
        const q = parseFloat(String(it.quantity !== undefined && it.quantity !== null && it.quantity !== '' ? it.quantity : (it.originalQuantity || 0)).replace(',', '.'));
        return !isNaN(q) && q > 0;
      });
      const initialEdits = rawItems.map((item: any) => {
        let cleanName = item.originalName || item.name || '';
        const rawOriginalName = cleanName;
        if (cleanName) {
          cleanName = cleanName
            .replace(/^[0-9]+(?:[\.,][0-9]+)?(?:\s*(?:kg|kls?|kilos?|g|gr|gramos?|litros?|l|lbs?|libras?|unidades?|uds?|unds?|paquetes?))?\s+(?:de\s+)?/i, '')
            .replace(/^(libras?\s+de\s+|libra\s+de\s+|unidades?\s+de\s+|litros?\s+de\s+|paquetes?\s+de\s+)/i, '')
            .trim();
        }

        let matchedId = item.matched_product_id || null;
        
        // Si el ítem no viene previamente emparejado, buscar en preferencias de memoria o predicción
        if (!matchedId && typeof window !== 'undefined') {
          const clientName = selectedDraft.client_detected_name || 'default';
          const prefKey = `frufresco_pref_${clientName}_${cleanName}`;
          const savedPrefId = localStorage.getItem(prefKey);
          if (savedPrefId) {
            matchedId = savedPrefId;
          }
        }

        if (!matchedId) {
          const matchedProd = findMatchedProduct(cleanName);
          if (matchedProd) matchedId = matchedProd.id;
        }
        const prod = products.find(p => p.id === matchedId);
        const productConversions = prod ? conversions.filter(c => c.product_id === prod.id) : [];

        // Poka-Yoke Escenario 433 SDD: Erradicar fallback ciego item.quantity || 1
        const rawItemQty = item.quantity !== undefined && item.quantity !== null && item.quantity !== ''
          ? parseFloat(String(item.quantity).replace(',', '.'))
          : 0;
        const initialQty = isNaN(rawItemQty) ? 0 : rawItemQty;
        const rawOrigQty = item.originalQuantity !== undefined && item.originalQuantity !== null && item.originalQuantity !== ''
          ? parseFloat(String(item.originalQuantity).replace(',', '.'))
          : null;

        const isAlreadyNormalizedSameProduct = Boolean(
          item._conversionApplied && prod && (!item.matched_product_id || matchedId === item.matched_product_id)
        );
        const baseQty = isAlreadyNormalizedSameProduct
          ? initialQty
          : (rawOrigQty !== null && !isNaN(rawOrigQty) ? rawOrigQty : initialQty);

        const conv = resolveCanonicalConversion({
          rawName: rawOriginalName,
          rawDocumentUnit: item.rawDocumentUnit !== undefined ? item.rawDocumentUnit : (item.originalUnit ?? item.unit ?? null),
          currentUnit: item.unit,
          observations: item.initial_observations || item.observations || '',
          quantity: baseQty,
          product: prod,
          productConversions,
          alreadyNormalized: isAlreadyNormalizedSameProduct,
          isManuallyEditedQty: Boolean(item.isManuallyEditedQty),
        });

        const baseQtyForBadge = isAlreadyNormalizedSameProduct && rawOrigQty !== null && !isNaN(rawOrigQty)
          ? rawOrigQty
          : conv.originalQty;
        const baseUnitForBadge = isAlreadyNormalizedSameProduct && item.originalUnit
          ? item.originalUnit
          : conv.originalUnit;

        return {
            ...item,
            id: item.id || crypto.randomUUID(),
            deliveryDate: (item.deliveryDate && /^\d{4}-\d{2}-\d{2}$/.test(item.deliveryDate) && item.deliveryDate >= minDeliveryDate) ? item.deliveryDate : null,
            originalName: cleanName,
            rawDocumentUnit: conv.rawDocumentUnit,
            originalQuantity: baseQtyForBadge,
            quantity: conv.billingQty,
            conversion_factor: 1,
            originalUnit: baseUnitForBadge,
            _conversionApplied: Boolean(prod),
            isManuallyEditedQty: Boolean(item.isManuallyEditedQty),
            unitReviewConfirmed: Boolean(item.unitReviewConfirmed),
            needsUnitReview: item.unitReviewConfirmed ? false : Boolean(conv.needsUnitReview || item.needsUnitReview),
            unitReviewReason: conv.unitReviewReason || item.unitReviewReason || null,
            reviewPackWeightKg: conv.reviewPackWeightKg ?? item.reviewPackWeightKg ?? null,
            originalMatchedProductId: matchedId,
            matched_product_id: matchedId,
            isConfirmed: item.isConfirmed || Boolean(item.matched_product_id),
            name: prod ? prod.name : cleanName,
            searchQuery: prod ? `${prod.name} (${getAccountingIdDisplay(prod)})` : '',
            skuQuery: prod?.sku || '',
            unit: conv.billingUnit,
            ...(() => {
              let extraDescription = '';
              if (prod && prod.name) {
                const origClean = rawOriginalName.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, "").trim();
                const prodClean = prod.name.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9\s]/g, "").trim();
                const origWords = origClean.split(/\s+/).filter(w => w.length > 0);
                const prodWords = prodClean.split(/\s+/).filter(w => w.length > 0);
                const extraWords = origWords.filter(w => !prodWords.includes(w) && !['de', 'para', 'con', 'el', 'la', 'los', 'las', 'un', 'una', 'en'].includes(w));
                extraDescription = extraWords.join(' ');
              }
              let baseObs = String(item.initial_observations || item.observations || '');
              if (conv.sanitizedPoisonedLibra) {
                baseObs = baseObs.replace(/Solicitado en Libras\.?/gi, '').trim();
              }
              const mergedObsRaw = dedupeObservationsPreservingNegations(baseObs, extraDescription);
              let finalObservations = mergedObsRaw;
              const unifiedSearchText = `${rawOriginalName} ${mergedObsRaw}`;
              const autoSelectedOptions: Record<string, any> = { ...(item.selected_options || {}) };
              const variantOptionsList = extractVariantOptionGroups(prod);

              if (variantOptionsList.length > 0) {
                variantOptionsList.forEach((v) => {
                  if (Array.isArray(v.options)) {
                    for (const optVal of v.options) {
                      const matchResult = matchVariantOption(unifiedSearchText, String(optVal));
                      if (matchResult.matched) {
                        if (!autoSelectedOptions[v.name]) {
                          autoSelectedOptions[v.name] = optVal;
                        }
                        const obsMatch = matchVariantOption(finalObservations, String(optVal));
                        if (obsMatch.matched) {
                          finalObservations = removePositiveMatchSpan(finalObservations, obsMatch.matchStart, obsMatch.matchEnd);
                        }
                        break;
                      }
                    }
                  }
                });
              }

              const guardedOptions = applyRipenessPreferenceGuard({
                selectedOptions: autoSelectedOptions,
                searchText: unifiedSearchText,
              });

              return {
                observations: finalObservations,
                selected_options: guardedOptions,
              };
            })()
        };
      });
      setEditableItems(initialEdits);

      // Chequeo proactivo post-ingesta / carga de borrador: Disparar modal ante duplicados emparejados (Escenario 414 SDD)
      if (isNewDraft) {
        const seenMap = new Map<string, number>();
        for (let i = 0; i < initialEdits.length; i++) {
          const it = initialEdits[i];
          if (!it || it.isDeleted || it.isMetadata || !it.matched_product_id) continue;
          const cleanLabel = (it.variant_label || '').trim().toLowerCase();
          const cleanUnit = (it.unit || it.originalUnit || 'Kg').trim().toLowerCase();
          const key = `${it.matched_product_id}_${cleanLabel}_${cleanUnit}`;
          if (seenMap.has(key)) {
            const firstIdx = seenMap.get(key)!;
            const duplicateProduct = products.find(p => p.id === it.matched_product_id) || {
              id: it.matched_product_id,
              name: it.name || it.originalName || 'Producto'
            };
            setDuplicateMatchConfirm({
              isOpen: true,
              product: duplicateProduct,
              rowIndex: i,
              duplicateIndex: firstIdx,
              rowId: it.id,
              duplicateId: initialEdits[firstIdx]?.id
            });
            break;
          }
          seenMap.set(key, i);
        }
      }

      const computedSlot = getDeliverySlotFromLogistics(matchedProfile?.logistics_data);
      if (isNewDraft) {
        setEditableDeliverySlot(computedSlot || currentAtt?.deliverySlot || meta.deliverySlot || '');
        if (meta.priceList) {
          setPriceList(meta.priceList);
        } else if (matchedProfile) {
          const activeAgreement = resolveActiveAgreementForClient(matchedProfile.id, matchedProfile.parent_id, matchedProfile);
          if (activeAgreement) {
            setPriceList(activeAgreement.model_snapshot_name || formatAgreementNumber(activeAgreement.quote_number, activeAgreement.start_date));
          } else {
            const parentProfile = matchedProfile.parent_id ? profiles.find(p => p.id === matchedProfile.parent_id) : null;
            const isB2CMatched = matchedProfile.role === 'b2c_client';
            const isGiftMatched = isGiftRemissionProfile(matchedProfile, parentProfile);
            if (!isB2CMatched && !isGiftMatched) {
              setPriceList('Sin Acuerdo (Remisión $0)');
            } else {
              const resolvedModelId = matchedProfile.pricing_model_id || parentProfile?.pricing_model_id || null;
              const pm = resolvedModelId ? pricingModels.find(m => m.id === resolvedModelId) : null;
              const hogarModel = pricingModels.find(m => m.name === 'Clientes Hogar');
              setPriceList(pm ? pm.name : (hogarModel ? hogarModel.name : 'Clientes Hogar'));
            }
          }
        } else {
          setPriceList('');
        }
        setOrderDocument(meta.orderDocument || 'Remisión');
        const detectedPo = (meta as any)?.purchaseOrder 
          || (meta as any)?.purchase_order 
          || (meta as any)?.po_number 
          || (meta as any)?.poNumber
          || (selectedDraft as any)?.client_po_number 
          || (selectedDraft as any)?.po_number 
          || (selectedDraft as any)?.purchase_order 
          || (Array.isArray(selectedDraft.extracted_items) ? selectedDraft.extracted_items.find((i: any) => i.purchase_order)?.purchase_order : '') 
          || extractPoFallback(selectedDraft.email_subject || '')
          || extractPoFallback(selectedDraft.email_body || '')
          || '';
        setPurchaseOrder(detectedPo);
      } else {
        if (currentAtt && currentAtt.deliverySlot) {
          setEditableDeliverySlot(currentAtt.deliverySlot);
        } else if (!editableDeliverySlot || editableDeliverySlot.trim() === '' || editableDeliverySlot.trim() === '--:--') {
          setEditableDeliverySlot(computedSlot || meta.deliverySlot || '');
        }
        
        if (!priceList && meta.priceList) {
          setPriceList(meta.priceList);
        }
        const detectedPo = (meta as any)?.purchaseOrder 
          || (meta as any)?.purchase_order 
          || (meta as any)?.po_number 
          || (meta as any)?.poNumber
          || (selectedDraft as any)?.client_po_number 
          || (selectedDraft as any)?.po_number 
          || (selectedDraft as any)?.purchase_order 
          || (Array.isArray(selectedDraft.extracted_items) ? selectedDraft.extracted_items.find((i: any) => i.purchase_order)?.purchase_order : '') 
          || extractPoFallback(selectedDraft.email_subject || '')
          || extractPoFallback(selectedDraft.email_body || '')
          || '';
        if (!purchaseOrder && detectedPo) {
          setPurchaseOrder(detectedPo);
        }
      }
      const docDate = currentAtt?.deliveryDate || meta?.deliveryDate || '';
      const allowedDays = matchedProfile?.logistics_data?.allowed_days || matchedProfile?.logistics_data?.days;
      let initialDateStr = '';
      let nextSource: 'email' | 'frequency_suggested' | 'manual' | 'default' = 'default';
      // Escenario 502 SDD: El mensaje manda. Jamás sobreescribir silenciosamente docDate con allowed_days.
      if (docDate && /^\d{4}-\d{2}-\d{2}$/.test(docDate) && docDate >= minDeliveryDate) {
        initialDateStr = docDate;
        nextSource = 'email';
      } else if (allowedDays && allowedDays.length > 0) {
        initialDateStr = getNextAllowedDeliveryDate(minDeliveryDate, allowedDays);
        nextSource = 'frequency_suggested';
      } else {
        initialDateStr = minDeliveryDate;
        nextSource = 'default';
      }
      dateDecisionTraceRef.current = null;
      setDeliveryDateSourcePhrase((meta as any)?.deliveryDateSourcePhrase || null);
      setDeliveryDateSource(nextSource);
      setDeliveryDate(initialDateStr);
    } else {
      lastHydratedScopeKeyRef.current = null;
      lastHydratedHadProductsRef.current = false;
      forceRehydrateRef.current = false;
      setDraftCoordinates(null);
      setGeocoding(false);
      setEditableItems([]);
      setEditableClientName('');
      setEditableClientPhone('');
      setEditableClientNit('');
      setEditableClientEmail('');
      setEditableClientType('b2c_client');
      setEditableDeliverySlot('');
      setPriceList('');
      setOrderDocument('Remisión');
      setPurchaseOrder('');
      setDeliveryDate(minDeliveryDate);
    }
  }, [selectedDraft, products, aliases, conversions, profiles, selectedAttachmentIndex]);

  // Funciones de ayuda para extraer metadata (soportando ambas formas, DB column o JSON metadata)
  const getDraftItems = (draft: any) => {
    const raw = draft.extracted_items || [];
    if (!Array.isArray(raw)) return [];

    // Poka-Yoke Escenario 433 SDD: descartar filas con cantidad <= 0 o vacías
    const isValidItem = (i: any) => {
      if (!i || i.isDeleted || i.isMetadata) return false;
      const q = parseFloat(String(i.quantity !== undefined && i.quantity !== null && i.quantity !== '' ? i.quantity : (i.originalQuantity || 0)).replace(',', '.'));
      return !isNaN(q) && q > 0;
    };

    const directItems = raw.filter((i: any) => !i.isMetadata);
    if (directItems.length > 0) {
      const validDirect = directItems.filter(isValidItem);
      return validDirect.length > 0 ? validDirect : directItems;
    }
    const meta = raw.find((i: any) => i.isMetadata);
    if (meta?.attachments && Array.isArray(meta.attachments)) {
      if (typeof selectedAttachmentIndex === 'number' && meta.attachments[selectedAttachmentIndex]?.items?.length > 0) {
        const attItems = meta.attachments[selectedAttachmentIndex].items;
        const validAtt = attItems.filter(isValidItem);
        return validAtt.length > 0 ? validAtt : attItems;
      }
      const attWithItems = meta.attachments.find((att: any) => att?.items && Array.isArray(att.items) && att.items.length > 0);
      if (attWithItems) {
        const validAtt = attWithItems.items.filter(isValidItem);
        return validAtt.length > 0 ? validAtt : attWithItems.items;
      }
    }
    return [];
  };
  
  const getDraftMetadata = (draft: any) => {
    const raw = draft.extracted_items || [];
    const meta = Array.isArray(raw) ? raw.find((i: any) => i.isMetadata) : undefined;
    
    // Normalize and/or assume delivery slot based on metadata or email content
    let deliverySlot = meta?.deliverySlot || draft.delivery_slot || null;
    
    if (deliverySlot) {
      const lowerSlot = deliverySlot.toString().toLowerCase().trim();
      if (lowerSlot.includes('am') || lowerSlot.includes('mañana') || lowerSlot.includes('morning') || lowerSlot.includes('mñn') || lowerSlot.includes('7:00') || lowerSlot.includes('7:30') || lowerSlot.includes('8:00') || lowerSlot.includes('11:00') || lowerSlot.includes('11:50')) {
        deliverySlot = 'AM';
      } else if (lowerSlot.includes('pm') || lowerSlot.includes('tarde') || lowerSlot.includes('afternoon') || lowerSlot.includes('12:') || lowerSlot.includes('13:') || lowerSlot.includes('14:') || lowerSlot.includes('15:') || lowerSlot.includes('16:') || lowerSlot.includes('17:')) {
        deliverySlot = 'PM';
      } else if (lowerSlot.includes('cualquier') || lowerSlot.includes('todo') || lowerSlot.includes('any') || lowerSlot.includes('all')) {
        deliverySlot = 'Cualquier hora';
      } else {
        if (deliverySlot !== 'AM' && deliverySlot !== 'PM' && deliverySlot !== 'Cualquier hora') {
          deliverySlot = null;
        }
      }
    }
    
    if (!deliverySlot && draft.email_body) {
      const bodyLower = draft.email_body.toLowerCase();
      const address = (meta?.address || draft.extracted_address || '').toLowerCase();
      const clientName = (draft.client_detected_name || '').toLowerCase();
      
      if (address.includes('athan') || clientName.includes('athan') || address.includes('bosques') || clientName.includes('bosques')) {
        // "Bosques de Athan" schedule: 7:00am a 04:00pm -> Cualquier hora
        deliverySlot = 'Cualquier hora';
      } else if (address.includes('roma') || clientName.includes('roma') || address.includes('clínica') || clientName.includes('clínica')) {
        // "Clínica Roma" schedule: 7:30am a 8:00am y 11:00am a 11:50am -> AM
        deliverySlot = 'AM';
      } else {
        // General schedule or standard range check in email text
        if (bodyLower.includes('7:00 a 11:00') || bodyLower.includes('7:00am a 11:00am') || bodyLower.includes('7:00 a.m. a 11:00 a.m.') || bodyLower.includes('7:00 a 11:00 de la mañana')) {
          deliverySlot = 'AM';
        } else if (bodyLower.includes('7:00am a 04:00pm') || bodyLower.includes('7:00 am a 4:00 pm') || bodyLower.includes('7:00am a 4:00pm')) {
          deliverySlot = 'Cualquier hora';
        } else if (bodyLower.includes('7:30am a 8:00am') || bodyLower.includes('11:00am a 11:50am')) {
          deliverySlot = 'AM';
        } else if (bodyLower.includes('mañana') || bodyLower.includes('morning') || bodyLower.includes('am')) {
          deliverySlot = 'AM';
        } else if (bodyLower.includes('tarde') || bodyLower.includes('pm')) {
          deliverySlot = 'PM';
        }
      }
    }

    return {
      deliverySlot: deliverySlot || 'AM',
      address: meta?.address || draft.extracted_address || 'No detectado',
      phone: meta?.phone || draft.extracted_phone || 'No detectado',
      nit: meta?.nit || draft.extracted_nit || 'No detectado',
      clientName: meta?.clientName || draft.client_detected_name || null,
      clientType: meta?.clientType || draft.profiles?.role || 'b2c_client',
      deliveryDate: meta?.deliveryDate || null,
      targetOperationalDate: meta?.targetOperationalDate || null,
      attachmentUrl: meta?.attachmentUrl || meta?.attachments?.[0]?.url || null,
      attachmentName: meta?.attachmentName || meta?.attachments?.[0]?.name || null,
      attachments: meta?.attachments || (meta?.attachmentUrl ? [{ url: meta.attachmentUrl, name: meta.attachmentName || 'documento.pdf' }] : []),
      rejectReason: meta?.rejectReason || null,
      latitude: meta?.latitude || null,
      longitude: meta?.longitude || null,
      priceList: meta?.priceList || null,
      orderDocument: meta?.orderDocument || null,
      purchaseOrder: meta?.purchaseOrder || null,
      receiptEmailSent: meta?.receiptEmailSent || false,
      emailHtml: meta?.emailHtml || null,
      orderId: meta?.orderId || meta?.order_id || meta?.attachments?.[0]?.orderId || meta?.attachments?.[0]?.order_id || draft.order_id || null,
      orderNumber: (() => {
        if (draft.status !== 'approved' && !meta?.orderId && !draft.order_id) {
          return null;
        }
        const raw = meta?.orderNumber || meta?.order_number || meta?.attachments?.[0]?.orderNumber || meta?.attachments?.[0]?.order_number || draft.order_number;
        if (raw && !raw.startsWith('PED-') && !raw.includes('-')) return raw.replace(/^#/, '');
        if (draft.created_at && (meta?.orderId || draft.order_id)) {
          return getFriendlyOrderId({ created_at: draft.created_at, sequence_id: meta?.sequenceId || meta?.sequence_id, id: meta?.orderId || draft.order_id });
        }
        return raw ? raw.replace(/^#/, '') : null;
      })(),
      processedAt: meta?.processedAt || meta?.processed_at || meta?.attachments?.[0]?.processedAt || meta?.attachments?.[0]?.processed_at || draft.processed_at || draft.updated_at || null,
      ingestChannel: (meta?.ingestChannel || (draft.extracted_items && !Array.isArray(draft.extracted_items) ? draft.extracted_items.ingestChannel : null) || 'channel_1_2_legacy') as 'channel_3_co' | 'channel_1_2_legacy',
      seenInChannels: (Array.isArray(meta?.seenInChannels) && meta.seenInChannels.length > 0
        ? meta.seenInChannels
        : draft.extracted_items && !Array.isArray(draft.extracted_items) && Array.isArray(draft.extracted_items.seenInChannels)
          ? draft.extracted_items.seenInChannels
          : [meta?.ingestChannel || 'channel_1_2_legacy']) as Array<'channel_3_co' | 'channel_1_2_legacy'>,
      reconcilerLog: Array.isArray(meta?.reconcilerLog) ? meta.reconcilerLog : [],
      reconcilerVerdict: meta?.reconcilerVerdict || null,
      reconcilerFallback: Boolean(meta?.reconcilerFallback),
    };
  };

  const [showChannelLaserTooltip, setShowChannelLaserTooltip] = useState(false);

  // Telemetría de Emancipación de Canales (Escenario 397 — Barra Láser Horizontal de 3 Particiones en el Eje X)
  const channelTransitionTelemetry = useMemo(() => {
    const epochIso = process.env.NEXT_PUBLIC_CHANNEL_3_EPOCH || '2026-11-09T00:00:00-05:00';
    const epochMs = new Date(epochIso).getTime();

    // La telemetría responde reactivamente al selector de fecha activo del usuario:
    // - Si el usuario seleccionó una fecha específica (ej. 'Hoy' o fecha de calendario): evalúa exactamente los borradores de ese día.
    // - Si el usuario seleccionó 'Todas' (selectedDate === ''): evalúa el acumulado histórico global de la bandeja.
    const activeDateFilter = selectedDate ? selectedDate.trim() : '';

    const pool = drafts.filter((d: any) => {
      if (!d) return false;
      if (!Array.isArray(d.extracted_items)) return false; // Excluir [RAW_WEBHOOK] en vuelo
      if (String(d.client_detected_name || '').startsWith('[RAW_WEBHOOK]')) return false;

      if (activeDateFilter) {
        const createdStr = d.created_at
          ? new Date(d.created_at).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' })
          : '';
        return createdStr === activeDateFilter;
      }

      return true;
    });

    let countBlue = 0;   // Solo Canal 3 (@frufresco.co)
    let countPurple = 0; // Ambos canales (1-2 y 3 conciliados)
    let countRed = 0;    // Solo Canal 1-2 (@frufresco.com / puente Gmail)

    for (const d of pool) {
      const meta = getDraftMetadata(d);
      const channels = Array.isArray(meta.seenInChannels) && meta.seenInChannels.length > 0
        ? meta.seenInChannels
        : [meta.ingestChannel || 'channel_1_2_legacy'];

      const hasCh3 = channels.includes('channel_3_co');
      const hasCh12 = channels.includes('channel_1_2_legacy');

      if (hasCh3 && hasCh12) {
        countPurple++;
      } else if (hasCh3) {
        countBlue++;
      } else {
        countRed++;
      }
    }

    const total = countBlue + countPurple + countRed;
    const pctBlue = total > 0 ? Math.round((countBlue / total) * 100) : 0;
    const pctPurple = total > 0 ? Math.round((countPurple / total) * 100) : 0;
    const pctRed = total > 0 ? Math.max(0, 100 - pctBlue - pctPurple) : 0;

    // Estado de Hitos de Apagado Progresivo (Escenario 397 §4.3)
    // Estado C: 100% Azul -> Apagar Instrumento 4
    // Estado B: 0% Rojo (Azul + Violeta = 100%) -> Apagar Canales 1 y 2
    // Estado A: En Transición (Rojo > 0%)
    const milestoneState: 'STATE_A_TRANSITION' | 'STATE_B_SHUTDOWN_1_2' | 'STATE_C_SHUTDOWN_4' =
      total > 0 && countBlue === total
        ? 'STATE_C_SHUTDOWN_4'
        : total > 0 && countRed === 0
          ? 'STATE_B_SHUTDOWN_1_2'
          : 'STATE_A_TRANSITION';

    return {
      countBlue,
      countPurple,
      countRed,
      total,
      pctBlue,
      pctPurple,
      pctRed,
      milestoneState,
      epochIso,
    };
  }, [drafts, selectedDate, todayBogotaStr]);

  const findMatchedProduct = useCallback((originalName: string) => {
    if (!originalName) return null;

    const cleanName = normalizeAliasKey(originalName);
    if (matchCacheRef.current[cleanName] !== undefined) {
      return matchCacheRef.current[cleanName];
    }

    const result = (() => {
      const aliasMatch = aliases[cleanName];
      if (aliasMatch) {
        const prod = products.find(p => p.id === aliasMatch);
        if (prod) return prod;
      }

      const cleanText = (txt: string) => {
        return txt
          .toLowerCase()
          .normalize("NFD")
          .replace(/[\u0300-\u036f]/g, "")
          .replace(/[^a-z0-9\s]/g, "")
          .trim();
      };

      const originalClean = cleanText(originalName);
      const strippedClean = originalClean
        .replace(/\b\d+(?:[\.,]\d+)?\s*(?:kg|kls?|kilos?|g|gr|grs|gramos?|lbs?|libras?|unidades?|uds?|unds?|paquetes?|atados?|litros?|lt)\b/gi, '')
        .replace(/\b(?:kg|kls?|kilos?|g|gr|grs|gramos?|lbs?|libras?|unidades?|uds?|unds?|paquetes?|atados?|litros?|lt)\b/gi, '')
        .trim();

      // 1. Direct exact catalog match (full name or stripped name)
      const exact = products.find(p => {
        const pClean = cleanText(p.name);
        return pClean === originalClean || (strippedClean && pClean === strippedClean);
      });
      if (exact) return exact;

      // 2. Token based matching prioritized by shortest word difference
      const originalWords = (strippedClean || originalClean).split(/\s+/).filter(w => w.length > 1);
      let bestMatch: any = null;
      let highestScore = -999;

      for (const p of products) {
        const productClean = cleanText(p.name);
        const productWords = productClean.split(/\s+/).filter(w => w.length > 1);
        const sharedWords = originalWords.filter(w => productWords.includes(w));
        
        if (sharedWords.length > 0) {
          const extraWords = Math.abs(productWords.length - sharedWords.length);
          const score = sharedWords.length * 20 - extraWords * 5;
          if (score > highestScore) {
            highestScore = score;
            bestMatch = p;
          }
        }
      }

      if (bestMatch && highestScore >= 10) {
        return bestMatch;
      }

      if (originalClean.length >= 5 && !['tipo', 'para', 'con'].includes(originalClean)) {
        bestMatch = products.find((p: any) => {
          const productClean = cleanText(p.name);
          const pWords = productClean.split(/\s+/).filter(Boolean);
          return pWords.some((w: string) => w === originalClean || w.startsWith(originalClean));
        });
      }

      return bestMatch;
    })();

    matchCacheRef.current[cleanName] = result;
    return result;
  }, [products, aliases]);

  // --- INVOICE FLOATING APPROVAL MODAL ---
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [splitSpecialClose, setSplitSpecialClose] = useState<SplitSpecialCloseData | null>(null);
  const [paymentMethod, setPaymentMethod] = useState('contra_entrega');
  const [deliverySlot, setDeliverySlot] = useState('AM');
  const [confirmingOrder, setConfirmingOrder] = useState(false);
  const [sendConfirmationEmail, setSendConfirmationEmail] = useState(true);
  const [notifyClientOfModifications, setNotifyClientOfModifications] = useState(false);
  const [allowZeroPriceDispatch, setAllowZeroPriceDispatch] = useState<boolean>(false);

  const stateRef = useRef({
    isEditing,
    focusedRowIndex,
    products,
    editableItems,
    selectedDraft,
    showConfirmModal,
    activeEquivalenceRow,
    activeVariantRow,
    actionConfirm,
    deleteConfirm,
    duplicateMatchConfirm: null as any,
    obsModal,
    rejectModal,
    showShortcuts,
    selectedDraftIds,
    selectedProductForVariant: null as any,
    selectedRowForVariant: null as any,
    variantConfigProduct: null as any,
    manageConversionsProduct: null as any,
    customizingModalItem: null as any
  });

  useEffect(() => {
    stateRef.current = {
      isEditing,
      focusedRowIndex,
      products,
      editableItems,
      selectedDraft,
      showConfirmModal,
      activeEquivalenceRow,
      activeVariantRow,
      actionConfirm,
      deleteConfirm,
      duplicateMatchConfirm,
      obsModal,
      rejectModal,
      showShortcuts,
      selectedDraftIds,
      selectedProductForVariant,
      selectedRowForVariant,
      variantConfigProduct,
      manageConversionsProduct,
      customizingModalItem
    };
  }, [
    isEditing, focusedRowIndex, products, editableItems, selectedDraft, showConfirmModal,
    activeEquivalenceRow, activeVariantRow, actionConfirm, deleteConfirm, duplicateMatchConfirm, obsModal,
    rejectModal, showShortcuts, selectedDraftIds, selectedProductForVariant, selectedRowForVariant,
    variantConfigProduct, manageConversionsProduct, customizingModalItem
  ]);

  useEffect(() => {
    const isAnyModalOpen = !!(selectedDraft || showConfirmModal || rejectModal || obsModal || actionConfirm || deleteConfirm || showShortcuts || customizingModalItem);
    if (isAnyModalOpen) {
      document.body.style.overflow = 'hidden';
    } else {
      document.body.style.overflow = '';
    }
    return () => {
      document.body.style.overflow = '';
    };
  }, [selectedDraft, showConfirmModal, rejectModal, obsModal, actionConfirm, deleteConfirm, showShortcuts, customizingModalItem]);

  useEffect(() => {
    if (manageConversionsProduct) {
      setTimeout(() => {
        const qty1 = document.getElementById('new-conv-qty-1') as HTMLInputElement | null;
        if (qty1) {
          qty1.focus();
          qty1.select();
        }
      }, 100);
    }
  }, [manageConversionsProduct]);

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;

      const {
        isEditing,
        focusedRowIndex,
        products,
        editableItems,
        selectedDraft,
        showConfirmModal,
        actionConfirm,
        deleteConfirm,
        duplicateMatchConfirm,
        obsModal,
        rejectModal,
        showShortcuts,
        selectedDraftIds,
        selectedProductForVariant,
        selectedRowForVariant,
        variantConfigProduct,
        manageConversionsProduct,
        customizingModalItem
      } = stateRef.current;

      if (customizingModalItem) {
        if (e.key === 'Escape') {
          e.preventDefault();
          const rowToFocus = customizingModalItem.rowIndex;
          setCustomizingModalItem(null);
          setTimeout(() => {
            focusDraftSkuByOrigIdx(rowToFocus, 0);
          }, 50);
          return;
        }
      }

      if (variantConfigProduct || manageConversionsProduct) {
        if (e.key === 'Escape') {
          e.preventDefault();
          if (variantConfigProduct) setVariantConfigProduct(null);
          else if (manageConversionsProduct) setManageConversionsProduct(null);
        }
        return;
      }

      const isAltShortcut = e.altKey && (
        e.code === 'KeyA' || e.key === 'a' || e.key === 'A' ||
        e.code === 'KeyE' || e.key === 'e' || e.key === 'E' ||
        e.code === 'KeyV' || e.key === 'v' || e.key === 'V' ||
        e.code === 'KeyO' || e.key === 'o' || e.key === 'O'
      );

      const isTextInput = (target.tagName === 'INPUT' && (
        (target as HTMLInputElement).type === 'text' ||
        (target as HTMLInputElement).type === 'number' ||
        (target as HTMLInputElement).type === 'search' ||
        (target as HTMLInputElement).type === 'email' ||
        (target as HTMLInputElement).type === 'password'
      )) || target.tagName === 'TEXTAREA';

      if (target.tagName === 'SELECT') return;

      const isBypassKey = isAltShortcut || e.ctrlKey || e.metaKey || e.key === 'Escape' ||
        (e.key === 'Enter' && (!!rejectModal || !!showConfirmModal || !!obsModal)) ||
        (e.key === 'Delete' && !isTextInput);

      if ((target.tagName === 'INPUT' || target.tagName === 'TEXTAREA') && !isBypassKey) return;

      // Handle Enter key for confirmation modals (nunca para deleteConfirm ni actionConfirm)
      if (e.key === 'Enter' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        if (target.tagName === 'TEXTAREA') return;

        if (rejectModal && rejectModal.isOpen) {
          e.preventDefault();
          const confirmBtn = document.getElementById('btn-confirm-reject') as HTMLButtonElement | null;
          if (confirmBtn && !confirmBtn.disabled) {
            confirmBtn.click();
          }
          return;
        }
        if (showConfirmModal && selectedDraft) {
          e.preventDefault();
          const confirmBtn = document.getElementById('btn-confirm-order-final') as HTMLButtonElement | null;
          if (confirmBtn && !confirmBtn.disabled) {
            confirmBtn.click();
          }
          return;
        }
        if (obsModal && obsModal.isOpen) {
          e.preventDefault();
          const newEdits = [...editableItems];
          newEdits[obsModal.rowIndex].observations = obsModal.text;
          setEditableItems(newEdits);
          setObsModal(null);
          return;
        }
      }

      // Handle Alt+A shortcut globally (Actualizar Bandeja)
      if (e.altKey && (e.code === 'KeyA' || e.key === 'a' || e.key === 'A')) {
        e.preventDefault();
        fetchDrafts();
        return;
      }

      // Handle Alt+O shortcut globally
      if (e.altKey && (e.code === 'KeyO' || e.key === 'o' || e.key === 'O')) {
        if (selectedDraft && isEditing && !showConfirmModal) {
          e.preventDefault();
          setShowFloatingEmail(prev => !prev);
          return;
        }
      }

      // Handle Alt+E shortcut globally
      if (e.altKey && (e.code === 'KeyE' || e.key === 'e' || e.key === 'E')) {
        if (selectedProductForVariant) {
          e.preventDefault();
          setManageConversionsProduct(selectedProductForVariant);
          return;
        }
        if (selectedDraft && isEditing && focusedRowIndex !== null && !showConfirmModal) {
          e.preventDefault();
          const i = focusedRowIndex;
          setActiveEquivalenceRow(prev => {
            const next = prev === i ? null : i;
            setTimeout(() => {
              if (next === i) {
                const equivInput = document.getElementById(`equiv-input-${i}`);
                if (equivInput) {
                  equivInput.focus();
                  setFocusedRowIndex(i);
                }
              } else {
                if (productInputRefs.current[i]) productInputRefs.current[i]?.focus();
              }
            }, 50);
            return next;
          });
          setActiveVariantRow(null);
          return;
        }
      }

      // Handle Alt+V shortcut globally
      if (e.altKey && (e.code === 'KeyV' || e.key === 'v' || e.key === 'V')) {
        if (selectedProductForVariant) {
          e.preventDefault();
          setVariantConfigProduct(products.find(p => p.id === selectedProductForVariant.id) || selectedProductForVariant);
          return;
        }
        if (selectedDraft && isEditing && focusedRowIndex !== null && !showConfirmModal) {
          e.preventDefault();
          const i = focusedRowIndex;
          const matched = products.find(p => p.id === editableItems[i]?.matched_product_id);
          if (matched && matched.variants && matched.variants.length > 0) {
            setActiveVariantRow(prev => {
              const next = prev === i ? null : i;
              setTimeout(() => {
                if (next === i) {
                  const firstSelect = document.getElementById(`variant-select-${i}-0`);
                  if (firstSelect) {
                    firstSelect.focus();
                    setFocusedRowIndex(i);
                  }
                } else {
                  if (productInputRefs.current[i]) productInputRefs.current[i]?.focus();
                }
              }, 50);
              return next;
            });
            setActiveEquivalenceRow(null);
          }
          return;
        }
      }

      if (e.key === 'Escape') {
        if (variantConfigProduct) { setVariantConfigProduct(null); return; }
        if (manageConversionsProduct) { setManageConversionsProduct(null); return; }
        if (selectedProductForVariant) { closeVariantModal(); return; }
        if (showShortcuts) { setShowShortcuts(false); return; }
        if (actionConfirm) { setActionConfirm(null); return; }
        if (deleteConfirm) { setDeleteConfirm(null); return; }
        if (duplicateMatchConfirm) { setDuplicateMatchConfirm(null); return; }
        if (obsModal) { setObsModal(null); return; }
        if (rejectModal) { setRejectModal(null); return; }
        if (showConfirmModal) { setShowConfirmModal(false); return; }
        if (selectedDraft) { setSelectedDraft(null); return; }
      }
      
      if (e.key === '?' && e.shiftKey) {
        setShowShortcuts(prev => !prev);
        e.preventDefault();
      }
      
      if (e.key.toLowerCase() === 'f' && (e.ctrlKey || e.metaKey)) {
        if (!selectedDraft) {
          document.getElementById('search-input')?.focus();
          e.preventDefault();
        }
      }

      if (e.key.toLowerCase() === 'e' && (e.ctrlKey || e.metaKey)) {
        if (selectedDraft && !showConfirmModal) {
          document.getElementById('btn-edit-draft')?.click();
          e.preventDefault();
        }
      }

      if (e.key === 'Backspace' && (e.ctrlKey || e.metaKey)) {
        if (selectedDraft && !showConfirmModal) {
          document.getElementById('btn-reject-draft')?.click();
          e.preventDefault();
        }
      }
      
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
        if (selectedDraft && !showConfirmModal) {
          document.getElementById('btn-approve-draft')?.click();
          e.preventDefault();
        }
      }
      
      // Poka-Yoke SDD v1.9.346: Se deshabilita el atajo destructivo de la tecla Delete para evitar descartes accidentales
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const isInvoiceModified = () => {
    if (!selectedDraft) return false;
    const originalItems = (selectedDraft.extracted_items || []).filter((item: any) => !item.isMetadata);
    if (editableItems.length !== originalItems.length) return true;
    for (let i = 0; i < editableItems.length; i++) {
      const editItem = editableItems[i];
      const origItem = originalItems[i];
      if (!origItem) return true;
      if (editItem.originalName !== origItem.originalName) return true;
      const editQty = parseFloat(editItem.quantity?.toString() || '0');
      const origQty = parseFloat(origItem.quantity?.toString() || '0');
      if (editQty !== origQty) return true;
      if (editItem.matched_product_id !== editItem.originalMatchedProductId) return true;
    }
    return false;
  };

  const handleSendManualReceipt = async () => {
    if (!selectedDraft) return;

    // --- 1. Validaciones ---
    const isAddressMissingVal = !editableAddress || 
      editableAddress.trim() === '' || 
      editableAddress.toLowerCase().includes('no detectad') || 
      editableAddress.toLowerCase() === 'null';

    if (isAddressMissingVal) {
      showToast('Por favor, ingresa una dirección de entrega válida antes de continuar.', 'error');
      return;
    }

    const hasUnmatchedProducts = editableItems.some(item => !item.isDeleted && !item.isMetadata && !item.matched_product_id);
    if (hasUnmatchedProducts) {
      showToast('Error: Existen productos sin emparejar. Por favor, asocia todos los productos a nuestro catálogo o elimínalos.', 'error');
      return;
    }
    const blockingReview = findBlockingUnitReviewItem(editableItems, products);
    if (blockingReview) {
      showToast(formatBlockingUnitReviewMessage(blockingReview), 'error');
      return;
    }

    const metadataForValidations = getDraftMetadata(selectedDraft);
    
    if (!deliveryDate) {
      showToast('Error: Debes seleccionar una fecha de entrega válida.', 'error');
      return;
    }

    if (!editableDeliverySlot || editableDeliverySlot.trim() === '' || editableDeliverySlot.trim() === '--:--') {
      showToast('Error: Debes indicar una hora de entrega válida.', 'error');
      return;
    }

    if (!priceList || priceList.trim() === '') {
      showToast('Error: La lista de precios no puede estar vacía.', 'error');
      return;
    }

    if (!purchaseOrder || purchaseOrder.trim() === '') {
      showToast('Error: La orden de compra no puede estar vacía.', 'error');
      return;
    }

    if (!selectedDraft.profile_id) {
      if (!editableClientName || !editableClientPhone || !editableClientNit) {
        showToast('Error: Para registrar un cliente nuevo, debes proporcionar un Nombre, Teléfono y NIT válidos.', 'error');
        return;
      }
    }

    const needsHumanDateDecision =
      (matchedProfile && !deliveryRestrictionStatus.isValid) ||
      (deliveryDateSource === 'frequency_suggested' && deliveryDate > minDeliveryDate);

    if (needsHumanDateDecision && !dateDecisionTraceRef.current) {
      const allowedDays = matchedProfile?.logistics_data?.allowed_days || matchedProfile?.logistics_data?.days || [];
      const suggestedNextDate = allowedDays.length > 0 ? getNextAllowedDeliveryDate(deliveryDate, allowedDays) : minDeliveryDate;
      const msg = !deliveryRestrictionStatus.isValid && deliveryRestrictionStatus.message
        ? `${deliveryRestrictionStatus.message} (Fecha actual: ${deliveryDate}).`
        : `El correo no especificó fecha y el sistema sugirió ${deliveryDate} por frecuencia habitual (> ${minDeliveryDate}).`;
      setDateConflictModal({
        isOpen: true,
        message: msg,
        currentDate: deliveryDate,
        suggestedNextDate,
        onChoose: (chosenDate, mode) => {
          dateDecisionTraceRef.current = mode === 'exceptional'
            ? `[DECISIÓN FECHA: Mantiene ${chosenDate} (${deliveryDateSource}) - Despacho excepcional]`
            : `[DECISIÓN FECHA: Reprogramado a ${chosenDate} por frecuencia habitual]`;
          setDateConflictModal(null);
          if (mode === 'exceptional') {
            setTimeout(() => handleSendManualReceipt(), 0);
          } else {
            setDeliveryDate(chosenDate);
            setDeliveryDateSource('manual');
            showToast(`Fecha reprogramada a ${chosenDate}. Confirma nuevamente para registrar.`, 'info');
          }
        }
      });
      return;
    }

    setActionConfirm({
      isOpen: true,
      title: 'Aprobar Pedido y Enviar Acuse',
      message: `¿Deseas procesar este pedido, registrarlo en la base de datos y enviar el acuse de recibo al correo ${selectedDraft.source_email || 'del cliente'}?`,
      confirmText: 'Procesar y Enviar',
      cancelText: 'Cancelar',
      onConfirm: async () => {
        setSendingReceipt(true);
        try {
          const shortCode = selectedDraft.id.slice(0, 6).toUpperCase();
          const clientName = !selectedDraft.profile_id ? editableClientName : (selectedDraft.client_detected_name || 'Cliente');
          
          let finalProfileId = selectedDraft.profile_id;
          let finalAdminNotes = `[PEDIDO CORREO] Asunto: ${selectedDraft.email_subject || ''}\n---\n${selectedDraft.email_body || ''}\n---\n`;

          if (matchedProfile && !deliveryRestrictionStatus.isValid) {
            finalAdminNotes = `[DESPACHO EXCEPCIONAL AUTORIZADO: Entrega en día no habitual (${deliveryRestrictionStatus.message})]\n` + finalAdminNotes;
          }
          if (dateDecisionTraceRef.current) {
            finalAdminNotes = `${dateDecisionTraceRef.current}\n` + finalAdminNotes;
          }

          // A. Crear perfil de cliente si no existe
          if (!finalProfileId) {
            if (isPlaceholderProfile({ company_name: editableClientName, nit: editableClientNit })) {
              throw new Error('Selecciona o ingresa un cliente real antes de aprobar (no se permiten perfiles "Desconocido", "Cliente por Correo" o NIT "No detectado").');
            }
            finalProfileId = crypto.randomUUID();
            const { error: profileError } = await supabase
              .from('profiles')
              .insert({
                id: finalProfileId,
                role: editableClientType,
                contact_name: editableClientName,
                contact_phone: editableClientPhone,
                phone: editableClientPhone,
                address: editableAddress || '',
                city: 'Bogotá',
                company_name: editableClientName,
                created_at: new Date().toISOString(),
                email: selectedDraft.source_email || null,
                nit: editableClientNit,
                is_active: true,
                latitude: draftCoordinates?.lat || null,
                longitude: draftCoordinates?.lng || null
              });

            if (profileError) {
              throw new Error('Error al crear perfil de cliente: ' + profileError.message);
            }
          } else {
            // Actualizar dirección y coordenadas en perfil existente
            const rawAddrToSave = (editableAddress || metadataForValidations?.address || '')
              .replace(/(?:,\s*Bogot[aá](?:\s*D\.?C\.?)?\s*,\s*Cundinamarca)+/gi, '')
              .replace(/(?:,\s*Bogot[aá](?:\s*D\.?C\.?)?)+$/gi, '')
              .replace(/(?:,\s*Cundinamarca)+$/gi, '')
              .trim();
            const { error: profileUpdateError } = await supabase
              .from('profiles')
              .update({
                address: rawAddrToSave,
                latitude: draftCoordinates?.lat || metadataForValidations?.latitude || null,
                longitude: draftCoordinates?.lng || metadataForValidations?.longitude || null
              })
              .eq('id', finalProfileId);

            if (profileUpdateError) {
              console.error('Error updating profile coordinates:', profileUpdateError);
            }
          }

          // B. Calcular montos e ítems
          let totalAmount = 0;
          let totalWeight = 0;
          const itemsData: any[] = [];

          editableItems.filter(item => !item.isDeleted).forEach(item => {
            if (item.matched_product_id) {
              const prod = products.find(p => p.id === item.matched_product_id);
              if (prod) {
                const qtyNum = parseFloat(item.quantity?.toString().replace(',', '.') || '0');
                const resolvedPrice = getResolvedPriceForDraft(selectedDraft, prod.id);
                totalAmount += resolvedPrice * qtyNum;
                const billingUnit = prod.unit_of_measure || item.unit || 'Kg';
                totalWeight += computeLineWeightKg({
                  quantity: qtyNum,
                  billingUnit,
                  productUnitOfMeasure: prod.unit_of_measure,
                  productWeightKg: prod.weight_kg
                });

                const exc = clientExceptions.find(e => e.product_id === prod.id);
                const guardedOpts = applyRipenessPreferenceGuard({
                  selectedOptions: item.selected_options,
                  searchText: `${item.originalName || ''} ${item.observations || ''}`,
                  preferredOptions: exc?.preferred_options,
                });
                const enrichedOptions = resolveEffectiveSelectedOptions(guardedOpts, exc);
                if (!enrichedOptions._physical_instruction) {
                  const resolvedInst = resolvePhysicalInstruction({
                    quantity: qtyNum,
                    unit: billingUnit,
                    variant_label: item.observations || null,
                    nickname: item.originalName || null,
                    selected_options: enrichedOptions
                  });
                  if (resolvedInst) {
                    enrichedOptions._physical_instruction = resolvedInst;
                  }
                }

                itemsData.push({
                  product_id: prod.id,
                  quantity: qtyNum,
                  unit_price: resolvedPrice,
                  nickname: item.observations ? `${item.originalName || prod.name} (${item.observations})` : (item.originalName || null),
                  variant_label: item.observations || null,
                  unit: billingUnit,
                  selected_options: enrichedOptions
                });
              }
            }
          });

          // C. Registrar pedido en base de datos
          const draftAttachmentUrl =
            (metadataForValidations?.attachments && metadataForValidations.attachments[selectedAttachmentIndex]?.url) ||
            metadataForValidations?.attachmentUrl ||
            (metadataForValidations?.attachments && metadataForValidations.attachments[0]?.url) ||
            null;

          const resolvedAcuseClientRole = matchedProfile?.role || editableClientType || 'b2b_client';
          const { data: order, error: orderError } = await supabase
            .from('orders')
            .insert({
              profile_id: finalProfileId,
              type: (resolvedAcuseClientRole === 'b2c_client' || resolvedAcuseClientRole === 'client') ? 'b2c' : 'b2b',
              total: totalAmount,
              total_weight_kg: totalWeight,
              status: 'pending_approval',
              payment_status: 'Pendiente',
              payment_method: paymentMethod,
              origin: 'Email Ingest',
              origin_source: 'email',
              delivery_date: deliveryDate,
              delivery_slot: editableDeliverySlot || metadataForValidations?.deliverySlot || 'AM',
              admin_notes: finalAdminNotes,
              shipping_address: editableAddress || metadataForValidations?.address || 'Dirección por definir',
              latitude: draftCoordinates?.lat || metadataForValidations?.latitude || null,
              longitude: draftCoordinates?.lng || metadataForValidations?.longitude || null,
              document_url: draftAttachmentUrl
            })
            .select()
            .single();

          if (orderError) {
            throw new Error('Error al registrar pedido: ' + orderError.message);
          }

          // D. Registrar ítems en base de datos
          const finalItemsData = itemsData.map(itm => ({
            order_id: order.id,
            ...itm
          }));

          const { error: itemsError } = await supabase
            .from('order_items')
            .insert(finalItemsData);

          if (itemsError) {
            throw new Error('Error al registrar ítems: ' + itemsError.message);
          }

          void triggerStagingSpaceRebalance([deliveryDate]);

          // E. Guardar nuevos aliases/mapeos (nunca sobrescribir un alias global previo si no hubo selección manual)
          const newAliases: Record<string, string> = {};
          editableItems.filter(item => !item.isDeleted).forEach(item => {
            const originalText = normalizeAliasKey(item.originalName || '');
            if (originalText && item.matched_product_id) {
              const hasExistingAlias = Boolean(aliases[originalText]);
              if ((!hasExistingAlias || item.isManuallyMatched === true) && aliases[originalText] !== item.matched_product_id) {
                newAliases[originalText] = item.matched_product_id;
              }
            }
          });
          if (Object.keys(newAliases).length > 0) {
            const aliasRes = await fetch('/api/orders/aliases', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ newAliases })
            });
            if (aliasRes.ok) {
              setAliases(prev => ({ ...prev, ...newAliases }));
            }
          }

          // F. Actualizar borrador
          const metaItem = selectedDraft.extracted_items?.find((i: any) => i.isMetadata) || { isMetadata: true };
          const updatedAttachments = metaItem.attachments && Array.isArray(metaItem.attachments) ? [...metaItem.attachments] : [];
          let isLastAttachment = true;
          let nextUnprocessedIdx = -1;

          if (updatedAttachments.length > 0 && updatedAttachments[selectedAttachmentIndex]) {
            updatedAttachments[selectedAttachmentIndex] = {
              ...updatedAttachments[selectedAttachmentIndex],
              processed: true,
              orderId: order.id,
              deliveryDate: deliveryDate,
              deliverySlot: editableDeliverySlot || null,
              items: editableItems.map(serializeDraftItemForStorage)
            };

            for (let i = 0; i < updatedAttachments.length; i++) {
              if (!updatedAttachments[i].processed) {
                isLastAttachment = false;
                if (nextUnprocessedIdx === -1) {
                  nextUnprocessedIdx = i;
                }
              }
            }
          }

          const updatedMetaItem = {
            ...metaItem,
            address: editableAddress,
            deliverySlot: editableDeliverySlot || null,
            deliveryDate: deliveryDate,
            priceList: priceList,
            orderDocument: orderDocument,
            purchaseOrder: purchaseOrder,
            latitude: draftCoordinates?.lat || metaItem.latitude || null,
            longitude: draftCoordinates?.lng || metaItem.longitude || null,
            receiptEmailSent: true,
            attachments: updatedAttachments
          };
          const updatedExtractedItems = [
            updatedMetaItem,
            ...editableItems.map(serializeDraftItemForStorage)
          ];

          const genOrderNumber = getFriendlyOrderId(order);

          if (isLastAttachment) {
            await supabase
              .from('order_drafts')
              .update({ 
                status: 'approved',
                extracted_items: updatedExtractedItems
              })
              .eq('id', selectedDraft.id);
          } else {
            await supabase
              .from('order_drafts')
              .update({ 
                extracted_items: updatedExtractedItems
              })
              .eq('id', selectedDraft.id);
          }

          // G. Enviar correo HTML de acuse de recibo con resumen de pedido
          const formattedAttachmentItems = editableItems.filter((item: any) => !item.isDeleted).map((item: any) => {
            const prod = products.find(p => p.id === item.matched_product_id);
            const qtyNum = parseFloat(item.quantity?.toString().replace(',', '.') || '0');
            const unitPrice = prod ? getResolvedPriceForDraft(selectedDraft, prod.id) : 0;
            return {
              name: prod?.name || item.originalName || 'Producto',
              quantity: qtyNum,
              unit: item.unit || prod?.unit || undefined,
              price: formatNumber(unitPrice),
              total: formatNumber(unitPrice * qtyNum)
            };
          });

          const friendlyCode = order.sequence_id ? `#${order.sequence_id}` : getFriendlyOrderId(order);

          const resolvedPoNumberAtt = order.purchase_order_number || selectedDraft.po_number || selectedDraft.client_po_number || undefined;
          const contractualRestrictionsAtt = matchedProfile?.delivery_restrictions || getDeliverySlotFromLogistics(matchedProfile?.logistics_data);
          const resolvedDeliverySlotAtt = (isManualDelivery && manualDeliveryTime)
            ? `${manualDeliveryTime} (±${manualDeliveryMargin || 30} min)`
            : (contractualRestrictionsAtt
                ? contractualRestrictionsAtt
                : (editableDeliverySlot === 'PM' ? 'Jornada Tarde (01:00 PM - 05:00 PM)' : 'Jornada Mañana (07:00 AM - 11:00 AM)'));

          const attachmentEmailData = {
            client: clientName,
            order_number: friendlyCode,
            client_po_number: resolvedPoNumberAtt,
            delivery_date: deliveryDate,
            delivery_slot: resolvedDeliverySlotAtt,
            delivery_address: editableAddress || matchedProfile?.address || 'Dirección de despacho registrada',
            total_amount: formatNumber(totalAmount),
            items: formattedAttachmentItems
          };

          const emailHtml = generateOrderConfirmationHtml(attachmentEmailData);
          const emailText = generateOrderConfirmationText(attachmentEmailData);

          const { data: insertedMail, error: mailError } = await supabase.from('mail').insert({
            to_email: selectedDraft.source_email,
            subject: `¡Hemos recibido tu pedido! (${friendlyCode})`,
            message: { html: emailHtml, text: emailText },
            template: { name: 'order_confirmation', data: attachmentEmailData },
            status: 'pending',
            next_retry_at: new Date(Date.now() + 2 * 60 * 1000).toISOString()
          }).select().single();

          if (!mailError && insertedMail) {
            fetch('/api/mail/process', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ record: insertedMail })
            }).catch(e => console.error('Failed to trigger mail processor', e));
          }

          if (isLastAttachment) {
            showToast('Pedido registrado y acuse de recibo enviado con éxito.', 'success');
            setSelectedDraft(null);
          } else {
            showToast(`Pedido registrado para "${updatedAttachments[selectedAttachmentIndex]?.name || 'documento'}". Avanzando al siguiente...`, 'success');
            const localDraftUpdated = {
              ...selectedDraft,
              extracted_items: updatedExtractedItems
            };
            setSelectedDraft(localDraftUpdated);
            setDrafts(prev => prev.map(d => d.id === selectedDraft.id ? localDraftUpdated : d));
            if (nextUnprocessedIdx !== -1) {
              setSelectedAttachmentIndex(nextUnprocessedIdx);
            }
          }
          fetchDrafts();
        } catch (err: any) {
          console.error('Error unifying order processing and receipt:', err);
          showToast('Error al procesar: ' + err.message, 'error');
        } finally {
          setSendingReceipt(false);
        }
      }
    });
  };
 
  const handleApprove = async () => {
    if (!selectedDraft) return;
    
    // 1. Validación de Dirección
    const isAddressMissingVal = !editableAddress || 
      editableAddress.trim() === '' || 
      editableAddress.toLowerCase().includes('no detectad') || 
      editableAddress.toLowerCase() === 'null';

    if (isAddressMissingVal) {
      showToast('Por favor, ingresa una dirección de entrega válida antes de continuar.', 'error');
      return;
    }

    // 2. Validación de Productos Emparejados
    const hasUnmatchedProducts = editableItems.some(item => !item.isDeleted && !item.isMetadata && !item.matched_product_id);
    if (hasUnmatchedProducts) {
      showToast('Error: Existen productos sin emparejar. Por favor, asocia todos los productos a nuestro catálogo o elimínalos.', 'error');
      return;
    }
    const blockingReview = findBlockingUnitReviewItem(editableItems, products);
    if (blockingReview) {
      showToast(formatBlockingUnitReviewMessage(blockingReview), 'error');
      return;
    }

    // 3. Validación de Fecha y Franja de Entrega
    const metadataForValidations = getDraftMetadata(selectedDraft);
    const currentDeliverySlot = editableDeliverySlot || metadataForValidations?.deliverySlot;
    if (!deliveryDate || !currentDeliverySlot) {
      showToast('Error: Debes seleccionar una fecha y franja de entrega válida.', 'error');
      return;
    }

    // 4. Validación de Cliente Nuevo (NIT y Teléfono)
    if (!selectedDraft.profile_id) {
      const phoneVal = metadataForValidations?.phone;
      const nitVal = metadataForValidations?.nit;
      if (!phoneVal || !nitVal) {
        showToast('Error: Para registrar un cliente nuevo, debes proporcionar un Teléfono y un NIT válidos.', 'error');
        return;
      }
    }


    setSaving(true);
    
    // 1. Prepare new aliases to save (nunca sobrescribir un alias global previo si no hubo selección manual)
    const newAliases: Record<string, string> = {};
    editableItems.filter(item => !item.isDeleted).forEach(item => {
      const originalText = normalizeAliasKey(item.originalName || '');
      if (originalText && item.matched_product_id) {
        const hasExistingAlias = Boolean(aliases[originalText]);
        if ((!hasExistingAlias || item.isManuallyMatched === true) && aliases[originalText] !== item.matched_product_id) {
          newAliases[originalText] = item.matched_product_id;
        }
      }
    });

    try {
      // 2. Save aliases via our new API
      if (Object.keys(newAliases).length > 0) {
        const aliasRes = await fetch('/api/orders/aliases', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ newAliases })
        });
        if (aliasRes.ok) {
          setAliases(prev => ({ ...prev, ...newAliases }));
        }
      }

      // 3. Update the draft's extracted_items to include our manual edits
      const metaItem = selectedDraft.extracted_items?.find((i: any) => i.isMetadata) || { isMetadata: true };
      
      const formattedCurrentItems = editableItems.map(serializeDraftItemForStorage);

      let updatedAttachments = metaItem.attachments && Array.isArray(metaItem.attachments) ? [...metaItem.attachments] : [];
      if (updatedAttachments.length > 0 && updatedAttachments[selectedAttachmentIndex]) {
        updatedAttachments[selectedAttachmentIndex] = {
          ...updatedAttachments[selectedAttachmentIndex],
          deliveryDate: deliveryDate,
          deliverySlot: editableDeliverySlot || metaItem.deliverySlot || 'AM',
          items: formattedCurrentItems
        };
      }

      const updatedMetaItem = {
        ...metaItem,
        address: editableAddress,
        deliverySlot: editableDeliverySlot || null,
        deliveryDate: deliveryDate,
        priceList: priceList,
        orderDocument: orderDocument,
        purchaseOrder: purchaseOrder,
        latitude: draftCoordinates?.lat || metaItem.latitude || null,
        longitude: draftCoordinates?.lng || metaItem.longitude || null,
        attachments: updatedAttachments.length > 0 ? updatedAttachments : undefined
      };
      
      // Si el borrador no usa attachments divididos, actualizamos directamente los items planos
      const updatedExtractedItems = [
        updatedMetaItem,
        ...formattedCurrentItems
      ];

      await supabase
        .from('order_drafts')
        .update({ extracted_items: updatedExtractedItems })
        .eq('id', selectedDraft.id);

      setSelectedDraft((prev: any) => ({
        ...prev,
        extracted_items: updatedExtractedItems
      }));
      setDrafts(prev => prev.map(d => d.id === selectedDraft.id ? { ...d, extracted_items: updatedExtractedItems } : d));

      // 4. Paridad de bloqueo de sucursal inactiva antes de abrir modal de confirmación (Escenario 626)
      const currentMatchedProfile = profiles.find(p => p.id === selectedDraft.profile_id);
      if (currentMatchedProfile && currentMatchedProfile.is_active === false && !unlockedInactiveDraftIds.has(selectedDraft.id)) {
        setSaving(false);
        setShowInactiveUnlockModal(true);
        return;
      }

      // Open floating modal confirmation (invoice) instead of redirecting
      setSaving(false);
      setSendConfirmationEmail(true);
      setDeliverySlot(editableDeliverySlot === 'PM' ? 'PM' : 'AM');
      setAllowZeroPriceDispatch(false);
      setShowConfirmModal(true);
    } catch (e) {
      console.error('Error in handleApprove:', e);
      showToast('Error al procesar el pedido. Por favor intenta de nuevo.', 'error');
      setSaving(false);
    }
  };

  const handleConfirmOrderDirectly = async () => {
    if (!selectedDraft) return;

    // Check if client is inactive and not unlocked yet
    const currentMatchedProfile = profiles.find(p => p.id === selectedDraft.profile_id);
    if (currentMatchedProfile && currentMatchedProfile.is_active === false && !unlockedInactiveDraftIds.has(selectedDraft.id)) {
      setShowInactiveUnlockModal(true);
      return;
    }

    const needsHumanDateDecisionDirect =
      (currentMatchedProfile && !deliveryRestrictionStatus.isValid) ||
      (deliveryDateSource === 'frequency_suggested' && deliveryDate > minDeliveryDate);

    if (needsHumanDateDecisionDirect && !dateDecisionTraceRef.current) {
      const allowedDays = currentMatchedProfile?.logistics_data?.allowed_days || currentMatchedProfile?.logistics_data?.days || [];
      const suggestedNextDate = allowedDays.length > 0 ? getNextAllowedDeliveryDate(deliveryDate, allowedDays) : minDeliveryDate;
      const msg = !deliveryRestrictionStatus.isValid && deliveryRestrictionStatus.message
        ? `${deliveryRestrictionStatus.message} (Fecha actual: ${deliveryDate}).`
        : `El correo no especificó fecha y el sistema sugirió ${deliveryDate} por frecuencia habitual (> ${minDeliveryDate}).`;
      setDateConflictModal({
        isOpen: true,
        message: msg,
        currentDate: deliveryDate,
        suggestedNextDate,
        onChoose: (chosenDate, mode) => {
          dateDecisionTraceRef.current = mode === 'exceptional'
            ? `[DECISIÓN FECHA: Mantiene ${chosenDate} (${deliveryDateSource}) - Despacho excepcional]`
            : `[DECISIÓN FECHA: Reprogramado a ${chosenDate} por frecuencia habitual]`;
          setDateConflictModal(null);
          if (mode === 'exceptional') {
            setTimeout(() => handleConfirmOrderDirectly(), 0);
          } else {
            setDeliveryDate(chosenDate);
            setDeliveryDateSource('manual');
            showToast(`Fecha reprogramada a ${chosenDate}. Confirma nuevamente para registrar.`, 'info');
          }
        }
      });
      return;
    }

    setConfirmingOrder(true);

    try {
      const metadata = getDraftMetadata(selectedDraft);
      let finalProfileId = selectedDraft.profile_id;
      let finalAdminNotes = `[PEDIDO CORREO] Asunto: ${selectedDraft.email_subject || ''}\n---\n${selectedDraft.email_body || ''}\n---\n`;

      if (purchaseOrder?.trim()) {
        finalAdminNotes = `[ORDEN DE COMPRA / OC: ${purchaseOrder.trim()}]\n` + finalAdminNotes;
      }

      if (currentMatchedProfile && !deliveryRestrictionStatus.isValid) {
        finalAdminNotes = `[DESPACHO EXCEPCIONAL AUTORIZADO: Entrega en día no habitual (${deliveryRestrictionStatus.message})]\n` + finalAdminNotes;
      }
      if (dateDecisionTraceRef.current) {
        finalAdminNotes = `${dateDecisionTraceRef.current}\n` + finalAdminNotes;
      }

      // 1. If no profile exists (new client), create one
      if (!finalProfileId) {
        const candidateCompanyName = selectedDraft.client_detected_name || 'Cliente por Correo';
        if (
          isPlaceholderProfile({ company_name: selectedDraft.client_detected_name, nit: metadata?.nit }) ||
          isPlaceholderProfile({ company_name: candidateCompanyName, nit: metadata?.nit })
        ) {
          throw new Error('Selecciona o asigna un cliente real antes de aprobar (no se permiten perfiles "Desconocido", "Cliente por Correo" o NIT "No detectado").');
        }
        finalProfileId = crypto.randomUUID();
        const { error: profileError } = await supabase
          .from('profiles')
          .insert({
            id: finalProfileId,
            role: metadata?.clientType || 'b2c_client',
            contact_name: candidateCompanyName,
            contact_phone: metadata?.phone || '',
            phone: metadata?.phone || '',
            address: editableAddress || metadata?.address || '',
            city: 'Bogotá',
            company_name: candidateCompanyName,
            created_at: new Date().toISOString(),
            email: selectedDraft.source_email || null,
            nit: metadata?.nit || null,
            is_active: true,
            latitude: draftCoordinates?.lat || metadata?.latitude || null,
            longitude: draftCoordinates?.lng || metadata?.longitude || null
          });

        if (profileError) {
          throw new Error('Error al crear perfil de cliente: ' + profileError.message);
        }
      } else {
        // Update existing profile's address and coordinates
        const rawAddrToSave = (editableAddress || metadata?.address || '')
          .replace(/(?:,\s*Bogot[aá](?:\s*D\.?C\.?)?\s*,\s*Cundinamarca)+/gi, '')
          .replace(/(?:,\s*Bogot[aá](?:\s*D\.?C\.?)?)+$/gi, '')
          .replace(/(?:,\s*Cundinamarca)+$/gi, '')
          .trim();
        const { error: profileUpdateError } = await supabase
          .from('profiles')
          .update({
            address: rawAddrToSave,
            latitude: draftCoordinates?.lat || metadata?.latitude || null,
            longitude: draftCoordinates?.lng || metadata?.longitude || null
          })
          .eq('id', finalProfileId);

        if (profileUpdateError) {
          console.error('Error updating profile with new address and coordinates:', profileUpdateError);
        }
      }

      // Calculate totals & Escenario 221 automatic off-agreement split
      let totalAmount = 0;
      let totalWeight = 0;
      const itemsData: any[] = [];
      let hasZeroPriceItem = false;
      let zeroPriceItemName = '';
      let hasForbiddenOffAgreementItem = false;
      let forbiddenOffAgreementNames: string[] = [];
      let hasOpenConsumption = false;
      const unpricedItems: any[] = [];
      const resolvedDraftClientRole = currentMatchedProfile?.role || metadata?.clientType || 'b2b_client';
      const hasActiveAgreementSplit = resolvedDraftClientRole !== 'b2c_client' && agreementProductIds.size > 0;

      for (const item of editableItems.filter(itm => !itm.isDeleted)) {
        if (item.matched_product_id) {
          const prod = products.find(p => p.id === item.matched_product_id);
          if (prod) {
            const isInAgreement = agreementProductIds.has(prod.id);
            if (hasActiveAgreementSplit && !allowOffAgreementPurchases && !isInAgreement) {
              hasForbiddenOffAgreementItem = true;
              forbiddenOffAgreementNames.push(prod.name);
              continue;
            }
            const isContractPriceDefined = contractPrices[prod.id] !== undefined && contractPrices[prod.id] !== null;
            const resolvedPrice = (hasActiveAgreementSplit && !isInAgreement)
              ? 0
              : (isContractPriceDefined ? Number(contractPrices[prod.id]) : 0);
            const isExplicitContractZero = isInAgreement && isContractPriceDefined && resolvedPrice === 0;
            const isAllowedOffAgreement = hasActiveAgreementSplit && allowOffAgreementPurchases && !isInAgreement;

            if (isExplicitContractZero) {
              hasOpenConsumption = true;
            }

            if (resolvedPrice === 0 && !isExplicitContractZero) {
              unpricedItems.push({ item, prod });
              if (!isAllowedOffAgreement) {
                hasZeroPriceItem = true;
                zeroPriceItemName = prod.name;
                if (!allowZeroPriceDispatch) {
                  break;
                }
              }
            }
            const qtyNum = parseFloat(item.quantity?.toString().replace(',', '.') || '0');
            totalAmount += resolvedPrice * qtyNum;
            const billingUnit = prod.unit_of_measure || item.unit || 'Kg';
            const lineWeightKg = computeLineWeightKg({
              quantity: qtyNum,
              billingUnit,
              productUnitOfMeasure: prod.unit_of_measure,
              productWeightKg: prod.weight_kg
            });
            totalWeight += lineWeightKg;

            const exc = clientExceptions.find(e => e.product_id === prod.id);
            const guardedOpts = applyRipenessPreferenceGuard({
              selectedOptions: item.selected_options,
              searchText: `${item.originalName || ''} ${item.observations || ''} ${item.variant_label || ''}`,
              preferredOptions: exc?.preferred_options,
            });
            const enrichedOptions = resolveEffectiveSelectedOptions(guardedOpts, exc);
            const effectiveVariantLabel = item.variant_label || item.observations || null;
            if (!enrichedOptions._physical_instruction) {
              const resolvedInst = resolvePhysicalInstruction({
                quantity: qtyNum,
                unit: billingUnit,
                variant_label: effectiveVariantLabel,
                nickname: item.originalName || null,
                selected_options: enrichedOptions
              });
              if (resolvedInst) {
                enrichedOptions._physical_instruction = resolvedInst;
              }
            }

            itemsData.push({
              product_id: prod.id,
              quantity: qtyNum,
              unit_price: resolvedPrice,
              nickname: item.observations ? `${item.originalName || prod.name} (${item.observations})` : (item.originalName || null),
              variant_label: effectiveVariantLabel,
              unit: billingUnit,
              selected_options: enrichedOptions,
              _weight_kg: lineWeightKg,
              _prod_name: prod.name
            });
          }
        }
      }

      if (hasForbiddenOffAgreementItem) {
        setConfirmingOrder(false);
        showToast(`Acuerdo Cerrado (Solo Convenio): No se permite despachar productos fuera del acuerdo comercial (${forbiddenOffAgreementNames.join(', ')}). Elimínalos antes de aprobar.`, 'error');
        return;
      }

      if (hasZeroPriceItem && !allowZeroPriceDispatch) {
        setConfirmingOrder(false);
        showToast(`Aprobación bloqueada: El producto "${zeroPriceItemName}" no tiene tarifa en contrato ni B2C (precio $0). Debe autorizar el envío con precio $0 marcando la casilla de autorización o asignar precio antes de continuar.`, 'error');
        return;
      }

      // Escenario 626 / 482 Canónico: Partición atómica A/B (Pedido A Acuerdo + Pedido B Hijo Remisión $0)
      const sortedItemsData = [...itemsData].sort((a, b) => {
        const priceA = Number(a.unit_price || 0);
        const priceB = Number(b.unit_price || 0);
        return (priceB > 0 ? 1 : 0) - (priceA > 0 ? 1 : 0);
      });
      const agreementItemsData = hasActiveAgreementSplit
        ? sortedItemsData.filter(itm => agreementProductIds.has(itm.product_id))
        : sortedItemsData;
      const offAgreementItemsData = hasActiveAgreementSplit
        ? sortedItemsData.filter(itm => !agreementProductIds.has(itm.product_id))
        : [];
      const unpricedOffAgreementItems = offAgreementItemsData.filter(itm => Number(itm.unit_price || 0) === 0);

      const shouldSplitAB = hasActiveAgreementSplit && agreementItemsData.length > 0 && unpricedOffAgreementItems.length > 0;
      const hasOffAgreementItems = unpricedOffAgreementItems.length > 0;
      const isOnlyOffAgreement = hasActiveAgreementSplit && agreementItemsData.length === 0 && unpricedOffAgreementItems.length > 0;

      const primaryItemsGroup = shouldSplitAB ? agreementItemsData : sortedItemsData;
      const primaryTotalAmount = isOnlyOffAgreement ? 0 : primaryItemsGroup.reduce((acc, itm) => acc + (Number(itm.unit_price || 0) * Number(itm.quantity || 0)), 0);
      const primaryTotalWeight = primaryItemsGroup.reduce((acc, itm) => acc + Number(itm._weight_kg || 0), 0);

      let primaryAdminNotes = finalAdminNotes;
      if (isOnlyOffAgreement) {
        const offNames = unpricedOffAgreementItems.map(u => u._prod_name).join(', ');
        primaryAdminNotes = `[FUERA DE ACUERDO - DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL: ${offNames}]\n${primaryAdminNotes}`.trim();
      } else if (!shouldSplitAB && unpricedItems.length > 0 && allowZeroPriceDispatch) {
        const unpricedNames = unpricedItems.map(u => u.prod.name).join(', ');
        primaryAdminNotes = `[DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL: ${unpricedNames}]\n${primaryAdminNotes}`.trim();
      }

      if (hasOpenConsumption && !primaryAdminNotes.includes('CONSUMO ABIERTO')) {
        primaryAdminNotes = `[CONSUMO ABIERTO / PENDIENTE LIQUIDACIÓN A COSTO VIGENTE]\n${primaryAdminNotes}`.trim();
      }

      // 2. Create the order
      const draftAttachmentUrl =
        (metadata?.attachments && metadata.attachments[selectedAttachmentIndex]?.url) ||
        metadata?.attachmentUrl ||
        (metadata?.attachments && metadata.attachments[0]?.url) ||
        null;

      const isPrimaryUnpricedRemission = isOnlyOffAgreement || (!hasActiveAgreementSplit && resolvedDraftClientRole !== 'b2c_client' && unpricedItems.length > 0 && allowZeroPriceDispatch && !hasOpenConsumption);
      const orderPayload: any = {
        profile_id: finalProfileId,
        type: (resolvedDraftClientRole === 'b2c_client' || resolvedDraftClientRole === 'client') ? 'b2c' : 'b2b',
        total: primaryTotalAmount,
        total_weight_kg: primaryTotalWeight,
        status: 'pending_approval',
        payment_status: 'Pendiente',
        payment_method: paymentMethod,
        origin: 'Email Ingest',
        origin_source: 'email',
        delivery_date: deliveryDate,
        delivery_slot: editableDeliverySlot || metadata?.deliverySlot || 'AM',
        admin_notes: primaryAdminNotes,
        shipping_address: editableAddress || metadata?.address || 'Dirección por definir',
        latitude: draftCoordinates?.lat || metadata?.latitude || null,
        longitude: draftCoordinates?.lng || metadata?.longitude || null,
        document_url: draftAttachmentUrl,
        ...(isPrimaryUnpricedRemission ? {
          logistics_data: {
            document_type_override: 'remission',
            remission_with_prices_override: false,
            is_off_agreement_split: true,
            off_agreement_priced: false,
            unpriced_reason: hasActiveAgreementSplit ? 'off_agreement' : 'no_agreement'
          }
        } : {})
      };

      if (purchaseOrder?.trim()) {
        orderPayload.purchase_order_number = purchaseOrder.trim();
      }

      let { data: order, error: orderError } = await supabase
        .from('orders')
        .insert(orderPayload)
        .select()
        .single();

      // Blindaje resiliente: si la columna purchase_order_number no existe o no ha refrescado el schema cache
      if (orderError && (orderError.message?.includes('purchase_order_number') || orderError.message?.includes('schema cache'))) {
        console.warn('Fallback resiliente: Reintentando inserción en orders sin columna purchase_order_number...', orderError);
        delete orderPayload.purchase_order_number;
        const retry = await supabase
          .from('orders')
          .insert(orderPayload)
          .select()
          .single();
        order = retry.data;
        orderError = retry.error;
      }

      if (orderError) {
        throw new Error('Error al registrar pedido: ' + orderError.message);
      }

      // 3. Create order items
      const finalItemsData = primaryItemsGroup.map(({ _weight_kg, _prod_name, ...itm }) => ({
        order_id: order.id,
        ...itm
      }));

      const { error: itemsError } = await supabase
        .from('order_items')
        .insert(finalItemsData);

      if (itemsError) {
        throw new Error('Error al registrar ítems: ' + itemsError.message);
      }

      // 3B. Pedido B Hijo (Remisión $0 fuera de acuerdo cuando hay ítems mixtos)
      let splitOrder: { id: string; sequence_id?: number | null } | null = null;
      if (shouldSplitAB && order) {
        const offNames = unpricedOffAgreementItems.map(u => u._prod_name).join(', ');
        const splitWeight = unpricedOffAgreementItems.reduce((acc, itm) => acc + Number(itm._weight_kg || 0), 0);
        const splitPayload: Record<string, unknown> = {
          profile_id: finalProfileId,
          type: 'b2b',
          total: 0,
          total_weight_kg: splitWeight,
          status: 'pending_approval',
          payment_status: 'Pendiente',
          payment_method: paymentMethod,
          origin: 'Email Ingest',
          origin_source: 'email',
          delivery_date: deliveryDate,
          delivery_slot: editableDeliverySlot || metadata?.deliverySlot || 'AM',
          admin_notes: `[FUERA DE ACUERDO - DESPACHADO SIN PRECIO - PENDIENTE FIJAR TARIFA COMERCIAL: ${offNames}]\n${finalAdminNotes}`.trim(),
          shipping_address: editableAddress || metadata?.address || 'Dirección por definir',
          latitude: draftCoordinates?.lat || metadata?.latitude || null,
          longitude: draftCoordinates?.lng || metadata?.longitude || null,
          document_url: draftAttachmentUrl,
          ...(purchaseOrder?.trim() ? { purchase_order_number: purchaseOrder.trim() } : {}),
          logistics_data: {
            document_type_override: 'remission',
            remission_with_prices_override: false,
            is_off_agreement_split: true,
            off_agreement_priced: false,
            unpriced_reason: 'off_agreement',
            parent_order_id: order.id
          }
        };
        const { data: spData, error: spErr } = await supabase
          .from('orders')
          .insert(splitPayload)
          .select('id, sequence_id')
          .single();
        if (spErr) {
          await supabase.from('order_items').delete().eq('order_id', order.id);
          await supabase.from('orders').delete().eq('id', order.id);
          throw new Error('Error al registrar Pedido B (Remisión $0): ' + spErr.message);
        }
        splitOrder = spData;
        const splitItemsData = unpricedOffAgreementItems.map(({ _weight_kg, _prod_name, ...itm }) => ({
          order_id: splitOrder!.id,
          ...itm
        }));
        const { error: spItemsErr } = await supabase.from('order_items').insert(splitItemsData);
        if (spItemsErr) {
          await supabase.from('orders').delete().eq('id', splitOrder!.id);
          await supabase.from('order_items').delete().eq('order_id', order.id);
          await supabase.from('orders').delete().eq('id', order.id);
          throw new Error('Error al registrar ítems de Pedido B (Remisión $0): ' + spItemsErr.message);
        }
      }

      void triggerStagingSpaceRebalance([deliveryDate]);

      // Emitir tarea comercial si el pedido único o el Pedido B Hijo incluye Fuera de Acuerdo o Sin Precio
      const unpricedTargetOrder = splitOrder || ((isOnlyOffAgreement || (!hasActiveAgreementSplit && unpricedItems.length > 0 && allowZeroPriceDispatch)) ? order : null);
      if (unpricedTargetOrder && (hasOffAgreementItems || (unpricedItems.length > 0 && allowZeroPriceDispatch))) {
        try {
          const clientName = selectedDraft.client_detected_name || 'Cliente por Correo';
          const unpricedNames = hasOffAgreementItems
            ? unpricedOffAgreementItems.map(u => u._prod_name).join(', ')
            : unpricedItems.map(u => u.prod.name).join(', ');
          const remSeq = unpricedTargetOrder.sequence_id ? `PED-${unpricedTargetOrder.sequence_id}` : `#${unpricedTargetOrder.id.slice(0, 8)}`;
          await supabase
            .from('admin_tasks')
            .insert([{
              type: 'price_extension_request',
              title: `ASIGNAR PRECIO URGENTE: Pedido ${remSeq} (${clientName})`,
              description: `El pedido ${remSeq} del cliente "${clientName}" fue despachado con precio provisional $0 COP en ${hasOffAgreementItems ? unpricedOffAgreementItems.length : unpricedItems.length} producto(s) fuera del acuerdo (${unpricedNames}) para entrega el ${deliveryDate}. Debes asignar el precio comercial antes del cierre del corte de facturación para liberar la factura.`,
              priority: 'critical',
              status: 'pending',
              client_id: finalProfileId,
              client_name: clientName,
              related_entity_id: unpricedTargetOrder.id,
              target_role: 'comercial',
              created_by: user?.id || null
            }]);
        } catch (taskErr) {
          console.warn('Error al registrar tarea comercial urgente:', taskErr);
        }
      }

      // 4. Update the draft status to approved and save updated attachments list
      const updatedAttachments = metadata.attachments && Array.isArray(metadata.attachments) ? [...metadata.attachments] : [];
      let isLastAttachment = true;
      let nextUnprocessedIdx = -1;

      if (updatedAttachments.length > 0 && updatedAttachments[selectedAttachmentIndex]) {
        updatedAttachments[selectedAttachmentIndex] = {
          ...updatedAttachments[selectedAttachmentIndex],
          processed: true,
          orderId: order.id,
          deliveryDate: deliveryDate,
          deliverySlot: editableDeliverySlot || metadata?.deliverySlot || 'AM',
          items: editableItems.map(serializeDraftItemForStorage)
        };

        for (let i = 0; i < updatedAttachments.length; i++) {
          if (!updatedAttachments[i].processed) {
            isLastAttachment = false;
            if (nextUnprocessedIdx === -1) {
              nextUnprocessedIdx = i;
            }
          }
        }
      }

      const serializedDirectItems = editableItems.map(serializeDraftItemForStorage);
      const existingMetaForConfirm = selectedDraft.extracted_items?.find((itm: any) => itm.isMetadata) || { isMetadata: true };
      const updatedExtractedItems = [
        {
          ...existingMetaForConfirm,
          attachments: updatedAttachments
        },
        ...serializedDirectItems
      ];

      const nowIso = new Date().toISOString();
      const finalOrderNumber = getFriendlyOrderId(order);

      const finalExtractedItems = updatedExtractedItems.map((itm: any) => {
        if (itm.isMetadata) {
          delete (itm as any).debug_payload;
        }
        if (itm.isMetadata) {
          return {
            ...itm,
            orderId: order.id,
            orderNumber: finalOrderNumber,
            processedAt: nowIso,
            deliveryDate: deliveryDate
          };
        }
        return itm;
      });

      await supabase
        .from('order_drafts')
        .update({ 
          status: 'approved',
          extracted_items: finalExtractedItems
        })
        .eq('id', selectedDraft.id);

      // 5. Send confirmation email (queue in mail table)
      const targetConfirmationEmail = matchedProfile?.email || matchedProfile?.contact_email || matchedProfile?.email_2 || (selectedDraft.source_email && !selectedDraft.source_email.includes('@frufresco.com') ? selectedDraft.source_email : null);

      if (targetConfirmationEmail && sendConfirmationEmail) {
        const formattedOrderItems = editableItems.filter((item: any) => !item.isDeleted).map(item => {
          const prod = products.find(p => p.id === item.matched_product_id);
          const qtyNum = parseFloat(item.quantity?.toString().replace(',', '.') || '0');
          const unitPrice = prod ? getResolvedPriceForDraft(selectedDraft, prod.id) : 0;
          return {
            name: prod?.name || item.originalName || 'Producto',
            quantity: qtyNum,
            unit: item.unit || prod?.unit || undefined,
            price: formatNumber(unitPrice),
            total: formatNumber(unitPrice * qtyNum)
          };
        });

        const friendlyOrderNumber = order.sequence_id ? `#${order.sequence_id}` : getFriendlyOrderId(order);

        const resolvedPoNumber = order.purchase_order_number || selectedDraft.po_number || selectedDraft.client_po_number || selectedDraft.purchase_order || (metadata as any)?.clientPo || undefined;
        const contractualRestrictions = matchedProfile?.delivery_restrictions || getDeliverySlotFromLogistics(matchedProfile?.logistics_data);
        const resolvedDeliverySlot = (isManualDelivery && manualDeliveryTime)
          ? `${manualDeliveryTime} (±${manualDeliveryMargin || 30} min)`
          : (contractualRestrictions
              ? contractualRestrictions
              : (editableDeliverySlot === 'PM' ? 'Jornada Tarde (01:00 PM - 05:00 PM)' : 'Jornada Mañana (07:00 AM - 11:00 AM)'));

        const orderEmailData = {
          client: selectedDraft.client_detected_name || matchedProfile?.company_name || matchedProfile?.contact_name || 'Cliente',
          order_number: friendlyOrderNumber,
          client_po_number: resolvedPoNumber,
          delivery_date: deliveryDate,
          delivery_slot: resolvedDeliverySlot,
          delivery_address: editableAddress || matchedProfile?.address || getDraftMetadata(selectedDraft).address || 'Dirección de despacho registrada',
          total_amount: formatNumber(totalAmount),
          items: formattedOrderItems
        };

        const emailHtml = generateOrderConfirmationHtml(orderEmailData);
        const emailText = generateOrderConfirmationText(orderEmailData);

        const { data: insertedMail, error: mailError } = await supabase.from('mail').insert({
          to_email: targetConfirmationEmail,
          subject: `¡Confirmación de Pedido FruFresco N° ${friendlyOrderNumber}!`,
          message: { html: emailHtml, text: emailText },
          template: {
            name: 'order_confirmation',
            data: orderEmailData
          },
          status: 'pending',
          next_retry_at: new Date(Date.now() + 2 * 60 * 1000).toISOString()
        }).select().single();

        if (!mailError && insertedMail) {
          fetch('/api/mail/process', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ record: insertedMail })
          }).catch(e => console.error('Failed to trigger mail processor', e));
        }
      }

      setShowConfirmModal(false);
      if (shouldSplitAB || isOnlyOffAgreement) {
        const agreedLabel = `#${order.sequence_id ? `PED-${order.sequence_id}` : finalOrderNumber}`;
        const offTarget = shouldSplitAB ? splitOrder : order;
        const offLabel = `#${offTarget?.sequence_id ? `PED-${offTarget.sequence_id}` : String(offTarget?.id || order.id).slice(0, 8)}`;
        const prodById = new Map((products || []).map((p: any) => [String(p.id), p]));
        setSplitSpecialClose({
          mode: shouldSplitAB ? 'mixed' : 'all_off_agreement',
          clientName: matchedProfile?.company_name || matchedProfile?.contact_name || selectedDraft?.client_detected_name || 'Cliente Institucional',
          agreedOrderLabel: shouldSplitAB ? agreedLabel : null,
          agreedItemsCount: shouldSplitAB ? agreementItemsData.length : 0,
          offOrderLabel: offLabel,
          offAgreementItems: unpricedOffAgreementItems.map((itm: any) => {
            const matched = prodById.get(String(itm.product_id));
            return {
              accountingId: matched?.accounting_id ?? null,
              name: itm._prod_name || matched?.name || 'Producto',
              quantity: Number(itm.quantity || 0),
              unit: itm.unit || matched?.unit_of_measure || 'Kg',
            };
          }),
          redirectPath: null,
        });
      } else {
        showToast(`¡Pedido #${finalOrderNumber} creado exitosamente!`, 'success');
      }
      
      const localDraftUpdated = {
        ...selectedDraft,
        status: 'approved',
        order_id: order.id,
        order_number: finalOrderNumber,
        processed_at: nowIso,
        delivery_date: deliveryDate,
        extracted_items: updatedExtractedItems
      };
      
      setDrafts(prev => prev.map(d => d.id === selectedDraft.id ? localDraftUpdated : d));
      setSelectedDraft(null);
      fetchDrafts();
    } catch (e: any) {
      console.error('Error creating order directly:', e);
      showToast('Error: ' + e.message, 'error');
    } finally {
      setConfirmingOrder(false);
    }
  };

  const { draftsBeforeStatusFilter, filteredDrafts, countAll, countPending, countApproved, countRejected } = useMemo(() => {
    const trimmedSearch = searchQuery.trim();
    const isGlobalSearch = trimmedSearch.length >= 2;
    const normSearch = trimmedSearch.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const serverIdSet = new Set((serverSearchResults || []).map((r: any) => r.id));

    const sourceUniverse = (isGlobalSearch && serverSearchResults)
      ? mergeDraftCollections([serverSearchResults, drafts])
      : drafts;
    const beforeStatus = sourceUniverse.filter(draft => {
      const meta = getDraftMetadata(draft);
      const norm = (val?: string | null) => String(val || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
      const matchesSearch = trimmedSearch === '' || 
        serverIdSet.has(draft.id) ||
        norm(draft.client_detected_name).includes(normSearch) ||
        norm(draft.source_email).includes(normSearch) ||
        norm(draft.email_subject).includes(normSearch) ||
        norm(draft.email_body).includes(normSearch) ||
        norm(meta.address).includes(normSearch) ||
        norm(meta.orderId).includes(normSearch) ||
        norm(draft.delivery_date).includes(normSearch) ||
        norm(typeof draft.extracted_items === 'string' ? draft.extracted_items : JSON.stringify(draft.extracted_items || '')).includes(normSearch) ||
        norm(draft.id).includes(normSearch);

      let matchesDate = true;
      if (selectedDate && !isGlobalSearch) {
        const draftDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(draft.created_at));
        matchesDate = draftDate === selectedDate;
      }

      let matchesChannel = true;
      if (selectedChannel === 'email') {
        matchesChannel = true;
      }

      return matchesSearch && matchesDate && matchesChannel;
    });

    let pendingCount = 0;
    let approvedCount = 0;
    let rejectedCount = 0;

    const filtered = beforeStatus.filter(draft => {
      const meta = getDraftMetadata(draft);
      const isDraftApproved = draft.status === 'approved' || Boolean(meta.orderId);
      const isDraftPending = draft.status === 'pending' && !meta.orderId;
      const isDraftRejected = draft.status === 'rejected';

      if (isDraftPending) pendingCount++;
      if (isDraftApproved) approvedCount++;
      if (isDraftRejected) rejectedCount++;

      if (selectedStatus === 'pending') return isDraftPending;
      if (selectedStatus === 'approved') return isDraftApproved;
      if (selectedStatus === 'rejected') return isDraftRejected;
      return true;
    });

    const hasLocalDateOrSearch = Boolean(searchQuery.trim() || selectedDate);
    const resolvedPending = (!hasLocalDateOrSearch && dbTabCounts) ? Math.max(pendingCount, dbTabCounts.pending) : pendingCount;
    const resolvedApproved = (!hasLocalDateOrSearch && dbTabCounts) ? Math.max(approvedCount, dbTabCounts.approved) : approvedCount;
    const resolvedRejected = (!hasLocalDateOrSearch && dbTabCounts) ? Math.max(rejectedCount, dbTabCounts.rejected) : rejectedCount;
    const resolvedAll = (!hasLocalDateOrSearch && dbTabCounts)
      ? resolvedPending + resolvedApproved + resolvedRejected
      : beforeStatus.length;

    return {
      draftsBeforeStatusFilter: beforeStatus,
      filteredDrafts: filtered,
      countAll: resolvedAll,
      countPending: resolvedPending,
      countApproved: resolvedApproved,
      countRejected: resolvedRejected
    };
  }, [drafts, serverSearchResults, dbTabCounts, searchQuery, selectedDate, selectedChannel, selectedStatus]);

  // Escenario 428: Sincronización reactiva del badge de pestaña con el filtro contextual activo (Opción A)
  const totalHistoricPending = useMemo(() => {
    return drafts.filter((d: any) => d.status === 'pending').length;
  }, [drafts]);

  useEffect(() => {
    if (onDraftsChange) {
      onDraftsChange(countPending);
    }
  }, [countPending, onDraftsChange]);

  const STATUS_PRIORITY: Record<string, number> = {
    pending: 1,
    rejected: 2,
    approved: 3
  };

  const draftTotalsMap = useMemo(() => {
    const map = new Map<string, { total: number; weight: number; count: number }>();
    drafts.forEach(draft => {
      const items = getDraftItems(draft);
      let estTotal = 0;
      let estWeight = 0;
      items.forEach((item: any) => {
        let matchedProd = products.find(p => p.id === item.matched_product_id);
        if (!matchedProd && !item.matched_product_id && item.originalName) {
          matchedProd = findMatchedProduct(item.originalName);
        }
        let resolvedPrice = matchedProd ? getResolvedPriceForDraft(draft, matchedProd.id) : 0;
        if (resolvedPrice === 0 && item.unit_price && Number(item.unit_price) > 0) {
          resolvedPrice = Number(item.unit_price);
        }
        estTotal += (resolvedPrice * (item.quantity || 0));
        estWeight += computeLineWeightKg({
          quantity: item.quantity,
          billingUnit: item.unit,
          productUnitOfMeasure: matchedProd?.unit_of_measure,
          productWeightKg: matchedProd?.weight_kg
        });
      });
      map.set(draft.id, { total: estTotal, weight: estWeight, count: items.length });
    });
    return map;
  }, [drafts, products, aliases, agreements, agreementPrices, pricingModels, allModelPrices, profiles, deliveryDate]);

  // Organizador Reactivo Tri-Estado (Protocolo Oficial de Galerías FruFresco)
  const sortedFilteredDrafts = useMemo(() => {
    // 1. Si el usuario activó un organizador de columna
    if (sortField) {
      return [...filteredDrafts].sort((a, b) => {
        let comp = 0;
        const metaA = getDraftMetadata(a);
        const metaB = getDraftMetadata(b);

        switch (sortField) {
          case 'date': {
            const timeA = new Date(a.created_at || 0).getTime();
            const timeB = new Date(b.created_at || 0).getTime();
            comp = timeA - timeB;
            break;
          }
          case 'subject': {
            const subA = (cleanSubject(a.email_subject || '') || '').toLowerCase();
            const subB = (cleanSubject(b.email_subject || '') || '').toLowerCase();
            comp = subA.localeCompare(subB, 'es', { sensitivity: 'base', numeric: true });
            break;
          }
          case 'customer': {
            const nameA = (a.client_detected_name || a.source_email || '').toLowerCase();
            const nameB = (b.client_detected_name || b.source_email || '').toLowerCase();
            comp = nameA.localeCompare(nameB, 'es', { sensitivity: 'base', numeric: true });
            break;
          }
          case 'address': {
            const addrA = (metaA.address || '').toLowerCase();
            const addrB = (metaB.address || '').toLowerCase();
            comp = addrA.localeCompare(addrB, 'es', { sensitivity: 'base', numeric: true });
            break;
          }
          case 'items': {
            const totA = draftTotalsMap.get(a.id) || { count: 0, weight: 0 };
            const totB = draftTotalsMap.get(b.id) || { count: 0, weight: 0 };
            comp = totA.count !== totB.count ? (totA.count - totB.count) : (totA.weight - totB.weight);
            break;
          }
          case 'total': {
            const tA = draftTotalsMap.get(a.id)?.total || 0;
            const tB = draftTotalsMap.get(b.id)?.total || 0;
            comp = tA - tB;
            break;
          }
          case 'status': {
            const prioA = STATUS_PRIORITY[a.status] || 99;
            const prioB = STATUS_PRIORITY[b.status] || 99;
            comp = prioA - prioB;
            break;
          }
          default:
            comp = 0;
        }

        if (comp !== 0) {
          return sortOrder === 'asc' ? comp : -comp;
        }

        // Desempate natural por fecha más reciente
        return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
      });
    }

    // 2. Ordenamiento Natural Canónico: Prioridad por Estado (Pendientes primero) y Fecha más reciente
    return [...filteredDrafts].sort((a, b) => {
      const priorityA = STATUS_PRIORITY[a.status] || 99;
      const priorityB = STATUS_PRIORITY[b.status] || 99;
      if (priorityA !== priorityB) {
        return priorityA - priorityB;
      }
      return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
    });
  }, [filteredDrafts, sortField, sortOrder, draftTotalsMap]);

  const activeEditableTotals = useMemo(() => {
    const active = editableItems.filter(itm => !itm.isDeleted);
    let sub = 0;
    let tax = 0;
    let unmatched = false;

    active.forEach(item => {
      if (!item.matched_product_id) unmatched = true;
      const prod = products.find(p => p.id === item.matched_product_id);
      const qty = Number(item.quantity) || 0;
      const price = prod ? (contractPrices[prod.id] !== undefined && contractPrices[prod.id] !== null ? contractPrices[prod.id] : 0) : 0;
      const lineSub = qty * price;
      const iva = prod?.iva_rate ? (Number(prod.iva_rate) / 100) : 0;
      sub += lineSub;
      tax += lineSub * iva;
    });

    return {
      activeItems: active,
      subtotal: sub,
      totalTax: tax,
      totalPayable: sub + tax,
      hasUnmatchedItems: unmatched
    };
  }, [editableItems, products, contractPrices]);

  const { activeItems, subtotal, totalTax, totalPayable, hasUnmatchedItems } = activeEditableTotals;
  const totalValue = totalPayable;
  const theadTop = `${(topOffset || 133) + bannerHeight}px`;

  return (
    <div style={{ padding: '0', maxWidth: '100%', margin: '0' }}>
      {/* Sticky Banner: Pedidos por Procesar + Barra de Filtros (Fijado magnéticamente debajo del dock de tabs) */}
      <div 
        ref={bannerRef}
        style={{
          position: 'sticky',
          top: topOffset ? `${topOffset}px` : '133px',
          zIndex: 40,
          backgroundColor: '#FFFFFF',
          padding: '0.65rem 1rem',
          borderRadius: '12px',
          border: '1px solid #E2E8F0',
          boxShadow: '0 4px 16px -2px rgba(0, 0, 0, 0.06)',
          marginBottom: '0.5rem'
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem', flexWrap: 'nowrap', gap: '12px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '14px', flexWrap: 'nowrap', minWidth: 0 }}>
          <h1 style={{ fontSize: '1.05rem', fontWeight: '800', color: THEME.colors.textMain, margin: 0, display: 'flex', alignItems: 'center', gap: '8px', whiteSpace: 'nowrap' }}>
            <Mail size={18} style={{ color: THEME.colors.primary }} /> Pedidos por Procesar (Email Inbound)
          </h1>

          {/* Barra Láser Horizontal de 3 Particiones en el Eje X (0px extra en Eje Y — Escenario 397) */}
          <div
            onMouseEnter={() => setShowChannelLaserTooltip(true)}
            onMouseLeave={() => setShowChannelLaserTooltip(false)}
            style={{
              position: 'relative',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '3px 10px',
              borderRadius: '999px',
              backgroundColor: '#F8FAFC',
              border: '1px solid #E2E8F0',
              cursor: 'pointer',
              userSelect: 'none',
              flexShrink: 0,
            }}
          >
            <span style={{ fontSize: '0.68rem', fontWeight: '800', color: '#2563EB', whiteSpace: 'nowrap', letterSpacing: '0.01em' }}>
              .co {channelTransitionTelemetry.pctBlue}%
            </span>

            {/* Pista Láser de 3 Particiones + Línea de Objetivo */}
            <div
              style={{
                position: 'relative',
                width: '180px',
                height: '6px',
                backgroundColor: '#E2E8F0',
                borderRadius: '999px',
                overflow: 'visible',
                display: 'flex',
                 alignItems: 'center',
              }}
            >
              <div
                style={{
                  width: '100%',
                  height: '100%',
                  borderRadius: '999px',
                  overflow: 'hidden',
                  display: 'flex',
                }}
              >
                {/* Partición 1 — Azul (#2563EB): Solo Canal 3 (.co) */}
                <div
                  style={{
                    width: `${channelTransitionTelemetry.pctBlue}%`,
                    height: '100%',
                    backgroundColor: '#2563EB',
                    transition: 'width 0.35s ease',
                  }}
                />
                {/* Partición 2 — Violeta (#8B5CF6): Ambos Canales (1-2 y 3 conciliados) */}
                <div
                  style={{
                    width: `${channelTransitionTelemetry.pctPurple}%`,
                    height: '100%',
                    backgroundColor: '#8B5CF6',
                    transition: 'width 0.35s ease',
                  }}
                />
                {/* Partición 3 — Rojo (#EF4444): Solo Canal 1-2 (.com heredado) */}
                <div
                  style={{
                    width: `${channelTransitionTelemetry.pctRed}%`,
                    height: '100%',
                    backgroundColor: '#EF4444',
                    transition: 'width 0.35s ease',
                  }}
                />
              </div>

              {/* Línea de Objetivo (Goal Marker Line) en el extremo derecho (100%) */}
              <div
                style={{
                  position: 'absolute',
                  right: '-2px',
                  top: '-3px',
                  width: '3px',
                  height: '12px',
                  borderRadius: '2px',
                  backgroundColor:
                    channelTransitionTelemetry.milestoneState === 'STATE_C_SHUTDOWN_4'
                      ? '#10B981'
                      : channelTransitionTelemetry.milestoneState === 'STATE_B_SHUTDOWN_1_2'
                        ? '#8B5CF6'
                        : '#64748B',
                  boxShadow:
                    channelTransitionTelemetry.milestoneState === 'STATE_C_SHUTDOWN_4'
                      ? '0 0 6px rgba(16, 185, 129, 0.7)'
                      : channelTransitionTelemetry.milestoneState === 'STATE_B_SHUTDOWN_1_2'
                        ? '0 0 6px rgba(139, 92, 246, 0.6)'
                        : 'none',
                }}
              />
            </div>

            {channelTransitionTelemetry.pctPurple > 0 && (
              <span style={{ fontSize: '0.66rem', fontWeight: '800', color: '#7C3AED', whiteSpace: 'nowrap' }}>
                Ambos {channelTransitionTelemetry.pctPurple}%
              </span>
            )}

            {/* Píldora compacta de Estado / Meta */}
            {channelTransitionTelemetry.milestoneState === 'STATE_C_SHUTDOWN_4' ? (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  fontSize: '0.64rem',
                  fontWeight: '800',
                  color: '#047857',
                  backgroundColor: '#D1FAE5',
                  padding: '1px 6px',
                  borderRadius: '999px',
                  whiteSpace: 'nowrap',
                }}
              >
                <CheckCircle2 size={10} /> 100% .co: Apagar (4)
              </span>
            ) : channelTransitionTelemetry.milestoneState === 'STATE_B_SHUTDOWN_1_2' ? (
              <span
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '3px',
                  fontSize: '0.64rem',
                  fontWeight: '800',
                  color: '#6D28D9',
                  backgroundColor: '#EDE9FE',
                  padding: '1px 6px',
                  borderRadius: '999px',
                  whiteSpace: 'nowrap',
                }}
              >
                <Zap size={10} /> 0% Rojo: Apagar (1-2)
              </span>
            ) : (
              <span style={{ fontSize: '0.66rem', fontWeight: '700', color: '#DC2626', whiteSpace: 'nowrap' }}>
                .com {channelTransitionTelemetry.pctRed}%
              </span>
            )}

            {/* Tooltip Flotante Rico al pasar el cursor */}
            {showChannelLaserTooltip && (
              <div
                style={{
                  position: 'absolute',
                  top: 'calc(100% + 8px)',
                  left: '0',
                  width: '360px',
                  backgroundColor: '#0F172A',
                  color: '#F8FAFC',
                  borderRadius: '10px',
                  padding: '12px 14px',
                  boxShadow: '0 14px 28px -4px rgba(15, 23, 42, 0.45)',
                  border: '1px solid #334155',
                  zIndex: 120,
                  fontSize: '0.73rem',
                  lineHeight: '1.45',
                  cursor: 'default',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '8px', borderBottom: '1px solid #1E293B', paddingBottom: '6px' }}>
                  <span style={{ fontWeight: '800', color: '#FFFFFF', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <Zap size={13} color="#38BDF8" /> Termómetro de Emancipación (.co vs .com)
                  </span>
                  <span style={{ fontSize: '0.66rem', color: '#94A3B8', fontWeight: '700' }}>
                    Total: {channelTransitionTelemetry.total} pedidos
                  </span>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginBottom: '10px' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#93C5FD', fontWeight: '700' }}>
                      <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#2563EB', display: 'inline-block' }} />
                      Solo Canal 3 (@frufresco.co directo)
                    </span>
                    <span style={{ fontWeight: '800', color: '#FFFFFF' }}>
                      {channelTransitionTelemetry.countBlue} ({channelTransitionTelemetry.pctBlue}%)
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#C4B5FD', fontWeight: '700' }}>
                      <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#8B5CF6', display: 'inline-block' }} />
                      Ambos Canales (1-2 y 3 conciliados)
                    </span>
                    <span style={{ fontWeight: '800', color: '#FFFFFF' }}>
                      {channelTransitionTelemetry.countPurple} ({channelTransitionTelemetry.pctPurple}%)
                    </span>
                  </div>

                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ display: 'flex', alignItems: 'center', gap: '6px', color: '#FCA5A5', fontWeight: '700' }}>
                      <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#EF4444', display: 'inline-block' }} />
                      Solo Canal 1-2 (@frufresco.com heredado)
                    </span>
                    <span style={{ fontWeight: '800', color: '#FFFFFF' }}>
                      {channelTransitionTelemetry.countRed} ({channelTransitionTelemetry.pctRed}%)
                    </span>
                  </div>
                </div>

                <div
                  style={{
                    backgroundColor: '#1E293B',
                    borderRadius: '8px',
                    padding: '8px 10px',
                    borderLeft:
                      channelTransitionTelemetry.milestoneState === 'STATE_C_SHUTDOWN_4'
                        ? '3px solid #10B981'
                        : channelTransitionTelemetry.milestoneState === 'STATE_B_SHUTDOWN_1_2'
                          ? '3px solid #8B5CF6'
                          : '3px solid #F59E0B',
                  }}
                >
                  {channelTransitionTelemetry.milestoneState === 'STATE_C_SHUTDOWN_4' ? (
                    <div style={{ color: '#A7F3D0', fontWeight: '700', display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                      <CheckCircle2 size={14} style={{ flexShrink: 0, marginTop: '2px' }} />
                      <span>
                        <strong>Hito 2 Alcanzado (100% Azul):</strong> El 100% de los pedidos viaja exclusivamente por @frufresco.co. Ya puedes apagar los vestigios (1), (2) y el Instrumento (4).
                      </span>
                    </div>
                  ) : channelTransitionTelemetry.milestoneState === 'STATE_B_SHUTDOWN_1_2' ? (
                    <div style={{ color: '#DDD6FE', fontWeight: '700', display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                      <Zap size={14} style={{ flexShrink: 0, marginTop: '2px' }} />
                      <span>
                        <strong>Hito 1 Alcanzado (0% Rojo):</strong> Ningún pedido depende exclusivamente del canal viejo. Ya es seguro apagar los Canales (1) y (2); al hacerlo, la franja violeta pasará a 100% Azul y podrás apagar (4).
                      </span>
                    </div>
                  ) : (
                    <div style={{ color: '#FDE68A', fontWeight: '600', display: 'flex', alignItems: 'flex-start', gap: '6px' }}>
                      <Info size={14} style={{ flexShrink: 0, marginTop: '2px' }} />
                      <span>
                        <strong>En Transición Activa:</strong> Aún hay {channelTransitionTelemetry.countRed} pedido(s) entrando solo por el canal heredado (1-2). Mantener encendidos (1), (2) y el Instrumento (4) hasta que el segmento rojo llegue a 0%.
                      </span>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
          {/* Sound Toggle (Alertas Sonoras) */}
          <button 
            type="button"
            onClick={() => {
              setSoundEnabled(prev => {
                const next = !prev;
                if (typeof window !== 'undefined') {
                  localStorage.setItem('email_drafts_sound_enabled', String(next));
                }
                if (next) {
                  unlockAudioContext();
                  playInboundOrderPing(true);
                  showToast('Notificaciones sonoras activadas.', 'success');
                } else {
                  showToast('Notificaciones sonoras silenciadas.', 'info');
                }
                return next;
              });
            }}
            title={soundEnabled ? 'Notificación sonora activada al recibir pedido. Clic para silenciar.' : 'Sonido silenciado. Clic para activar alertas sonoras.'}
            style={{ 
              display: 'inline-flex', 
              alignItems: 'center', 
              justifyContent: 'center',
              backgroundColor: soundEnabled ? '#ECFDF5' : '#F1F5F9', 
              borderRadius: THEME.radius.md,
              width: '32px',
              height: '32px',
              cursor: 'pointer',
              border: soundEnabled ? '1.5px solid #10B981' : '1px solid #CBD5E1',
              transition: 'all 0.15s'
            }}
            onMouseEnter={e => e.currentTarget.style.backgroundColor = soundEnabled ? '#D1FAE5' : '#E2E8F0'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = soundEnabled ? '#ECFDF5' : '#F1F5F9'}
          >
            {soundEnabled ? (
              <Bell size={16} color="#059669" strokeWidth={2.2} />
            ) : (
              <BellOff size={16} color="#64748B" strokeWidth={2} />
            )}
          </button>

          {/* Shortcuts Icon */}
          <button 
            type="button"
            onClick={() => setShowShortcuts(true)}
            title="Manual de Atajos de Teclado (Shift + ?)"
            style={{ 
              display: 'inline-flex', 
              alignItems: 'center', 
              justifyContent: 'center',
              backgroundColor: THEME.colors.primaryLight, 
              borderRadius: THEME.radius.md,
              width: '32px',
              height: '32px',
              cursor: 'pointer',
              border: 'none',
              transition: 'background-color 0.15s'
            }}
            onMouseEnter={e => e.currentTarget.style.backgroundColor = 'rgba(13, 122, 87, 0.15)'}
            onMouseLeave={e => e.currentTarget.style.backgroundColor = THEME.colors.primaryLight}
          >
            <Keyboard size={16} color={THEME.colors.primary} strokeWidth={2.3} />
          </button>

          {/* Actualizar Bandeja */}
          <button 
            onClick={() => fetchDrafts()}
            title="Actualizar Bandeja (Alt+A)"
            style={{
              padding: '0.35rem 0.8rem',
              backgroundColor: 'white',
              border: `1px solid ${THEME.colors.border}`,
              borderRadius: THEME.radius.md,
              fontWeight: '700',
              cursor: 'pointer',
              fontSize: '0.78rem',
              whiteSpace: 'nowrap',
              height: '32px',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '4px',
              transition: 'all 0.15s'
            }}
          >
            <RefreshCw size={13} strokeWidth={2.2} style={{ color: THEME.colors.primary }} />
            <span>Actualizar</span>
            <span style={{ opacity: 0.5, fontSize: '0.70rem', fontWeight: 600 }}>(Alt+A)</span>
          </button>

          <button
            type="button"
            disabled={runningWatchdog}
            onClick={() => runImapWatchdog(true)}
            title="Auditar Hostinger INBOX vs Base de Datos (últimos 7 días)"
            style={{
              height: '32px',
              padding: '0 0.7rem',
              borderRadius: THEME.radius.md,
              border: watchdogStatus?.missingCount > 0 || watchdogStatus?.error ? '1.5px solid #DC2626' : `1px solid ${THEME.colors.border}`,
              backgroundColor: watchdogStatus?.missingCount > 0 || watchdogStatus?.error ? '#FEF2F2' : '#FFFFFF',
              color: watchdogStatus?.missingCount > 0 || watchdogStatus?.error ? '#B91C1C' : THEME.colors.textMain,
              fontSize: '0.76rem',
              fontWeight: 700,
              cursor: runningWatchdog ? 'wait' : 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '5px',
              transition: 'all 0.15s'
            }}
          >
            {runningWatchdog ? <Loader2 size={13} className="animate-spin" /> : <ShieldAlert size={13} strokeWidth={2.2} />}
            <span>{runningWatchdog ? 'Auditando...' : 'Auditar Buzón'}</span>
          </button>
        </div>
      </div>

      {/* Hostinger Watchdog Alert Banner (Escenario 463) */}
      {watchdogStatus && (watchdogStatus.error || watchdogStatus.missingCount > 0 || watchdogStatus.recoveredCount > 0) && (
        <div style={{
          backgroundColor: watchdogStatus.error || watchdogStatus.missingCount > 0 ? '#FEF2F2' : '#ECFDF5',
          border: `1.5px solid ${watchdogStatus.error || watchdogStatus.missingCount > 0 ? '#FCA5A5' : '#6EE7B7'}`,
          borderRadius: '12px',
          padding: '10px 16px',
          marginBottom: '0.85rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '12px',
          flexWrap: 'wrap'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
            <ShieldAlert size={18} color={watchdogStatus.error || watchdogStatus.missingCount > 0 ? '#DC2626' : '#059669'} />
            <div style={{ fontSize: '0.8rem', color: watchdogStatus.error || watchdogStatus.missingCount > 0 ? '#7F1D1D' : '#065F46', fontWeight: '700' }}>
              {watchdogStatus.error ? (
                <span>Alerta Watchdog Hostinger: {watchdogStatus.error}</span>
              ) : watchdogStatus.missingCount > 0 ? (
                <span>
                  Alerta Watchdog: {watchdogStatus.missingCount} correo(s) en Hostinger aún pendientes de sincronizar
                  {Array.isArray(watchdogStatus.missingSamples) && watchdogStatus.missingSamples.length > 0
                    ? ` (${watchdogStatus.missingSamples.slice(0, 2).map((s: any) => s.subject).join(' · ')})`
                    : ''}
                </span>
              ) : (
                <span>
                  Watchdog Hostinger: se rescataron automáticamente {watchdogStatus.recoveredCount} correo(s) faltante(s) hacia esta bandeja.
                </span>
              )}
            </div>
          </div>
          <button
            type="button"
            disabled={runningWatchdog}
            onClick={() => runImapWatchdog(true)}
            style={{
              padding: '4px 10px',
              borderRadius: '8px',
              border: '1px solid currentColor',
              backgroundColor: 'white',
              color: watchdogStatus.error || watchdogStatus.missingCount > 0 ? '#B91C1C' : '#047857',
              fontSize: '0.75rem',
              fontWeight: 800,
              cursor: runningWatchdog ? 'wait' : 'pointer'
            }}
          >
            {runningWatchdog ? 'Auditando...' : 'Re-auditar ahora'}
          </button>
        </div>
      )}

      {/* AI Health Alert Banner */}
      {aiHealth && !aiBannerDismissed && (
        <div style={{
          backgroundColor: '#FFFBEB',
          border: '1px solid #FCD34D',
          borderRadius: '12px',
          padding: '12px 18px',
          marginBottom: '1rem',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '14px',
          boxShadow: '0 2px 6px rgba(245, 158, 11, 0.08)'
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
            <div style={{ width: '32px', height: '32px', borderRadius: '8px', backgroundColor: '#FEF3C7', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
              <AlertTriangle size={18} color="#D97706" />
            </div>
            <div>
              <div style={{ fontSize: '0.84rem', fontWeight: '800', color: '#92400E' }}>
                Aviso de Motor IA: {aiHealth.message || 'Interrupción temporal en la extracción automática.'}
              </div>
              <div style={{ fontSize: '0.74rem', color: '#B45309', fontWeight: '500', display: 'flex', alignItems: 'center', gap: '5px', marginTop: '2px' }}>
                <Zap size={13} strokeWidth={2.5} style={{ color: '#D97706', flexShrink: 0 }} />
                <span><strong>La operación manual continúa 100% activa</strong> (puedes procesar borradores, seleccionar productos y gestionar pedidos sin interrupciones). Por favor notifica a administración.</span>
              </div>
            </div>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
            <button
              type="button"
              onClick={checkAiHealth}
              style={{
                padding: '5px 12px',
                borderRadius: '6px',
                backgroundColor: '#FFFFFF',
                border: '1px solid #FCD34D',
                color: '#92400E',
                fontSize: '0.75rem',
                fontWeight: '800',
                cursor: 'pointer'
              }}
            >
              Re-verificar
            </button>
            <button
              type="button"
              onClick={() => setAiBannerDismissed(true)}
              style={{ background: 'none', border: 'none', color: '#92400E', cursor: 'pointer', padding: '4px' }}
              title="Cerrar aviso"
            >
              <X size={16} />
            </button>
          </div>
        </div>
      )}

      {/* Filter Bar */}
      <div style={{ display: 'flex', gap: '0.75rem', marginBottom: '0', flexWrap: 'wrap', alignItems: 'center', minHeight: '38px' }}>
        {false && selectedDraftIds.length > 0 ? (
          <div />
        ) : (
          <>
        {/* Date Filter Quick Group */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
          {/* Todas (Default) */}
          <button
            type="button"
            onClick={() => setSelectedDate('')}
            style={{
              height: '38px',
              padding: '0 12px',
              borderRadius: THEME.radius.md,
              border: !selectedDate ? `2px solid ${THEME.colors.primary}` : `1px solid ${THEME.colors.border}`,
              backgroundColor: !selectedDate ? '#ECFDF5' : '#FFFFFF',
              color: !selectedDate ? '#065F46' : '#475569',
              fontWeight: !selectedDate ? 800 : 600,
              fontSize: '0.8rem',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: !selectedDate ? '0 2px 4px rgba(16, 185, 129, 0.15)' : 'none',
              transition: 'all 0.15s'
            }}
            title="Ver toda la bandeja de entrada acumulada (por defecto)"
          >
            <Filter size={14} color={!selectedDate ? '#059669' : '#64748B'} />
            <span>Todas</span>
            {drafts.length > 0 && (
              <span style={{
                backgroundColor: !selectedDate ? '#059669' : '#F1F5F9',
                color: !selectedDate ? '#FFFFFF' : '#475569',
                padding: '1px 6px',
                borderRadius: '10px',
                fontSize: '0.7rem',
                fontWeight: 800
              }}>
                {drafts.length}
              </span>
            )}
          </button>

          {/* Hoy (Bogota Today) */}
          <button
            type="button"
            onClick={() => {
              const todayStr = getBogotaTodayStr();
              setSelectedDate(prev => prev === todayStr ? '' : todayStr);
            }}
            style={{
              height: '38px',
              padding: '0 12px',
              borderRadius: THEME.radius.md,
              border: selectedDate === todayBogotaStr ? `2px solid ${THEME.colors.primary}` : `1px solid ${THEME.colors.border}`,
              backgroundColor: selectedDate === todayBogotaStr ? '#ECFDF5' : '#FFFFFF',
              color: selectedDate === todayBogotaStr ? '#065F46' : '#475569',
              fontWeight: selectedDate === todayBogotaStr ? 800 : 600,
              fontSize: '0.8rem',
              cursor: 'pointer',
              display: 'inline-flex',
              alignItems: 'center',
              gap: '6px',
              boxShadow: selectedDate === todayBogotaStr ? '0 2px 4px rgba(16, 185, 129, 0.15)' : 'none',
              transition: 'all 0.15s'
            }}
            title={selectedDate === todayBogotaStr ? 'Quitar filtro de hoy y ver todas' : 'Filtrar solo correos recibidos hoy'}
          >
            <Zap size={14} color={selectedDate === todayBogotaStr ? '#059669' : '#64748B'} />
            <span>Hoy</span>
            {todayDraftsCount > 0 && (
              <span style={{
                backgroundColor: selectedDate === todayBogotaStr ? '#059669' : '#F1F5F9',
                color: selectedDate === todayBogotaStr ? '#FFFFFF' : '#475569',
                padding: '1px 6px',
                borderRadius: '10px',
                fontSize: '0.7rem',
                fontWeight: 800
              }}>
                {todayDraftsCount}
              </span>
            )}
          </button>

          {/* Date Picker Pill (Calendario específico) */}
          <div 
            onClick={() => {
              try {
                mainDateInputRef.current?.showPicker();
              } catch {
                mainDateInputRef.current?.focus();
              }
            }}
            style={{ 
              position: 'relative',
              display: 'inline-flex', 
              alignItems: 'center', 
              height: '38px',
              boxSizing: 'border-box',
              backgroundColor: (selectedDate && selectedDate !== todayBogotaStr) ? '#ECFDF5' : 'white', 
              border: (selectedDate && selectedDate !== todayBogotaStr) ? '2px solid #10B981' : `1px solid ${THEME.colors.border}`, 
              borderRadius: THEME.radius.md,
              padding: '0 0.85rem',
              gap: '6px',
              cursor: 'pointer',
              transition: 'all 0.15s ease',
              boxShadow: (selectedDate && selectedDate !== todayBogotaStr) ? '0 1px 3px rgba(16, 185, 129, 0.15)' : 'none',
              userSelect: 'none'
            }}
            title={selectedDate ? `Filtro activo: ${selectedDate}. Clic para cambiar.` : 'Elegir otra fecha específica'}
          >
            <Calendar size={14} color={(selectedDate && selectedDate !== todayBogotaStr) ? '#059669' : THEME.colors.textSecondary} />
            
            <span style={{ 
              fontSize: '0.8rem', 
              fontWeight: (selectedDate && selectedDate !== todayBogotaStr) ? 800 : 600, 
              color: (selectedDate && selectedDate !== todayBogotaStr) ? '#065F46' : '#475569',
              letterSpacing: '-0.01em',
              whiteSpace: 'nowrap'
            }}>
              {selectedDate && selectedDate !== todayBogotaStr ? formatFilterDateLabel(selectedDate) : 'Calendario'}
            </span>

            {selectedDate && selectedDate !== todayBogotaStr ? (
              <button 
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setSelectedDate('');
                }}
                title="Quitar filtro de fecha"
                style={{
                  background: 'rgba(16, 185, 129, 0.15)',
                  border: 'none',
                  borderRadius: '50%',
                  width: '18px',
                  height: '18px',
                  cursor: 'pointer',
                  color: '#065F46',
                  display: 'inline-flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  padding: 0,
                  marginLeft: '2px',
                  transition: 'background 0.15s'
                }}
                onMouseEnter={e => e.currentTarget.style.background = 'rgba(239, 68, 68, 0.2)'}
                onMouseLeave={e => e.currentTarget.style.background = 'rgba(16, 185, 129, 0.15)'}
              >
                <X size={12} strokeWidth={2.5} />
              </button>
            ) : (
              <ChevronDown size={13} color="#94A3B8" />
            )}

            <input 
              ref={mainDateInputRef}
              type="date"
              className="hide-native-date-picker-indicator"
              value={selectedDate}
              onChange={(e) => setSelectedDate(e.target.value)}
              style={{
                position: 'absolute',
                top: '100%',
                left: 0,
                width: '100%',
                height: 0,
                opacity: 0,
                pointerEvents: 'none'
              }}
            />
          </div>

          {/* Rezagos de fechas anteriores alerta contextual (Escenario 428) */}
          {selectedDate && (totalHistoricPending - countPending) > 0 && (
            <button
              type="button"
              onClick={() => setSelectedDate('')}
              style={{
                height: '38px',
                padding: '0 10px',
                borderRadius: THEME.radius.md,
                border: '1.5px dashed #F59E0B',
                backgroundColor: '#FFFBEB',
                color: '#B45309',
                fontWeight: 800,
                fontSize: '0.75rem',
                cursor: 'pointer',
                display: 'inline-flex',
                alignItems: 'center',
                gap: '5px',
                transition: 'all 0.15s'
              }}
              title={`Hay ${totalHistoricPending - countPending} pedido(s) pendientes de fechas anteriores. Haz clic para ver toda la bandeja.`}
            >
              <Clock size={13} color="#D97706" />
              <span>+{totalHistoricPending - countPending} en Otras Fechas</span>
            </button>
          )}
        </div>

        {/* Search Input */}
        <div style={{ 
          flex: 1, 
          display: 'flex', 
          alignItems: 'center', 
          backgroundColor: THEME.colors.background, 
          border: 'none', 
          borderRadius: THEME.radius.md,
          padding: '0.6rem 1rem',
          gap: '8px'
        }}>
          <Search size={16} color={THEME.colors.textSecondary} />
          <input 
            id="search-input"
            type="text" 
            placeholder="Buscar por ID, empresa, @estado..." 
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            style={{ 
              border: 'none', 
              background: 'transparent', 
              outline: 'none', 
              width: '100%', 
              fontSize: '0.85rem',
              color: THEME.colors.textMain,
              fontWeight: 600
            }} 
          />
          {searchQuery && (
            <button 
              onClick={() => setSearchQuery('')}
              style={{
                background: 'none',
                border: 'none',
                cursor: 'pointer',
                color: THEME.colors.textSecondary,
                padding: '2px',
                display: 'flex',
                alignItems: 'center'
              }}
            >
              <X size={14} />
            </button>
          )}
        </div>

        {/* Channel Dropdown Removed */}

        {/* Status Tabs */}
        <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
          {/* Tab: Pendientes */}
          <button
            type="button"
            onClick={() => setSelectedStatus('pending')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '0.5rem 1rem',
              backgroundColor: selectedStatus === 'pending' ? '#FFFBEB' : 'white',
              border: selectedStatus === 'pending' ? '2px solid #D97706' : `1px solid ${THEME.colors.border}`,
              borderRadius: '10px',
              fontWeight: 800,
              fontSize: '0.8rem',
              color: selectedStatus === 'pending' ? '#B45309' : THEME.colors.textSecondary,
              cursor: 'pointer',
              boxShadow: selectedStatus === 'pending' ? '0 2px 4px rgba(217, 119, 6, 0.15)' : 'none',
              transition: 'all 0.15s',
              height: '38px',
              boxSizing: 'border-box'
            }}
          >
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#D97706' }}></span>
            Pendientes
            <span style={{
              marginLeft: '4px',
              fontSize: '0.75rem',
              backgroundColor: selectedStatus === 'pending' ? '#FBBF24' : THEME.colors.background,
              color: selectedStatus === 'pending' ? '#78350F' : THEME.colors.textSecondary,
              padding: '2px 6px',
              borderRadius: '9999px',
              fontWeight: 800
            }}>{countPending}</span>
          </button>

          {/* Tab: Gestionados */}
          <button
            type="button"
            onClick={() => setSelectedStatus('approved')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '0.5rem 1rem',
              backgroundColor: selectedStatus === 'approved' ? '#ECFDF5' : 'white',
              border: selectedStatus === 'approved' ? '2px solid #059669' : `1px solid ${THEME.colors.border}`,
              borderRadius: '10px',
              fontWeight: 800,
              fontSize: '0.8rem',
              color: selectedStatus === 'approved' ? '#047857' : THEME.colors.textSecondary,
              cursor: 'pointer',
              boxShadow: selectedStatus === 'approved' ? '0 2px 4px rgba(5, 150, 105, 0.15)' : 'none',
              transition: 'all 0.15s',
              height: '38px',
              boxSizing: 'border-box'
            }}
          >
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#059669' }}></span>
            Gestionados
            <span style={{
              marginLeft: '4px',
              fontSize: '0.75rem',
              backgroundColor: selectedStatus === 'approved' ? '#A7F3D0' : THEME.colors.background,
              color: selectedStatus === 'approved' ? '#064E3B' : THEME.colors.textSecondary,
              padding: '2px 6px',
              borderRadius: '9999px',
              fontWeight: 800
            }}>{countApproved}</span>
          </button>

          {/* Tab: Rechazados */}
          <button
            type="button"
            onClick={() => setSelectedStatus('rejected')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '0.5rem 1rem',
              backgroundColor: selectedStatus === 'rejected' ? '#FEF2F2' : 'white',
              border: selectedStatus === 'rejected' ? '2px solid #DC2626' : `1px solid ${THEME.colors.border}`,
              borderRadius: '10px',
              fontWeight: 800,
              fontSize: '0.8rem',
              color: selectedStatus === 'rejected' ? '#B91C1C' : THEME.colors.textSecondary,
              cursor: 'pointer',
              boxShadow: selectedStatus === 'rejected' ? '0 2px 4px rgba(220, 38, 38, 0.15)' : 'none',
              transition: 'all 0.15s',
              height: '38px',
              boxSizing: 'border-box'
            }}
          >
            <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#EF4444' }}></span>
            Rechazados
            <span style={{
              marginLeft: '4px',
              fontSize: '0.75rem',
              backgroundColor: selectedStatus === 'rejected' ? '#FCA5A5' : THEME.colors.background,
              color: selectedStatus === 'rejected' ? '#7F1D1D' : THEME.colors.textSecondary,
              padding: '2px 6px',
              borderRadius: '9999px',
              fontWeight: 800
            }}>{countRejected}</span>
          </button>

          {/* Tab: Todos */}
          <button
            type="button"
            onClick={() => setSelectedStatus('all')}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
              padding: '0.5rem 1rem',
              backgroundColor: selectedStatus === 'all' ? THEME.colors.background : 'white',
              border: selectedStatus === 'all' ? '2px solid #4B5563' : `1px solid ${THEME.colors.border}`,
              borderRadius: '10px',
              fontWeight: 800,
              fontSize: '0.8rem',
              color: selectedStatus === 'all' ? '#1F2937' : THEME.colors.textSecondary,
              cursor: 'pointer',
              boxShadow: selectedStatus === 'all' ? '0 2px 4px rgba(75, 85, 99, 0.15)' : 'none',
              transition: 'all 0.15s',
              height: '38px',
              boxSizing: 'border-box'
            }}
          >
            Todos
            <span style={{
              marginLeft: '4px',
              fontSize: '0.75rem',
              backgroundColor: selectedStatus === 'all' ? '#D1D5DB' : THEME.colors.background,
              color: selectedStatus === 'all' ? '#1F2937' : THEME.colors.textSecondary,
              padding: '2px 6px',
              borderRadius: '9999px',
              fontWeight: 800
            }}>{countAll}</span>
          </button>
        </div>
        </>
        )}
      </div>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '4rem 2rem', backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}`, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: '1rem' }}>
          <Loader2 size={40} className="animate-spin" style={{ color: THEME.colors.primary }} />
          <div style={{ fontSize: '0.95rem', fontWeight: '700', color: THEME.colors.textMain }}>Cargando bandeja de pedidos...</div>
          <p style={{ margin: 0, fontSize: '0.82rem', color: THEME.colors.textSecondary }}>Sincronizando correos con la base de datos</p>
        </div>
      ) : sortedFilteredDrafts.length === 0 ? (
        <div style={{ textAlign: 'center', padding: '3rem', backgroundColor: 'white', borderRadius: THEME.radius.lg, border: `1px solid ${THEME.colors.border}` }}>
          <Mail size={32} style={{ opacity: 0.3, marginBottom: '1rem', color: '#9CA3AF' }} />
          <h3 style={{ fontSize: '1.1rem', color: '#4B5563', margin: '0 0 4px 0' }}>
            {searchQuery.trim() && countAll > 0 && selectedStatus !== 'all'
              ? `Sin coincidencias en ${selectedStatus === 'pending' ? 'Pendientes' : selectedStatus === 'approved' ? 'Gestionados' : 'Rechazados'}`
              : 'Bandeja Vacía'}
          </h3>
          <p style={{ margin: 0, fontSize: '0.85rem', color: '#9CA3AF' }}>
            {searchQuery.trim() && countAll > 0 && selectedStatus !== 'all'
              ? `Se encontraron ${countAll} correo(s) coincidente(s) en otros estados para "${searchQuery.trim()}".`
              : 'No se encontraron correos con los filtros actuales.'}
          </p>
          {searchQuery.trim() && countAll > 0 && selectedStatus !== 'all' && (
            <div style={{ display: 'flex', justifyContent: 'center', gap: '8px', flexWrap: 'wrap', marginTop: '1rem' }}>
              <button
                type="button"
                onClick={() => setSelectedStatus('all')}
                style={{ padding: '7px 14px', borderRadius: '8px', border: 'none', backgroundColor: '#0D7A57', color: '#FFFFFF', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
              >
                Ver Todos ({countAll})
              </button>
              {countApproved > 0 && selectedStatus !== 'approved' && (
                <button
                  type="button"
                  onClick={() => setSelectedStatus('approved')}
                  style={{ padding: '7px 14px', borderRadius: '8px', border: '1px solid #A7F3D0', backgroundColor: '#ECFDF5', color: '#065F46', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
                >
                  Gestionados ({countApproved})
                </button>
              )}
              {countRejected > 0 && selectedStatus !== 'rejected' && (
                <button
                  type="button"
                  onClick={() => setSelectedStatus('rejected')}
                  style={{ padding: '7px 14px', borderRadius: '8px', border: '1px solid #FECACA', backgroundColor: '#FEF2F2', color: '#991B1B', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
                >
                  Rechazados ({countRejected})
                </button>
              )}
              {countPending > 0 && selectedStatus !== 'pending' && (
                <button
                  type="button"
                  onClick={() => setSelectedStatus('pending')}
                  style={{ padding: '7px 14px', borderRadius: '8px', border: '1px solid #FDE68A', backgroundColor: '#FFFBEB', color: '#92400E', fontWeight: 700, fontSize: '0.8rem', cursor: 'pointer' }}
                >
                  Pendientes ({countPending})
                </button>
              )}
            </div>
          )}
        </div>
      ) : viewMode === 'list' ? (
        <>
          <div style={{ backgroundColor: THEME.colors.surface, borderRadius: THEME.radius.lg, boxShadow: THEME.shadow.sm, border: `1px solid ${THEME.colors.border}`, position: 'relative', overflow: 'visible' }}>
            <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0 }}>
              <thead style={{ position: 'sticky', top: theadTop, zIndex: 30, backgroundColor: THEME.colors.tableHeaderBg || '#F1F5F9' }}>
                <tr style={{ backgroundColor: THEME.colors.tableHeaderBg || '#F1F5F9', borderBottom: `2px solid ${THEME.colors.tableHeaderBorder || '#CBD5E1'}`, boxShadow: '0 4px 6px -1px rgba(0,0,0,0.04)' }}>
                  {/* 0. Indicador de estado */}
                  <th style={{
                    position: 'sticky',
                    top: theadTop,
                    zIndex: 30,
                    backgroundColor: THEME.colors.tableHeaderBg || '#F1F5F9',
                    padding: '0.85rem 0.25rem',
                    width: '14px',
                    textAlign: 'center',
                    borderBottom: `2px solid ${THEME.colors.tableHeaderBorder || '#CBD5E1'}`,
                    borderTopLeftRadius: THEME.radius.lg,
                    boxShadow: '0 4px 6px -2px rgba(0,0,0,0.04)',
                    ...THEME.typography?.tableHeader
                  }} />

                  {/* 1. Asunto / Fecha & Remitente */}
                  <th 
                    onClick={() => handleSort('date')}
                    title="Ordenar por fecha de recepción (clic) o por Asunto A→Z"
                    style={{
                      position: 'sticky',
                      top: theadTop,
                      zIndex: 30,
                      backgroundColor: THEME.colors.tableHeaderBg || '#F1F5F9',
                      padding: '0.75rem 0.85rem',
                      width: '38%',
                      textAlign: 'left',
                      borderBottom: `2px solid ${THEME.colors.tableHeaderBorder || '#CBD5E1'}`,
                      boxShadow: '0 4px 6px -2px rgba(0,0,0,0.04)',
                      fontSize: '0.70rem',
                      fontWeight: 800,
                      color: (sortField === 'date' || sortField === 'subject') ? THEME.colors.primary : (THEME.colors.tableHeaderText || '#0F172A'),
                      letterSpacing: '0.04em',
                      textTransform: 'uppercase',
                      cursor: 'pointer',
                      userSelect: 'none'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <span>ASUNTO / FECHA & REMITENTE</span>
                        {sortField === 'date' ? (
                          sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.8} /> : <ArrowDown size={12} strokeWidth={2.8} />
                        ) : sortField === 'subject' ? null : (
                          <ArrowUpDown size={11} strokeWidth={2} style={{ color: '#94A3B8' }} />
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleSort('subject');
                        }}
                        title={sortField === 'subject' ? (sortOrder === 'asc' ? 'Orden alfabético A→Z activo. Clic para Z→A' : 'Orden alfabético Z→A activo. Clic para reiniciar') : 'Ordenar alfabéticamente por Asunto A→Z'}
                        style={{
                          display: 'inline-flex', alignItems: 'center', gap: '2px',
                          fontSize: '0.62rem', fontWeight: '800', letterSpacing: '0.03em',
                          padding: '1px 6px', borderRadius: '4px', cursor: 'pointer',
                          border: sortField === 'subject' ? '1px solid #0D7A57' : '1px solid #CBD5E1',
                          backgroundColor: sortField === 'subject' ? '#ECFDF5' : '#FFFFFF',
                          color: sortField === 'subject' ? '#065F46' : '#64748B',
                          transition: 'all 0.15s ease'
                        }}
                      >
                        <span>A→Z</span>
                        {sortField === 'subject' && (
                          sortOrder === 'asc' ? <ArrowUp size={10} strokeWidth={2.8} /> : <ArrowDown size={10} strokeWidth={2.8} />
                        )}
                      </button>
                    </div>
                  </th>

                  {/* 2. Cliente / Canal */}
                  <th 
                    onClick={() => handleSort('customer')}
                    title="Ordenar alfabéticamente por cliente o razón social"
                    style={{
                      position: 'sticky',
                      top: theadTop,
                      zIndex: 30,
                      backgroundColor: THEME.colors.tableHeaderBg || '#F1F5F9',
                      padding: '0.75rem 0.85rem',
                      width: '20%',
                      textAlign: 'left',
                      borderBottom: `2px solid ${THEME.colors.tableHeaderBorder || '#CBD5E1'}`,
                      boxShadow: '0 4px 6px -2px rgba(0,0,0,0.04)',
                      fontSize: '0.70rem',
                      fontWeight: 800,
                      color: sortField === 'customer' ? THEME.colors.primary : (THEME.colors.tableHeaderText || '#0F172A'),
                      letterSpacing: '0.04em',
                      textTransform: 'uppercase',
                      cursor: 'pointer',
                      userSelect: 'none'
                    }}
                  >
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                      <span>CLIENTE / CANAL</span>
                      {sortField === 'customer' ? (
                        sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.8} /> : <ArrowDown size={12} strokeWidth={2.8} />
                      ) : (
                        <ArrowUpDown size={11} strokeWidth={2} style={{ color: '#94A3B8' }} />
                      )}
                    </div>
                  </th>

                  {/* 3. Dirección / GPS */}
                  <th 
                    onClick={() => handleSort('address')}
                    title="Ordenar por dirección de entrega"
                    style={{
                      position: 'sticky',
                      top: theadTop,
                      zIndex: 30,
                      backgroundColor: THEME.colors.tableHeaderBg || '#F1F5F9',
                      padding: '0.75rem 0.85rem',
                      width: '17%',
                      textAlign: 'left',
                      borderBottom: `2px solid ${THEME.colors.tableHeaderBorder || '#CBD5E1'}`,
                      boxShadow: '0 4px 6px -2px rgba(0,0,0,0.04)',
                      fontSize: '0.70rem',
                      fontWeight: 800,
                      color: sortField === 'address' ? THEME.colors.primary : (THEME.colors.tableHeaderText || '#0F172A'),
                      letterSpacing: '0.04em',
                      textTransform: 'uppercase',
                      cursor: 'pointer',
                      userSelect: 'none'
                    }}
                  >
                    <div style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                      <span>DIRECCIÓN / GPS</span>
                      {sortField === 'address' ? (
                        sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.8} /> : <ArrowDown size={12} strokeWidth={2.8} />
                      ) : (
                        <ArrowUpDown size={11} strokeWidth={2} style={{ color: '#94A3B8' }} />
                      )}
                    </div>
                  </th>

                  {/* 4. Items / Peso */}
                  <th 
                    onClick={() => handleSort('items')}
                    title="Ordenar por cantidad de productos y peso total"
                    style={{
                      position: 'sticky',
                      top: theadTop,
                      zIndex: 30,
                      backgroundColor: THEME.colors.tableHeaderBg || '#F1F5F9',
                      padding: '0.75rem 0.85rem',
                      width: '9%',
                      textAlign: 'center',
                      borderBottom: `2px solid ${THEME.colors.tableHeaderBorder || '#CBD5E1'}`,
                      boxShadow: '0 4px 6px -2px rgba(0,0,0,0.04)',
                      fontSize: '0.70rem',
                      fontWeight: 800,
                      color: sortField === 'items' ? THEME.colors.primary : (THEME.colors.tableHeaderText || '#0F172A'),
                      letterSpacing: '0.04em',
                      textTransform: 'uppercase',
                      cursor: 'pointer',
                      userSelect: 'none'
                    }}
                  >
                    <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px', width: '100%' }}>
                      <span>ITEMS / PESO</span>
                      {sortField === 'items' ? (
                        sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.8} /> : <ArrowDown size={12} strokeWidth={2.8} />
                      ) : (
                        <ArrowUpDown size={11} strokeWidth={2} style={{ color: '#94A3B8' }} />
                      )}
                    </div>
                  </th>

                  {/* 5. Valor */}
                  <th 
                    onClick={() => handleSort('total')}
                    title="Ordenar por monto total estimado"
                    style={{
                      position: 'sticky',
                      top: theadTop,
                      zIndex: 30,
                      backgroundColor: THEME.colors.tableHeaderBg || '#F1F5F9',
                      padding: '0.75rem 0.85rem',
                      width: '10%',
                      textAlign: 'right',
                      borderBottom: `2px solid ${THEME.colors.tableHeaderBorder || '#CBD5E1'}`,
                      boxShadow: '0 4px 6px -2px rgba(0,0,0,0.04)',
                      fontSize: '0.70rem',
                      fontWeight: 800,
                      color: sortField === 'total' ? THEME.colors.primary : (THEME.colors.tableHeaderText || '#0F172A'),
                      letterSpacing: '0.04em',
                      textTransform: 'uppercase',
                      cursor: 'pointer',
                      userSelect: 'none'
                    }}
                  >
                    <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'flex-end', gap: '5px', width: '100%' }}>
                      <span>VALOR</span>
                      {sortField === 'total' ? (
                        sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.8} /> : <ArrowDown size={12} strokeWidth={2.8} />
                      ) : (
                        <ArrowUpDown size={11} strokeWidth={2} style={{ color: '#94A3B8' }} />
                      )}
                    </div>
                  </th>

                  {/* 6. Estado */}
                  <th 
                    onClick={() => handleSort('status')}
                    title="Ordenar por estado operativo"
                    style={{
                      position: 'sticky',
                      top: theadTop,
                      zIndex: 30,
                      backgroundColor: THEME.colors.tableHeaderBg || '#F1F5F9',
                      padding: '0.75rem 0.85rem',
                      width: '6%',
                      textAlign: 'center',
                      borderBottom: `2px solid ${THEME.colors.tableHeaderBorder || '#CBD5E1'}`,
                      boxShadow: '0 4px 6px -2px rgba(0,0,0,0.04)',
                      fontSize: '0.70rem',
                      fontWeight: 800,
                      color: sortField === 'status' ? THEME.colors.primary : (THEME.colors.tableHeaderText || '#0F172A'),
                      letterSpacing: '0.04em',
                      textTransform: 'uppercase',
                      cursor: 'pointer',
                      userSelect: 'none'
                    }}
                  >
                    <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px', width: '100%' }}>
                      <span>ESTADO</span>
                      {sortField === 'status' ? (
                        sortOrder === 'asc' ? <ArrowUp size={12} strokeWidth={2.8} /> : <ArrowDown size={12} strokeWidth={2.8} />
                      ) : (
                        <ArrowUpDown size={11} strokeWidth={2} style={{ color: '#94A3B8' }} />
                      )}
                    </div>
                  </th>

                  {/* 7. Columna final vacía */}
                  <th style={{
                    position: 'sticky',
                    top: theadTop,
                    zIndex: 30,
                    backgroundColor: THEME.colors.tableHeaderBg || '#F1F5F9',
                    padding: '0.75rem 0.5rem',
                    width: '3%',
                    textAlign: 'center',
                    borderBottom: `2px solid ${THEME.colors.tableHeaderBorder || '#CBD5E1'}`,
                    borderTopRightRadius: THEME.radius.lg,
                    boxShadow: '0 4px 6px -2px rgba(0,0,0,0.04)',
                    fontSize: '0.70rem',
                    fontWeight: 800,
                    color: THEME.colors.tableHeaderText || '#0F172A',
                    letterSpacing: '0.04em'
                  }} />
                </tr>
              </thead>
            <tbody>
              {sortedFilteredDrafts.map((draft) => {
                const meta = getDraftMetadata(draft);
                const draftTotals = draftTotalsMap.get(draft.id) || { total: 0, weight: 0, count: 0 };
                const itemsCount = draftTotals.count;
                const estimatedTotal = draftTotals.total;
                const estimatedWeight = draftTotals.weight;

                const draftDate = new Date(draft.created_at);
                const formattedDate = isNaN(draftDate.getTime()) 
                  ? '--/--' 
                  : formatBogotaDate(draftDate, { day: '2-digit', month: 'short' }).replace('.', '');
                const formattedTime = isNaN(draftDate.getTime())
                  ? '--:--'
                  : draftDate.toLocaleTimeString('es-CO', { timeZone: 'America/Bogota', hour: '2-digit', minute: '2-digit' });

                // Formateo armónico para la fecha de entrega en español (ej: "11 de nov" o "17 de nov")
                const formattedDeliveryLabel = (() => {
                  if (!meta.deliveryDate) return null;
                  const parts = meta.deliveryDate.split('-');
                  if (parts.length !== 3) return meta.deliveryDate;
                  return formatBogotaDate(meta.deliveryDate, { day: '2-digit', month: 'short' }, meta.deliveryDate).replace('.', '');
                })();

                const rawSubject = cleanSubject(draft.email_subject) || 'Sin Asunto';

                return (
                <tr 
                  key={draft.id} 
                  onClick={() => setSelectedDraft(draft)}
                  style={{ 
                    borderBottom: '1px solid #F1F5F9', 
                    cursor: 'pointer', 
                    transition: 'all 0.12s ease',
                    backgroundColor: 'transparent'
                  }}
                  onMouseEnter={e => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                  onMouseLeave={e => e.currentTarget.style.backgroundColor = 'transparent'}
                >
                  <td style={{ padding: '0.85rem 0.2rem', textAlign: 'center', width: '12px', borderLeft: draft.status === 'pending' ? '4px solid #D97706' : draft.status === 'rejected' ? '4px solid #EF4444' : '4px solid #059669' }} />

                  {/* 1. ASUNTO DEL PEDIDO / FECHA & REMITENTE (PROTAGONISTA) */}
                  <td style={{ padding: '0.85rem 0.85rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span 
                        title={draft.email_subject || ''}
                        style={{ 
                          fontWeight: '800', 
                          fontSize: '0.92rem', 
                          color: '#0F172A', 
                          letterSpacing: '-0.01em',
                          lineHeight: '1.3'
                        }}
                      >
                        {rawSubject}
                      </span>

                      {/* Micro-badge de Canal de Ingesta (.co vs .com) */}
                      {(() => {
                        const channels = Array.isArray(meta.seenInChannels) && meta.seenInChannels.length > 0
                          ? meta.seenInChannels
                          : [meta.ingestChannel || 'channel_1_2_legacy'];
                        const hasCo = channels.includes('channel_3_co');
                        const hasLegacy = channels.includes('channel_1_2_legacy');

                        if (hasCo && hasLegacy) {
                          return (
                            <span 
                              title="Pedido recibido por AMBOS canales (.co y .com) y conciliado sin duplicar"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '0.66rem',
                                fontWeight: '800',
                                padding: '1px 6px',
                                borderRadius: '999px',
                                backgroundColor: '#F3E8FF',
                                color: '#7E22CE',
                                border: '1px solid #D8B4FE',
                                letterSpacing: '0.02em',
                                lineHeight: '1.4'
                              }}
                            >
                              <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#9333EA' }} />
                              .co + .com
                            </span>
                          );
                        } else if (hasCo) {
                          return (
                            <span 
                              title="Pedido recibido a través del canal oficial soberano pedidos@frufresco.co"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '0.66rem',
                                fontWeight: '800',
                                padding: '1px 6px',
                                borderRadius: '999px',
                                backgroundColor: '#EFF6FF',
                                color: '#1D4ED8',
                                border: '1px solid #BFDBFE',
                                letterSpacing: '0.02em',
                                lineHeight: '1.4'
                              }}
                            >
                              <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#2563EB' }} />
                              .co
                            </span>
                          );
                        } else {
                          return (
                            <span 
                              title="Pedido recibido por el canal heredado pedidos@frufresco.com (pendiente de migrar)"
                              style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '3px',
                                fontSize: '0.66rem',
                                fontWeight: '800',
                                padding: '1px 6px',
                                borderRadius: '999px',
                                backgroundColor: '#FEF2F2',
                                color: '#B91C1C',
                                border: '1px solid #FECACA',
                                letterSpacing: '0.02em',
                                lineHeight: '1.4'
                              }}
                            >
                              <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#DC2626' }} />
                              .com
                            </span>
                          );
                        }
                      })()}
                    </div>

                    <div style={{ marginTop: '5px', display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', fontSize: '0.74rem' }}>
                      {/* Fecha y Hora (resaltado sutil si llegó en día anterior) */}
                      {(() => {
                        const todayBogota = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Bogota' });
                        const draftBogota = draft.created_at ? new Date(draft.created_at).toLocaleDateString('en-CA', { timeZone: 'America/Bogota' }) : todayBogota;
                        const isPrevDay = draftBogota < todayBogota;
                        return (
                          <span
                            title={isPrevDay ? `Correo recibido en fecha anterior (${draftBogota})` : 'Correo recibido hoy'}
                            style={{
                              fontWeight: '700',
                              color: isPrevDay ? '#92400E' : '#475569',
                              backgroundColor: isPrevDay ? '#FFFBEB' : '#F1F5F9',
                              border: isPrevDay ? '1px solid #FDE68A' : '1px solid transparent',
                              padding: '2px 7px',
                              borderRadius: '6px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px'
                            }}
                          >
                            <Clock size={11} strokeWidth={2.2} style={{ color: isPrevDay ? '#D97706' : '#64748B' }} />
                            <span>{formattedDate}</span>
                            <span style={{ color: isPrevDay ? '#F59E0B' : '#94A3B8' }}>•</span>
                            <span>{formattedTime}</span>
                            {isPrevDay && (
                              <span style={{ fontSize: '0.64rem', fontWeight: '800', color: '#B45309', marginLeft: '2px', textTransform: 'uppercase' }}>
                                · Día ant.
                              </span>
                            )}
                          </span>
                        );
                      })()}

                      {/* Email de Origen */}
                      <span style={{ 
                        color: '#475569', 
                        fontWeight: '600',
                        display: 'inline-flex', 
                        alignItems: 'center', 
                        gap: '4px',
                        backgroundColor: '#F8FAFC',
                        border: '1px solid #E2E8F0',
                        padding: '2px 7px',
                        borderRadius: '6px'
                      }} title={draft.source_email}>
                        <Mail size={11} strokeWidth={2} style={{ color: '#0D7A57', flexShrink: 0 }} /> 
                        <span style={{ maxWidth: '220px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                          {draft.source_email}
                        </span>
                      </span>

                      {/* Poka-Yoke: Alerta si el consecutivo de OC del asunto difiere del PDF adjunto */}
                      {(() => {
                        const poMismatch = detectPoSubjectMismatch(draft.email_subject, meta.purchaseOrder || draft.po_number || draft.client_po_number);
                        if (!poMismatch) return null;
                        return (
                          <span
                            title={`El asunto menciona OC ${poMismatch.subjectPo}, pero el PDF adjunto corresponde a ${poMismatch.attachmentPo}.`}
                            style={{
                              fontSize: '0.68rem',
                              fontWeight: '800',
                              color: '#9A3412',
                              backgroundColor: '#FFEDD5',
                              border: '1px solid #FDBA74',
                              padding: '2px 6px',
                              borderRadius: '6px',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '3px'
                            }}
                          >
                            <AlertTriangle size={11} color="#C2410C" />
                            OC Asunto ({poMismatch.subjectPo}) ≠ PDF ({poMismatch.attachmentPo})
                          </span>
                        );
                      })()}

                      {/* Badge si fue gestionado con número de orden */}
                      {(draft.status === 'approved' || meta.orderId) && meta.orderNumber && (
                        <span style={{ 
                          fontSize: '0.70rem', 
                          fontWeight: '800', 
                          color: '#065F46', 
                          backgroundColor: '#DEF7EC',
                          border: '1px solid #86EFAC',
                          padding: '2px 6px', 
                          borderRadius: '6px',
                          display: 'inline-flex', 
                          alignItems: 'center', 
                          gap: '3px' 
                        }}>
                          <CheckCircle2 size={11} color="#059669" />
                          #{meta.orderNumber.replace(/^#/, '')}
                        </span>
                      )}

                      {/* Botón Rápido: Reasignar Fecha de Entrega / Bandeja */}
                      <button
                        type="button"
                        onClick={(e) => handleOpenReassignDateModal(draft, e)}
                        title={meta.deliveryDate ? `Entrega programada para: ${meta.deliveryDate}. Clic para cambiar fecha.` : 'Asignar o cambiar fecha de entrega de este pedido'}
                        style={{
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          fontSize: '0.74rem',
                          fontWeight: '800',
                          padding: '2px 8px',
                          borderRadius: '6px',
                          backgroundColor: formattedDeliveryLabel ? '#ECFDF5' : '#F8FAFC',
                          color: formattedDeliveryLabel ? '#065F46' : '#64748B',
                          border: formattedDeliveryLabel ? '1px solid #A7F3D0' : '1px solid #CBD5E1',
                          cursor: 'pointer',
                          transition: 'all 0.15s ease'
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.backgroundColor = '#D1FAE5';
                          e.currentTarget.style.borderColor = '#6EE7B7';
                          e.currentTarget.style.color = '#047857';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.backgroundColor = formattedDeliveryLabel ? '#ECFDF5' : '#F8FAFC';
                          e.currentTarget.style.borderColor = formattedDeliveryLabel ? '#A7F3D0' : '#CBD5E1';
                          e.currentTarget.style.color = formattedDeliveryLabel ? '#065F46' : '#64748B';
                        }}
                      >
                        <CalendarClock size={12} strokeWidth={2.3} style={{ color: formattedDeliveryLabel ? '#059669' : '#64748B' }} />
                        <span>{formattedDeliveryLabel ? `Entrega: ${formattedDeliveryLabel}` : 'Asignar entrega'}</span>
                      </button>
                    </div>
                  </td>

                  {/* 2. CLIENTE / CANAL */}
                  <td style={{ padding: '0.85rem 0.85rem' }}>
                    <div style={{ fontWeight: '800', fontSize: '0.88rem', color: '#0F172A', maxWidth: '220px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={draft.client_detected_name || 'Desconocido'}>
                      {draft.client_detected_name || 'Desconocido'}
                    </div>
                    <div style={{ marginTop: '4px', display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                      <span style={{ 
                        fontSize: '0.64rem', 
                        fontWeight: '800', 
                        padding: '2px 6px', 
                        borderRadius: '5px',
                        display: 'inline-block',
                        backgroundColor: meta.clientType === 'b2b_client' ? '#EEF2FF' : '#FDF2F8',
                        color: meta.clientType === 'b2b_client' ? '#4338CA' : '#BE185D',
                        border: meta.clientType === 'b2b_client' ? '1px solid #C7D2FE' : '1px solid #FBCFE8'
                      }}>
                        {meta.clientType === 'b2b_client' ? 'B2B HORECA' : 'B2C HOGAR'}
                      </span>
                      {meta.phone && meta.phone !== 'No detectado' && (
                        <span style={{ fontSize: '0.70rem', color: '#64748B', fontWeight: '600', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                          <Phone size={10} strokeWidth={1.8} style={{ color: '#94A3B8' }} />
                          {meta.phone}
                        </span>
                      )}
                    </div>
                  </td>

                  {/* 3. DIRECCIÓN / GPS */}
                  <td style={{ padding: '0.85rem 0.85rem' }}>
                    <div 
                      title={meta.address !== 'No detectado' ? meta.address : ''} 
                      style={{ fontSize: '0.78rem', color: '#334155', fontWeight: '600', maxWidth: '200px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
                    >
                      {meta.address !== 'No detectado' ? meta.address : '-'}
                    </div>
                    <div style={{ marginTop: '3px' }}>
                      {meta.address !== 'No detectado' ? (
                        <span style={{ fontSize: '0.66rem', color: '#059669', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                          <MapPin size={11} color="#059669" /> GPS OK
                        </span>
                      ) : (
                        <span style={{ fontSize: '0.66rem', color: '#94A3B8', fontWeight: '700', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                          <AlertTriangle size={11} color="#94A3B8" /> SIN GPS
                        </span>
                      )}
                    </div>
                  </td>

                  {/* 4. ITEMS & PESO */}
                  <td style={{ padding: '0.85rem 0.85rem', textAlign: 'center' }}>
                    <div style={{ fontWeight: '800', color: '#0F172A', fontSize: '0.84rem' }}>
                      {itemsCount} <span style={{ fontSize: '0.70rem', color: '#64748B', fontWeight: '600' }}>prods</span>
                    </div>
                    <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: '600', marginTop: '2px' }}>
                      {formatNumber(estimatedWeight, 1)} kg
                    </div>
                  </td>

                  {/* 5. VALOR */}
                  <td style={{ padding: '0.85rem 0.85rem', textAlign: 'right', fontWeight: '900', color: '#059669', fontSize: '0.92rem', fontVariantNumeric: 'tabular-nums', fontFamily: 'var(--font-outfit), sans-serif' }}>
                    {formatMoney(estimatedTotal)}
                  </td>

                  {/* 6. ESTADO */}
                  <td style={{ padding: '0.85rem 0.85rem', textAlign: 'center' }}>
                    {(draft.status === 'approved' || Boolean(meta.orderId)) ? (
                      <div style={{
                        padding: '3px 8px', borderRadius: '6px', fontSize: '0.66rem', fontWeight: '800',
                        backgroundColor: '#DEF7EC',
                        color: '#03543F',
                        border: '1px solid #86EFAC',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '3px'
                      }}>
                        <CheckCircle2 size={11} color="#059669" />
                        <span>LISTO</span>
                      </div>
                    ) : draft.status === 'rejected' ? (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '3px' }}>
                        <div style={{
                          padding: '3px 8px', borderRadius: '6px', fontSize: '0.66rem', fontWeight: '800',
                          backgroundColor: '#FDE8E8',
                          color: '#9B1C1C',
                          border: '1px solid #FCA5A5'
                        }}>
                          RECHAZADO
                        </div>
                        {meta.rejectReason && (
                          <span style={{
                            fontSize: '0.58rem',
                            fontWeight: '800',
                            padding: '1px 5px',
                            borderRadius: '4px',
                            backgroundColor: (meta.rejectReason === 'no_es_pedido' || meta.rejectReason === 'spam' || meta.rejectReason === 'cliente_solicita_cancelacion' || meta.rejectReason === 'cancelado_por_cliente') ? '#F1F5F9' : '#FFF1F2',
                            color: (meta.rejectReason === 'no_es_pedido' || meta.rejectReason === 'spam' || meta.rejectReason === 'cliente_solicita_cancelacion' || meta.rejectReason === 'cancelado_por_cliente') ? '#475569' : '#BE123C',
                            border: (meta.rejectReason === 'no_es_pedido' || meta.rejectReason === 'spam' || meta.rejectReason === 'cliente_solicita_cancelacion' || meta.rejectReason === 'cancelado_por_cliente') ? '1px solid #CBD5E1' : '1px solid #FECDD3',
                            whiteSpace: 'nowrap'
                          }}>
                            {REJECT_REASON_LABELS[meta.rejectReason] || meta.rejectReason.toUpperCase()}
                          </span>
                        )}
                      </div>
                    ) : (
                      <div style={{
                        padding: '3px 8px', borderRadius: '6px', fontSize: '0.66rem', fontWeight: '800',
                        backgroundColor: '#FEF3C7',
                        color: '#92400E',
                        border: '1px solid #FCD34D'
                      }}>
                        PENDIENTE
                      </div>
                    )}
                  </td>

                  {/* 7. ACCIONES */}
                  <td style={{ padding: '0.85rem 0.5rem', textAlign: 'center' }} onClick={(e) => e.stopPropagation()}>
                    {(draft.status === 'approved' || Boolean(meta.orderId)) ? null : draft.status === 'rejected' ? (
                      <button
                        onClick={(e) => handleRestoreDraft(draft.id, e)}
                        style={{
                          background: '#EFF6FF',
                          border: '1px solid #BFDBFE',
                          color: '#2563EB',
                          cursor: 'pointer',
                          padding: '5px 7px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: '6px',
                          transition: 'all 0.15s ease'
                        }}
                        title="Restaurar correo a la bandeja de Pendientes"
                      >
                        <RotateCcw size={13} />
                      </button>
                    ) : (
                      <button 
                        onClick={(e) => handleDelete(draft.id, e)}
                        style={{ 
                          background: 'none', 
                          border: 'none', 
                          color: '#94A3B8', 
                          cursor: 'pointer', 
                          padding: '6px', 
                          display: 'inline-flex', 
                          alignItems: 'center', 
                          justifyContent: 'center',
                          borderRadius: '6px',
                          transition: 'all 0.15s ease'
                        }}
                        onMouseEnter={(e) => {
                          e.currentTarget.style.backgroundColor = '#FEE2E2';
                          e.currentTarget.style.color = '#EF4444';
                        }}
                        onMouseLeave={(e) => {
                          e.currentTarget.style.backgroundColor = 'transparent';
                          e.currentTarget.style.color = '#94A3B8';
                        }}
                        title="Descartar o rechazar correo (requiere seleccionar causal)"
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        </>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: '1rem' }}>
          {sortedFilteredDrafts.map((draft) => {
            const meta = getDraftMetadata(draft);
            const itemsCount = getDraftItems(draft).length;
            return (
              <div 
                key={draft.id} 
                onClick={() => setSelectedDraft(draft)}
                style={{ 
                  backgroundColor: 'white', 
                  borderRadius: THEME.radius.lg, 
                  border: `1px solid ${THEME.colors.border}`, 
                  borderLeft: draft.status === 'pending' ? '4px solid #D97706' : draft.status === 'rejected' ? '4px solid #EF4444' : '4px solid #059669',
                  padding: '1.25rem', 
                  cursor: 'pointer',
                  transition: 'all 0.15s',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  textAlign: 'left'
                }}
                onMouseEnter={e => {
                  e.currentTarget.style.borderTopColor = THEME.colors.primary;
                  e.currentTarget.style.borderRightColor = THEME.colors.primary;
                  e.currentTarget.style.borderBottomColor = THEME.colors.primary;
                  e.currentTarget.style.boxShadow = '0 4px 6px -1px rgba(0, 0, 0, 0.05)';
                }}
                onMouseLeave={e => {
                  e.currentTarget.style.borderTopColor = THEME.colors.border;
                  e.currentTarget.style.borderRightColor = THEME.colors.border;
                  e.currentTarget.style.borderBottomColor = THEME.colors.border;
                  e.currentTarget.style.boxShadow = 'none';
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                    <span style={{ 
                      backgroundColor: meta.clientType === 'b2b_client' ? '#EFF6FF' : '#ECFDF5', 
                      color: meta.clientType === 'b2b_client' ? '#2563EB' : THEME.colors.primary, 
                      padding: '2px 8px', 
                      borderRadius: '12px', 
                      fontSize: '0.7rem', 
                      fontWeight: 800 
                    }}>
                      {meta.clientType === 'b2b_client' ? 'EMAIL B2B' : 'EMAIL B2C'}
                    </span>
                    {(draft.status === 'approved' || Boolean(meta.orderId)) && (
                      <span style={{ backgroundColor: '#DEF7EC', color: '#03543F', padding: '2px 8px', borderRadius: '12px', fontSize: '0.7rem', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                        <CheckCircle2 size={10} color="#059669" />
                        PROCESADO {meta.orderNumber ? `(#${meta.orderNumber})` : ''}
                      </span>
                    )}
                    {draft.status === 'rejected' && (
                      <span style={{ backgroundColor: '#FDE8E8', color: '#9B1C1C', padding: '2px 8px', borderRadius: '12px', fontSize: '0.7rem', fontWeight: 800 }}>
                        RECHAZADO {meta.rejectReason ? `• ${REJECT_REASON_LABELS[meta.rejectReason] || meta.rejectReason.toUpperCase()}` : ''}
                      </span>
                    )}
                    {draft.status === 'pending' && !meta.orderId && (
                      <span style={{ backgroundColor: '#FEF3C7', color: '#92400E', padding: '2px 8px', borderRadius: '12px', fontSize: '0.7rem', fontWeight: 800 }}>
                        PENDIENTE
                      </span>
                    )}
                  </div>
                  <span style={{ fontSize: '0.75rem', color: '#9CA3AF', fontWeight: 600 }}>
                    {formatBogotaDate(draft.created_at)}
                  </span>
                </div>
                
                <div style={{ fontWeight: 800, fontSize: '0.95rem', color: '#111827', marginTop: '4px' }}>
                  {draft.client_detected_name || 'Desconocido'}
                </div>
                
                <div style={{ fontSize: '0.8rem', color: '#6B7280', display: 'flex', alignItems: 'center', gap: '4px' }}>
                  <Mail size={12} /> {draft.source_email}
                </div>
                
                <div style={{ fontSize: '0.8rem', color: '#4B5563', borderTop: `1px solid ${THEME.colors.border}`, paddingTop: '8px', marginTop: '4px' }}>
                  <strong>Dirección:</strong> {meta.address !== 'No detectado' ? meta.address : '-'}
                </div>

                <div style={{ fontSize: '0.8rem', color: '#4B5563' }} title={draft.email_subject || ''}>
                  <strong>Asunto:</strong> {cleanSubject(draft.email_subject)}
                </div>
                
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px', borderTop: `1px solid ${THEME.colors.border}`, paddingTop: '8px' }}>
                  <div style={{ display: 'flex', flexDirection: 'column' }}>
                    <span style={{ fontSize: '0.75rem', color: '#6B7280', fontWeight: 600 }}>
                      {itemsCount} productos
                    </span>
                    <span style={{ fontSize: '0.85rem', color: '#10B981', fontWeight: 800, marginTop: '2px' }}>
                      {(() => {
                        const estimatedTotal = getDraftItems(draft).reduce((acc: number, item: any) => {
                          let matchedProd = products.find(p => p.id === item.matched_product_id);
                          if (!matchedProd && !item.matched_product_id && item.originalName) {
                            matchedProd = findMatchedProduct(item.originalName);
                          }
                          const resolvedPrice = matchedProd ? getResolvedPriceForDraft(draft, matchedProd.id) : 0;
                          return acc + (resolvedPrice * (item.quantity || 0));
                        }, 0);
                        return formatMoney(estimatedTotal);
                      })()}
                    </span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }} onClick={(e) => e.stopPropagation()}>
                    <button
                      onClick={() => setSelectedDraft(draft)}
                      style={{ 
                        background: 'none', 
                        border: 'none', 
                        color: THEME.colors.primary, 
                        cursor: 'pointer', 
                        padding: '4px',
                        display: 'inline-flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: '4px',
                        transition: 'background-color 0.2s'
                      }}
                      onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#ECFDF5'}
                      onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                      title="Revisar / Editar"
                    >
                      <Edit2 size={16} />
                    </button>
                    {(draft.status === 'approved' || Boolean(meta.orderId)) ? null : draft.status === 'rejected' ? (
                      <button
                        onClick={(e) => handleRestoreDraft(draft.id, e)}
                        style={{
                          background: '#EFF6FF',
                          border: '1px solid #BFDBFE',
                          color: '#2563EB',
                          cursor: 'pointer',
                          padding: '4px 6px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: '4px',
                          transition: 'background-color 0.2s'
                        }}
                        title="Restaurar a Pendientes"
                      >
                        <RotateCcw size={15} />
                      </button>
                    ) : (
                      <button 
                        onClick={(e) => handleDelete(draft.id, e)}
                        style={{ 
                          background: 'none', 
                          border: 'none', 
                          color: '#EF4444', 
                          cursor: 'pointer', 
                          padding: '4px',
                          display: 'inline-flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          borderRadius: '4px',
                          transition: 'background-color 0.2s'
                        }}
                        onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#FEF2F2'}
                        onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
                        title="Descartar / Rechazar (con causal)"
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Paginación para colas históricas (Gestionados / Rechazados) */}
      {(selectedStatus === 'approved' || selectedStatus === 'rejected') && hasMoreTabRows && !searchQuery.trim() && (
        <div style={{ display: 'flex', justifyContent: 'center', padding: '1rem 0 0.5rem' }}>
          <button
            type="button"
            disabled={loadingMoreTabRows}
            onClick={() => loadActiveTabArchive(selectedStatus, true)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: '8px',
              padding: '0.55rem 1.4rem',
              borderRadius: '10px',
              backgroundColor: 'white',
              border: `1px solid ${THEME.colors.border}`,
              color: THEME.colors.textMain,
              fontWeight: 700,
              fontSize: '0.82rem',
              cursor: loadingMoreTabRows ? 'wait' : 'pointer'
            }}
          >
            {loadingMoreTabRows ? <Loader2 size={15} className="animate-spin" /> : null}
            {loadingMoreTabRows ? 'Cargando anteriores...' : 'Cargar 200 registros anteriores'}
          </button>
        </div>
      )}

      {/* Modal de Aprobación */}
      {selectedDraft && (() => {
        const matchedProfile = profiles.find(p => p.id === selectedDraft.profile_id);
        const isClientInactive = Boolean(matchedProfile && matchedProfile.is_active === false && !unlockedInactiveDraftIds.has(selectedDraft.id));
        const isClientUnlocked = Boolean(matchedProfile && matchedProfile.is_active === false && unlockedInactiveDraftIds.has(selectedDraft.id));
        const metadata = getDraftMetadata(selectedDraft);
        return (
          <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.65)',
          backdropFilter: 'blur(6px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '1.25rem',
          transition: 'all 0.3s cubic-bezier(0.4, 0, 0.2, 1)'
        }}>
          <style>{`
            /* Estilos para Scrollbar Premium */
            .premium-scrollbar::-webkit-scrollbar {
              width: 6px;
              height: 6px;
            }
            .premium-scrollbar::-webkit-scrollbar-track {
              background: transparent;
            }
            .premium-scrollbar::-webkit-scrollbar-thumb {
              background: rgba(16, 185, 129, 0.25);
              border-radius: 10px;
              transition: all 0.3s ease;
            }
            .premium-scrollbar::-webkit-scrollbar-thumb:hover {
              background: rgba(16, 185, 129, 0.6);
            }
            
            /* Animación de entrada suave para filas */
            @keyframes fadeInUp {
              from {
                opacity: 0;
                transform: translateY(8px) scale(0.99);
              }
              to {
                opacity: 1;
                transform: translateY(0) scale(1);
              }
            }

            /* Animación de llamado a la acción: Salto y Brillo (Pulse & Glow) */
            @keyframes logisticsPulseGlow {
              0%, 100% {
                transform: scale(1);
                border-color: #10B981;
                box-shadow: 0 0 0 0 rgba(16, 185, 129, 0.4), 0 2px 4px rgba(0, 0, 0, 0.05);
              }
              50% {
                transform: scale(1.06) translateY(-1px);
                border-color: #059669;
                box-shadow: 0 0 0 5px rgba(16, 185, 129, 0.25), 0 4px 12px rgba(16, 185, 129, 0.35);
              }
            }
            
            .scroll-row-animate {
              animation: fadeInUp 0.4s cubic-bezier(0.16, 1, 0.3, 1) both;
            }
            
            /* Hide spin buttons in number inputs */
            input::-webkit-outer-spin-button,
            input::-webkit-inner-spin-button {
              -webkit-appearance: none;
              margin: 0;
            }
            input[type=number] {
              -moz-appearance: textfield;
            }
          `}</style>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '24px',
            width: '98%',
            maxWidth: showFloatingEmail ? '1750px' : '1280px',
            height: '93vh',
            maxHeight: '93vh',
            display: 'flex',
            flexDirection: 'column',
            boxShadow: '0 25px 60px -15px rgba(0, 0, 0, 0.35)',
            position: 'relative',
            overflow: 'hidden',
            border: `1px solid ${THEME.colors.border}`,
            transition: 'max-width 0.3s cubic-bezier(0.4, 0, 0.2, 1)'
          }}>
            {/* Mesa de Trabajo Header: TIER 1 (Ultra Clean, Compact & Powerful) */}
            <div style={{ 
              padding: '0.85rem 3.5rem 0.85rem 1.5rem', 
              backgroundColor: isClientInactive ? '#FFFBEB' : (matchedProfile ? '#F0FDF4' : '#FFF7ED'), 
              borderBottom: `1px solid ${isClientInactive ? '#FDE68A' : (matchedProfile ? '#BBF7D0' : '#FFEDD5')}`,
              display: 'flex',
              justifyContent: 'space-between',
              alignItems: 'center',
              flexWrap: 'wrap',
              gap: '0.75rem',
              flexShrink: 0,
              position: 'relative'
            }}>
              {/* Left Side: Client Selector, Delivery Date, Real Reception Window & Tier 2 Toggle */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                <div style={{ color: isClientInactive ? '#D97706' : (matchedProfile ? '#16A34A' : '#D97706'), display: 'flex', alignItems: 'center' }}>
                  {isClientInactive ? (
                    <ShieldAlert size={22} strokeWidth={2} color="#D97706" />
                  ) : matchedProfile ? (
                    <CheckCircle2 size={24} strokeWidth={2} />
                  ) : (
                    <AlertTriangle size={24} strokeWidth={2} />
                  )}
                </div>

                {/* Interactive Client Selector */}
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setIsClientSearchOpen(prev => !prev);
                    }}
                    style={{
                      background: isClientInactive ? '#FEF3C7' : (matchedProfile ? '#FFFFFF' : '#FEF3C7'),
                      border: `1.5px solid ${isClientInactive ? '#F59E0B' : (matchedProfile ? '#86EFAC' : '#F59E0B')}`,
                      borderRadius: '10px',
                      padding: '6px 14px',
                      fontSize: '0.9rem',
                      fontWeight: '900',
                      color: isClientInactive ? '#92400E' : (matchedProfile ? '#065F46' : '#92400E'),
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      boxShadow: '0 2px 4px rgba(0,0,0,0.06)',
                      transition: 'all 0.15s ease'
                    }}
                    title="Clic para cambiar o buscar cliente"
                  >
                    <Building2 size={16} color={isClientInactive ? '#D97706' : (matchedProfile ? '#059669' : '#D97706')} />
                    <span style={{ maxWidth: '480px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {isClientInactive ? (
                        <>
                          <span style={{ backgroundColor: '#FEF3C7', color: '#B45309', border: '1px solid #FCD34D', padding: '1px 6px', borderRadius: '4px', fontSize: '0.72rem', fontWeight: 800, marginRight: '6px' }}>INACTIVA</span>
                          {matchedProfile?.company_name || matchedProfile?.contact_name}
                        </>
                      ) : matchedProfile ? (
                        <>{matchedProfile.company_name || matchedProfile.contact_name} {isClientUnlocked && <span style={{ fontSize: '0.7rem', backgroundColor: '#FEF3C7', color: '#92400E', padding: '1px 5px', borderRadius: '4px', marginLeft: '4px', fontWeight: 800 }}>Desbloqueada</span>}</>
                      ) : (
                        selectedDraft.client_detected_name ? `Asignar: ${selectedDraft.client_detected_name}` : 'Seleccionar Cliente'
                      )}
                    </span>
                    <ChevronDown size={14} color={isClientInactive ? '#B45309' : (matchedProfile ? '#059669' : '#B45309')} />
                  </button>

                  {isClientInactive && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setShowInactiveUnlockModal(true);
                      }}
                      style={{
                        padding: '6px 12px',
                        borderRadius: '8px',
                        backgroundColor: '#F59E0B',
                        color: 'white',
                        border: 'none',
                        fontSize: '0.78rem',
                        fontWeight: '800',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '5px',
                        boxShadow: '0 1px 3px rgba(245, 158, 11, 0.35)',
                        transition: 'all 0.15s'
                      }}
                      title="Desbloquear sede inactiva para este pedido"
                    >
                      Desbloquear
                    </button>
                  )}

                  {isClientSearchOpen && (
                    <ClientSearchCombobox
                      initialQuery={matchedProfile ? (matchedProfile.company_name || matchedProfile.contact_name || '') : (selectedDraft.client_detected_name || '')}
                      profiles={profiles}
                      parentMatrixIds={parentMatrixIds}
                      matrixClientsMap={matrixClientsMap}
                      onSelectClient={handleSelectClientProfile}
                      onClose={() => setIsClientSearchOpen(false)}
                    />
                  )}
                </div>

                {/* Delivery Date Capsule */}
                <div 
                  onClick={() => {
                    try {
                      deliveryDateInputRef.current?.showPicker();
                    } catch {
                      deliveryDateInputRef.current?.focus();
                    }
                  }}
                  style={{
                    position: 'relative',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    backgroundColor: '#F0FDF4',
                    border: '1.5px solid #86EFAC',
                    padding: '5px 12px',
                    borderRadius: '10px',
                    boxShadow: '0 1px 2px rgba(16, 185, 129, 0.1)',
                    cursor: 'pointer',
                    userSelect: 'none',
                    transition: 'all 0.15s'
                  }}
                  title="Clic para cambiar la fecha de entrega"
                >
                  <Calendar size={14} color="#0D7A57" />
                  <span style={{ fontSize: '0.74rem', fontWeight: '800', color: '#166534', textTransform: 'uppercase', letterSpacing: '0.02em' }}>Entrega:</span>
                  <span style={{ fontSize: '0.84rem', fontWeight: '800', color: '#0F172A', whiteSpace: 'nowrap' }}>
                    {getBogotaWeekdayShort(deliveryDate) ? `${getBogotaWeekdayShort(deliveryDate)} · ` : ''}{formatDeliveryDateLabel(deliveryDate)}
                  </span>
                  <span
                    style={{
                      fontSize: '0.66rem',
                      fontWeight: '800',
                      padding: '1px 6px',
                      borderRadius: '999px',
                      backgroundColor:
                        deliveryDateSource === 'email' ? '#DBEAFE' :
                        deliveryDateSource === 'frequency_suggested' ? '#FEF3C7' :
                        deliveryDateSource === 'manual' ? '#E2E8F0' : '#F1F5F9',
                      color:
                        deliveryDateSource === 'email' ? '#1E40AF' :
                        deliveryDateSource === 'frequency_suggested' ? '#92400E' : '#334155',
                      whiteSpace: 'nowrap'
                    }}
                    title={deliveryDateSourcePhrase ? `Detectado en correo: "${deliveryDateSourcePhrase}"` : undefined}
                  >
                    {deliveryDateSource === 'email' ? 'Del correo' :
                     deliveryDateSource === 'frequency_suggested' ? 'Sugerida frecuencia' :
                     deliveryDateSource === 'manual' ? 'Manual' : 'Por defecto'}
                  </span>
                  <ChevronDown size={13} color="#0D7A57" style={{ marginLeft: '2px' }} />

                  <input
                    ref={deliveryDateInputRef}
                    type="date"
                    min={minDeliveryDate}
                    className="hide-native-date-picker-indicator"
                    value={deliveryDate}
                    onChange={e => {
                      const newDate = e.target.value;
                      if (newDate) {
                        if (newDate < minDeliveryDate && cutoffSettings.enabled) {
                          showToast(`Fecha no permitida: Debe ser igual o posterior a ${minDeliveryDate}.`, 'error');
                          setDeliveryDate(minDeliveryDate);
                          return;
                        }
                        const check = isValidDeliveryDate(newDate, cutoffSettings.allowSundays, cutoffSettings.allowHolidays, cutoffSettings.vacationConfig);
                        if (!check.valid) {
                          showToast(`${check.reason || 'Día no habilitado para entregas.'}`, 'error');
                          const nextV = getNextValidDeliveryDate(newDate, cutoffSettings.allowSundays, cutoffSettings.allowHolidays, cutoffSettings.vacationConfig);
                          setDeliveryDate(formatDateToYYYYMMDD(nextV));
                          return;
                        }
                        dateDecisionTraceRef.current = null;
                        setDeliveryDateSource('manual');
                        setDeliveryDate(newDate);
                      }
                    }}
                    style={{
                      position: 'absolute',
                      top: '100%',
                      left: 0,
                      width: '100%',
                      height: 0,
                      opacity: 0,
                      pointerEvents: 'none'
                    }}
                  />
                </div>

                {/* GPS Status Badge */}
                {draftCoordinates ? (
                  <span style={{ backgroundColor: '#DCFCE7', color: '#15803D', border: '1px solid #86EFAC', padding: '4px 8px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <MapPin size={12} color="#15803D" /> GPS OK
                  </span>
                ) : (
                  <span style={{ backgroundColor: '#FEF3C7', color: '#B45309', border: '1px solid #FCD34D', padding: '4px 8px', borderRadius: '8px', fontSize: '0.72rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <MapPin size={12} color="#D97706" /> Sin GPS
                  </span>
                )}

                {/* Toggle Button for Tier 2 Details Drawer */}
                <button
                  type="button"
                  onClick={() => setIsClientDetailsExpanded(prev => !prev)}
                  style={{
                    backgroundColor: isClientDetailsExpanded ? '#0D7A57' : '#ECFDF5',
                    color: isClientDetailsExpanded ? 'white' : '#065F46',
                    border: isClientDetailsExpanded ? '1.5px solid #0D7A57' : '2px solid #10B981',
                    borderRadius: '10px',
                    padding: '4px 11px',
                    fontSize: '0.75rem',
                    fontWeight: '800',
                    cursor: 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    transition: 'all 0.2s',
                    boxShadow: isClientDetailsExpanded ? '0 1px 2px rgba(0,0,0,0.05)' : '0 0 8px rgba(16, 185, 129, 0.3)',
                    animation: !isClientDetailsExpanded ? 'logisticsPulseGlow 1.6s infinite ease-in-out' : 'none'
                  }}
                >
                  <Info size={13} />
                  <span>{isClientDetailsExpanded ? 'Ocultar Ficha' : 'Ficha & Logística'}</span>
                  <span style={{ transform: isClientDetailsExpanded ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s', fontSize: '0.75rem' }}>▾</span>
                </button>
              </div>

              {/* Right Side: Quick Action Buttons & Status */}
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.65rem', flexWrap: 'wrap' }}>
                {/* Real-Time Audit Progress Badge */}
                {(() => {
                  const activeItems = editableItems.filter(it => !it.isDeleted);
                  const matchedCount = activeItems.filter(it => it.matched_product_id).length;
                  const isAllMatched = activeItems.length > 0 && matchedCount === activeItems.length;

                  return (
                    <span style={{ 
                      backgroundColor: isAllMatched ? '#ECFDF5' : '#FFFBEB', 
                      color: isAllMatched ? '#065F46' : '#B45309', 
                      border: `1.5px solid ${isAllMatched ? '#6EE7B7' : '#FCD34D'}`, 
                      padding: '4px 10px', 
                      borderRadius: '100px', 
                      fontSize: '0.76rem', 
                      fontWeight: '800', 
                      display: 'inline-flex', 
                      alignItems: 'center', 
                      gap: '5px', 
                      boxShadow: '0 1px 2px rgba(0,0,0,0.05)' 
                    }}>
                      {isAllMatched ? <CheckCircle2 size={13} color="#059669" /> : <AlertTriangle size={13} color="#D97706" />}
                      <span>{isAllMatched ? `100% Auditado (${matchedCount}/${activeItems.length})` : `${matchedCount}/${activeItems.length} SKUs listos`}</span>
                    </span>
                  );
                })()}

                {/* Botón Docked Canónico de Consolidación de Duplicados en Lote (Escenario 414 SDD) */}
                {hasDuplicates && (
                  <button
                    type="button"
                    onClick={handleConsolidateAllDuplicates}
                    style={{
                      padding: '5px 12px',
                      backgroundColor: '#FEF3C7',
                      color: '#92400E',
                      border: '1.5px solid #F59E0B',
                      borderRadius: '100px',
                      fontWeight: '800',
                      cursor: 'pointer',
                      fontSize: '0.76rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      boxShadow: '0 2px 4px rgba(245, 158, 11, 0.15)',
                      transition: 'all 0.15s ease'
                    }}
                    title="Unificar automáticamente filas con el mismo producto y variante"
                  >
                    <AlertTriangle size={13} color="#D97706" />
                    <span>Consolidar Duplicados</span>
                  </button>
                )}

                {/* Botón de Descarte / Rechazo con Causal o Restauración en Mesa de Trabajo */}
                {(selectedDraft.status === 'approved' || Boolean(metadata.orderId)) ? null : selectedDraft.status === 'rejected' ? (
                  <button
                    type="button"
                    disabled={saving}
                    onClick={(e) => handleRestoreDraft(selectedDraft.id, e)}
                    title="Restaurar este correo a la bandeja de Pendientes"
                    style={{
                      padding: '5px 12px',
                      backgroundColor: '#EFF6FF',
                      color: '#2563EB',
                      border: '1.5px solid #93C5FD',
                      borderRadius: '100px',
                      fontSize: '0.76rem',
                      fontWeight: '800',
                      cursor: saving ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <RotateCcw size={13} color="#2563EB" />
                    <span>Restaurar a Pendiente</span>
                  </button>
                ) : (
                  <button
                    id="btn-reject-draft"
                    type="button"
                    disabled={saving}
                    onClick={(e) => handleDelete(selectedDraft.id, e)}
                    title="Descartar correo (No es pedido) o rechazar con causal comercial"
                    style={{
                      padding: '5px 12px',
                      backgroundColor: '#FEF2F2',
                      color: '#DC2626',
                      border: '1.5px solid #FCA5A5',
                      borderRadius: '100px',
                      fontSize: '0.76rem',
                      fontWeight: '800',
                      cursor: saving ? 'not-allowed' : 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      boxShadow: '0 1px 3px rgba(220, 38, 38, 0.1)',
                      transition: 'all 0.15s ease'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.backgroundColor = '#FEE2E2'; e.currentTarget.style.borderColor = '#EF4444'; }}
                    onMouseLeave={e => { e.currentTarget.style.backgroundColor = '#FEF2F2'; e.currentTarget.style.borderColor = '#FCA5A5'; }}
                  >
                    <Trash2 size={13} color="#DC2626" />
                    <span>{editableItems.filter(it => !it.isDeleted).length === 0 ? 'Descartar (No es Pedido)' : 'Descartar / Rechazar'}</span>
                  </button>
                )}

                <button 
                  onClick={handleReparseDraft}
                  disabled={isReparsingDraft}
                  title="Re-extraer productos y cliente usando Inteligencia Artificial"
                  style={{ 
                    padding: '5px 12px', 
                    backgroundColor: isReparsingDraft ? '#DDD6FE' : '#7C3AED', 
                    borderRadius: '100px', 
                    fontSize: '0.76rem', 
                    fontWeight: '800', 
                    color: 'white',
                    border: '1.5px solid #6D28D9',
                    cursor: isReparsingDraft ? 'not-allowed' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '5px',
                    boxShadow: '0 2px 4px rgba(124, 58, 237, 0.2)',
                    transition: 'all 0.2s'
                  }}
                >
                  <Sparkles size={13} className={isReparsingDraft ? 'animate-spin' : ''} />
                  {isReparsingDraft ? 'Extrayendo...' : 'Re-extraer con IA'}
                </button>
              </div>

              {/* Permanent Top-Right Corner Close Button */}
              <button 
                onClick={() => setSelectedDraft(null)} 
                title="Cerrar mesa de trabajo"
                style={{ 
                  position: 'absolute',
                  top: '12px',
                  right: '16px',
                  zIndex: 50,
                  border: '1.5px solid #CBD5E1', 
                  background: '#FFFFFF', 
                  cursor: 'pointer', 
                  color: '#64748B', 
                  width: '32px', 
                  height: '32px', 
                  borderRadius: '100px', 
                  display: 'flex', 
                  alignItems: 'center', 
                  justifyContent: 'center', 
                  boxShadow: '0 1px 3px rgba(0,0,0,0.08)',
                  transition: 'all 0.15s ease' 
                }}
                onMouseEnter={e => { e.currentTarget.style.backgroundColor = '#FEF2F2'; e.currentTarget.style.borderColor = '#FCA5A5'; e.currentTarget.style.color = '#EF4444'; }}
                onMouseLeave={e => { e.currentTarget.style.backgroundColor = '#FFFFFF'; e.currentTarget.style.borderColor = '#CBD5E1'; e.currentTarget.style.color = '#64748B'; }}
              >
                <X size={17} strokeWidth={2.5} />
              </button>
            </div>

            {/* TIER 2: DESPLEGABLE CON DETALLES COMPLETOS DE CLIENTE, GPS & LOGÍSTICA */}
            {isClientDetailsExpanded && (
              <div style={{
                backgroundColor: '#F8FAFC',
                borderBottom: '2px solid #E2E8F0',
                padding: '0.85rem 1.75rem',
                display: 'grid',
                gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))',
                gap: '1rem',
                fontSize: '0.8rem',
                color: '#334155',
                animation: 'fadeInUp 0.25s ease-out',
                flexShrink: 0
              }}>
                {/* Columna 1: Dirección y GPS */}
                <div style={{ backgroundColor: 'white', padding: '0.75rem 1rem', borderRadius: '12px', border: '1px solid #E2E8F0', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                  <div style={{ fontSize: '0.68rem', fontWeight: '900', color: '#15803D', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <MapPin size={13} color="#15803D" /> Dirección de Entrega & GPS
                  </div>
                  <div style={{ fontWeight: '800', color: '#0F172A', fontSize: '0.86rem' }}>
                    {editableAddress || 'Dirección no registrada'}
                    <span style={{ fontSize: '0.75rem', fontWeight: 'normal', color: '#64748B', marginLeft: '4px' }}>
                      ({matchedProfile?.city || 'Bogotá'})
                    </span>
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span><strong>GPS:</strong> {draftCoordinates ? `${draftCoordinates.lat.toFixed(5)}, ${draftCoordinates.lng.toFixed(5)}` : 'Sin geocodificar'}</span>
                    {draftCoordinates && checkIfInCoverage(draftCoordinates.lat, draftCoordinates.lng) && (
                      <span style={{ color: '#15803D', fontWeight: '800' }}>● En Cobertura</span>
                    )}
                    {(() => {
                      const clientBillingEmail = matchedProfile?.email || matchedProfile?.contact_email || matchedProfile?.additional_billing_emails || matchedProfile?.email_2 || editableClientEmail || (selectedDraft?.source_email && !selectedDraft.source_email.includes('@frufresco.com') ? selectedDraft.source_email : null);
                      return clientBillingEmail ? (
                        <>
                          <span style={{ color: '#CBD5E1' }}>•</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#1D4ED8', fontWeight: '700' }} title="Email de Facturación / Base de datos">
                            <Mail size={11} color="#2563EB" /> {clientBillingEmail}
                          </span>
                        </>
                      ) : null;
                    })()}
                  </div>
                </div>

                {/* Columna 2: Logística y Horario de Recepción */}
                <div style={{ 
                  backgroundColor: 'white', 
                  padding: '0.75rem 1rem', 
                  borderRadius: '12px', 
                  border: isManualDelivery ? '1.5px solid #10B981' : '1px solid #E2E8F0', 
                  boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                  position: 'relative'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                    <div style={{ fontSize: '0.68rem', fontWeight: '900', color: isManualDelivery ? '#15803D' : '#0369A1', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Clock size={13} color={isManualDelivery ? '#15803D' : '#0369A1'} /> 
                      {isManualDelivery ? 'Hora de Entrega Prioritaria' : 'Horario & Restricciones'}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setTempDeliveryTime(manualDeliveryTime || '07:30');
                        setTempDeliveryMargin(manualDeliveryMargin || 30);
                        setShowDeliveryTimeModal(true);
                      }}
                      style={{
                        background: isManualDelivery ? '#DCFCE7' : '#F1F5F9',
                        color: isManualDelivery ? '#166534' : '#0F172A',
                        border: `1px solid ${isManualDelivery ? '#86EFAC' : '#CBD5E1'}`,
                        borderRadius: '6px',
                        padding: '2px 8px',
                        fontSize: '0.7rem',
                        fontWeight: '800',
                        cursor: 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px',
                        transition: 'all 0.15s ease'
                      }}
                      title="Cambiar hora de entrega y tolerancia"
                    >
                      <Edit2 size={10} />
                      {isManualDelivery ? 'Modificar' : 'Cambiar hora de entrega'}
                    </button>
                  </div>
                  <div style={{ fontWeight: '900', color: isManualDelivery ? '#166534' : '#0F172A', fontSize: '0.92rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                    {isManualDelivery ? (
                      <>
                        <span>{manualDeliveryTime} (±{manualDeliveryMargin} min)</span>
                        <span style={{ fontSize: '0.65rem', backgroundColor: '#10B981', color: 'white', padding: '1px 6px', borderRadius: '4px', fontWeight: '900' }}>PRIORITARIO</span>
                      </>
                    ) : (
                      <span>{matchedProfile?.delivery_restrictions || (matchedProfile?.logistics_data?.start_time ? `${matchedProfile.logistics_data.start_time} - ${matchedProfile.logistics_data.end_time}` : '06:30 - 11:00')}</span>
                    )}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span><strong>Canastillas:</strong> {matchedProfile?.needs_crates ? 'Requiere canastillas' : 'No requiere'}</span>
                    <span>•</span>
                    <span><strong>Tipo:</strong> {matchedProfile?.role === 'b2b_client' ? 'B2B Horeca' : 'B2C Hogar'}</span>
                    {isClientInactive && (
                      <span style={{ fontSize: '0.66rem', backgroundColor: '#FEF2F2', color: '#991B1B', border: '1px solid #FCA5A5', padding: '1px 6px', borderRadius: '4px', fontWeight: 800, display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                        <Lock size={10} /> Sede Inactiva
                      </span>
                    )}
                  </div>
                </div>

                {/* Columna 3: Contacto, NIT y Origen */}
                <div style={{ backgroundColor: 'white', padding: '0.75rem 1rem', borderRadius: '12px', border: '1px solid #E2E8F0', boxShadow: '0 1px 3px rgba(0,0,0,0.04)' }}>
                  <div style={{ fontSize: '0.68rem', fontWeight: '900', color: '#7C3AED', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: '4px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <User size={13} color="#7C3AED" /> Encargado & Origen del Pedido
                  </div>
                  <div style={{ fontWeight: '800', color: '#0F172A', fontSize: '0.86rem', display: 'flex', justifyContent: 'space-between' }}>
                    <span>{matchedProfile?.contact_name || editableClientName || 'Encargado no asignado'}</span>
                    {matchedProfile?.nit && <span style={{ fontSize: '0.75rem', color: '#64748B', fontWeight: 'normal' }}>NIT: {matchedProfile.nit}</span>}
                  </div>
                  <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '4px', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <span><strong>Tel:</strong> {matchedProfile?.phone || matchedProfile?.contact_phone || editableClientPhone || '-'}</span>
                    {(() => {
                      const clientBillingEmail = matchedProfile?.email || matchedProfile?.contact_email || matchedProfile?.additional_billing_emails || matchedProfile?.email_2 || editableClientEmail || (selectedDraft?.source_email && !selectedDraft.source_email.includes('@frufresco.com') ? selectedDraft.source_email : null);
                      return clientBillingEmail ? (
                        <>
                          <span>•</span>
                          <span style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', color: '#6B21A8', fontWeight: '700' }} title="Email de Facturación / Base de datos">
                            <Mail size={11} color="#7C3AED" /> {clientBillingEmail}
                          </span>
                        </>
                      ) : null;
                    })()}
                    <span>•</span>
                    <span style={{ 
                      backgroundColor: purchaseOrder ? '#EFF6FF' : '#FEF3C7', 
                      color: purchaseOrder ? '#1E40AF' : '#92400E', 
                      border: `1px solid ${purchaseOrder ? '#BFDBFE' : '#FCD34D'}`, 
                      padding: '1px 6px', 
                      borderRadius: '4px', 
                      fontWeight: '800', 
                      fontSize: '0.70rem',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '3px'
                    }}>
                      <Tag size={10} color={purchaseOrder ? '#2563EB' : '#D97706'} />
                      {purchaseOrder ? `OC: ${purchaseOrder}` : 'Sin OC'}
                    </span>
                    <span>•</span>
                    <span style={{ maxWidth: '240px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={selectedDraft.email_subject}>
                      <strong>Asunto:</strong> {cleanSubject(selectedDraft.email_subject)}
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Reactive Delivery Restriction Warning Banner */}
            {matchedProfile && !deliveryRestrictionStatus.isValid && (
              <div style={{
                margin: '0 1.5rem 0.8rem 1.5rem',
                padding: '0.65rem 1rem',
                backgroundColor: '#FEF2F2',
                border: '1.5px solid #FCA5A5',
                borderRadius: '10px',
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                color: '#991B1B',
                fontSize: '0.8rem',
                fontWeight: '700'
              }}>
                <AlertTriangle size={18} style={{ color: '#DC2626', flexShrink: 0 }} />
                <div>
                  <span style={{ fontWeight: '900', color: '#991B1B' }}>Restricción Logística de Entrega: </span>
                  <span style={{ fontWeight: '600', color: '#7F1D1D' }}>
                    {deliveryRestrictionStatus.message}
                  </span>
                </div>
              </div>
            )}

            {/* If Order is already approved/injected, show protected notice banner */}
            {(selectedDraft.status === 'approved' || Boolean(getDraftMetadata(selectedDraft).orderId)) && (
              <div style={{
                backgroundColor: '#ECFDF5',
                borderBottom: '2px solid #86EFAC',
                padding: '0.85rem 1.75rem',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                gap: '1rem',
                flexWrap: 'wrap',
                flexShrink: 0
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <CheckCircle2 size={24} color="#059669" />
                  <div>
                    <div style={{ fontSize: '0.92rem', fontWeight: '900', color: '#065F46' }}>
                      Este pedido ya fue procesado con la orden #{getDraftMetadata(selectedDraft).orderNumber || (getDraftMetadata(selectedDraft).orderId ? getDraftMetadata(selectedDraft).orderId.slice(0, 8).toUpperCase() : '3108_0790')}
                    </div>
                    <div style={{ fontSize: '0.78rem', color: '#047857', marginTop: '1px' }}>
                      Fecha de entrega programada: <strong>{getDraftMetadata(selectedDraft).deliveryDate || deliveryDate}</strong>. Si necesitas modificar cantidades o agregar productos, puedes editarlo directamente en la sección de pedidos de ese día.
                    </div>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <a
                    href={`/admin/orders?date=${selectedDraft.delivery_date || deliveryDate}`}
                    target="_blank"
                    rel="noreferrer"
                    style={{
                      padding: '6px 14px',
                      backgroundColor: '#059669',
                      color: 'white',
                      borderRadius: '8px',
                      fontWeight: '800',
                      fontSize: '0.78rem',
                      textDecoration: 'none',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '6px',
                      boxShadow: '0 2px 6px rgba(5, 150, 105, 0.25)'
                    }}
                  >
                    <ExternalLink size={13} /> Ir a Gestión de Pedidos de ese día
                  </a>
                </div>
              </div>
            )}

            {/* Split Canvas Body: Left (Document/Email Viewer 48%) & Right (Products Table 52%) */}
            <div style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'row',
              overflow: 'hidden',
              position: 'relative'
            }}>
              {/* Left Side: Document / Email Preview (Side-by-Side) */}
              {showFloatingEmail && (
                <div style={{ 
                  width: isFloatingExpanded ? '52%' : '48%', 
                  minWidth: '420px', 
                  borderRight: '2px solid #E2E8F0', 
                  backgroundColor: '#F8FAFC', 
                  padding: '1rem', 
                  display: 'flex', 
                  flexDirection: 'column',
                  overflow: 'hidden',
                  transition: 'width 0.3s cubic-bezier(0.4, 0, 0.2, 1)',
                  flexShrink: 0,
                  height: '100%',
                  minHeight: 0
                }} onClick={e => e.stopPropagation()}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.6rem' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ fontSize: '0.75rem', fontWeight: '800', color: '#475569', textTransform: 'uppercase', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '5px' }}>
                        <FileText size={14} /> Documento Original
                      </span>
                      {(() => {
                        const metadata = getDraftMetadata(selectedDraft);
                        const hasAttachments = !!(
                          metadata.attachmentUrl || 
                          (metadata.attachments && Array.isArray(metadata.attachments) && metadata.attachments.length > 0) ||
                          metadata.attachmentName
                        );
                        if (!hasAttachments) return null;
                        return (
                          <div style={{ display: 'inline-flex', backgroundColor: '#E2E8F0', borderRadius: '6px', padding: '2px', marginLeft: '6px' }}>
                            <button
                              type="button"
                              onClick={() => setActiveTab('email')}
                              style={{
                                padding: '3px 8px',
                                border: 'none',
                                borderRadius: '4px',
                                backgroundColor: activeTab === 'email' ? 'white' : 'transparent',
                                color: activeTab === 'email' ? '#1E293B' : '#64748B',
                                fontWeight: activeTab === 'email' ? 700 : 500,
                                fontSize: '0.7rem',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '3px'
                              }}
                            >
                              <Mail size={11} /> Correo
                            </button>
                            <button
                              type="button"
                              onClick={() => setActiveTab('attachment')}
                              style={{
                                padding: '3px 8px',
                                border: 'none',
                                borderRadius: '4px',
                                backgroundColor: activeTab === 'attachment' ? 'white' : 'transparent',
                                color: activeTab === 'attachment' ? '#1E293B' : '#64748B',
                                fontWeight: activeTab === 'attachment' ? 700 : 500,
                                fontSize: '0.7rem',
                                cursor: 'pointer',
                                display: 'flex',
                                alignItems: 'center',
                                gap: '3px'
                              }}
                            >
                              <Paperclip size={11} /> Adjunto
                            </button>
                          </div>
                        );
                      })()}
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                      {(() => {
                        const metadata = getDraftMetadata(selectedDraft);
                        let currentUrl = metadata.attachmentUrl;
                        let currentName = metadata.attachmentName;
                        const currentAtt = metadata.attachments?.[selectedAttachmentIndex] || null;
                        if (currentAtt) {
                          currentUrl = currentAtt.url;
                          currentName = currentAtt.name;
                        }
                        if (!currentUrl) return null;

                        const ext = (currentName || '').split('.').pop()?.toLowerCase() || '';
                        const isExcel = isSpreadsheetFile(currentName, currentAtt?.content_type);

                        if (isExcel) {
                          return (
                            <button
                              type="button"
                              onClick={() => handleOpenExcelInNewTab(currentUrl, currentName || 'documento.xlsx')}
                              style={{ padding: '3px 10px', borderRadius: '6px', fontSize: '0.7rem', fontWeight: '800', backgroundColor: 'white', border: '1px solid #CBD5E1', color: '#1E293B', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)' }}
                              title="Abrir hoja de cálculo completa en una pestaña nueva"
                            >
                              <Maximize2 size={11} /> Abrir Pestaña Completa ↗
                            </button>
                          );
                        }

                        return (
                          <a href={currentUrl} target="_blank" rel="noreferrer" style={{ textDecoration: 'none' }}>
                            <button style={{ padding: '3px 10px', borderRadius: '6px', fontSize: '0.7rem', fontWeight: '800', backgroundColor: 'white', border: '1px solid #CBD5E1', color: '#1E293B', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: '4px', boxShadow: '0 1px 2px rgba(0,0,0,0.05)' }}>
                              <Maximize2 size={11} /> Abrir Pestaña ↗
                            </button>
                          </a>
                        );
                      })()}
                      <button
                        type="button"
                        onClick={() => setIsFloatingExpanded(prev => !prev)}
                        style={{ padding: '3px 6px', borderRadius: '6px', fontSize: '0.7rem', fontWeight: '700', backgroundColor: 'white', border: '1px solid #CBD5E1', color: '#475569', cursor: 'pointer', display: 'flex', alignItems: 'center' }}
                        title={isFloatingExpanded ? "Contraer" : "Expandir"}
                      >
                        {isFloatingExpanded ? <Minimize2 size={12} /> : <Maximize2 size={12} />}
                      </button>
                    </div>
                  </div>

                  {/* Document Content Viewport */}
                  <div style={{ flex: 1, minHeight: 0, height: '100%', borderRadius: '12px', overflow: 'hidden', border: '1px solid #CBD5E1', backgroundColor: '#F8FAFC', display: 'flex', flexDirection: 'column' }}>
                    {(() => {
                      const metadata = getDraftMetadata(selectedDraft);
                      
                      // PESTAÑA: Adjunto
                      if (activeTab === 'attachment') {
                        let currentUrl = metadata.attachmentUrl;
                        let currentName = metadata.attachmentName;
                        let currentAtt: any = null;
                        if (metadata.attachments && Array.isArray(metadata.attachments) && metadata.attachments.length > 0) {
                          const selectedAtt = metadata.attachments[selectedAttachmentIndex] || metadata.attachments[0];
                          if (selectedAtt) {
                            currentAtt = selectedAtt;
                            currentUrl = selectedAtt.url || currentUrl;
                            currentName = selectedAtt.name || currentName;
                          }
                        }

                        if (!currentUrl) {
                          return (
                            <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, padding: '24px', backgroundColor: '#F8FAFC', color: '#64748B' }}>
                              <span>No hay documentos adjuntos.</span>
                            </div>
                          );
                        }

                        const attachmentName = currentName || '';
                        const ext = attachmentName.split('.').pop()?.toLowerCase() || '';

                        const renderSelector = () => {
                          if (!metadata.attachments || !Array.isArray(metadata.attachments) || metadata.attachments.length <= 1) return null;
                          return (
                            <div style={{
                              display: 'flex',
                              gap: '6px',
                              padding: '6px 10px',
                              backgroundColor: '#F1F5F9',
                              borderBottom: '1px solid #E2E8F0',
                              overflowX: 'auto',
                              whiteSpace: 'nowrap'
                            }} className="premium-scrollbar">
                              {metadata.attachments.map((att: any, idx: number) => {
                                const isActive = idx === selectedAttachmentIndex;
                                const isProcessed = att.processed === true;
                                return (
                                  <button
                                    key={idx}
                                    type="button"
                                    onClick={() => handleSelectAttachment(idx)}
                                    style={{
                                      padding: '4px 10px',
                                      borderRadius: '16px',
                                      border: '1px solid',
                                      borderColor: isActive ? '#2563EB' : (isProcessed ? '#10B981' : '#CBD5E1'),
                                      backgroundColor: isActive ? '#EFF6FF' : (isProcessed ? '#ECFDF5' : 'white'),
                                      color: isActive ? '#2563EB' : (isProcessed ? '#047857' : '#475569'),
                                      fontSize: '0.7rem',
                                      fontWeight: isActive ? 800 : 500,
                                      cursor: 'pointer',
                                      transition: 'all 0.15s ease',
                                      display: 'inline-flex',
                                      alignItems: 'center',
                                      gap: '4px'
                                    }}
                                  >
                                    <span>{isProcessed ? <CheckCircle2 size={12} color="#10B981" /> : <Paperclip size={12} />}</span>
                                    <span style={{ maxWidth: '130px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={att.name}>
                                      {att.name}
                                    </span>
                                  </button>
                                );
                              })}
                            </div>
                          );
                        };

                        const wrapContent = (content: React.ReactNode, showAuditBand = false) => {
                          const activeBandItem = showAuditBand && activeDraftAuditKey
                            ? draftAuditItems.find(it => it.key === activeDraftAuditKey)
                            : null;
                          return (
                            <div style={{ display: 'flex', flexDirection: 'column', flex: 1, overflow: 'hidden', minHeight: 0, height: '100%' }}>
                              {renderSelector()}
                              {activeBandItem && (
                                <div style={{
                                  padding: '7px 12px',
                                  backgroundColor: '#FEF3C7',
                                  borderBottom: '1.5px solid #F59E0B',
                                  borderLeft: '4px solid #D97706',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  gap: '8px',
                                  flexWrap: 'wrap'
                                }}>
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', fontSize: '0.73rem', color: '#78350F', fontWeight: 800 }}>
                                    <span style={{ backgroundColor: '#FDE68A', padding: '2px 6px', borderRadius: '4px', fontSize: '0.65rem', textTransform: 'uppercase' }}>
                                      Auditando ahora
                                    </span>
                                    <span>{activeBandItem.label || activeBandItem.productName || 'Ítem'}</span>
                                    {activeBandItem.accountingId && (
                                      <span style={{ color: '#92400E', fontWeight: 700 }}>#{activeBandItem.accountingId}</span>
                                    )}
                                  </div>
                                  <span style={{ fontSize: '0.69rem', fontWeight: 800, color: '#065F46', backgroundColor: '#D1FAE5', padding: '2px 7px', borderRadius: '5px', border: '1px solid #6EE7B7' }}>
                                    {reviewedDraftAuditKeys.size} / {draftAuditItems.length} revisadas
                                  </span>
                                </div>
                              )}
                              {content}
                            </div>
                          );
                        };

                        // PDF
                        if (isPdfAttachment(currentAtt, attachmentName)) {
                          return wrapContent(
                            <div style={{ flex: 1, backgroundColor: '#F8FAFC', position: 'relative', overflow: 'hidden', minHeight: 0, height: '100%' }}>
                              <PdfCanvasViewer file={null} fileUrl={currentUrl} />
                            </div>,
                            true
                          );
                        }

                        // Hoja de Cálculo (.xlsx, .xls, .ods, .csv, etc.)
                        if (isSpreadsheetFile(attachmentName, currentAtt?.content_type)) {
                          if (loadingAttachment) {
                            return wrapContent(
                              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, gap: '12px', padding: '24px', backgroundColor: '#F8FAFC', minHeight: 0 }}>
                                <Loader2 size={32} color="#2563EB" className="animate-spin" />
                                <span style={{ fontSize: '0.8rem', color: '#64748B', fontWeight: 600 }}>Cargando tabla Excel...</span>
                              </div>
                            );
                          }
                          
                          if (excelSheetsData && excelSheetsData.length > 0) {
                            const currentSheet = excelSheetsData[selectedExcelSheetIndex] || excelSheetsData[0];
                            const filteredRows = (currentSheet.rows || []).filter((r: any) => {
                              if (excelFilterOnlyWithQty && !r.hasQty && !r.isHeader && !r.isMeta) return false;
                              if (excelSearchTerm) {
                                const term = excelSearchTerm.toLowerCase();
                                const textMatch = r.cells.some((c: string) => c.toLowerCase().includes(term));
                                return textMatch || r.isHeader;
                              }
                              return true;
                            });

                            return wrapContent(
                              <div style={{ display: 'flex', flexDirection: 'column', flex: 1, backgroundColor: '#FFFFFF', overflow: 'hidden', minHeight: 0, height: '100%' }}>
                                {/* Excel Toolbar */}
                                <div style={{
                                  padding: '8px 12px',
                                  backgroundColor: '#F1F5F9',
                                  borderBottom: '1px solid #CBD5E1',
                                  display: 'flex',
                                  alignItems: 'center',
                                  justifyContent: 'space-between',
                                  flexWrap: 'wrap',
                                  gap: '8px',
                                  flexShrink: 0
                                }}>
                                  {/* Sheet selector tabs */}
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    {excelSheetsData.map((s: any, sIdx: number) => (
                                      <button
                                        key={sIdx}
                                        type="button"
                                        onClick={() => setSelectedExcelSheetIndex(sIdx)}
                                        style={{
                                          display: 'flex',
                                          alignItems: 'center',
                                          gap: '6px',
                                          padding: '6px 14px',
                                          borderRadius: '8px',
                                          fontSize: '0.8rem',
                                          fontWeight: '800',
                                          border: selectedExcelSheetIndex === sIdx ? '2px solid #059669' : '1px solid #CBD5E1',
                                          backgroundColor: selectedExcelSheetIndex === sIdx ? '#ECFDF5' : '#FFFFFF',
                                          color: selectedExcelSheetIndex === sIdx ? '#065F46' : '#475569',
                                          cursor: 'pointer'
                                        }}
                                      >
                                        <FileText size={13} strokeWidth={2} />
                                        <span>{s.sheetName} ({s.countWithQty} pedidos)</span>
                                      </button>
                                    ))}
                                  </div>

                                  {/* Filter & Zoom Controls */}
                                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                                    <button
                                      type="button"
                                      onClick={() => setExcelFilterOnlyWithQty(prev => !prev)}
                                      style={{
                                        padding: '4px 10px',
                                        borderRadius: '6px',
                                        border: excelFilterOnlyWithQty ? '1.5px solid #059669' : '1px solid #CBD5E1',
                                        backgroundColor: excelFilterOnlyWithQty ? '#ECFDF5' : '#FFFFFF',
                                        color: excelFilterOnlyWithQty ? '#065F46' : '#334155',
                                        fontWeight: 800,
                                        fontSize: '0.72rem',
                                        cursor: 'pointer',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        boxShadow: excelFilterOnlyWithQty ? '0 1px 3px rgba(16, 185, 129, 0.15)' : 'none'
                                      }}
                                    >
                                      {excelFilterOnlyWithQty ? <CheckCircle2 size={12} color="#059669" /> : <Filter size={12} />}
                                      {excelFilterOnlyWithQty 
                                        ? `Mostrando ${currentSheet.countWithQty} con cantidad` 
                                        : `Ver solo ${currentSheet.countWithQty} con cantidad`}
                                    </button>

                                    <input
                                      type="text"
                                      value={excelSearchTerm}
                                      onChange={e => setExcelSearchTerm(e.target.value)}
                                      placeholder="Buscar en Excel..."
                                      style={{
                                        padding: '3px 8px',
                                        borderRadius: '6px',
                                        border: '1px solid #CBD5E1',
                                        fontSize: '0.72rem',
                                        width: '120px',
                                        outline: 'none',
                                        backgroundColor: '#FFFFFF'
                                      }}
                                    />

                                    {draftAuditItems.length > 0 && (
                                      <span style={{
                                        padding: '3px 8px',
                                        borderRadius: '6px',
                                        backgroundColor: '#ECFDF5',
                                        border: '1px solid #A7F3D0',
                                        color: '#065F46',
                                        fontSize: '0.69rem',
                                        fontWeight: 800,
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px'
                                      }}>
                                        <Check size={11} color="#059669" />
                                        {reviewedDraftAuditKeys.size} / {draftAuditItems.length} revisadas
                                      </span>
                                    )}

                                    <div style={{ display: 'inline-flex', alignItems: 'center', border: '1px solid #CBD5E1', borderRadius: '6px', overflow: 'hidden', backgroundColor: '#FFFFFF' }}>
                                      <button
                                        type="button"
                                        onClick={() => setExcelZoomLevel(prev => Math.max(70, prev - 10))}
                                        style={{ padding: '2px 6px', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '0.72rem', fontWeight: 800 }}
                                        title="Reducir zoom"
                                      >-</button>
                                      <span style={{ fontSize: '0.68rem', fontWeight: 700, padding: '0 4px', color: '#475569' }}>{excelZoomLevel}%</span>
                                      <button
                                        type="button"
                                        onClick={() => setExcelZoomLevel(prev => Math.min(140, prev + 10))}
                                        style={{ padding: '2px 6px', border: 'none', background: 'transparent', cursor: 'pointer', fontSize: '0.72rem', fontWeight: 800 }}
                                        title="Aumentar zoom"
                                      >+</button>
                                    </div>
                                  </div>
                                </div>

                                {/* Modern Google Sheets Table */}
                                <div ref={draftExcelScrollRef} className="premium-scrollbar" style={{ flex: 1, overflow: 'auto', backgroundColor: '#F8FAFC', minHeight: 0 }}>
                                  <table style={{
                                    borderCollapse: 'collapse',
                                    width: '100%',
                                    minWidth: 'max-content',
                                    fontSize: `${0.75 * (excelZoomLevel / 100)}rem`,
                                    fontFamily: 'SFMono-Regular, Consolas, Liberation Mono, Menlo, monospace'
                                  }}>
                                    <tbody>
                                      {filteredRows.map((r: any, rowIdx: number) => {
                                        const isRowHeader = r.isHeader;
                                        const isRowMeta = r.isMeta;
                                        const hasRowQty = r.hasQty;
                                        const matchedKey = draftExcelMatch.rowIndexToItemKey.get(r.rowIndex);
                                        const isAuditActive = activeDraftExcelRowIndex !== null && r.rowIndex === activeDraftExcelRowIndex;
                                        const isAuditReviewed = Boolean(!isAuditActive && matchedKey && reviewedDraftAuditKeys.has(matchedKey));

                                        return (
                                          <tr
                                            key={r.rowIndex ?? rowIdx}
                                            data-draft-excel-row={r.rowIndex}
                                            onClick={() => { if (matchedKey) focusDraftRowByAuditKey(matchedKey); }}
                                            style={{
                                              backgroundColor: isAuditActive
                                                ? '#FEF3C7'
                                                : isAuditReviewed
                                                  ? '#D1FAE5'
                                                  : isRowHeader 
                                                    ? '#E2E8F0' 
                                                    : (hasRowQty ? '#ECFDF5' : (isRowMeta ? '#F8FAFC' : (rowIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC'))),
                                              fontWeight: isAuditActive ? 800 : (isRowHeader ? 800 : (hasRowQty ? 700 : 500)),
                                              color: isAuditActive ? '#78350F' : (isRowHeader ? '#0F172A' : (hasRowQty ? '#065F46' : '#334155')),
                                              borderBottom: isAuditActive
                                                ? '1.5px solid #F59E0B'
                                                : isAuditReviewed
                                                  ? '1.5px solid #6EE7B7'
                                                  : (hasRowQty ? '1.5px solid #86EFAC' : '1px solid #E2E8F0'),
                                              boxShadow: isAuditActive
                                                ? 'inset 4px 0 0 #D97706, inset 0 1.5px 0 #F59E0B'
                                                : isAuditReviewed
                                                  ? 'inset 4px 0 0 #10B981, inset 0 1px 0 #6EE7B7'
                                                  : 'none',
                                              cursor: matchedKey ? 'pointer' : 'default',
                                              transition: 'background-color 0.15s'
                                            }}
                                          >
                                            {/* Row Number */}
                                            <td style={{
                                              padding: '4px 8px',
                                              textAlign: 'center',
                                              backgroundColor: isAuditActive ? '#FDE68A' : isAuditReviewed ? '#A7F3D0' : (isRowHeader ? '#CBD5E1' : '#F1F5F9'),
                                              color: isAuditActive ? '#92400E' : isAuditReviewed ? '#065F46' : '#64748B',
                                              borderRight: '1px solid #CBD5E1',
                                              borderBottom: '1px solid #E2E8F0',
                                              fontSize: '0.65rem',
                                              userSelect: 'none',
                                              width: '38px'
                                            }}>
                                              <span style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '2px' }}>
                                                {isAuditReviewed && <Check size={10} color="#059669" />}
                                                {r.rowIndex}
                                              </span>
                                            </td>

                                            {/* Cells */}
                                            {r.cells.map((cellText: string, cIdx: number) => {
                                              const realCol = currentSheet.activeCols ? currentSheet.activeCols[cIdx] : cIdx;
                                              const isQtyCell = realCol === currentSheet.qtyCol && !isRowHeader && !isRowMeta;
                                              const isNameCell = realCol === currentSheet.nameCol && !isRowHeader && !isRowMeta;

                                              return (
                                                <td
                                                  key={cIdx}
                                                  style={{
                                                    padding: '5px 8px',
                                                    borderRight: '1px solid #E2E8F0',
                                                    whiteSpace: 'nowrap',
                                                    fontWeight: isQtyCell && hasRowQty && r.qtyVal ? 900 : (isNameCell && hasRowQty ? 800 : 'inherit'),
                                                    color: isQtyCell && hasRowQty && r.qtyVal ? '#047857' : (hasRowQty ? '#065F46' : 'inherit'),
                                                    backgroundColor: isQtyCell && hasRowQty && r.qtyVal ? '#D1FAE5' : 'transparent',
                                                    textAlign: isQtyCell ? 'center' : 'left'
                                                  }}
                                                >
                                                  {isQtyCell && hasRowQty && r.qtyVal ? (
                                                    <span style={{
                                                      backgroundColor: '#FEF3C7',
                                                      color: '#B45309',
                                                      border: '1px solid #FCD34D',
                                                      padding: '1px 6px',
                                                      borderRadius: '4px',
                                                      fontWeight: 900
                                                    }}>
                                                      {cellText}
                                                    </span>
                                                  ) : (
                                                    cellText
                                                  )}
                                                </td>
                                              );
                                            })}

                                            {/* Quick Add Button for manual inspection */}
                                            {!isRowHeader && !isRowMeta && (
                                              <td style={{ padding: '2px 6px', textAlign: 'center', width: '50px' }}>
                                                <button
                                                  type="button"
                                                  title={`Añadir "${r.nameVal || 'fila ' + r.rowIndex}" al pedido`}
                                                  onClick={() => {
                                                    const prodName = r.nameVal || `Item fila ${r.rowIndex}`;
                                                    const prodQty = r.qtyVal || 1;
                                                    const prodUnit = r.unitVal || 'Kg';
                                                    
                                                    // Add to editableItems
                                                    setEditableItems(prev => [
                                                      ...prev,
                                                      {
                                                        id: crypto.randomUUID(),
                                                        originalName: prodName,
                                                        name: prodName,
                                                        quantity: prodQty,
                                                        originalQuantity: prodQty,
                                                        rawDocumentUnit: r.unitVal ? r.unitVal : null,
                                                        originalUnit: r.unitVal || '',
                                                        unit: prodUnit,
                                                        conversion_factor: 1,
                                                        _conversionApplied: false,
                                                        matched_product_id: null,
                                                        searchQuery: prodName,
                                                        skuQuery: '',
                                                        isConfirmed: false
                                                      }
                                                    ]);
                                                    showToast(`Añadido "${prodName}" (${prodQty} ${prodUnit}) a la tabla de productos`, 'info');
                                                  }}
                                                  style={{
                                                    padding: '2px 6px',
                                                    backgroundColor: hasRowQty ? '#EFF6FF' : '#F1F5F9',
                                                    border: hasRowQty ? '1px solid #BFDBFE' : '1px solid #E2E8F0',
                                                    borderRadius: '4px',
                                                    color: hasRowQty ? '#1D4ED8' : '#64748B',
                                                    fontSize: '0.65rem',
                                                    fontWeight: 700,
                                                    cursor: 'pointer'
                                                  }}
                                                >
                                                  + Sumar
                                                </button>
                                              </td>
                                            )}
                                          </tr>
                                        );
                                      })}
                                    </tbody>
                                    <tfoot>
                                      <tr>
                                        <td colSpan={currentSheet.activeCols ? currentSheet.activeCols.length + 2 : 12} style={{ padding: '16px 20px 32px 20px', textAlign: 'center', backgroundColor: '#F1F5F9', color: '#64748B', fontSize: '0.75rem', fontWeight: 700, borderTop: '2px solid #CBD5E1' }}>
                                          Fin del documento · {currentSheet.countWithQty} ítems con cantidad de {filteredRows.length} filas totales
                                        </td>
                                      </tr>
                                    </tfoot>
                                  </table>
                                </div>
                              </div>
                            );
                          }
                          
                          if (attachmentHtml) {
                            return wrapContent(
                              <div className="premium-scrollbar" style={{ flex: 1, overflow: 'auto', backgroundColor: '#F8FAFC', padding: '10px' }}>
                                <div dangerouslySetInnerHTML={{ __html: attachmentHtml }} />
                              </div>
                            );
                          }
                        }

                        // Imagen con Sistema de Visualización Continua Apilada o Zoom Individual
                        if (['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(ext) || String(currentAtt?.content_type || '').toLowerCase().startsWith('image/')) {
                          const allImageAtts = (metadata.attachments || []).filter((a: any) => {
                            const u = a.url || '';
                            const n = (a.name || '').toLowerCase();
                            return u && (n.endsWith('.png') || n.endsWith('.jpg') || n.endsWith('.jpeg') || n.endsWith('.webp') || (a.content_type || '').startsWith('image/'));
                          });

                          if (allImageAtts.length > 1 && attachmentViewMode === 'stacked') {
                            return wrapContent(
                              <div className="premium-scrollbar" style={{ flex: 1, overflowY: 'auto', backgroundColor: '#F1F5F9', padding: '16px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '14px' }}>
                                <div style={{ width: '100%', maxWidth: '850px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '4px 8px', fontSize: '0.74rem', color: '#64748B' }}>
                                  <span style={{ fontWeight: 700, color: '#334155', display: 'flex', alignItems: 'center', gap: '6px' }}>
                                    Documento Continuo Apilado ({allImageAtts.length} capturas)
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => setAttachmentViewMode('zoom')}
                                    style={{
                                      padding: '4px 10px',
                                      backgroundColor: '#FFFFFF',
                                      border: '1px solid #CBD5E1',
                                      borderRadius: '6px',
                                      fontSize: '0.72rem',
                                      fontWeight: 700,
                                      color: '#2563EB',
                                      cursor: 'pointer',
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
                                    }}
                                  >
                                    <ZoomIn size={12} /> Cambiar a Visor con Zoom
                                  </button>
                                </div>

                                {allImageAtts.map((att: any, attIdx: number) => (
                                  <div
                                    key={attIdx}
                                    style={{
                                      width: '100%',
                                      maxWidth: '850px',
                                      backgroundColor: '#FFFFFF',
                                      borderRadius: '8px',
                                      boxShadow: '0 2px 8px rgba(0,0,0,0.06)',
                                      border: '1px solid #E2E8F0',
                                      overflow: 'hidden'
                                    }}
                                  >
                                    <div style={{ padding: '6px 12px', backgroundColor: '#F8FAFC', borderBottom: '1px solid #E2E8F0', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.7rem', color: '#64748B', fontWeight: 600 }}>
                                      <span>{att.name || `Captura ${attIdx + 1}`}</span>
                                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                        <span>Parte {attIdx + 1} de {allImageAtts.length}</span>
                                        <button
                                          type="button"
                                          onClick={() => {
                                            setSelectedAttachmentIndex(attIdx);
                                            setAttachmentViewMode('zoom');
                                          }}
                                          style={{
                                            padding: '2px 8px',
                                            backgroundColor: '#EFF6FF',
                                            border: '1px solid #BFDBFE',
                                            borderRadius: '4px',
                                            color: '#1D4ED8',
                                            fontSize: '0.65rem',
                                            fontWeight: 700,
                                            cursor: 'pointer'
                                          }}
                                        >
                                          Ampliar con Zoom
                                        </button>
                                      </div>
                                    </div>
                                    <img
                                      src={att.url}
                                      alt={att.name || `Parte ${attIdx + 1}`}
                                      style={{
                                        width: '100%',
                                        height: 'auto',
                                        display: 'block',
                                        objectFit: 'contain'
                                      }}
                                      loading="lazy"
                                    />
                                  </div>
                                ))}
                              </div>
                            );
                          }

                          return wrapContent(
                            <div style={{ flex: 1, backgroundColor: '#0F172A', display: 'flex', flexDirection: 'column', position: 'relative', overflow: 'hidden', minHeight: '380px' }}>
                              {allImageAtts.length > 1 && (
                                <div style={{ position: 'absolute', top: '10px', right: '12px', zIndex: 10 }}>
                                  <button
                                    type="button"
                                    onClick={() => setAttachmentViewMode('stacked')}
                                    style={{
                                      padding: '4px 10px',
                                      backgroundColor: 'rgba(255, 255, 255, 0.95)',
                                      border: '1px solid #CBD5E1',
                                      borderRadius: '6px',
                                      fontSize: '0.72rem',
                                      fontWeight: 700,
                                      color: '#1E293B',
                                      cursor: 'pointer',
                                      display: 'flex',
                                      alignItems: 'center',
                                      gap: '4px',
                                      boxShadow: '0 2px 6px rgba(0,0,0,0.2)'
                                    }}
                                  >
                                    Ver Documento Apilado ({allImageAtts.length})
                                  </button>
                                </div>
                              )}
                              <ImageZoomViewer src={currentUrl} alt={attachmentName} />
                            </div>
                          );
                        }

                        // Office u otros
                        return wrapContent(
                          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flex: 1, gap: '12px', padding: '24px', textAlign: 'center', backgroundColor: '#F8FAFC' }}>
                            <FileText size={40} color="#2563EB" />
                            <span style={{ fontSize: '0.8rem', fontWeight: 700, color: '#1E293B' }}>{attachmentName}</span>
                            <a href={currentUrl} target="_blank" rel="noopener noreferrer" style={{ backgroundColor: '#2563EB', color: 'white', padding: '6px 14px', borderRadius: '6px', fontSize: '0.75rem', fontWeight: 700, textDecoration: 'none' }}>
                              Descargar Documento
                            </a>
                          </div>
                        );
                      }

                      // PESTAÑA: Correo (Default - Réplica Fiel a Gmail)
                      return (
                        <GmailMessageViewer
                          draft={selectedDraft}
                          metadata={metadata}
                          auditItems={draftAuditItems}
                          activeItemKey={activeDraftAuditKey}
                          reviewedItemKeys={reviewedDraftAuditKeys}
                          onSelectItemKey={focusDraftRowByAuditKey}
                          onSwitchToAttachment={(idx) => {
                            if (typeof idx === 'number') {
                              setSelectedAttachmentIndex(idx);
                            }
                            setActiveTab('attachment');
                          }}
                        />
                      );
                    })()}
                  </div>

                  {/* Attachment footer label */}
                  {(() => {
                    const metadata = getDraftMetadata(selectedDraft);
                    let currentName = metadata.attachmentName;
                    if (metadata.attachments && metadata.attachments[selectedAttachmentIndex]) {
                      currentName = metadata.attachments[selectedAttachmentIndex].name;
                    }
                    if (!currentName) return null;
                    return (
                      <div style={{ marginTop: '8px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.72rem', color: '#64748B' }}>
                        <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: '280px' }} title={currentName}>
                          <Paperclip size={12} /> {currentName}
                        </span>
                        <span style={{ fontWeight: 600 }}>Adjunto {selectedAttachmentIndex + 1} de {metadata.attachments?.length || 1}</span>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Right Side: Products Table (Split-Screen Master Workspace) */}
              <div 
                style={{
                  flex: 1,
                  minWidth: '460px',
                  display: 'flex',
                  flexDirection: 'column',
                  height: 'calc(93vh - 150px)',
                  maxHeight: 'calc(93vh - 150px)',
                  backgroundColor: '#FFFFFF',
                  position: 'relative'
                }}
              >
                {/* Multi-Attachment Staging Segment Filter Bar (Si aplica) - Anclado en la cima del panel derecho */}
                {metadata.attachments && metadata.attachments.filter((a: any) => !a.name?.match(/\.(png|jpg|jpeg|gif|webp)$/i) || a.items?.length > 0).length > 1 && (
                  <div style={{
                    padding: '8px 12px',
                    backgroundColor: '#F8FAFC',
                    borderBottom: '1px solid #E2E8F0',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '6px',
                    flexWrap: 'wrap',
                    flexShrink: 0,
                    zIndex: 25
                  }}>
                    <span style={{ fontSize: '0.7rem', fontWeight: 800, color: '#64748B', display: 'flex', alignItems: 'center', gap: '4px' }}>
                      <Paperclip size={11} /> Filtrar por Anexo:
                    </span>
                    <button
                      type="button"
                      onClick={() => setAttachmentFilterIndex('all')}
                      style={{
                        padding: '3px 8px',
                        borderRadius: '6px',
                        border: attachmentFilterIndex === 'all' ? '1.5px solid #0D7A57' : '1px solid #CBD5E1',
                        backgroundColor: attachmentFilterIndex === 'all' ? '#ECFDF5' : '#FFFFFF',
                        color: attachmentFilterIndex === 'all' ? '#065F46' : '#475569',
                        fontSize: '0.7rem',
                        fontWeight: 800,
                        cursor: 'pointer'
                      }}
                    >
                      Todos ({editableItems.filter(i => !i.isDeleted && !i.isMetadata).length})
                    </button>
                    {metadata.attachments.map((att: any, attIdx: number) => {
                      const isImg = att.name?.match(/\.(png|jpg|jpeg|gif|webp)$/i);
                      const isSelected = attachmentFilterIndex === attIdx;
                      const attCount = editableItems.filter(i => !i.isDeleted && !i.isMetadata && (
                        i.attachment_index === attIdx || 
                        (i.source_attachment_name && i.source_attachment_name.toLowerCase().includes(att.name.toLowerCase()))
                      )).length;

                      if (isImg && attCount === 0) return null;

                      return (
                        <button
                          key={attIdx}
                          type="button"
                          onClick={() => {
                            setAttachmentFilterIndex(isSelected ? 'all' : attIdx);
                            setSelectedAttachmentIndex(attIdx);
                            setActiveTab('attachment');
                          }}
                          style={{
                            padding: '3px 8px',
                            borderRadius: '6px',
                            border: isSelected ? '1.5px solid #2563EB' : '1px solid #CBD5E1',
                            backgroundColor: isSelected ? '#EFF6FF' : '#FFFFFF',
                            color: isSelected ? '#1D4ED8' : '#475569',
                            fontSize: '0.7rem',
                            fontWeight: 800,
                            cursor: 'pointer',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px'
                          }}
                        >
                          <Paperclip size={10} />
                          {att.name.replace(/\.(xlsx|xls|ods|csv|xlsm|pdf)$/i, '')} {attCount > 0 ? `(${attCount})` : ''}
                        </button>
                      );
                    })}
                  </div>
                )}

                {/* Scroll Container de la Galería de Productos */}
                <div 
                  id="email-draft-scroll-container"
                  className="premium-scrollbar"
                  style={{ flex: 1, padding: '0', overflowY: 'auto', position: 'relative', scrollBehavior: 'smooth', backgroundColor: '#FFFFFF' }}
                >
                  <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, position: 'relative' }}>
                    <thead style={{ position: 'sticky', top: 0, backgroundColor: '#FFFFFF', zIndex: 20, boxShadow: '0 2px 4px rgba(0,0,0,0.05)' }}>
                      <tr style={{ textAlign: 'left', borderBottom: '2px solid #E2E8F0', backgroundColor: '#FFFFFF' }}>
                        <th style={{ ...THEME.typography?.tableHeader, position: 'sticky', top: 0, zIndex: 20, backgroundColor: '#FFFFFF', padding: '0.75rem 1rem', textAlign: 'left', width: '33%', fontSize: '0.74rem', borderBottom: '2px solid #E2E8F0' }}>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <span>NOMBRE EN DOCUMENTO</span>
                            <button
                              type="button"
                              onClick={() => setSortDraftAlpha(prev => !prev)}
                              title={sortDraftAlpha ? 'Restaurar orden del documento original' : 'Ordenar alfabéticamente A→Z'}
                              style={{
                                display: 'inline-flex', alignItems: 'center', gap: '2px',
                                fontSize: '0.62rem', fontWeight: '800', letterSpacing: '0.03em',
                                padding: '2px 6px', borderRadius: '4px', cursor: 'pointer',
                                border: sortDraftAlpha ? '1px solid #0D7A57' : '1px solid #CBD5E1',
                                backgroundColor: sortDraftAlpha ? '#ECFDF5' : '#F8FAFC',
                                color: sortDraftAlpha ? '#065F46' : '#64748B',
                                transition: 'all 0.15s'
                              }}
                            >
                              A→Z
                            </button>
                          </div>
                        </th>
                        <th style={{ ...THEME.typography?.tableHeader, position: 'sticky', top: 0, zIndex: 20, backgroundColor: '#FFFFFF', padding: '0.75rem 0.85rem', textAlign: 'left', width: '39%', fontSize: '0.74rem', borderBottom: '2px solid #E2E8F0' }}>TU PRODUCTO (ID)</th>
                        <th style={{ ...THEME.typography?.tableHeader, position: 'sticky', top: 0, zIndex: 20, backgroundColor: '#FFFFFF', padding: '0.75rem 0.85rem', textAlign: 'center', width: '28%', fontSize: '0.74rem', borderBottom: '2px solid #E2E8F0' }}>
                          <div style={{ display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: '5px', position: 'relative' }}>
                            <span>CANT. / PRECIO</span>
                            <div 
                              style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}
                              onMouseEnter={() => setShowFormulaTooltip(true)}
                              onMouseLeave={() => setShowFormulaTooltip(false)}
                            onClick={(e) => { e.stopPropagation(); setShowFormulaTooltip(prev => !prev); }}
                            title="Haz clic para ver cómo usar fórmulas matemáticas"
                          >
                            <div style={{
                              width: '16px',
                              height: '16px',
                              borderRadius: '50%',
                              backgroundColor: '#EFF6FF',
                              border: '1px solid #93C5FD',
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              boxShadow: '0 1px 2px rgba(37, 99, 235, 0.1)'
                            }}>
                              <Info size={11} color="#2563EB" />
                            </div>
                            
                            {showFormulaTooltip && (
                              <div style={{
                                position: 'absolute',
                                top: '100%',
                                right: '-12px',
                                marginTop: '8px',
                                width: '260px',
                                backgroundColor: '#1E293B',
                                color: '#FFFFFF',
                                padding: '12px 14px',
                                borderRadius: '10px',
                                fontSize: '0.73rem',
                                lineHeight: '1.45',
                                textAlign: 'left',
                                zIndex: 9999,
                                boxShadow: '0 12px 28px -4px rgba(0, 0, 0, 0.4), 0 8px 10px -6px rgba(0, 0, 0, 0.2)',
                                border: '1px solid #334155',
                                fontWeight: 'normal',
                                textTransform: 'none'
                              }}>
                                <div style={{ fontWeight: '800', color: '#60A5FA', marginBottom: '5px', display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.78rem' }}>
                                  <Calculator size={13} color="#60A5FA" />
                                  <span>Fórmulas rápidas tipo Excel</span>
                                </div>
                                <p style={{ margin: '0 0 6px 0', color: '#E2E8F0' }}>
                                  Puedes escribir operaciones matemáticas directas en cualquier celda de cantidad:
                                </p>
                                <div style={{ backgroundColor: '#0F172A', padding: '6px 8px', borderRadius: '6px', fontFamily: 'monospace', color: '#38BDF8', fontSize: '0.72rem', lineHeight: '1.5' }}>
                                  <div><strong style={{ color: '#FCD34D' }}>+900/24</strong> &nbsp;→ <strong>37,5</strong> <span style={{ color: '#64748B' }}>(cubetas)</span></div>
                                  <div><strong style={{ color: '#FCD34D' }}>15*12</strong> &nbsp;&nbsp;&nbsp;→ <strong>180</strong> <span style={{ color: '#64748B' }}>(cajas)</span></div>
                                  <div><strong style={{ color: '#FCD34D' }}>10+5+2,5</strong> → <strong>17,5</strong></div>
                                  <div><strong style={{ color: '#FCD34D' }}>500/1000</strong> → <strong>0,5</strong> <span style={{ color: '#64748B' }}>(kg)</span></div>
                                </div>
                                <div style={{ fontSize: '0.68rem', color: '#94A3B8', marginTop: '6px' }}>
                                  Presiona <strong style={{ color: '#FFFFFF' }}>Enter</strong> o <strong style={{ color: '#FFFFFF' }}>Tab</strong> para calcular y formatear automáticamente.
                                </div>
                              </div>
                            )}
                          </div>
                        </div>
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(() => {
                      const indexedRows = editableItems
                        .map((item: any, origIdx: number) => ({ item, origIdx }))
                        .filter(({ item }) => {
                          if (!item || item.isDeleted || item.isMetadata) return false;
                          if (attachmentFilterIndex !== 'all') {
                            const filterAtt = metadata.attachments?.[attachmentFilterIndex];
                            const anyItemHasAttachmentTag = editableItems.some(it => it.attachment_index !== undefined || Boolean(it.source_attachment_name));
                            if (anyItemHasAttachmentTag) {
                              const belongs = item.attachment_index === attachmentFilterIndex ||
                                (item.source_attachment_name && filterAtt && item.source_attachment_name.toLowerCase().includes(filterAtt.name.toLowerCase()));
                              if (!belongs) return false;
                            }
                          }
                          return true;
                        });
                      const visibleRows = sortDraftAlpha
                        ? [...indexedRows].sort((a, b) =>
                            (a.item.originalName || a.item.name || '').localeCompare(
                              b.item.originalName || b.item.name || '', 'es', { sensitivity: 'base' }
                            )
                          )
                        : indexedRows;

                      return visibleRows.map(({ item, origIdx }, visIdx: number) => {
                      const matchedProd = item.matched_product_id ? productByIdMap.get(item.matched_product_id) : undefined;
                      const isConfidenceHigh = !!matchedProd && !item.isDeleted;
                      const auditKey = item.id || String(origIdx);
                      const isActiveRow = activeDropdownRowIndex === origIdx || focusedRowIndex === origIdx || activeDraftAuditKey === auditKey;
                      const isReviewedRow = !isActiveRow && reviewedDraftAuditKeys.has(auditKey);
                      const isApprovedDraft = selectedDraft ? (selectedDraft.status === 'approved' || Boolean(getDraftMetadata(selectedDraft).orderId)) : false;

                      return (
                        <tr 
                          key={item.id || origIdx} 
                          id={`draft-row-${origIdx}`}
                          data-draft-audit-key={auditKey}
                          onClick={() => setActiveDraftAuditKey(auditKey)}
                          onFocusCapture={() => setActiveDraftAuditKey(auditKey)}
                          onBlurCapture={() => markDraftAuditReviewed(auditKey)}
                          style={{ 
                            borderBottom: '1px solid #F1F5F9',
                            backgroundColor: isActiveRow 
                              ? '#FFFBEB' 
                              : (item.isConfirmed || isReviewedRow ? '#ECFDF5' : (matchedProd ? (isConfidenceHigh ? 'white' : '#FEFCE8') : '#FFF7ED')),
                            transform: isActiveRow ? 'scale(1.02)' : 'scale(1)',
                            transformOrigin: 'left center',
                            boxShadow: isActiveRow ? '0 10px 25px -4px rgba(217, 119, 6, 0.16), 0 2px 6px rgba(0, 0, 0, 0.04)' : 'none',
                            borderLeft: isActiveRow ? '4px solid #D97706' : (isReviewedRow ? '4px solid #10B981' : '4px solid transparent'),
                            zIndex: isActiveRow ? 20 : 1,
                            position: 'relative',
                            transition: 'all 0.16s cubic-bezier(0.16, 1, 0.3, 1)'
                          }}
                        >
                          <td style={{ padding: '0.45rem 0.85rem', width: '33%' }}>
                            <div 
                              onClick={() => matchedProd && openCustomizingModal(matchedProd, origIdx)}
                              style={{ 
                                fontSize: isActiveRow ? '0.90rem' : '0.82rem', 
                                fontWeight: isActiveRow ? '800' : '700', 
                                color: isActiveRow ? '#0F172A' : '#1E293B',
                                cursor: matchedProd ? 'pointer' : 'default',
                                transition: 'font-size 0.15s ease'
                              }}
                              title={matchedProd ? 'Clic para personalizar producto' : undefined}
                            >
                              {item.originalName || item.name || item.producto || item.item || ''}
                            </div>
                            <div style={{ fontSize: '0.68rem', fontWeight: '600', color: '#64748B', marginTop: '2px', display: 'flex', alignItems: 'center', gap: '4px', flexWrap: 'wrap' }}>
                              <span style={{ backgroundColor: '#FFFBEB', color: '#B45309', border: '1px solid #FBBF24', padding: '1px 5px', borderRadius: '5px', fontWeight: '900', fontSize: '0.65rem' }}>
                                {formatDetectedUnit(item.originalQuantity !== undefined && item.originalQuantity !== null ? item.originalQuantity : (item.quantity || 0), item.originalUnit || item.unit)}
                              </span>
                              {item.source_attachment_name && (
                                <span style={{ backgroundColor: '#F1F5F9', color: '#475569', border: '1px solid #CBD5E1', padding: '1px 5px', borderRadius: '4px', fontSize: '0.62rem', fontWeight: 700, display: 'inline-flex', alignItems: 'center', gap: '3px' }} title={`Anexo: ${item.source_attachment_name}`}>
                                  <Paperclip size={10} strokeWidth={2} />
                                  <span>{item.purchase_order ? `OC: ${item.purchase_order}` : item.source_attachment_name.replace(/\.(xlsx|xls|ods|csv|xlsm|pdf)$/i, '')}</span>
                                </span>
                              )}
                              {matchedProd ? (
                                <span 
                                  onClick={() => openCustomizingModal(matchedProd, origIdx)}
                                  style={{ 
                                    backgroundColor: item.isConfirmed ? '#DCFCE7' : '#F0FDF4', 
                                    color: '#15803D', 
                                    border: '1px solid #86EFAC', 
                                    padding: '1px 5px', 
                                    borderRadius: '5px', 
                                    fontSize: '0.65rem', 
                                    fontWeight: '800', 
                                    display: 'inline-flex', 
                                    alignItems: 'center', 
                                    gap: '2px', 
                                    cursor: 'pointer' 
                                  }}
                                  title="Personalizar variantes / equivalencias"
                                >
                                  <CheckCircle2 size={10} color="#15803D" /> {item.isConfirmed ? 'Confirmado' : 'Match'}
                                  {clientFrequentProductIds.includes(matchedProd.id) && <span style={{ marginLeft: '2px', color: '#D97706', display: 'inline-flex', alignItems: 'center', gap: '2px' }}><Star size={11} className="fill-amber-500 text-amber-500" /> Habitual</span>}
                                </span>
                              ) : (
                                <span style={{ backgroundColor: '#FEE2E2', color: '#B91C1C', border: '1px solid #FCA5A5', padding: '1px 5px', borderRadius: '5px', fontSize: '0.65rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '2px' }}>
                                  <AlertCircle size={10} color="#B91C1C" /> Sin Match
                                </span>
                              )}
                              {item.variant_label && (
                                <span style={{ backgroundColor: '#EFF6FF', color: '#1D4ED8', border: '1px solid #BFDBFE', padding: '1px 5px', borderRadius: '5px', fontSize: '0.65rem', fontWeight: '800' }}>
                                  {item.variant_label}
                                </span>
                              )}
                            </div>
                          </td>
                          <td style={{ padding: '0.35rem 0.65rem', position: 'relative', width: '39%' }}>
                            <input 
                              ref={el => { productInputRefs.current[origIdx] = el; }}
                              type="text"
                              placeholder="Buscar ID..."
                              autoComplete="off"
                              autoCorrect="off"
                              spellCheck={false}
                              data-lpignore="true"
                              data-orig-idx={origIdx}
                              disabled={isApprovedDraft || item.isDeleted}
                              readOnly={isApprovedDraft}
                              value={activeDropdownRowIndex === origIdx && activeRowSearchQuery !== null ? activeRowSearchQuery : (item.searchQuery !== undefined ? item.searchQuery : (matchedProd ? `${matchedProd.name} (${getAccountingIdDisplay(matchedProd)})` : ''))}
                              onFocus={(e) => {
                                if (isApprovedDraft) return;
                                e.target.select();
                                setActiveDropdownRowIndex(origIdx);
                                setFocusedDropdownItemIndex(0);
                                setActiveRowSearchQuery(null);
                                scrollToDraftRow(origIdx);
                              }}
                              onBlur={(e) => {
                                if (skipNextSkuBlurRef.current === origIdx) {
                                  skipNextSkuBlurRef.current = null;
                                  setActiveRowSearchQuery(prev => activeDropdownRowIndex === origIdx ? null : prev);
                                  setTimeout(() => {
                                    setActiveDropdownRowIndex(prev => prev === origIdx ? null : prev);
                                  }, 250);
                                  return;
                                }
                                const val = e.target.value;
                                const eligiblePool = (!allowOffAgreementPurchases && agreementProductIds.size > 0)
                                  ? products.filter(p => agreementProductIds.has(p.id))
                                  : products;
                                const exactProduct = eligiblePool.find(prod => `${prod.name} (${getAccountingIdDisplay(prod)})` === val || prod.name.toLowerCase() === val.toLowerCase());
                                if (exactProduct && exactProduct.id !== item.matched_product_id) {
                                  selectProduct(exactProduct, origIdx, item.id);
                                }
                                setActiveRowSearchQuery(prev => activeDropdownRowIndex === origIdx ? null : prev);
                                setTimeout(() => {
                                  setActiveDropdownRowIndex(prev => prev === origIdx ? null : prev);
                                }, 250);
                              }}
                              className="sku-search-input"
                              id={`sku-input-${visIdx}`}
                              onKeyDown={(e) => {
                                const currentQuery = activeDropdownRowIndex === origIdx && activeRowSearchQuery !== null 
                                  ? activeRowSearchQuery 
                                  : (item.searchQuery !== undefined ? item.searchQuery : (matchedProd ? matchedProd.name : ''));
                                const scoredList = getScoredProductsForQuery(currentQuery);
                                const eligiblePool = (!allowOffAgreementPurchases && agreementProductIds.size > 0)
                                  ? products.filter(p => agreementProductIds.has(p.id))
                                  : products;

                                if (e.key === 'Tab') {
                                  const val = e.currentTarget.value;
                                  const isUntouchedExisting = activeRowSearchQuery === null && (activeDropdownRowIndex !== origIdx || focusedDropdownItemIndex === 0) && !!matchedProd;
                                  const p = isUntouchedExisting
                                    ? matchedProd
                                    : ((scoredList && scoredList[focusedDropdownItemIndex]) || eligiblePool.find(prod => `${prod.name} (${getAccountingIdDisplay(prod)})` === val) || matchedProd);
                                  if (p) {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    skipNextSkuBlurRef.current = origIdx;
                                    const updatedRow = (p.id === item.matched_product_id && item._conversionApplied)
                                      ? item
                                      : selectProduct(p, origIdx, item.id);
                                    if (updatedRow === null) {
                                      setActiveRowSearchQuery(null);
                                      setActiveDropdownRowIndex(null);
                                      return;
                                    }
                                    if (p.id === item.matched_product_id && !item.isConfirmed) {
                                      setEditableItems(prev => prev.map((it, k) => (item.id ? it.id === item.id : k === origIdx) ? { ...it, isConfirmed: true } : it));
                                    }
                                    setActiveRowSearchQuery(null);
                                    setActiveDropdownRowIndex(null);
                                    if (p.options_config && p.options_config.length > 0) {
                                      openCustomizingModal(p, origIdx, updatedRow || item);
                                    } else {
                                      const nextVisIdx = visIdx + 1;
                                      const nextInput = document.getElementById(`sku-input-${nextVisIdx}`) as HTMLInputElement | null;
                                      if (nextInput) {
                                        nextInput.focus({ preventScroll: true });
                                        nextInput.select();
                                        const nextOrig = Number(nextInput.dataset.origIdx);
                                        if (!isNaN(nextOrig)) scrollToDraftRow(nextOrig);
                                      } else {
                                        document.getElementById('btn-approve-draft')?.focus();
                                      }
                                    }
                                  }
                                } else if (e.key === 'Enter') {
                                  e.preventDefault();
                                  e.stopPropagation();
                                  skipNextSkuBlurRef.current = origIdx;
                                  const isUntouchedExisting = activeRowSearchQuery === null && (activeDropdownRowIndex !== origIdx || focusedDropdownItemIndex === 0) && !!matchedProd;
                                  const selectedProd = isUntouchedExisting
                                    ? matchedProd
                                    : ((scoredList && scoredList[focusedDropdownItemIndex]) || eligiblePool.find(prod => `${prod.name} (${getAccountingIdDisplay(prod)})` === e.currentTarget.value) || matchedProd);
                                  let openedDuplicateModal = false;
                                  if (selectedProd) {
                                    if (selectedProd.id !== item.matched_product_id || !item._conversionApplied) {
                                      const updatedRow = selectProduct(selectedProd, origIdx, item.id);
                                      if (updatedRow === null) {
                                        openedDuplicateModal = true;
                                      }
                                    } else if (!item.isConfirmed) {
                                      setEditableItems(prev => prev.map((it, k) => (item.id ? it.id === item.id : k === origIdx) ? { ...it, isConfirmed: true } : it));
                                    }
                                  }
                                  setActiveRowSearchQuery(null);
                                  setActiveDropdownRowIndex(null);
                                  if (openedDuplicateModal) return;
                                  const nextVisIdx = visIdx + 1;
                                  const nextInput = document.getElementById(`sku-input-${nextVisIdx}`) as HTMLInputElement | null;
                                  if (nextInput) {
                                    nextInput.focus({ preventScroll: true });
                                    nextInput.select();
                                    const nextOrig = Number(nextInput.dataset.origIdx);
                                    if (!isNaN(nextOrig)) scrollToDraftRow(nextOrig);
                                  } else {
                                    document.getElementById('btn-approve-draft')?.focus();
                                  }
                                } else if (e.key === 'ArrowDown') {
                                  e.preventDefault();
                                  if (activeDropdownRowIndex !== origIdx) {
                                    setActiveDropdownRowIndex(origIdx);
                                    setFocusedDropdownItemIndex(0);
                                  } else if (scoredList.length > 0) {
                                    setFocusedDropdownItemIndex(prev => Math.min(prev + 1, scoredList.length - 1));
                                  } else {
                                    const nextVisIdx = visIdx + 1;
                                    const nextInput = document.getElementById(`sku-input-${nextVisIdx}`) as HTMLInputElement | null;
                                    if (nextInput) {
                                      nextInput.focus({ preventScroll: true });
                                      nextInput.select();
                                      const nextOrig = Number(nextInput.dataset.origIdx);
                                      if (!isNaN(nextOrig)) scrollToDraftRow(nextOrig);
                                    }
                                  }
                                } else if (e.key === 'ArrowUp') {
                                  e.preventDefault();
                                  if (activeDropdownRowIndex === origIdx && focusedDropdownItemIndex > 0) {
                                    setFocusedDropdownItemIndex(prev => Math.max(prev - 1, 0));
                                  } else {
                                    const prevVisIdx = visIdx - 1;
                                    if (prevVisIdx >= 0) {
                                      const prevInput = document.getElementById(`sku-input-${prevVisIdx}`) as HTMLInputElement | null;
                                      if (prevInput) {
                                        prevInput.focus({ preventScroll: true });
                                        prevInput.select();
                                        const prevOrig = Number(prevInput.dataset.origIdx);
                                        if (!isNaN(prevOrig)) scrollToDraftRow(prevOrig);
                                      }
                                    }
                                  }
                                } else if (e.key === 'Escape') {
                                  setActiveRowSearchQuery(null);
                                  setActiveDropdownRowIndex(null);
                                }
                              }}
                              onChange={(e) => {
                                const val = e.target.value;
                                setActiveDropdownRowIndex(origIdx);
                                setFocusedDropdownItemIndex(0);
                                setActiveRowSearchQuery(val);
                              }}
                              style={{ 
                                width: '100%', 
                                padding: isActiveRow ? '7px 12px' : '5px 8px', 
                                borderRadius: '8px', 
                                border: isActiveRow 
                                  ? '2px solid #2563EB' 
                                  : (matchedProd ? (isConfidenceHigh ? '1.5px solid #E2E8F0' : '1.5px solid #FCD34D') : '1.5px solid #F97316'),
                                fontSize: isActiveRow ? '0.90rem' : '0.82rem',
                                fontWeight: '800',
                                backgroundColor: matchedProd ? '#FFFFFF' : '#FFFBEB',
                                outline: 'none',
                                boxShadow: isActiveRow ? '0 0 0 3px rgba(37, 99, 235, 0.15)' : '0 1px 2px rgba(0,0,0,0.04)',
                                transition: 'all 0.15s ease'
                              }}
                            />

                            {/* Custom Pareto Floating Dropdown (Exact Replica of Ingesta PDF - Imagen 2) */}
                            {activeDropdownRowIndex === origIdx && (() => {
                              const currentQuery = (activeDropdownRowIndex === origIdx && activeRowSearchQuery !== null)
                                ? activeRowSearchQuery 
                                : (item.searchQuery !== undefined ? item.searchQuery : (matchedProd ? matchedProd.name : ''));
                              const scoredList = getScoredProductsForQuery(currentQuery);

                              if (scoredList.length === 0) return null;

                              const openUpward = false;

                              return (
                                <div 
                                  id={`dropdown-container-${origIdx}`}
                                  style={{
                                    position: 'absolute',
                                    top: '100%',
                                    marginTop: '4px',
                                    right: 0,
                                    minWidth: '490px',
                                    maxWidth: '560px',
                                    zIndex: 9999,
                                    backgroundColor: 'white',
                                    borderRadius: '12px',
                                    boxShadow: '0 20px 40px -5px rgba(0, 0, 0, 0.28), 0 0 0 1px rgba(0,0,0,0.08)',
                                    border: '1px solid #CBD5E1',
                                    maxHeight: '290px',
                                    overflowY: 'auto'
                                  }}
                                >
                                  {scoredList.map((p, idx) => {
                                    const exc = clientExceptions.find(e => e.product_id === p.id);
                                    const freq = clientFrequentProductMap[p.id];
                                    const isClientHabitual = Boolean(exc || freq);
                                    const isFocused = idx === focusedDropdownItemIndex;
                                    const isScarcityLocked = Boolean(scarcityLockedMap[p.id]);
                                    const itemPrice = contractPrices[p.id] !== undefined && contractPrices[p.id] !== null ? contractPrices[p.id] : 0;

                                    return (
                                      <div
                                        key={p.id}
                                        id={`dropdown-item-${origIdx}-${idx}`}
                                        onMouseDown={(e) => {
                                          e.preventDefault();
                                          if (isScarcityLocked) {
                                            showToast(`"${p.name}" no se puede agregar: Insumo bloqueado por escasez en el mercado.`, 'error');
                                            return;
                                          }
                                          skipNextSkuBlurRef.current = origIdx;
                                          const updatedRow = (p.id === item.matched_product_id && item._conversionApplied)
                                            ? item
                                            : selectProduct(p, origIdx, item.id);
                                          if (updatedRow === null) {
                                            setActiveRowSearchQuery(null);
                                            setActiveDropdownRowIndex(null);
                                            return;
                                          }
                                          if (p.id === item.matched_product_id && !item.isConfirmed) {
                                            setEditableItems(prev => prev.map((it, k) => (item.id ? it.id === item.id : k === origIdx) ? { ...it, isConfirmed: true } : it));
                                          }
                                          setActiveDropdownRowIndex(null);
                                          if (p.options_config && p.options_config.length > 0) {
                                            openCustomizingModal(p, origIdx, updatedRow || item);
                                          }
                                        }}
                                        onMouseEnter={() => {
                                          if (focusedDropdownItemIndex !== idx) {
                                            setFocusedDropdownItemIndex(idx);
                                          }
                                        }}
                                        style={{
                                          padding: '0.65rem 0.95rem',
                                          cursor: isScarcityLocked ? 'not-allowed' : 'pointer',
                                          borderBottom: '1px solid #F1F5F9',
                                          borderLeft: isFocused ? '5px solid #2563EB' : '5px solid transparent',
                                          display: 'flex',
                                          justifyContent: 'space-between',
                                          alignItems: 'center',
                                          backgroundColor: isScarcityLocked
                                            ? (isFocused ? '#FEE2E2' : '#FEF2F2')
                                            : (isFocused ? '#DBEAFE' : (isClientHabitual ? '#F0FDF4' : 'white')),
                                          boxShadow: isFocused ? 'inset 0 0 0 1px #93C5FD' : 'none',
                                          transition: 'all 0.1s ease-in-out'
                                        }}
                                      >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                                          <span style={{ 
                                            fontWeight: isFocused ? '900' : '700', 
                                            color: isScarcityLocked ? '#991B1B' : (isFocused ? '#1E3A8A' : '#111827'),
                                            fontSize: '0.86rem'
                                          }}>
                                            {p.name} <span style={{ fontSize: '0.78em', color: isFocused ? '#2563EB' : '#64748B', fontWeight: '600' }}>(ID: {getAccountingIdDisplay(p)})</span>
                                          </span>
                                          {agreementProductIds.size > 0 && (
                                            agreementProductIds.has(p.id) ? (
                                              <span style={{ 
                                                fontSize: '0.66rem', 
                                                backgroundColor: isFocused ? '#E0E7FF' : '#EEF2FF', 
                                                color: '#3730A3', 
                                                padding: '2px 7px', 
                                                borderRadius: '4px', 
                                                fontWeight: '800', 
                                                display: 'inline-flex', 
                                                alignItems: 'center', 
                                                gap: '3px',
                                                border: isFocused ? '1px solid #6366F1' : '1px solid #C7D2FE'
                                              }}>
                                                Convenio
                                              </span>
                                            ) : (
                                              <span style={{ 
                                                fontSize: '0.66rem', 
                                                backgroundColor: '#F3F4F6', 
                                                color: '#4B5563', 
                                                padding: '2px 6px', 
                                                borderRadius: '4px', 
                                                fontWeight: '700', 
                                                display: 'inline-flex', 
                                                alignItems: 'center', 
                                                gap: '3px',
                                                border: '1px solid #E5E7EB'
                                              }}>
                                                Catálogo Libre
                                              </span>
                                            )
                                          )}
                                          {isClientHabitual && (
                                            <span style={{ 
                                              fontSize: '0.66rem', 
                                              backgroundColor: isFocused ? '#BBF7D0' : '#DCFCE7', 
                                              color: '#15803D', 
                                              padding: '1px 6px', 
                                              borderRadius: '999px', 
                                              fontWeight: '800', 
                                              display: 'inline-flex', 
                                              alignItems: 'center', 
                                              gap: '3px',
                                              border: isFocused ? '1px solid #22C55E' : '1px solid #86EFAC'
                                            }}>
                                              Habitual {exc?.nickname && exc.nickname.trim().toLowerCase() !== p.name.trim().toLowerCase() ? `(Alias: ${exc.nickname})` : ''}
                                            </span>
                                          )}
                                          {exc?.preferred_options && typeof exc.preferred_options === 'object' && Object.keys(exc.preferred_options).length > 0 && (
                                            <span style={{ 
                                              fontSize: '0.65rem', 
                                              backgroundColor: isFocused ? '#BBF7D0' : '#DCFCE7', 
                                              color: '#15803D', 
                                              padding: '2px 6px', 
                                              borderRadius: '6px', 
                                              fontWeight: '800', 
                                              display: 'inline-flex', 
                                              alignItems: 'center', 
                                              gap: '3px',
                                              border: isFocused ? '1.5px solid #22C55E' : '1px solid #86EFAC'
                                            }}>
                                              <span style={{ width: '5px', height: '5px', borderRadius: '50%', backgroundColor: '#10B981', display: 'inline-block' }} /> {Object.values(exc.preferred_options).join(' • ')}
                                            </span>
                                          )}
                                          {isScarcityLocked && (
                                            <span style={{ fontSize: '0.65rem', backgroundColor: '#FEE2E2', color: '#DC2626', padding: '2px 7px', borderRadius: '4px', border: '1px solid #FCA5A5', fontWeight: '900', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                                              <Package size={11} /> AGOTADO POR ESCASEZ
                                            </span>
                                          )}
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginLeft: '10px', flexShrink: 0 }}>
                                          {itemPrice > 0 ? (
                                            <span style={{ fontSize: '0.82rem', fontWeight: isFocused ? '800' : '700', color: isFocused ? '#1E40AF' : '#4B5563' }}>
                                              {formatMoney(itemPrice)}/{p.unit_of_measure}
                                            </span>
                                          ) : (
                                            <span style={{ fontSize: '0.72rem', fontWeight: '800', color: '#DC2626', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', padding: '1px 5px', borderRadius: '4px' }}>
                                              SIN PRECIO
                                            </span>
                                          )}
                                          {p.options_config?.length > 0 && (
                                            <span style={{ 
                                              marginLeft: '4px', 
                                              fontSize: '0.70em', 
                                              backgroundColor: isFocused ? '#FEF08A' : '#FEF3C7', 
                                              color: '#92400E', 
                                              padding: '2px 6px', 
                                              borderRadius: '6px', 
                                              border: isFocused ? '1px solid #EAB308' : '1px solid #FDE68A', 
                                              fontWeight: '800',
                                              display: 'inline-flex',
                                              alignItems: 'center',
                                              gap: '3px'
                                            }}>
                                              <Settings size={10} /> Opciones
                                            </span>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              );
                            })()}
                          </td>
                          <td style={{ padding: '0.45rem 0.65rem', textAlign: 'center', width: '28%' }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px' }}>
                              <input 
                                ref={el => { quantityInputRefs.current[origIdx] = el; }}
                                type="text"
                                id={`draft-qty-input-${visIdx}`}
                                disabled={isApprovedDraft || item.isDeleted}
                                readOnly={isApprovedDraft}
                                value={focusedRowIndex === origIdx ? (item.quantity_text !== undefined ? item.quantity_text : (item.quantity !== undefined && item.quantity !== null ? Number(Number(item.quantity).toFixed(3)).toString().replace('.', ',') : '')) : (item.quantity !== undefined && item.quantity !== null ? formatQuantity(item.quantity) : '')}
                                onFocus={(e) => {
                                  if (isApprovedDraft) return;
                                  setFocusedRowIndex(origIdx);
                                  e.target.select();
                                  scrollToDraftRow(origIdx);
                                }}
                                onBlur={() => {
                                  const rowKey = item.id || origIdx;
                                  setFocusedRowIndex(null);
                                  if (skipNextQtyBlurRef.current === rowKey) {
                                    skipNextQtyBlurRef.current = null;
                                    return;
                                  }
                                  setEditableItems(prev => prev.map((it, k) =>
                                    (item.id ? it.id === item.id : k === origIdx)
                                      ? { ...it, quantity_text: undefined }
                                      : it
                                  ));
                                }}
                                onChange={(e) => {
                                  if (isApprovedDraft) return;
                                  const rawVal = e.target.value;
                                  const parsed = parseQuantity(rawVal);
                                  const syncUnit = matchedProd?.unit_of_measure || item.unit || 'Kg';
                                  setEditableItems(prev => prev.map((it, k) =>
                                    (item.id ? it.id === item.id : k === origIdx)
                                      ? {
                                          ...it,
                                          quantity_text: rawVal,
                                          quantity: parsed,
                                          originalQuantity: parsed,
                                          originalUnit: syncUnit,
                                          unit: syncUnit,
                                          conversion_factor: 1,
                                          _conversionApplied: true,
                                          isManuallyEditedQty: true,
                                          unitReviewConfirmed: true,
                                          needsUnitReview: false
                                        }
                                      : it
                                  ));
                                }}
                                onKeyDown={(e) => {
                                  if (isApprovedDraft) return;
                                  if (e.key === '.' || e.key === ',') {
                                    e.preventDefault();
                                    const input = e.currentTarget;
                                    const start = input.selectionStart ?? 0;
                                    const end = input.selectionEnd ?? 0;
                                    const val = input.value;
                                    const newVal = val.substring(0, start) + ',' + val.substring(end);
                                    
                                    const parsed = parseQuantity(newVal);
                                    const syncUnit = matchedProd?.unit_of_measure || item.unit || 'Kg';
                                    setEditableItems(prev => prev.map((it, k) =>
                                      (item.id ? it.id === item.id : k === origIdx)
                                        ? {
                                            ...it,
                                            quantity_text: newVal,
                                            quantity: parsed,
                                            originalQuantity: parsed,
                                            originalUnit: syncUnit,
                                            unit: syncUnit,
                                            conversion_factor: 1,
                                            _conversionApplied: true,
                                            isManuallyEditedQty: true,
                                            unitReviewConfirmed: true,
                                            needsUnitReview: false
                                          }
                                        : it
                                    ));
                                    
                                    setTimeout(() => {
                                      input.setSelectionRange(start + 1, start + 1);
                                    }, 10);
                                  } else if (e.key === 'Tab') {
                                    e.stopPropagation();
                                  } else if (e.key === 'Enter') {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    skipNextQtyBlurRef.current = item.id || origIdx;
                                    const rawVal = e.currentTarget.value;
                                    const parsed = parseQuantity(rawVal);
                                    const syncUnit = matchedProd?.unit_of_measure || item.unit || 'Kg';
                                    setEditableItems(prev => prev.map((it, k) =>
                                      (item.id ? it.id === item.id : k === origIdx)
                                        ? {
                                            ...it,
                                            quantity_text: undefined,
                                            quantity: parsed,
                                            originalQuantity: parsed,
                                            originalUnit: syncUnit,
                                            unit: syncUnit,
                                            conversion_factor: 1,
                                            _conversionApplied: true,
                                            isManuallyEditedQty: true,
                                            unitReviewConfirmed: true,
                                            needsUnitReview: false
                                          }
                                        : it
                                    ));

                                    const nextVisIdx = visIdx + 1;
                                    const nextInput = document.getElementById(`sku-input-${nextVisIdx}`) as HTMLInputElement | null;
                                    if (nextInput) {
                                      nextInput.focus();
                                      nextInput.select();
                                      const nextOrig = Number(nextInput.dataset.origIdx);
                                      if (!isNaN(nextOrig)) scrollToDraftRow(nextOrig);
                                    } else {
                                      document.getElementById('btn-approve-draft')?.focus();
                                    }
                                  }
                                }}
                                style={{ 
                                  width: isActiveRow ? '62px' : '56px', 
                                  padding: isActiveRow ? '6px 4px' : '5px 4px', 
                                  borderRadius: '8px', 
                                  border: isActiveRow ? '2px solid #2563EB' : '1.5px solid #CBD5E1', 
                                  textAlign: 'center',
                                  fontWeight: '900',
                                  fontSize: isActiveRow ? '0.92rem' : '0.88rem',
                                  backgroundColor: isApprovedDraft ? '#F8FAFC' : 'white',
                                  boxShadow: isActiveRow ? '0 0 0 3px rgba(37, 99, 235, 0.15)' : 'none',
                                  cursor: isApprovedDraft ? 'not-allowed' : 'text',
                                  transition: 'all 0.15s ease'
                                }}
                              />
                              {item.needsUnitReview && !item.unitReviewConfirmed && !isApprovedDraft && (() => {
                                const docQtyNum = parseFloat(String(item.originalQuantity ?? item.quantity ?? 0).replace(',', '.')) || 0;
                                const optFullKg = parseFloat(docQtyNum.toFixed(3));
                                const optPackKg = item.reviewPackWeightKg ? parseFloat((docQtyNum * Number(item.reviewPackWeightKg)).toFixed(3)) : null;
                                const optGramsKg = parseFloat((docQtyNum * 0.001).toFixed(3));
                                const applyUnitDecision = (chosenQty: number) => {
                                  const syncUnit = matchedProd?.unit_of_measure || item.unit || 'Kg';
                                  setEditableItems(prev => prev.map((it, k) =>
                                    (item.id ? it.id === item.id : k === origIdx)
                                      ? {
                                          ...it,
                                          quantity_text: undefined,
                                          quantity: chosenQty,
                                          originalQuantity: chosenQty,
                                          originalUnit: syncUnit,
                                          unit: syncUnit,
                                          conversion_factor: 1,
                                          _conversionApplied: true,
                                          isManuallyEditedQty: true,
                                          unitReviewConfirmed: true,
                                          needsUnitReview: false,
                                        }
                                      : it
                                  ));
                                };
                                return (
                                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px', marginTop: '4px', padding: '4px 6px', borderRadius: '6px', backgroundColor: '#FFFBEB', border: '1px solid #F59E0B', fontSize: '0.70rem', color: '#92400E', maxWidth: '210px' }}>
                                    <span style={{ fontWeight: '800', width: '100%' }}>
                                      Doc: {docQtyNum} {item.rawDocumentUnit || item.originalUnit || 'G'} — ¿Confirmar?
                                    </span>
                                    <button type="button" onClick={() => applyUnitDecision(optFullKg)} style={{ padding: '2px 5px', borderRadius: '4px', border: '1px solid #D97706', backgroundColor: '#FEF3C7', color: '#92400E', fontWeight: '800', cursor: 'pointer' }}>
                                      {optFullKg} Kg
                                    </button>
                                    {optPackKg !== null && optPackKg > 0 && optPackKg !== optFullKg && (
                                      <button type="button" onClick={() => applyUnitDecision(optPackKg)} style={{ padding: '2px 5px', borderRadius: '4px', border: '1px solid #D97706', backgroundColor: 'white', color: '#92400E', fontWeight: '800', cursor: 'pointer' }}>
                                        {optPackKg} Kg
                                      </button>
                                    )}
                                    {optGramsKg > 0 && optGramsKg !== optFullKg && (
                                      <button type="button" onClick={() => applyUnitDecision(optGramsKg)} style={{ padding: '2px 5px', borderRadius: '4px', border: '1px solid #D97706', backgroundColor: 'white', color: '#92400E', fontWeight: '800', cursor: 'pointer' }}>
                                        {optGramsKg} Kg
                                      </button>
                                    )}
                                  </div>
                                );
                              })()}

                              {/* Unit & Unit Price Display */}
                              {(() => {
                                const resolvedUnitPrice = matchedProd ? (contractPrices[matchedProd.id] !== undefined && contractPrices[matchedProd.id] !== null ? contractPrices[matchedProd.id] : 0) : 0;
                                const qtyNum = Number(item.quantity) || 0;
                                const lineSubtotal = resolvedUnitPrice * qtyNum;

                                return (
                                  <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', minWidth: '62px', maxWidth: '85px', overflow: 'hidden' }}>
                                    <span style={{ fontSize: '0.80rem', fontWeight: '800', color: '#334155', lineHeight: '1.1', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                                      {(() => {
                                        const rawUnit = (item.unit || '').trim();
                                        const rawLower = rawUnit.toLowerCase();
                                        const isGenericUnit = !rawUnit || rawLower === 'unidad' || rawLower === 'und' || rawLower === 'uds' || rawLower === 'unidades' || rawLower === 'u';
                                        if (matchedProd) {
                                          if (item.conversion_factor && item.conversion_factor !== 1) {
                                            return item.unit || matchedProd.unit_of_measure || 'Kg';
                                          }
                                          if (isGenericUnit || matchedProd.unit_of_measure) {
                                            return matchedProd.unit_of_measure || 'Kg';
                                          }
                                        }
                                        return item.unit || (matchedProd ? matchedProd.unit_of_measure : 'Kg');
                                      })()}
                                    </span>
                                    {matchedProd ? (
                                      resolvedUnitPrice > 0 ? (
                                        <span 
                                          style={{ 
                                            fontSize: '0.68rem', 
                                            fontWeight: '800', 
                                            color: '#15803D', 
                                            backgroundColor: '#F0FDF4', 
                                            border: '1px solid #BBF7D0',
                                            padding: '1px 4px', 
                                            borderRadius: '4px', 
                                            marginTop: '2px', 
                                            whiteSpace: 'nowrap',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '2px',
                                            cursor: 'default'
                                          }} 
                                          title={`Precio unitario: ${formatMoney(resolvedUnitPrice)} | Subtotal: ${formatMoney(lineSubtotal)}`}
                                        >
                                          {formatMoney(resolvedUnitPrice)}
                                        </span>
                                      ) : (
                                        <span 
                                          style={{ 
                                            fontSize: '0.65rem', 
                                            fontWeight: '800', 
                                            color: '#DC2626', 
                                            backgroundColor: '#FEF2F2', 
                                            border: '1px solid #FECACA', 
                                            padding: '1px 4px', 
                                            borderRadius: '4px', 
                                            marginTop: '2px', 
                                            whiteSpace: 'nowrap',
                                            cursor: 'default'
                                          }} 
                                          title="Este producto no tiene precio asignado en catálogo ni acuerdo contractual ($0)"
                                        >
                                          SIN PRECIO
                                        </span>
                                      )
                                    ) : (
                                      <span style={{ fontSize: '0.65rem', color: '#94A3B8', fontWeight: '600', marginTop: '2px' }}>
                                        -
                                      </span>
                                    )}
                                  </div>
                                );
                              })()}

                              {!isApprovedDraft && (
                                <button
                                  type="button"
                                  tabIndex={-1}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    handleDeleteSpecificRow(origIdx, item.id);
                                  }}
                                  style={{
                                    background: 'transparent',
                                    border: 'none',
                                    cursor: 'pointer',
                                    padding: '5px',
                                    borderRadius: '6px',
                                    color: '#94A3B8',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    transition: 'all 0.15s ease',
                                    marginLeft: '2px',
                                    flexShrink: 0
                                  }}
                                  onMouseEnter={(e) => {
                                    e.currentTarget.style.color = '#EF4444';
                                    e.currentTarget.style.backgroundColor = '#FEE2E2';
                                  }}
                                  onMouseLeave={(e) => {
                                    e.currentTarget.style.color = '#94A3B8';
                                    e.currentTarget.style.backgroundColor = 'transparent';
                                  }}
                                  title="Eliminar este producto del pedido"
                                >
                                  <Trash2 size={15} />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    });
                    })()}
                    {editableItems.filter(it => !it.isDeleted).length === 0 && (
                      <tr>
                        <td colSpan={3} style={{ padding: '2rem 1.5rem', textAlign: 'center' }}>
                          <div style={{
                            padding: '2.5rem 1.5rem',
                            textAlign: 'center',
                            backgroundColor: '#F8FAFC',
                            borderRadius: '16px',
                            border: '1.5px dashed #CBD5E1',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center',
                            gap: '10px'
                          }}>
                            <div style={{ width: '46px', height: '46px', borderRadius: '50%', backgroundColor: '#FEF2F2', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#DC2626' }}>
                              <Mail size={22} />
                            </div>
                            <div style={{ fontWeight: '800', color: '#1E293B', fontSize: '0.96rem' }}>
                              No se detectaron productos ni orden de compra en este correo
                            </div>
                            <p style={{ color: '#64748B', fontSize: '0.82rem', margin: 0, maxWidth: '420px', lineHeight: '1.45' }}>
                              Si se trata de un boletín informativo, spam, soporte o notificación, puedes descartarlo de inmediato con un solo clic.
                            </p>
                            <div style={{ display: 'flex', gap: '10px', marginTop: '8px', flexWrap: 'wrap', justifyContent: 'center' }}>
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => handleQuickRejectNonOrder()}
                                style={{
                                  padding: '8px 18px',
                                  backgroundColor: '#DC2626',
                                  color: '#FFFFFF',
                                  border: 'none',
                                  borderRadius: '8px',
                                  fontWeight: '800',
                                  fontSize: '0.84rem',
                                  cursor: saving ? 'not-allowed' : 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px',
                                  boxShadow: '0 2px 5px rgba(220, 38, 38, 0.25)',
                                  transition: 'all 0.15s'
                                }}
                              >
                                <Trash2 size={15} /> Descartar (No es Pedido)
                              </button>
                              <button
                                type="button"
                                onClick={handleAddManualItem}
                                style={{
                                  padding: '8px 16px',
                                  backgroundColor: '#FFFFFF',
                                  color: '#1D4ED8',
                                  border: '1.5px solid #BFDBFE',
                                  borderRadius: '8px',
                                  fontWeight: '700',
                                  fontSize: '0.84rem',
                                  cursor: 'pointer',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '6px'
                                }}
                              >
                                <Plus size={15} /> Agregar Producto Manual
                              </button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                    </tbody>
                </table>

                {/* Bottom Spacer: Separador sutil para terminar la tabla limpiamente */}
                <div style={{ height: '30px', pointerEvents: 'none' }} />

                {/* Bottom of Right Panel: Add Row & Actions */}
                <div style={{ padding: '0.85rem 1.25rem', display: 'flex', justifyContent: 'space-between', alignItems: 'center', borderTop: '1px solid #F1F5F9', backgroundColor: '#FFFFFF' }}>
                  <button
                    type="button"
                    onClick={handleAddManualItem}
                    style={{
                      padding: '8px 16px',
                      backgroundColor: '#EFF6FF',
                      color: '#1D4ED8',
                      border: '1px solid #BFDBFE',
                      borderRadius: '8px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      fontSize: '0.85rem',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '6px',
                      transition: 'all 0.2s'
                    }}
                  >
                    <Plus size={16} /> Agregar Producto Manual
                  </button>

                  {recentlyDeletedItems.length > 0 && selectedDraft?.source_email && (
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => {
                        setActionConfirm({
                          isOpen: true,
                          title: 'Notificar Novedades de Productos',
                          message: `¿Deseas enviar un correo al cliente (${selectedDraft.source_email}) notificando los ${recentlyDeletedItems.length} productos no disponibles o eliminados?`,
                          confirmText: 'Enviar Notificación',
                          onConfirm: async () => {
                            try {
                              setSaving(true);
                              const res = await fetch('/api/orders/notify-deleted-item', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json' },
                                body: JSON.stringify({
                                  draftId: selectedDraft.id,
                                  deletedItem: recentlyDeletedItems,
                                  sourceEmail: selectedDraft.source_email,
                                  clientName: selectedDraft.client_detected_name || 'Cliente',
                                  dbItems: selectedDraft.extracted_items || [],
                                  emailItems: editableItems
                                })
                              });
                              await safeFetchJson(res);
                              setRecentlyDeletedItems([]);
                              showToast('Novedades notificadas consolidadas al cliente por correo.', 'success');
                            } catch (err: any) {
                              showToast(`Error al notificar al cliente: ${err.message || 'Error de conexión'}`, 'error');
                            } finally {
                              setSaving(false);
                            }
                          }
                        });
                      }}
                      style={{
                        padding: '8px 16px',
                        backgroundColor: '#FEF3C7',
                        color: '#B45309',
                        border: '1px solid #FCD34D',
                        borderRadius: '8px',
                        fontWeight: 700,
                        cursor: 'pointer',
                        fontSize: '0.85rem',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px'
                      }}
                    >
                      <Mail size={16} /> Notificar Novedades ({recentlyDeletedItems.length})
                    </button>
                  )}
                </div>
              </div>
            </div> {/* Closes Right Side: Products Table Master Flex Container */}
          </div> {/* Closes Split Canvas Body */}

          {/* Master Sticky Bottom Floating Ribbon (Exact Replica of Ingesta PDF - Imagen 3) */}
          <div style={{
            padding: '0.85rem 2rem',
                borderTop: `1.5px solid #E2E8F0`,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                backgroundColor: '#FFFFFF',
                flexShrink: 0,
                boxShadow: '0 -6px 25px rgba(0, 0, 0, 0.06)',
                flexWrap: 'wrap',
                gap: '1.25rem',
                borderRadius: '0 0 24px 24px'
              }}>
                {/* LEFT: Quick Items & Financial Badges */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '1.4rem', flexWrap: 'wrap' }}>
                  {/* Items Badge */}
                  <div style={{ 
                    display: 'inline-flex', 
                    alignItems: 'center', 
                    gap: '0.55rem', 
                    backgroundColor: activeItems.length > 0 ? '#E8F5EE' : '#F1F5F9', 
                    color: activeItems.length > 0 ? '#0D7A57' : '#64748B', 
                    padding: '0.5rem 1.15rem', 
                    borderRadius: '100px', 
                    fontWeight: '800', 
                    fontSize: '0.88rem',
                    border: `1.5px solid ${activeItems.length > 0 ? '#A7D7C5' : '#E2E8F0'}`,
                    boxShadow: activeItems.length > 0 ? '0 2px 8px rgba(13, 122, 87, 0.1)' : 'none'
                  }}>
                    <ShoppingCart size={17} />
                    <span>{activeItems.length} {activeItems.length === 1 ? 'Ítem' : 'Ítems en Pedido'}</span>
                  </div>

                  {/* Subtotal & IVA */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '1rem', fontSize: '0.88rem', color: '#4B5563' }}>
                    <span>Subtotal: <strong style={{ color: '#1A231E', fontWeight: '800' }}>{formatMoney(subtotal)}</strong></span>
                    <span style={{ color: '#CBD5E1' }}>•</span>
                    <span>IVA Est.: <strong style={{ color: '#1A231E', fontWeight: '800' }}>{formatMoney(totalTax)}</strong></span>
                  </div>
                </div>

                {/* RIGHT: Big Total & Action Button */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '1.6rem', flexWrap: 'wrap' }}>
                  {hasUnmatchedItems && (
                    <span style={{ color: '#EF4444', fontSize: '0.8rem', fontWeight: '800', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                      <AlertCircle size={14} color="#EF4444" /> Debe mapear todos los productos
                    </span>
                  )}

                  <div style={{ textAlign: 'right' }}>
                    <span style={{ display: 'block', fontSize: '0.72rem', fontWeight: '800', color: '#0D7A57', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
                      TOTAL A PAGAR
                    </span>
                    <span style={{ fontSize: '1.6rem', fontWeight: '900', color: '#0D7A57', letterSpacing: '-0.02em', lineHeight: '1.2' }}>
                      {formatMoney(totalPayable)}
                    </span>
                  </div>

                  <button 
                    onClick={() => setSelectedDraft(null)}
                    style={{ padding: '0.85rem 1.4rem', backgroundColor: '#F8FAFC', border: `1.5px solid #CBD5E1`, borderRadius: '14px', fontWeight: 700, color: '#475569', cursor: 'pointer', transition: 'all 0.15s', fontSize: '0.92rem' }}
                  >
                    Cancelar
                  </button>

                  {(selectedDraft.status === 'approved' || Boolean(getDraftMetadata(selectedDraft).orderId)) ? (
                    <div style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '8px',
                      padding: '0.85rem 1.6rem',
                      backgroundColor: '#ECFDF5',
                      border: '2px solid #86EFAC',
                      borderRadius: '16px',
                      color: '#065F46',
                      fontWeight: '800',
                      fontSize: '0.96rem',
                      boxShadow: '0 2px 6px rgba(5, 150, 105, 0.15)'
                    }}>
                      <CheckCircle2 size={20} color="#059669" />
                      <span>PEDIDO PROCESADO #{getDraftMetadata(selectedDraft).orderNumber || (getDraftMetadata(selectedDraft).orderId ? getDraftMetadata(selectedDraft).orderId.slice(0, 8).toUpperCase() : '3108_0790')}</span>
                    </div>
                  ) : (
                    <button 
                      id="btn-approve-draft"
                      onClick={handleApprove}
                      disabled={saving || hasUnmatchedItems || activeItems.length === 0}
                      style={{
                        padding: '0.9rem 2.2rem',
                        borderRadius: '16px',
                        background: (!hasUnmatchedItems && activeItems.length > 0) ? 'linear-gradient(135deg, #0D7A57 0%, #064E3B 100%)' : '#94A3B8',
                        color: 'white',
                        border: 'none',
                        fontWeight: '800',
                        fontSize: '1.05rem',
                        letterSpacing: '0.02em',
                        cursor: (saving || hasUnmatchedItems || activeItems.length === 0) ? 'not-allowed' : 'pointer',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '0.65rem',
                        boxShadow: (!hasUnmatchedItems && activeItems.length > 0) ? '0 6px 20px -2px rgba(13, 122, 87, 0.45)' : 'none',
                        transition: 'all 0.25s cubic-bezier(0.4, 0, 0.2, 1)'
                      }}
                      onMouseOver={(e) => {
                        if (!hasUnmatchedItems && activeItems.length > 0 && !saving) {
                          e.currentTarget.style.background = 'linear-gradient(135deg, #0A5F43 0%, #04382A 100%)';
                          e.currentTarget.style.transform = 'translateY(-2px) scale(1.02)';
                          e.currentTarget.style.boxShadow = '0 10px 25px -2px rgba(13, 122, 87, 0.55)';
                        }
                      }}
                      onMouseOut={(e) => {
                        if (!hasUnmatchedItems && activeItems.length > 0 && !saving) {
                          e.currentTarget.style.background = 'linear-gradient(135deg, #0D7A57 0%, #064E3B 100%)';
                          e.currentTarget.style.transform = 'translateY(0) scale(1)';
                          e.currentTarget.style.boxShadow = '0 6px 20px -2px rgba(13, 122, 87, 0.45)';
                        }
                      }}
                    >
                      {saving ? (
                        <>
                          <Loader2 size={19} style={{ animation: 'spin 1s linear infinite' }} />
                          <span>Creando...</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 size={19} />
                          <span>CONFIRMAR PEDIDO</span>
                        </>
                      )}
                    </button>
                  )}
                </div>
              </div>
        </div>
      </div>
    );
  })()}

      {duplicateMatchConfirm && duplicateMatchConfirm.isOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(17, 24, 39, 0.6)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 16000,
          padding: '20px'
        }}>
          <div style={{
            backgroundColor: '#FFFFFF',
            borderRadius: '16px',
            width: '90%',
            maxWidth: '480px',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
            padding: '24px',
            textAlign: 'center'
          }}>
            <div style={{
              width: '56px',
              height: '56px',
              borderRadius: '50%',
              backgroundColor: '#FEF3C7',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 16px',
              color: '#D97706'
            }}>
              <AlertTriangle size={28} />
            </div>
            <h3 style={{
              fontSize: '1.25rem',
              fontWeight: 800,
              color: '#111827',
              margin: '0 0 8px 0'
            }}>
              Producto Duplicado Detectado
            </h3>
            <p style={{
              fontSize: '0.9rem',
              color: '#4B5563',
              margin: '0 0 24px 0',
              lineHeight: '1.6'
            }}>
              El producto <strong>{duplicateMatchConfirm.product.name}</strong> 
              {(() => {
                const acctId = getAccountingIdDisplay(duplicateMatchConfirm.product);
                return acctId && acctId !== duplicateMatchConfirm.product.id ? ` (ID Contable: ${acctId})` : '';
              })()} 
              ya está asignado a otra línea activa de este pedido. ¿Cómo deseas proceder?
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
              <button
                type="button"
                onClick={handleMergeDuplicateMatch}
                style={{
                  width: '100%',
                  padding: '10px 16px',
                  backgroundColor: '#10B981',
                  border: 'none',
                  borderRadius: '10px',
                  fontWeight: 700,
                  color: '#FFFFFF',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(16, 185, 129, 0.2)'
                }}
              >
                Sumar y unificar cantidades
              </button>
              <button
                type="button"
                onClick={handleKeepBothMatches}
                style={{
                  width: '100%',
                  padding: '10px 16px',
                  backgroundColor: '#2563EB',
                  border: 'none',
                  borderRadius: '10px',
                  fontWeight: 700,
                  color: '#FFFFFF',
                  cursor: 'pointer',
                  boxShadow: '0 4px 12px rgba(37, 99, 235, 0.2)'
                }}
              >
                Mantener filas separadas
              </button>
              <button
                type="button"
                onClick={() => setDuplicateMatchConfirm(null)}
                style={{
                  width: '100%',
                  padding: '10px 16px',
                  backgroundColor: '#F3F4F6',
                  border: 'none',
                  borderRadius: '10px',
                  fontWeight: 700,
                  color: '#4B5563',
                  cursor: 'pointer'
                }}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {showMapModal && draftCoordinates && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(17, 24, 39, 0.6)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 15000,
          padding: '20px'
        }}>
          <div style={{
            backgroundColor: '#FFFFFF',
            borderRadius: '16px',
            width: '100%',
            maxWidth: '600px',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
            overflow: 'hidden',
            border: '1px solid #E5E7EB'
          }}>
            {/* Header */}
            <div style={{
              padding: '16px 20px',
              borderBottom: '1px solid #F3F4F6',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              backgroundColor: '#FFFFFF'
            }}>
              <div>
                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: 700, color: '#111827', display: 'flex', alignItems: 'center', gap: '6px' }}>
                  <MapPin size={16} color="#059669" /> Ubicación del Pedido
                </h3>
                <p style={{ margin: '2px 0 0 0', fontSize: '0.8rem', color: '#6B7280' }}>
                  {editableAddress}
                </p>
              </div>
              <button 
                onClick={() => setShowMapModal(false)}
                style={{
                  border: 'none',
                  backgroundColor: 'transparent',
                  color: '#9CA3AF',
                  cursor: 'pointer',
                  padding: '4px',
                  borderRadius: '50%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  transition: 'background-color 0.2s',
                  outline: 'none'
                }}
                onMouseEnter={(e) => e.currentTarget.style.backgroundColor = '#F3F4F6'}
                onMouseLeave={(e) => e.currentTarget.style.backgroundColor = 'transparent'}
              >
                <X size={20} />
              </button>
            </div>

            {/* Map Container */}
            <div style={{ width: '100%', height: '400px', backgroundColor: '#F3F4F6', position: 'relative' }}>
              <GoogleMapComponent
                key={`${draftCoordinates.lat}-${draftCoordinates.lng}`}
                defaultCenter={draftCoordinates}
                defaultZoom={15}
                gestureHandling={'greedy'}
                style={{ width: '100%', height: '100%' }}
              >
                <Marker position={draftCoordinates} />
              </GoogleMapComponent>
            </div>

            {/* Footer / Actions */}
            <div style={{
              padding: '12px 20px',
              backgroundColor: '#F9FAFB',
              borderTop: '1px solid #E5E7EB',
              display: 'flex',
              justifyContent: 'flex-end',
              gap: '8px'
            }}>
              <span style={{
                marginRight: 'auto',
                fontSize: '0.75rem',
                fontWeight: 600,
                color: checkIfInCoverage(draftCoordinates.lat, draftCoordinates.lng) ? '#059669' : '#DC2626',
                display: 'flex',
                alignItems: 'center'
              }}>
                {checkIfInCoverage(draftCoordinates.lat, draftCoordinates.lng) ? (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <CheckCircle2 size={13} color="#059669" /> Dirección en cobertura de FruFresco
                  </span>
                ) : (
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: '4px' }}>
                    <AlertCircle size={13} color="#DC2626" /> Dirección fuera de cobertura
                  </span>
                )}
              </span>
              <button
                onClick={() => setShowMapModal(false)}
                style={{
                  padding: '8px 16px',
                  backgroundColor: '#FFFFFF',
                  border: '1px solid #D1D5DB',
                  borderRadius: '8px',
                  fontSize: '0.85rem',
                  fontWeight: 600,
                  color: '#374151',
                  cursor: 'pointer',
                  transition: 'all 0.2s'
                }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.backgroundColor = '#F9FAFB';
                  e.currentTarget.style.borderColor = '#C5C7CD';
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.backgroundColor = '#FFFFFF';
                  e.currentTarget.style.borderColor = '#D1D5DB';
                }}
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {obsModal && obsModal.isOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.4)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 12000
        }} onClick={() => setObsModal(null)}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '20px',
            padding: '2rem',
            width: '90%',
            maxWidth: '450px',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
            textAlign: 'left'
          }} onClick={e => e.stopPropagation()}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
              <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: '#111827', margin: 0 }}>
                Observaciones del Producto
              </h3>
              <button
                onClick={() => setObsModal(null)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#9CA3AF' }}
              >
                <X size={20} />
              </button>
            </div>
            <p style={{ fontSize: '0.85rem', color: '#6B7280', marginBottom: '1rem' }}>
              Agrega indicaciones o notas específicas para este producto (ej: "tomates bien maduros", "cebolla sin tallo", etc.).
            </p>
            <textarea
              value={obsModal.text}
              onChange={(e) => setObsModal(prev => prev ? { ...prev, text: e.target.value } : null)}
              placeholder="Escribe las observaciones aquí..."
              style={{
                width: '100%',
                height: '100px',
                padding: '0.75rem',
                borderRadius: '8px',
                border: '1.5px solid #D1D5DB',
                fontSize: '0.9rem',
                color: '#1F2937',
                outline: 'none',
                resize: 'none',
                fontFamily: 'inherit',
                marginBottom: '1.5rem'
              }}
            />
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
              <button
                onClick={() => setObsModal(null)}
                style={{
                  padding: '0.6rem 1.2rem',
                  backgroundColor: 'white',
                  color: '#4B5563',
                  border: `1px solid ${THEME.colors.border}`,
                  borderRadius: '8px',
                  fontWeight: 600,
                  cursor: 'pointer',
                  fontSize: '0.85rem'
                }}
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  const newEdits = [...editableItems];
                  newEdits[obsModal.rowIndex].observations = obsModal.text;
                  setEditableItems(newEdits);
                  setObsModal(null);
                }}
                style={{
                  padding: '0.6rem 1.2rem',
                  backgroundColor: THEME.colors.primary,
                  color: 'white',
                  border: 'none',
                  borderRadius: '8px',
                  fontWeight: 700,
                  cursor: 'pointer',
                  fontSize: '0.85rem'
                }}
              >
                Guardar Observación
              </button>
            </div>
          </div>
        </div>
      )}

      {deleteConfirm && deleteConfirm.isOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.4)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 11000
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '20px',
            padding: '2rem',
            width: '90%',
            maxWidth: '400px',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
            textAlign: 'center'
          }}>
            {deleteConfirm.step === 1 ? (
              <>
                <div style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: '50%',
                  backgroundColor: '#FEF2F2',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 1.5rem',
                  color: '#EF4444'
                }}>
                  <AlertTriangle size={28} />
                </div>
                <h3 style={{
                  fontSize: '1.25rem',
                  fontWeight: 800,
                  color: '#111827',
                  margin: '0 0 0.5rem 0'
                }}>
                  ¿Eliminar producto?
                </h3>
                <p style={{
                  fontSize: '0.9rem',
                  color: '#6B7280',
                  margin: '0 0 1.5rem 0',
                  lineHeight: '1.5'
                }}>
                  ¿Estás seguro de que deseas eliminar <strong>{deleteConfirm.productName}</strong> de la lista?
                </p>
                <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setDeleteConfirm(null)}
                    style={{
                      flex: 1,
                      padding: '0.75rem 1.5rem',
                      backgroundColor: '#F3F4F6',
                      border: 'none',
                      borderRadius: '12px',
                      fontWeight: 700,
                      color: '#4B5563',
                      cursor: saving ? 'not-allowed' : 'pointer',
                      opacity: saving ? 0.6 : 1
                    }}
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setDeleteConfirm(prev => prev ? { ...prev, step: 2 } : null)}
                    style={{
                      flex: 1,
                      padding: '0.75rem 1.5rem',
                      backgroundColor: '#EF4444',
                      border: 'none',
                      borderRadius: '12px',
                      fontWeight: 700,
                      color: 'white',
                      cursor: saving ? 'not-allowed' : 'pointer',
                      opacity: saving ? 0.6 : 1
                    }}
                  >
                    Eliminar
                  </button>
                </div>
              </>
            ) : (
              <>
                <div style={{
                  width: '56px',
                  height: '56px',
                  borderRadius: '50%',
                  backgroundColor: '#FEF3C7',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  margin: '0 auto 1.5rem',
                  color: '#D97706'
                }}>
                  <Mail size={28} />
                </div>
                <h3 style={{
                  fontSize: '1.25rem',
                  fontWeight: 800,
                  color: '#111827',
                  margin: '0 0 0.5rem 0'
                }}>
                  ¿Notificar al cliente?
                </h3>
                <p style={{
                  fontSize: '0.9rem',
                  color: '#6B7280',
                  margin: '0 0 1.5rem 0',
                  lineHeight: '1.5'
                }}>
                  ¿Deseas enviar el correo de notificación por <strong>{deleteConfirm.productName}</strong> ahora, o prefieres solo eliminarlo de la lista y notificar más tarde?
                  {recentlyDeletedItems.length > 0 && (
                    <span style={{ display: 'flex', alignItems: 'center', gap: '4px', marginTop: '8px', fontSize: '0.85rem', color: '#B45309', fontWeight: 600 }}>
                      <AlertTriangle size={13} color="#D97706" /> Se enviará junto con los productos ya eliminados: {recentlyDeletedItems.join(', ')}
                    </span>
                  )}
                </p>
                <div style={{ display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      await deleteConfirm.onConfirmNotify();
                      setDeleteConfirm(null);
                    }}
                    style={{
                      width: '100%',
                      padding: '0.75rem 1.5rem',
                      backgroundColor: '#D97706',
                      border: 'none',
                      borderRadius: '12px',
                      fontWeight: 700,
                      color: 'white',
                      cursor: saving ? 'not-allowed' : 'pointer',
                      opacity: saving ? 0.6 : 1
                    }}
                  >
                    {saving ? 'Enviando...' : 'Eliminar y Enviar Correo'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={async () => {
                      await deleteConfirm.onConfirmOnlyDelete();
                      setDeleteConfirm(null);
                    }}
                    style={{
                      width: '100%',
                      padding: '0.75rem 1.5rem',
                      backgroundColor: '#10B981',
                      border: 'none',
                      borderRadius: '12px',
                      fontWeight: 700,
                      color: 'white',
                      cursor: saving ? 'not-allowed' : 'pointer',
                      opacity: saving ? 0.6 : 1
                    }}
                  >
                    {saving ? 'Eliminando...' : 'Solo Eliminar (Notificar Después)'}
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => setDeleteConfirm(prev => prev ? { ...prev, step: 1 } : null)}
                    style={{
                      width: '100%',
                      padding: '0.75rem 1.5rem',
                      backgroundColor: '#F3F4F6',
                      border: 'none',
                      borderRadius: '12px',
                      fontWeight: 700,
                      color: '#4B5563',
                      cursor: saving ? 'not-allowed' : 'pointer'
                    }}
                  >
                    Atrás
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {actionConfirm && actionConfirm.isOpen && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(0, 0, 0, 0.4)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 11000
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '20px',
            padding: '2rem',
            width: '90%',
            maxWidth: '400px',
            boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
            textAlign: 'center'
          }}>
            <div style={{
              width: '56px',
              height: '56px',
              borderRadius: '50%',
              backgroundColor: actionConfirm.isDanger ? '#FEF2F2' : '#ECFDF5',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              margin: '0 auto 1.5rem',
              color: actionConfirm.isDanger ? '#EF4444' : THEME.colors.primary
            }}>
              <AlertTriangle size={28} />
            </div>
            <h3 style={{
              fontSize: '1.25rem',
              fontWeight: 800,
              color: '#111827',
              margin: '0 0 0.5rem 0'
            }}>
              {actionConfirm.title}
            </h3>
            <p style={{
              fontSize: '0.9rem',
              color: '#6B7280',
              margin: '0 0 1.5rem 0',
              lineHeight: '1.5'
            }}>
              {actionConfirm.message}
            </p>
            <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center' }}>
              <button
                type="button"
                onClick={() => setActionConfirm(null)}
                style={{
                  flex: 1,
                  padding: '0.75rem 1.5rem',
                  backgroundColor: '#F3F4F6',
                  border: 'none',
                  borderRadius: '12px',
                  fontWeight: 700,
                  color: '#4B5563',
                  cursor: 'pointer'
                }}
              >
                {actionConfirm.cancelText || 'Cancelar'}
              </button>
              <button
                type="button"
                onClick={() => {
                  actionConfirm.onConfirm();
                  setActionConfirm(null);
                }}
                style={{
                  flex: 1,
                  padding: '0.75rem 1.5rem',
                  backgroundColor: actionConfirm.isDanger ? '#EF4444' : THEME.colors.primary,
                  border: 'none',
                  borderRadius: '12px',
                  fontWeight: 700,
                  color: 'white',
                  cursor: 'pointer'
                }}
              >
                {actionConfirm.confirmText || 'Aceptar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {rejectModal && rejectModal.isOpen && (() => {
        const targetDraft = rejectModal.draftObj || selectedDraft;
        const targetMeta = targetDraft ? getDraftMetadata(targetDraft) : ({} as any);
        const targetItemsCount = rejectModal.itemsCount ?? editableItems.filter(itm => !itm.isDeleted && !itm.isMetadata).length;
        const targetMatchedCount = rejectModal.matchedItemsCount ?? editableItems.filter(itm => !itm.isDeleted && !itm.isMetadata && itm.matched_product_id !== null).length;
        const targetAddress = rejectModal.address || editableAddress || targetMeta.address || 'No detectada';

        const isRejectionInvalid = (() => {
          if (!rejectReason) return true;
          if (rejectReason === 'monto_minimo' && rejectModal.totalValue >= 100000) return true;
          if (rejectReason === 'cobertura' && selectedDraft?.id === rejectModal.draftId && draftCoordinates && checkIfInCoverage(draftCoordinates.lat, draftCoordinates.lng)) return true;
          if (rejectReason === 'no_comercializado' && targetMatchedCount > 0) return true;
          if (rejectReason === 'datos_incompletos' && targetAddress && targetAddress.toLowerCase() !== 'no detectada' && targetAddress.toLowerCase() !== 'no detectado' && rejectModal.sourceEmail && targetMeta.phone && targetMeta.phone !== '0' && targetMeta.phone !== 'No detectado') return true;
          if (rejectReason === 'pedido_duplicado' && targetDraft && !drafts.some(d => d.id !== targetDraft.id && d.source_email === targetDraft.source_email && new Date(d.created_at).toDateString() === new Date(targetDraft.created_at).toDateString())) return true;
          if (rejectReason === 'bloqueo_cartera' && targetDraft?.profiles?.is_active === true) return true;
          if (rejectReason === 'sin_stock' && targetMatchedCount > 0) return true;
          if (rejectReason === 'fuera_de_horario' && targetDraft && new Date(targetDraft.created_at).getHours() < 20) return true;
          return false;
        })();

        return (
          <div style={{
            position: 'fixed',
            top: 0,
            left: 0,
            right: 0,
            bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.4)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 11000
          }}>
            <div style={{
              backgroundColor: 'white',
              borderRadius: '20px',
              padding: '2rem',
              width: '90%',
              maxWidth: '460px',
              boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
              textAlign: 'left'
            }}>
              <div style={{
                width: '56px',
                height: '56px',
                borderRadius: '50%',
                backgroundColor: '#FEF2F2',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                margin: '0 auto 1rem',
                color: '#EF4444'
              }}>
                <AlertTriangle size={28} />
              </div>
              
              <h3 style={{
                fontSize: '1.2rem',
                fontWeight: 800,
                color: THEME.colors.textMain,
                fontFamily: 'var(--font-outfit), sans-serif',
                margin: '0 0 0.5rem 0',
                textAlign: 'center'
              }}>
                Descartar o Rechazar Correo
              </h3>

              <div style={{
                backgroundColor: '#F8FAFC',
                border: '1px solid #E2E8F0',
                borderRadius: '10px',
                padding: '0.65rem 0.85rem',
                marginBottom: '1rem',
                fontSize: '0.78rem',
                color: '#334155'
              }}>
                <div style={{ fontWeight: 800, color: '#0F172A', marginBottom: '2px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                  {rejectModal.subject || cleanSubject(targetDraft?.email_subject) || 'Sin Asunto'}
                </div>
                <div style={{ color: '#64748B', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                  <span>{rejectModal.sourceEmail}</span>
                  <span style={{ fontWeight: 700, color: targetItemsCount > 0 ? '#0D7A57' : '#64748B' }}>
                    {targetItemsCount} {targetItemsCount === 1 ? 'producto detectado' : 'productos detectados'}
                  </span>
                </div>
              </div>
              
              <div style={{ marginBottom: '1.25rem' }}>
                <label style={{ display: 'block', fontSize: '0.85rem', fontWeight: '800', color: '#4B5563', marginBottom: '0.5rem' }}>
                  Causal Obligatoria de Descarte / Rechazo:
                </label>
                <select
                  autoFocus
                  value={rejectReason}
                  onChange={(e) => setRejectReason(e.target.value)}
                  style={{
                    width: '100%',
                    padding: '0.65rem 1rem',
                    borderRadius: '10px',
                    border: `1px solid ${THEME.colors.border}`,
                    fontSize: '0.9rem',
                    fontWeight: 600,
                    outline: 'none',
                    cursor: 'pointer',
                    backgroundColor: 'white'
                  }}
                >
                  <option value="">-- Selecciona una causa --</option>
                  <option value="no_es_pedido">No es un pedido (Boletín / Spam / Notificación externa)</option>
                  <option value="cliente_solicita_cancelacion">Pedido cancelado por solicitud del cliente</option>
                  <option value="pedido_duplicado">Solicitud ya procesada (Pedido duplicado)</option>
                  <option value="cobertura">Falta de cobertura geográfica</option>
                  <option value="monto_minimo">Monto menor al mínimo ($100.000)</option>
                  <option value="no_comercializado">Productos no comercializados (Construcción, etc.)</option>
                  <option value="datos_incompletos">Datos de contacto o dirección insuficientes</option>
                  <option value="bloqueo_cartera">Cliente con bloqueo de cartera o saldo en mora</option>
                  <option value="sin_stock">Agotamiento de inventario en productos principales</option>
                  <option value="fuera_de_horario">Pedido recibido fuera del horario límite de programación</option>
                </select>
              </div>

              {rejectReason === 'no_es_pedido' && (
                <div style={{
                  backgroundColor: targetItemsCount > 0 ? '#FFFBEB' : '#F0FDF4',
                  borderLeft: `4px solid ${targetItemsCount > 0 ? '#F59E0B' : '#10B981'}`,
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  color: targetItemsCount > 0 ? '#92400E' : '#065F46',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '8px'
                }}>
                  <Info size={15} color={targetItemsCount > 0 ? '#D97706' : '#059669'} style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span>
                    {targetItemsCount > 0
                      ? `Atención: Este correo tiene ${targetItemsCount} producto(s) detectado(s). Confirma que realmente se trata de un correo informativo/spam y no de un pedido. No se enviará respuesta por correo al remitente.`
                      : 'Se archivará como "NO ES PEDIDO" sin enviar ningún correo de respuesta al remitente y sin borrar el registro de trazabilidad.'}
                  </span>
                </div>
              )}

              {rejectReason === 'cliente_solicita_cancelacion' && (
                <div style={{
                  backgroundColor: '#FFFBEB',
                  borderLeft: '4px solid #F59E0B',
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  fontSize: '0.78rem',
                  fontWeight: 700,
                  color: '#92400E',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'flex-start',
                  gap: '8px'
                }}>
                  <Info size={15} color="#D97706" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <span>
                    Se archivará como &quot;Pedido cancelado por solicitud del cliente&quot; sin enviar correo automático al remitente y conservando el registro de trazabilidad.
                  </span>
                </div>
              )}

              {rejectReason === 'monto_minimo' && rejectModal.totalValue >= 100000 && (
                <div style={{
                  backgroundColor: '#FEF2F2',
                  borderLeft: '4px solid #EF4444',
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: '#991B1B',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <AlertTriangle size={14} color="#EF4444" style={{ flexShrink: 0 }} />
                  <span>No es posible rechazar por monto mínimo ya que el valor estimado de este pedido es de {formatMoney(rejectModal.totalValue)} (igual o mayor a $100.000).</span>
                </div>
              )}

              {rejectReason === 'cobertura' && selectedDraft?.id === rejectModal.draftId && draftCoordinates && checkIfInCoverage(draftCoordinates.lat, draftCoordinates.lng) && (
                <div style={{
                  backgroundColor: '#FEF2F2',
                  borderLeft: '4px solid #EF4444',
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: '#991B1B',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <AlertTriangle size={14} color="#EF4444" style={{ flexShrink: 0 }} />
                  <span>No es posible rechazar por falta de cobertura ya que la dirección se encuentra dentro de la zona de cobertura actual de FruFresco.</span>
                </div>
              )}

              {rejectReason === 'no_comercializado' && targetMatchedCount > 0 && (
                <div style={{
                  backgroundColor: '#FEF2F2',
                  borderLeft: '4px solid #EF4444',
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: '#991B1B',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <AlertTriangle size={14} color="#EF4444" style={{ flexShrink: 0 }} />
                  <span>No es posible rechazar la totalidad del pedido por productos no comercializados ya que tienes productos homologados válidos. Elimina del listado los productos no comercializados y procesa el resto.</span>
                </div>
              )}

              {rejectReason === 'datos_incompletos' && targetAddress && targetAddress.toLowerCase() !== 'no detectada' && targetAddress.toLowerCase() !== 'no detectado' && rejectModal.sourceEmail && targetMeta.phone && targetMeta.phone !== '0' && targetMeta.phone !== 'No detectado' && (
                <div style={{
                  backgroundColor: '#FEF2F2',
                  borderLeft: '4px solid #EF4444',
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: '#991B1B',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <AlertTriangle size={14} color="#EF4444" style={{ flexShrink: 0 }} />
                  <span>No es posible rechazar por datos insuficientes ya que se cuenta con dirección de entrega, correo y teléfono de contacto completos.</span>
                </div>
              )}

              {rejectReason === 'pedido_duplicado' && targetDraft && !drafts.some(d => d.id !== targetDraft.id && d.source_email === targetDraft.source_email && new Date(d.created_at).toDateString() === new Date(targetDraft.created_at).toDateString()) && (
                <div style={{
                  backgroundColor: '#FEF2F2',
                  borderLeft: '4px solid #EF4444',
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: '#991B1B',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <AlertTriangle size={14} color="#EF4444" style={{ flexShrink: 0 }} />
                  <span>No es posible rechazar por duplicado ya que no se encontraron otras solicitudes del mismo remitente el día de hoy.</span>
                </div>
              )}

              {rejectReason === 'bloqueo_cartera' && targetDraft?.profiles?.is_active === true && (
                <div style={{
                  backgroundColor: '#FEF2F2',
                  borderLeft: '4px solid #EF4444',
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: '#991B1B',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <AlertTriangle size={14} color="#EF4444" style={{ flexShrink: 0 }} />
                  <span>El perfil del cliente se encuentra activo y no registra bloqueos vigentes en la base de datos.</span>
                </div>
              )}

              {rejectReason === 'sin_stock' && targetMatchedCount > 0 && (
                <div style={{
                  backgroundColor: '#FEF2F2',
                  borderLeft: '4px solid #EF4444',
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: '#991B1B',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <AlertTriangle size={14} color="#EF4444" style={{ flexShrink: 0 }} />
                  <span>No es posible rechazar la totalidad del pedido por falta de stock ya que tienes productos disponibles. Elimina del listado los productos sin stock y procesa el resto.</span>
                </div>
              )}

              {rejectReason === 'fuera_de_horario' && targetDraft && new Date(targetDraft.created_at).getHours() < 20 && (
                <div style={{
                  backgroundColor: '#FEF2F2',
                  borderLeft: '4px solid #EF4444',
                  padding: '0.75rem 1rem',
                  borderRadius: '8px',
                  fontSize: '0.8rem',
                  fontWeight: 700,
                  color: '#991B1B',
                  marginBottom: '1.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '6px'
                }}>
                  <AlertTriangle size={14} color="#EF4444" style={{ flexShrink: 0 }} />
                  <span>El correo del pedido fue recibido antes de la hora de corte operativa (8:00 PM), por lo que se encuentra dentro del horario para entrega de mañana.</span>
                </div>
              )}

              <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'center', marginTop: '1.5rem' }}>
                <button
                  type="button"
                  onClick={() => setRejectModal(null)}
                  style={{
                    flex: 1,
                    padding: '0.75rem 1.5rem',
                    backgroundColor: '#F3F4F6',
                    border: 'none',
                    borderRadius: '12px',
                    fontWeight: 700,
                    color: '#4B5563',
                    cursor: 'pointer'
                  }}
                >
                  Cancelar
                </button>
                <button
                  id="btn-confirm-reject"
                  type="button"
                  disabled={isRejectionInvalid || saving}
                  onClick={async () => {
                    setSaving(true);
                    try {
                      const res = await fetch('/api/orders/reject-draft', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          draftId: rejectModal.draftId,
                          address: rejectModal.address,
                          sourceEmail: rejectModal.sourceEmail,
                          reason: rejectReason
                        })
                      });

                      const data = await safeFetchJson(res);
                      setDrafts(prev => prev.map(d => d.id === rejectModal.draftId ? {
                        ...d,
                        status: 'rejected',
                        extracted_items: data.extracted_items || d.extracted_items
                      } : d));
                      if (data.warning) {
                        showToast(data.warning, 'info');
                      } else if (rejectReason === 'no_es_pedido' || rejectReason === 'spam') {
                        showToast('Correo descartado como "No es un pedido" (sin enviar correo al remitente).', 'success');
                      } else if (rejectReason === 'cliente_solicita_cancelacion' || rejectReason === 'cancelado_por_cliente') {
                        showToast('Solicitud archivada como "Pedido cancelado por solicitud del cliente" (sin enviar correo al remitente).', 'success');
                      } else {
                        showToast(`Solicitud rechazada (${REJECT_REASON_LABELS[rejectReason] || rejectReason}). Se ha notificado al cliente.`, 'success');
                      }
                      setRejectModal(null);
                      if (selectedDraft?.id === rejectModal.draftId) {
                        setSelectedDraft(null);
                      }
                      fetchDrafts(true);
                    } catch (e: any) {
                      console.error('Error rejecting draft:', e);
                      showToast(`Error al rechazar el borrador: ${e.message}`, 'error');
                    } finally {
                      setSaving(false);
                    }
                  }}
                  style={{
                    flex: 1,
                    padding: '0.75rem 1.5rem',
                    backgroundColor: '#EF4444',
                    border: 'none',
                    borderRadius: '12px',
                    fontWeight: 700,
                    color: 'white',
                    cursor: 'pointer',
                    opacity: (isRejectionInvalid || saving) ? 0.5 : 1
                  }}
                >
                  {saving ? 'Procesando...' : (rejectReason === 'no_es_pedido' ? 'Descartar Correo' : rejectReason === 'cliente_solicita_cancelacion' ? 'Confirmar Cancelación' : 'Confirmar Rechazo')}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* ORDER CONFIRMATION MODAL */}
      {showConfirmModal && (
        <div style={{
          position: 'fixed',
          top: 0,
          left: 0,
          right: 0,
          bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.55)',
          backdropFilter: 'blur(5px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 11000,
          padding: '1.5rem'
        }}>
          <div style={{
            position: 'relative',
            backgroundColor: 'white',
            borderRadius: '24px',
            padding: '2.25rem 3rem',
            width: '95%',
            maxWidth: '1100px',
            maxHeight: '92vh',
            overflowY: 'auto',
            boxShadow: '0 25px 60px -12px rgba(0, 0, 0, 0.3)',
            border: `1px solid ${THEME.colors.border}`,
            textAlign: 'left'
          }}>
            {/* Permanent Top-Right Corner Close Button */}
            <button 
              onClick={() => setShowConfirmModal(false)}
              disabled={confirmingOrder}
              title="Cerrar previsualización"
              style={{ 
                position: 'sticky',
                top: '-0.75rem',
                right: '-1.5rem',
                float: 'right',
                zIndex: 60,
                border: '1.5px solid #CBD5E1', 
                background: '#FFFFFF', 
                cursor: 'pointer', 
                color: '#64748B', 
                width: '34px', 
                height: '34px', 
                borderRadius: '100px', 
                display: 'flex', 
                alignItems: 'center', 
                justifyContent: 'center', 
                boxShadow: '0 2px 6px rgba(0,0,0,0.1)',
                transition: 'all 0.15s ease',
                marginBottom: '-34px'
              }}
              onMouseEnter={e => { e.currentTarget.style.backgroundColor = '#FEF2F2'; e.currentTarget.style.borderColor = '#FCA5A5'; e.currentTarget.style.color = '#EF4444'; }}
              onMouseLeave={e => { e.currentTarget.style.backgroundColor = '#FFFFFF'; e.currentTarget.style.borderColor = '#CBD5E1'; e.currentTarget.style.color = '#64748B'; }}
            >
              <X size={18} strokeWidth={2.5} />
            </button>

            <div style={{ display: 'flex', alignItems: 'center', marginBottom: '1.5rem', borderBottom: '1px solid #E2E8F0', paddingBottom: '1rem', paddingRight: '40px' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.8rem' }}>
                <div style={{ backgroundColor: THEME.colors.primaryLight, color: THEME.colors.primary, width: '36px', height: '36px', borderRadius: '10px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <FileText size={20} />
                </div>
                <h3 style={{ fontSize: '1.25rem', fontWeight: 800, color: THEME.colors.textMain, margin: 0, fontFamily: 'var(--font-outfit), sans-serif' }}>
                  Previsualización de Factura / Pedido
                </h3>
              </div>
            </div>

            {/* Client info summary */}
            <div style={{ backgroundColor: '#F8FAF9', borderRadius: '12px', padding: '1.2rem', border: '1px solid #E2E8F0', marginBottom: '1.5rem', fontSize: '0.85rem', color: '#4B5563' }}>
              <div style={{ fontWeight: 800, fontSize: '0.9rem', color: THEME.colors.textMain, marginBottom: '0.6rem', textTransform: 'uppercase', display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '8px', fontFamily: 'var(--font-outfit), sans-serif' }}>
                <span>CLIENTE DETECTADO</span>
                <div style={{ display: 'flex', gap: '6px', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.7rem', padding: '2px 6px', borderRadius: '4px', backgroundColor: getDraftMetadata(selectedDraft).clientType === 'b2b_client' ? '#E0F2FE' : '#FCE7F3', color: getDraftMetadata(selectedDraft).clientType === 'b2b_client' ? '#0369A1' : '#9D174D', fontWeight: '900' }}>
                    {getDraftMetadata(selectedDraft).clientType === 'b2b_client' ? 'B2B / HORECA' : 'HOGAR / B2C'}
                  </span>
                  {activePricingModel && (
                    <span style={{ fontSize: '0.7rem', padding: '2px 6px', borderRadius: '4px', backgroundColor: isB2CDefault ? '#FFF7ED' : '#E0F2FE', color: isB2CDefault ? '#C2410C' : '#0369A1', fontWeight: '900', display: 'inline-flex', alignItems: 'center', gap: '3px' }}>
                      <Tag size={11} /> {isB2CDefault ? 'Tarifa B2C (Defecto)' : `Modelo: ${activePricingModel.name}`}
                    </span>
                  )}
                  {activePricingModel?.is_agreement && (
                    <span style={{
                      fontSize: '0.7rem',
                      padding: '2px 6px',
                      borderRadius: '4px',
                      backgroundColor: !allowOffAgreementPurchases ? '#FEF2F2' : '#F0FDF4',
                      border: `1px solid ${!allowOffAgreementPurchases ? '#FECACA' : '#BBF7D0'}`,
                      color: !allowOffAgreementPurchases ? '#991B1B' : '#166534',
                      fontWeight: '800',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '4px'
                    }} title={!allowOffAgreementPurchases ? 'Compras restringidas estrictamente a productos pactados en el acuerdo vigente' : 'Compras permitidas para productos fuera de convenio con tarifa general'}>
                      {!allowOffAgreementPurchases ? (
                        <>
                          <Lock size={11} strokeWidth={2.5} /> Solo Convenio
                        </>
                      ) : (
                        <>
                          <Unlock size={11} strokeWidth={2.5} /> Permite Fuera de Convenio
                        </>
                      )}
                    </span>
                  )}
                </div>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.6rem 1.5rem', alignItems: 'center' }}>
                <div><strong>Nombre:</strong> {selectedDraft.client_detected_name || 'Desconocido'}</div>
                <div><strong>Celular:</strong> {getDraftMetadata(selectedDraft).phone || 'No especificado'}</div>
                <div><strong>NIT/Cédula:</strong> {getDraftMetadata(selectedDraft).nit || 'No especificado'}</div>
                <div><strong>Email:</strong> {matchedProfile?.email || matchedProfile?.contact_email || matchedProfile?.additional_billing_emails || matchedProfile?.email_2 || editableClientEmail || (selectedDraft.source_email && !selectedDraft.source_email.includes('@frufresco.com') ? selectedDraft.source_email : 'No especificado')}</div>
                <div><strong>Dirección:</strong> {getDraftMetadata(selectedDraft).address || 'No especificada'}</div>
                <div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                    <strong>Orden de Compra (OC):</strong>
                    {purchaseOrder && purchaseOrder.trim() !== '' ? (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{
                          backgroundColor: '#EFF6FF',
                          color: '#1D4ED8',
                          border: '1px solid #93C5FD',
                          padding: '2px 8px',
                          borderRadius: '6px',
                          fontWeight: '800',
                          fontSize: '0.80rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px'
                        }}>
                          <Hash size={11} strokeWidth={2.5} />
                          {purchaseOrder}
                        </span>
                        <input
                          type="text"
                          value={purchaseOrder}
                          onChange={(e) => setPurchaseOrder(e.target.value)}
                          placeholder="Editar N° OC..."
                          style={{
                            border: '1px solid #CBD5E1',
                            borderRadius: '6px',
                            padding: '2px 7px',
                            fontSize: '0.78rem',
                            fontWeight: '600',
                            width: '130px',
                            color: '#1E293B',
                            outline: 'none',
                            backgroundColor: '#FFFFFF'
                          }}
                        />
                      </div>
                    ) : (
                      <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                        <span style={{
                          backgroundColor: '#FEF3C7',
                          color: '#92400E',
                          border: '1px solid #FCD34D',
                          padding: '2px 6px',
                          borderRadius: '5px',
                          fontWeight: '800',
                          fontSize: '0.72rem',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '3px'
                        }}>
                          <AlertTriangle size={11} color="#D97706" /> Sin OC detectada
                        </span>
                        <input
                          type="text"
                          value={purchaseOrder}
                          onChange={(e) => setPurchaseOrder(e.target.value)}
                          placeholder="Ingresar N° OC..."
                          style={{
                            border: '1.5px solid #F59E0B',
                            borderRadius: '6px',
                            padding: '2px 8px',
                            fontSize: '0.78rem',
                            fontWeight: '700',
                            width: '150px',
                            color: '#92400E',
                            backgroundColor: '#FFFBEB',
                            outline: 'none'
                          }}
                        />
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>

            {/* Items details list */}
            <div style={{ marginBottom: '1.5rem' }}>
              <div style={{ fontSize: '0.8rem', fontWeight: 800, color: '#64748B', letterSpacing: '0.05em', marginBottom: '0.5rem', textTransform: 'uppercase', fontFamily: 'var(--font-outfit), sans-serif' }}>
                PRODUCTOS DEL PEDIDO
              </div>
              <div style={{ 
                maxHeight: '380px', 
                overflowY: 'auto', 
                overflowX: 'hidden', 
                border: '1px solid #E2E8F0', 
                borderRadius: '12px',
                backgroundColor: '#FFFFFF'
              }}>
                <table style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.85rem', textAlign: 'left' }}>
                  <thead style={{ position: 'sticky', top: 0, zIndex: 30 }}>
                    <tr style={{ backgroundColor: '#F8FAF9' }}>
                      <th style={{ 
                        position: 'sticky', 
                        top: 0, 
                        zIndex: 30, 
                        padding: '0.75rem 1rem', 
                        backgroundColor: '#F8FAF9', 
                        borderBottom: '2px solid #E2E8F0', 
                        boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                        textAlign: 'left', 
                        fontWeight: 800, 
                        color: '#4B5563', 
                        fontFamily: 'var(--font-outfit), sans-serif' 
                      }}>
                        Producto (Mapeado)
                      </th>
                      <th style={{ 
                        position: 'sticky', 
                        top: 0, 
                        zIndex: 30, 
                        padding: '0.75rem 1rem', 
                        backgroundColor: '#F8FAF9', 
                        borderBottom: '2px solid #E2E8F0', 
                        boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                        textAlign: 'left', 
                        fontWeight: 800, 
                        color: '#4B5563', 
                        fontFamily: 'var(--font-outfit), sans-serif' 
                      }}>
                        Presentación & Atributos
                      </th>
                      <th style={{ 
                        position: 'sticky', 
                        top: 0, 
                        zIndex: 30, 
                        padding: '0.75rem 1rem', 
                        backgroundColor: '#F8FAF9', 
                        borderBottom: '2px solid #E2E8F0', 
                        boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                        textAlign: 'center', 
                        fontWeight: 800, 
                        color: '#4B5563', 
                        fontFamily: 'var(--font-outfit), sans-serif' 
                      }}>
                        Cant. Facturada
                      </th>
                      <th style={{ 
                        position: 'sticky', 
                        top: 0, 
                        zIndex: 30, 
                        padding: '0.75rem 1rem', 
                        backgroundColor: '#F8FAF9', 
                        borderBottom: '2px solid #E2E8F0', 
                        boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                        textAlign: 'right', 
                        fontWeight: 800, 
                        color: '#4B5563', 
                        fontFamily: 'var(--font-outfit), sans-serif' 
                      }}>
                        Precio Unitario
                      </th>
                      <th style={{ 
                        position: 'sticky', 
                        top: 0, 
                        zIndex: 30, 
                        padding: '0.75rem 1rem', 
                        backgroundColor: '#F8FAF9', 
                        borderBottom: '2px solid #E2E8F0', 
                        boxShadow: '0 1px 2px rgba(0,0,0,0.05)',
                        textAlign: 'right', 
                        fontWeight: 800, 
                        color: '#4B5563', 
                        fontFamily: 'var(--font-outfit), sans-serif' 
                      }}>
                        Subtotal
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {editableItems.filter(item => !item.isDeleted).map((item: any, idx: number) => {
                      if (!item.matched_product_id) return null;
                      const prod = productByIdMap.get(item.matched_product_id);
                      const qty = parseFloat(item.quantity?.toString() || '0');
                      const baseUnit = item.unit || prod?.unit_of_measure || 'Kg';
                      const unitPrice = prod ? (contractPrices[prod.id] !== undefined && contractPrices[prod.id] !== null ? contractPrices[prod.id] : 0) : 0;
                      const lineTotal = unitPrice * qty;
                      const opts = item.selected_options || {};

                      const badges = resolveProductCharacteristicsBadges({
                        variant_label: item.variant_label || opts._physical_instruction,
                        nickname: item.nickname,
                        selected_options: opts,
                        unit: baseUnit,
                        products: prod ? { name: prod.name, unit_of_measure: prod.unit_of_measure } : null,
                        product_name: prod?.name || item.name
                      });

                      const origQty = opts._original_qty !== undefined && opts._original_qty !== null ? opts._original_qty : item.originalQuantity;
                      const origUnit = opts._original_unit || item.originalUnit;
                      const hasDualEquivalence = Boolean(
                        opts._physical_instruction ||
                        (origUnit && origUnit.toLowerCase() !== baseUnit.toLowerCase()) ||
                        (item.conversion_factor && item.conversion_factor !== 1) ||
                        (origQty && Math.abs(origQty - qty) > 0.001)
                      );

                      const explicitOpts = Object.entries(opts).filter(([k, v]) => {
                        if (k.startsWith('_') || !v || typeof v !== 'string') return false;
                        const cleanVal = (v.includes('|') ? v.split('|')[0] : v).trim().toLowerCase();
                        const cleanKey = k.trim().toLowerCase();
                        if (cleanVal === 'estandar' || cleanVal === 'estándar') return false;
                        if (cleanKey.includes('madura') && (cleanVal === 'maduro' || cleanVal === 'madura')) return false;
                        if (prod?.name && isRedundantAttribute(v, prod.name)) return false;
                        return true;
                      });

                      return (
                        <tr key={idx} style={{ borderBottom: '1px solid #F1F5F9', color: '#1E293B' }}>
                          <td style={{ padding: '0.75rem 1rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: '6px' }}>
                              <span style={{ fontWeight: '800', color: '#0D7A57', fontSize: '0.90rem' }}>
                                {prod?.name}
                              </span>
                              {prod && (
                                <span style={{ 
                                  fontSize: '0.72rem', 
                                  fontWeight: '800', 
                                  color: '#2563EB', 
                                  backgroundColor: '#EFF6FF', 
                                  border: '1px solid #BFDBFE', 
                                  padding: '1px 6px', 
                                  borderRadius: '5px' 
                                }}>
                                  ID: {getAccountingIdDisplay(prod)}
                                </span>
                              )}
                            </div>
                            {item.originalName && (
                              <div style={{ fontSize: '0.72rem', color: '#64748B', marginTop: '3px', display: 'flex', alignItems: 'center', gap: '4px' }}>
                                <span style={{ color: '#94A3B8', fontWeight: '600' }}>Doc:</span>
                                <span>{item.originalName}</span>
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '0.75rem 1rem' }}>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', alignItems: 'flex-start' }}>
                              {hasDualEquivalence && (
                                <span style={{
                                  fontSize: '0.74rem',
                                  fontWeight: '800',
                                  color: '#1E40AF',
                                  backgroundColor: '#DBEAFE',
                                  border: '1px solid #93C5FD',
                                  padding: '2px 8px',
                                  borderRadius: '6px',
                                  display: 'inline-flex',
                                  alignItems: 'center',
                                  gap: '4px'
                                }}>
                                  <Package size={12} />
                                  <span>
                                    {opts._physical_instruction || `${formatQuantity(origQty || 1)} ${origUnit || 'Und'} (x ${item.conversion_factor || 1} ${baseUnit})`}
                                  </span>
                                </span>
                              )}

                              {badges.length > 0 && (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                  {badges.map((b, bIdx) => (
                                    <span 
                                      key={bIdx}
                                      style={{
                                        fontSize: '0.70rem',
                                        fontWeight: '800',
                                        color: b.color,
                                        backgroundColor: b.backgroundColor,
                                        border: b.borderColor ? `1px solid ${b.borderColor}` : undefined,
                                        padding: '1px 6px',
                                        borderRadius: '4px'
                                      }}
                                    >
                                      {b.text}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {explicitOpts.length > 0 && badges.length === 0 && !hasDualEquivalence && (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
                                  {explicitOpts.map(([optKey, optVal], oIdx) => (
                                    <span
                                      key={oIdx}
                                      style={{
                                        fontSize: '0.70rem',
                                        fontWeight: '700',
                                        color: '#475569',
                                        backgroundColor: '#F1F5F9',
                                        border: '1px solid #E2E8F0',
                                        padding: '1px 6px',
                                        borderRadius: '4px'
                                      }}
                                    >
                                      {optKey}: {String(optVal)}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {!hasDualEquivalence && badges.length === 0 && explicitOpts.length === 0 && (
                                <span style={{ fontSize: '0.72rem', color: '#94A3B8', fontStyle: 'italic' }}>
                                  Estándar
                                </span>
                              )}
                            </div>
                          </td>
                          <td style={{ padding: '0.75rem 1rem', textAlign: 'center' }}>
                            <div style={{ display: 'inline-flex', alignItems: 'baseline', gap: '3px', backgroundColor: '#F8FAFC', padding: '3px 8px', borderRadius: '6px', border: '1px solid #E2E8F0' }}>
                              <span style={{ fontWeight: '900', color: '#0F172A', fontSize: '0.92rem', fontVariantNumeric: 'tabular-nums' }}>
                                {formatQuantity(qty)}
                              </span>
                              <span style={{ fontSize: '0.72rem', fontWeight: '800', color: '#64748B' }}>
                                {baseUnit}
                              </span>
                            </div>
                            {hasDualEquivalence && (
                              <div style={{ fontSize: '0.68rem', color: '#64748B', fontWeight: '700', marginTop: '2px' }}>
                                ({formatQuantity(origQty || (qty / (item.conversion_factor || 1)))} {origUnit || 'Und'})
                              </div>
                            )}
                          </td>
                          <td style={{ padding: '0.75rem 1rem', textAlign: 'right', fontVariantNumeric: 'tabular-nums' }}>
                            {unitPrice > 0 ? (
                              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end' }}>
                                <span style={{ fontWeight: '800', color: '#1E293B', fontSize: '0.88rem' }}>
                                  {formatMoney(unitPrice)}
                                </span>
                                <span style={{ fontSize: '0.68rem', color: '#64748B', fontWeight: '600' }}>
                                  / {baseUnit}
                                </span>
                              </div>
                            ) : (
                              <span style={{ color: '#DC2626', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', padding: '2px 6px', borderRadius: '4px', fontSize: '0.70rem', fontWeight: '800' }}>
                                SIN PRECIO
                              </span>
                            )}
                          </td>
                          <td style={{ padding: '0.75rem 1rem', textAlign: 'right', fontWeight: '900', color: '#0D7A57', fontSize: '0.92rem', fontVariantNumeric: 'tabular-nums' }}>
                            {lineTotal > 0 ? (
                              formatMoney(lineTotal)
                            ) : (
                              <span style={{ color: '#DC2626', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', padding: '2px 6px', borderRadius: '4px', fontSize: '0.70rem', fontWeight: '800' }}>
                                $0
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                    <tr style={{ backgroundColor: '#F8FAF9', borderTop: '2px solid #CBD5E1', fontWeight: 'bold', fontSize: '0.95rem', color: THEME.colors.textMain }}>
                      <td colSpan={4} style={{ padding: '0.85rem 1.2rem', textAlign: 'right', fontFamily: 'var(--font-outfit), sans-serif', fontWeight: 800, color: '#475569', fontSize: '0.88rem' }}>
                        VALOR TOTAL DEL PEDIDO
                      </td>
                      <td style={{ padding: '0.85rem 1.2rem', textAlign: 'right', color: THEME.colors.primary, fontSize: '1.25rem', fontWeight: 900, fontFamily: 'var(--font-outfit), sans-serif', fontVariantNumeric: 'tabular-nums' }}>
                        {formatMoney(totalValue)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Delivery Date */}
            <div style={{ marginBottom: '1.5rem' }}>
              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                  <label style={{ fontSize: '0.8rem', fontWeight: 800, color: '#4B5563', fontFamily: 'var(--font-outfit), sans-serif' }}>
                    FECHA DE ENTREGA:
                  </label>
                  {matchedProfile?.logistics_data?.allowed_days && matchedProfile.logistics_data.allowed_days.length > 0 && (
                    <span style={{ fontSize: '0.72rem', color: '#0369A1', fontWeight: 700 }}>
                      Días habituales: {matchedProfile.logistics_data.allowed_days.map((d: number) => ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'][d === 7 ? 0 : d]).join(', ')}
                    </span>
                  )}
                </div>
                <div style={{
                  position: 'relative',
                  display: 'flex',
                  alignItems: 'center',
                  backgroundColor: '#FFFFFF',
                  border: `1.5px solid ${THEME.colors.border}`,
                  borderRadius: '10px',
                  padding: '0.65rem 0.9rem',
                  gap: '10px',
                  cursor: 'pointer'
                }} onClick={(e) => {
                  const input = e.currentTarget.querySelector('input[type="date"]') as any;
                  if (input && typeof input.showPicker === 'function') input.showPicker();
                }}>
                  <Calendar size={18} color="#0D7A57" />
                  <input 
                    type="date" 
                    min={minDeliveryDate}
                    value={deliveryDate} 
                    onChange={(e) => {
                      const newDate = e.target.value;
                      if (!newDate) return;
                      if (newDate < minDeliveryDate && cutoffSettings.enabled) {
                        showToast(`Fecha no permitida: Debe ser igual o posterior a ${minDeliveryDate}.`, 'error');
                        setDeliveryDate(minDeliveryDate);
                        return;
                      }
                      const check = isValidDeliveryDate(newDate, cutoffSettings.allowSundays, cutoffSettings.allowHolidays, cutoffSettings.vacationConfig);
                      if (!check.valid) {
                        showToast(`${check.reason || 'Día no habilitado para entregas.'}`, 'error');
                        const nextV = getNextValidDeliveryDate(newDate, cutoffSettings.allowSundays, cutoffSettings.allowHolidays, cutoffSettings.vacationConfig);
                        setDeliveryDate(formatDateToYYYYMMDD(nextV));
                        return;
                      }
                      setDeliveryDate(newDate);
                    }} 
                    style={{ flex: 1, border: 'none', background: 'transparent', outline: 'none', fontSize: '0.92rem', fontWeight: 700, color: '#0F172A', cursor: 'pointer' }}
                  />
                  <span style={{ fontSize: '0.8rem', fontWeight: '700', color: '#059669', backgroundColor: '#ECFDF5', padding: '2px 8px', borderRadius: '6px' }}>
                    {formatDeliveryDateLabel(deliveryDate)}
                  </span>
                </div>

                {/* Píldoras de Fechas Disponibles Próximas */}
                {(() => {
                  const quickDates: { dateStr: string; label: string; isAllowed: boolean; isTomorrow: boolean }[] = [];
                  const allowed = matchedProfile?.logistics_data?.allowed_days || matchedProfile?.logistics_data?.days || [];
                  const jDays = allowed.map((d: number) => d === 7 ? 0 : d);
                  
                  const todayStr = getBogotaDateString();
                  
                  for (let offset = 1; offset <= 7; offset++) {
                    const dStr = addBogotaDays(todayStr, offset);
                    const dayOfWeek = parseBogotaDate(dStr).getUTCDay();
                    const isAllowed = jDays.length === 0 || jDays.includes(dayOfWeek);
                    const isTom = offset === 1;
                    
                    if (isAllowed || isTom) {
                      const fmt = formatBogotaDate(dStr, { weekday: 'short', day: 'numeric', month: 'short' }).replace('.', '');
                      quickDates.push({
                        dateStr: dStr,
                        label: isTom ? `Mañana (${fmt})` : fmt,
                        isAllowed,
                        isTomorrow: isTom
                      });
                    }
                  }

                  return quickDates.length > 0 ? (
                    <div style={{ marginTop: '0.6rem', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                      <span style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 700 }}>Fechas disponibles:</span>
                      {quickDates.map((q) => {
                        const isSelected = deliveryDate === q.dateStr;
                        return (
                          <button
                            key={q.dateStr}
                            type="button"
                            onClick={() => setDeliveryDate(q.dateStr)}
                            style={{
                              backgroundColor: isSelected ? '#0D7A57' : (q.isTomorrow ? '#F0FDF4' : '#F8FAFC'),
                              color: isSelected ? '#FFFFFF' : (q.isTomorrow ? '#166534' : '#334155'),
                              border: isSelected ? '1.5px solid #0D7A57' : (q.isTomorrow ? '1.5px solid #86EFAC' : '1px solid #CBD5E1'),
                              padding: '3px 9px',
                              borderRadius: '6px',
                              fontSize: '0.75rem',
                              fontWeight: isSelected ? 800 : 700,
                              cursor: 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '4px',
                              transition: 'all 0.15s ease'
                            }}
                          >
                            {isSelected && <Check size={11} />}
                            {q.label}
                          </button>
                        );
                      })}
                    </div>
                  ) : null;
                })()}
              </div>
            </div>

            {/* Confirmation Email Option */}
            {/* Confirmation Email & Novedades Options */}
            <div style={{ marginBottom: '1.5rem', display: 'flex', flexDirection: 'column', gap: '0.75rem' }}>
              <div 
                style={{
                  backgroundColor: sendConfirmationEmail ? '#F0FDF4' : '#F8FAF9',
                  border: `1.5px solid ${sendConfirmationEmail ? '#86EFAC' : '#E2E8F0'}`,
                  borderRadius: '12px',
                  padding: '1rem 1.25rem',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '12px',
                  cursor: 'pointer',
                  transition: 'all 0.15s ease'
                }}
                onClick={() => {
                  const newVal = !sendConfirmationEmail;
                  setSendConfirmationEmail(newVal);
                  if (!newVal) setNotifyClientOfModifications(false);
                }}
              >
                <input 
                  type="checkbox" 
                  checked={sendConfirmationEmail} 
                  onChange={() => {}} 
                  style={{ width: '20px', height: '20px', cursor: 'pointer', accentColor: THEME.colors.primary }}
                />
                <div>
                  <div style={{ fontSize: '0.9rem', fontWeight: '800', color: sendConfirmationEmail ? '#065F46' : '#4B5563', marginBottom: '2px', fontFamily: 'var(--font-outfit), sans-serif' }}>
                    Enviar correo de confirmación al cliente
                  </div>
                  <div style={{ fontSize: '0.75rem', color: sendConfirmationEmail ? '#047857' : '#9CA3AF', fontWeight: '600' }}>
                    {sendConfirmationEmail 
                      ? 'Se enviará el correo al cliente con el resumen y estado final de los productos aprobados.' 
                      : 'No se notificará al cliente sobre la creación de este pedido.'}
                  </div>
                </div>
              </div>

              {isInvoiceModified() && sendConfirmationEmail && (
                <div 
                  style={{
                    backgroundColor: notifyClientOfModifications ? '#FFFBEB' : '#F8FAFC',
                    border: `1.5px solid ${notifyClientOfModifications ? '#FCD34D' : '#E2E8F0'}`,
                    borderRadius: '12px',
                    padding: '0.9rem 1.25rem',
                    display: 'flex',
                    alignItems: 'flex-start',
                    gap: '12px',
                    cursor: 'pointer',
                    transition: 'all 0.15s ease'
                  }}
                  onClick={() => setNotifyClientOfModifications(!notifyClientOfModifications)}
                >
                  <input 
                    type="checkbox" 
                    id="chk-notify-modifications"
                    checked={notifyClientOfModifications} 
                    onChange={() => {}} 
                    style={{ width: '18px', height: '18px', cursor: 'pointer', marginTop: '2px', accentColor: '#D97706' }}
                  />
                  <div>
                    <div style={{ fontSize: '0.86rem', fontWeight: '800', color: notifyClientOfModifications ? '#92400E' : '#334155' }}>
                      Notificar novedades / faltantes de existencias al cliente
                    </div>
                    <div style={{ fontSize: '0.75rem', color: notifyClientOfModifications ? '#B45309' : '#64748B', marginTop: '2px', lineHeight: '1.4' }}>
                      {notifyClientOfModifications
                        ? 'Activado: El correo incluirá un apartado especial detallando los productos no disponibles o retirados por falta de stock.'
                        : 'Desactivado (Recomendado si fue una corrección interna): El cliente recibirá su confirmación limpia solo con los productos aprobados, sin avisarle de ningún error o borrado de digitación.'}
                    </div>
                  </div>
                </div>
              )}

              {(() => {
                const isStrictClosedAgreement = !allowOffAgreementPurchases && agreementProductIds.size > 0;
                const forbiddenOffAgreementModal = isStrictClosedAgreement
                  ? editableItems.filter(itm => !itm.isDeleted && itm.matched_product_id && !agreementProductIds.has(itm.matched_product_id))
                  : [];

                if (forbiddenOffAgreementModal.length > 0) {
                  const forbiddenNames = forbiddenOffAgreementModal.map(i => products.find(p => p.id === i.matched_product_id)?.name || i.originalName).join(', ');
                  return (
                    <div
                      style={{
                        backgroundColor: '#FEF2F2',
                        border: '2px solid #DC2626',
                        borderRadius: '12px',
                        padding: '1rem 1.25rem',
                        marginTop: '0.5rem'
                      }}
                    >
                      <div style={{ fontSize: '0.86rem', fontWeight: '800', color: '#991B1B' }}>
                        Acuerdo Cerrado (Solo Convenio) — Despacho Bloqueado ({forbiddenOffAgreementModal.length})
                      </div>
                      <div style={{ fontSize: '0.78rem', color: '#B91C1C', marginTop: '4px', lineHeight: '1.4' }}>
                        <strong>Productos fuera de acuerdo:</strong> {forbiddenNames}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: '#7F1D1D', marginTop: '4px', lineHeight: '1.4', fontWeight: '600' }}>
                        Este cliente tiene bloqueadas las compras fuera de convenio. Elimina o cambia estos productos por referencias del acuerdo comercial antes de aprobar.
                      </div>
                    </div>
                  );
                }

                const unpricedItemsInModal = editableItems.filter(itm => !itm.isDeleted && itm.matched_product_id).filter(itm => {
                  const prod = products.find(p => p.id === itm.matched_product_id);
                  if (!prod) return false;
                  const isContractPriceDefined = contractPrices[prod.id] !== undefined && contractPrices[prod.id] !== null;
                  const resolvedPrice = isContractPriceDefined ? Number(contractPrices[prod.id]) : 0;
                  const isExplicitContractZero = isContractPriceDefined && resolvedPrice === 0;
                  return resolvedPrice === 0 && !isExplicitContractZero;
                });

                if (unpricedItemsInModal.length === 0) return null;

                const unpricedNames = unpricedItemsInModal.map(i => i.originalName || products.find(p => p.id === i.matched_product_id)?.name).join(', ');

                return (
                  <div 
                    style={{
                      backgroundColor: allowZeroPriceDispatch ? '#FEF2F2' : '#FFF1F2',
                      border: `1.5px solid ${allowZeroPriceDispatch ? '#DC2626' : '#FCA5A5'}`,
                      borderRadius: '12px',
                      padding: '1rem 1.25rem',
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '12px',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease',
                      marginTop: '0.5rem'
                    }}
                    onClick={() => setAllowZeroPriceDispatch(!allowZeroPriceDispatch)}
                  >
                    <input 
                      type="checkbox" 
                      id="chk-allow-zero-price-dispatch"
                      checked={allowZeroPriceDispatch} 
                      onChange={() => {}} 
                      style={{ width: '18px', height: '18px', cursor: 'pointer', marginTop: '3px', accentColor: '#DC2626' }}
                    />
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '0.86rem', fontWeight: '800', color: '#991B1B', display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <span>Ítems sin precio registrado ({unpricedItemsInModal.length})</span>
                      </div>
                      <div style={{ fontSize: '0.78rem', color: '#B91C1C', marginTop: '2px', lineHeight: '1.4' }}>
                        <strong>Productos afectados:</strong> {unpricedNames}
                      </div>
                      <div style={{ fontSize: '0.75rem', color: allowZeroPriceDispatch ? '#7F1D1D' : '#991B1B', marginTop: '3px', lineHeight: '1.4', fontWeight: allowZeroPriceDispatch ? '700' : '400' }}>
                        {allowZeroPriceDispatch
                          ? 'AUTORIZADO: El pedido pasará a alistamiento con precio $0 COP para no retrasar la entrega física. Se enviará tarea prioritaria al Área Comercial para fijar el precio y Facturación retendrá la emisión fiscal.'
                          : 'Autorizo enviar a alistamiento con precio $0 (Pendiente fijar tarifa comercial).'}
                      </div>
                    </div>
                  </div>
                );
              })()}
            </div>

            {/* Confirm Actions */}
            <div style={{ display: 'flex', gap: '1rem', marginTop: '1.5rem' }}>
              <button
                onClick={() => setShowConfirmModal(false)}
                disabled={confirmingOrder}
                style={{ flex: 1, padding: '0.85rem', borderRadius: '12px', border: `1.5px solid ${THEME.colors.border}`, backgroundColor: 'white', color: '#4B5563', fontWeight: '800', cursor: 'pointer', transition: 'all 0.15s' }}
              >
                Cancelar
              </button>
              <button
                id="btn-confirm-order-final"
                onClick={handleConfirmOrderDirectly}
                disabled={confirmingOrder}
                style={{
                  flex: 2,
                  padding: '0.85rem',
                  borderRadius: '12px',
                  border: 'none',
                  backgroundColor: THEME.colors.primary,
                  color: 'white',
                  fontWeight: '800',
                  fontSize: '0.95rem',
                  fontFamily: 'var(--font-outfit), sans-serif',
                  cursor: confirmingOrder ? 'not-allowed' : 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '8px',
                  boxShadow: '0 4px 14px rgba(13, 122, 87, 0.3)',
                  transition: 'all 0.2s'
                }}
              >
                {confirmingOrder ? 'Procesando Pedido...' : 'CONFIRMAR Y CREAR PEDIDO'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* PRODUCT VARIANT CUSTOM SUB-MODAL */}
      {selectedProductForVariant && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.4)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 20000, // Above revision modal (which is 9999)
          padding: '1rem',
          animation: 'fadeIn 0.2s ease-out'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '20px',
            width: '100%',
            maxWidth: '680px',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
            position: 'relative',
            padding: '1.25rem 1.75rem',
            animation: 'slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1)',
            maxHeight: '90vh',
            overflowY: 'auto'
          }}>
            <button 
              onClick={closeVariantModal}
              style={{
                position: 'absolute',
                top: '1rem',
                right: '1.25rem',
                border: 'none',
                background: '#F1F5F9',
                width: '28px',
                height: '28px',
                borderRadius: '50%',
                cursor: 'pointer',
                color: '#64748B',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                zIndex: 10
              }}
            >
              <X size={18} />
            </button>

            {/* Flex container for header */}
            <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.65rem', borderBottom: '1px solid #F1F5F9', paddingBottom: '0.65rem', flexWrap: 'wrap' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                {selectedProductForVariant.image_url ? (
                  <img 
                    src={selectedProductForVariant.image_url} 
                    alt={selectedProductForVariant.name}
                    style={{ width: '48px', height: '48px', borderRadius: '10px', objectFit: 'cover', boxShadow: '0 2px 6px rgba(0,0,0,0.06)' }}
                  />
                ) : (
                  <div style={{
                    width: '48px',
                    height: '48px',
                    borderRadius: '10px',
                    backgroundColor: '#F3F4F6',
                    border: '1px solid #E5E7EB',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    boxShadow: '0 2px 6px rgba(0,0,0,0.04)'
                  }}>
                    <Package size={22} color="#9CA3AF" />
                  </div>
                )}
                <div>
                  <h3 style={{ fontSize: '1.25rem', fontWeight: '900', color: THEME.colors.textMain, margin: 0, fontFamily: 'var(--font-outfit), sans-serif' }}>{selectedProductForVariant.name}</h3>
                  <p style={{ color: THEME.colors.textSecondary, fontSize: '0.8rem', margin: '2px 0 0 0', fontWeight: '600' }}>
                    Personaliza tu producto:
                  </p>
                </div>
              </div>

              {/* Right side: Helper box with detected information */}
              {(() => {
                const variantRowItem = (selectedRowIdForVariant ? editableItems.find(it => it.id === selectedRowIdForVariant) : null)
                  || (selectedRowForVariant !== null ? editableItems[selectedRowForVariant] : null);
                if (!variantRowItem) return null;
                return (
                <div style={{
                  backgroundColor: '#F8FAFC',
                  border: '1px dashed #CBD5E1',
                  borderRadius: '12px',
                  padding: '0.8rem 1.2rem',
                  textAlign: 'left',
                  fontSize: '0.85rem',
                  color: '#475569',
                  minWidth: '280px',
                  flex: '1 1 auto',
                  maxWidth: '360px'
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px', gap: '8px' }}>
                    <span style={{ fontWeight: '800', color: '#1E293B' }}>Texto detectado:</span>
                    <span style={{ backgroundColor: '#FFFBEB', color: '#B45309', border: '1.5px solid #FBBF24', boxShadow: '0 2px 6px rgba(245, 158, 11, 0.1)', padding: '2px 8px', borderRadius: '6px', fontWeight: '900', fontSize: '0.75rem' }}>
                      {formatDetectedUnit(variantRowItem.originalQuantity !== undefined ? variantRowItem.originalQuantity : variantRowItem.quantity, variantRowItem.originalUnit || 'uds')}
                    </span>
                  </div>
                  <div style={{ fontStyle: 'italic', color: '#64748B', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={variantRowItem.originalName}>
                    &quot;{variantRowItem.originalName}&quot;
                  </div>
                </div>
                );
              })()}
            </div>

            {/* Client notes box */}
            {(() => {
              const exc = clientExceptions.find(e => e.product_id === selectedProductForVariant.id);
              if (!exc) return null;
              return (
                <div style={{
                  backgroundColor: '#FEF3C7',
                  border: '1px solid #FCD34D',
                  borderRadius: '12px',
                  padding: '0.8rem 1.2rem',
                  margin: '0.5rem 0 1.2rem 0',
                  textAlign: 'left',
                  fontSize: '0.8rem',
                  color: '#92400E',
                  lineHeight: '1.4'
                }}>
                  <div style={{ fontWeight: 'bold', marginBottom: '4px', textTransform: 'uppercase', fontSize: '0.7rem', color: '#B45309', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '4px' }}>
                    <Pin size={12} /> REQUERIMIENTOS DEL CLIENTE:
                  </div>
                  {exc.nickname && exc.nickname.trim().toLowerCase() !== selectedProductForVariant.name.trim().toLowerCase() && (
                    <div><strong>Nombre/Alias:</strong> {exc.nickname}</div>
                  )}
                  {exc.picking_note && <div><strong>Nota:</strong> {exc.picking_note}</div>}
                  {exc.delivery_note && <div><strong>Nota Entrega:</strong> {exc.delivery_note}</div>}
                </div>
              );
            })()}

            {/* ACTION BAR */}
            <div style={{
              display: 'flex',
              justifyContent: 'center',
              gap: '12px',
              fontSize: '0.75rem',
              color: '#9CA3AF',
              marginBottom: '1.5rem',
              alignItems: 'center'
            }}>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setVariantConfigProduct(products.find(p => p.id === selectedProductForVariant.id) || selectedProductForVariant)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#4B5563',
                  fontWeight: '700',
                  cursor: 'pointer',
                  padding: 0,
                  fontSize: 'inherit',
                  textDecoration: 'underline',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                <Settings size={12} /> Editar Variantes
              </button>
              <span>|</span>
              <button
                type="button"
                tabIndex={-1}
                onClick={() => setManageConversionsProduct(selectedProductForVariant)}
                style={{
                  background: 'none',
                  border: 'none',
                  color: '#4B5563',
                  fontWeight: '700',
                  cursor: 'pointer',
                  padding: 0,
                  fontSize: 'inherit',
                  textDecoration: 'underline',
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px'
                }}
              >
                <Scale size={12} /> Editar Equivalencias
              </button>
            </div>

            {/* Options Rendering */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
            {(() => {
              const rawEmailOpts: any[] = (selectedProductForVariant.options_config || [])
                .filter((opt: any) => {
                  const optName = (opt.name || '').toLowerCase();
                  if (optName.includes('tamaño') || optName.includes('tamano')) return false;
                  return true;
                })
                .map((opt: any) => {
                  if (opt.name && opt.name.toLowerCase().trim() === 'gramaje frutas') {
                    return { ...opt, name: 'Gramaje' };
                  }
                  return opt;
                });

              // Ordenar: Presentación primero (0), Gramaje segundo (1), resto A-Z
              const normalizedEmailOptions = rawEmailOpts
                .slice()
                .sort((a: any, b: any) => {
                  const nameA = (a.name || '').toLowerCase();
                  const nameB = (b.name || '').toLowerCase();
                  const isPresA = nameA.includes('presentaci') || nameA.includes('unidad');
                  const isPresB = nameB.includes('presentaci') || nameB.includes('unidad');
                  if (isPresA && !isPresB) return -1;
                  if (!isPresA && isPresB) return 1;

                  const isGramA = nameA.includes('gramaje');
                  const isGramB = nameB.includes('gramaje');
                  if (isGramA && !isGramB) return -1;
                  if (!isGramA && isGramB) return 1;

                  return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
                })
                .map((opt: any) => {
                  const isGram = (opt.name || '').toLowerCase().includes('gramaje');
                  if (isGram) {
                    const values = opt.values || [];
                    const hasStd = values.some((v: string) => v.toLowerCase().includes('estandar') || v.toLowerCase().includes('estándar'));
                    if (!hasStd) {
                      return { ...opt, values: ['Estándar', ...values] };
                    }
                  }
                  // SDD v1.9.177 / v1.9.305 (Escenario 324): Retiro canónico de "Maduro" y "Madura" en toma de pedidos B2B
                  const isRipeness = (opt.name || '').toLowerCase().includes('madura');
                  if (isRipeness) {
                    const filteredValues = (opt.values || []).filter((v: string) => {
                      const clean = (v.includes('|') ? v.split('|')[0] : v).toLowerCase().trim();
                      return clean !== 'maduro' && clean !== 'madura';
                    });
                    return { ...opt, values: filteredValues };
                  }
                  return opt;
                })
                .filter((opt: any) => opt.values && opt.values.length > 0);

              const baseUnitLower = (selectedProductForVariant.unit_of_measure || 'Kg').toLowerCase();
              const isKgProduct = baseUnitLower === 'kg' || baseUnitLower === 'kilo' || baseUnitLower === 'kilogramo';
              const presOpt = normalizedEmailOptions.find((o: any) => o.name.toLowerCase().includes('presentaci') || o.name.toLowerCase().includes('unidad'));
              const currentPresVal = presOpt ? (selectedOptions[presOpt.name] !== undefined && selectedOptions[presOpt.name] !== '' ? selectedOptions[presOpt.name] : (isKgProduct ? 'Kg' : (presOpt.values?.[0] || ''))) : '';
              const cleanPres = (currentPresVal.includes('|') ? currentPresVal.split('|')[0] : currentPresVal).trim().toLowerCase();
              const isPresKg = cleanPres === 'kg' || cleanPres === 'kilo' || cleanPres === 'kilogramo' || cleanPres === baseUnitLower;

              return normalizedEmailOptions.map((opt: any, index: number, filteredOpts: any[]) => {
                const isPresentation = opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad');
                const isGram = opt.name.toLowerCase().includes('gramaje');

                // POKA-YOKE CONDICIONAL: Si es Gramaje y la presentación NO es Kg, ocultar Gramaje!
                if (isGram && !isPresKg) {
                  return null;
                }

                const kgValInOpt = isPresentation ? ((opt.values || []).find((v: string) => {
                  const clean = (v.includes('|') ? v.split('|')[0] : v).trim().toLowerCase();
                  return clean === 'kg' || clean === 'kilo' || clean === 'kilogramo';
                }) || (isKgProduct ? 'Kg' : (opt.values?.[0] || ''))) : '';

                const defaultVal = isPresentation ? kgValInOpt : (isGram ? 'Estándar' : '');
                const selectVal = selectedOptions[opt.name] !== undefined && selectedOptions[opt.name] !== '' ? selectedOptions[opt.name] : defaultVal;

                return (
                  <div key={opt.name} style={{ marginBottom: '0.25rem', textAlign: 'left' }}>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      {opt.name}
                    </label>
                    <select
                      id={`modal-select-${index}`}
                      tabIndex={index + 1}
                      value={selectVal}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSelectedOptions(prev => {
                          const next = { ...prev, [opt.name]: val };
                          if (isPresentation) {
                            const cleanUnit = val.includes('|') ? val.split('|')[0] : val;
                            const defaultUnit = selectedProductForVariant.unit_of_measure || 'Kg';
                            const isKgSel = cleanUnit.toLowerCase() === 'kg' || cleanUnit.toLowerCase() === 'kilo' || cleanUnit.toLowerCase() === defaultUnit.toLowerCase();
                            if (!isKgSel) {
                              Object.keys(next).forEach(k => {
                                if (k.toLowerCase().includes('gramaje')) delete next[k];
                              });
                            }
                          }
                          return next;
                        });
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault();
                          if (index < filteredOpts.length - 1) {
                            const nextSelect = document.getElementById(`modal-select-${index + 1}`);
                            if (nextSelect) nextSelect.focus();
                          } else {
                            const qtyInput = document.getElementById('modal-qty-input');
                            if (qtyInput) {
                              qtyInput.focus();
                              (qtyInput as HTMLInputElement).select();
                            }
                          }
                        }
                      }}
                      style={{
                        width: '100%',
                        padding: '0.8rem',
                        border: '2px solid #E2E8F0',
                        borderRadius: '10px',
                        fontSize: '1rem',
                        backgroundColor: '#F9FAFB',
                        outline: 'none',
                        transition: 'all 0.2s ease-in-out'
                      }}
                      onFocus={(e) => {
                        e.target.style.borderColor = '#3B82F6';
                        e.target.style.backgroundColor = 'white';
                        e.target.style.boxShadow = '0 0 0 3px rgba(59, 130, 246, 0.15)';
                      }}
                      onBlur={(e) => {
                        e.target.style.borderColor = '#E2E8F0';
                        e.target.style.backgroundColor = '#F9FAFB';
                        e.target.style.boxShadow = 'none';
                      }}
                    >
                      {!isPresentation && <option value="">Seleccionar {opt.name}...</option>}
                      {opt.values?.map((val: string) => (
                        <option key={val} value={val}>{val}</option>
                      ))}
                    </select>
                  </div>
                );
              });
            })()}
            </div>

            {/* Quantity & Unit select grid */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', margin: '0.75rem 0', textAlign: 'left' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                  Cantidad
                </label>
                <input
                  id="modal-qty-input"
                  autoComplete="off"
                  tabIndex={(selectedProductForVariant.options_config?.length || 0) + 1}
                  type="text"
                  value={variantQuantity}
                  onChange={(e) => {
                    setVariantQuantity(e.target.value);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === '.' || e.key === ',') {
                      e.preventDefault();
                      const input = e.currentTarget;
                      const start = input.selectionStart ?? 0;
                      const end = input.selectionEnd ?? 0;
                      const val = input.value;
                      const newVal = val.substring(0, start) + ',' + val.substring(end);
                      setVariantQuantity(newVal);
                      
                      setTimeout(() => {
                        input.setSelectionRange(start + 1, start + 1);
                      }, 10);
                    } else if (e.key === 'Enter') {
                      e.preventDefault();
                      confirmVariantAdd();
                    } else if (e.key === 'Tab' && !e.shiftKey) {
                      e.preventDefault();
                      const addBtn = document.getElementById('modal-add-button');
                      if (addBtn) addBtn.focus();
                    }
                  }}
                  style={{
                    width: '100%',
                    padding: '0.7rem 0.8rem',
                    borderRadius: '10px',
                    border: '2px solid #E2E8F0',
                    fontWeight: '700',
                    fontSize: '1.1rem',
                    textAlign: 'center',
                    outline: 'none',
                    backgroundColor: '#F9FAFB',
                    transition: 'all 0.2s ease-in-out'
                  }}
                  onFocus={(e) => {
                    e.target.style.borderColor = '#3B82F6';
                    e.target.style.boxShadow = '0 0 0 3px rgba(59, 130, 246, 0.15)';
                    e.target.select();
                  }}
                  onBlur={(e) => {
                    e.target.style.borderColor = '#E2E8F0';
                    e.target.style.boxShadow = 'none';
                  }}
                />
              </div>

              <div>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                  <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', margin: 0 }}>
                    Unidad de Medida
                  </label>
                  {(() => {
                    const parsedQty = parseQuantity(variantQuantity) || 0;
                    const isProdKg = isKgUnitName(selectedProductForVariant.unit_of_measure || 'Kg');
                    const nominalBaseWeight = !isProdKg && selectedProductForVariant.weight_kg && Number(selectedProductForVariant.weight_kg) > 0
                        ? Number(selectedProductForVariant.weight_kg)
                        : 1;
                    const factor = selectedConversionFactor || nominalBaseWeight;
                    const calcTotalKg = parsedQty * factor;
                    const selectedGramajeVal = selectedOptions['Gramaje'] || selectedOptions['Gramaje frutas'] || '';
                    let pieceWeightGr = 0;
                    if (selectedGramajeVal && selectedGramajeVal.toLowerCase() !== 'estándar' && selectedGramajeVal.toLowerCase() !== 'estandar') {
                      const mg = String(selectedGramajeVal).match(/(\d+)\s*(?:gr|g)?/i);
                      if (mg) pieceWeightGr = parseInt(mg[1], 10);
                    }
                    const presVal = (selectedOptions['Presentación'] || selectedOptions['Presentacion'] || '').trim();
                    const isPresKg = !presVal || isKgUnitName(presVal.includes('|') ? presVal.split('|')[0] : presVal);
                    const approxUnits = pieceWeightGr > 0 ? Math.round(calcTotalKg / (pieceWeightGr / 1000)) : 0;

                    if (parsedQty > 0 && factor > 0) {
                      return (
                        <span style={{
                          backgroundColor: '#ECFDF5',
                          color: '#065F46',
                          border: '1px solid #A7F3D0',
                          padding: '2px 8px',
                          borderRadius: '12px',
                          fontSize: '0.75rem',
                          fontWeight: '800',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
                        }}>
                          <Scale size={13} style={{ color: '#059669' }} />
                          <span>
                            {pieceWeightGr > 0 && isPresKg
                              ? `Total: ${formatWeightKg(calcTotalKg)} kg (~${approxUnits} und de ${pieceWeightGr} gr)`
                              : `Total: ${formatWeightKg(calcTotalKg)} kg`}
                          </span>
                        </span>
                      );
                    }
                    return null;
                  })()}
                </div>
                {(() => {
                  const matched = optionsList.find(o => o.unit.toLowerCase() === selectedUnit.toLowerCase());
                  const baseUnit = selectedProductForVariant.unit_of_measure || 'Kg';
                  let displayLabel = matched ? matched.label : (selectedConversionFactor !== 1 ? `${selectedUnit} (${selectedConversionFactor} ${baseUnit})` : `${selectedUnit || baseUnit} (Base)`);
                  return (
                    <div 
                      tabIndex={-1}
                      style={{
                        width: '100%',
                        padding: '0.75rem 0.9rem',
                        borderRadius: '10px',
                        border: '2px solid #E2E8F0',
                        fontWeight: '800',
                        fontSize: '1rem',
                        backgroundColor: '#F8FAFC',
                        color: '#1E293B',
                        textAlign: 'center',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        gap: '8px',
                        userSelect: 'none',
                        boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.02)'
                      }}
                    >
                      <Scale size={16} color="#64748B" />
                      <span>{displayLabel}</span>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Footer buttons */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', marginTop: '1.5rem' }}>
              <button 
                tabIndex={(selectedProductForVariant.options_config?.length || 0) + 4}
                onClick={() => {
                  const idx = selectedRowForVariant;
                  setSelectedProductForVariant(null);
                  setSelectedRowForVariant(null);
                  if (idx !== null) {
                    setTimeout(() => {
                      const currentInput = productInputRefs.current[idx];
                      if (currentInput) {
                        currentInput.focus();
                        currentInput.select();
                      }
                    }, 80);
                  }
                }}
                style={{ padding: '12px', borderRadius: '12px', border: '1px solid #CBD5E1', backgroundColor: 'white', fontWeight: '700', color: '#64748B', cursor: 'pointer' }}
              >
                Cancelar
              </button>
              <button 
                id="modal-add-button"
                tabIndex={(selectedProductForVariant.options_config?.length || 0) + 3}
                onClick={confirmVariantAdd}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Tab') {
                    e.preventDefault();
                    confirmVariantAdd();
                  }
                }}
                style={{ padding: '12px', borderRadius: '12px', border: 'none', backgroundColor: '#059669', color: 'white', fontWeight: '800', cursor: 'pointer', boxShadow: '0 4px 6px -1px rgba(5, 150, 105, 0.2)' }}
              >
                Agregar
              </button>
            </div>
          </div>
        </div>
      )}

      {toast && (
        <div style={{
          position: 'fixed',
          top: '20px',
          right: '20px',
          backgroundColor: toast.type === 'success' ? 'rgba(6, 78, 59, 0.95)' : toast.type === 'error' ? 'rgba(153, 27, 27, 0.95)' : 'rgba(30, 41, 59, 0.95)',
          backdropFilter: 'blur(8px)',
          color: 'white',
          padding: '1rem 1.5rem',
          borderRadius: '16px',
          boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.1), 0 10px 10px -5px rgba(0, 0, 0, 0.04)',
          zIndex: 99999,
          display: 'flex',
          alignItems: 'center',
          gap: '12px',
          maxWidth: '400px',
          animation: 'slideIn 0.3s cubic-bezier(0.16, 1, 0.3, 1) forwards',
          border: `1px solid ${toast.type === 'success' ? '#059669' : toast.type === 'error' ? '#EF4444' : '#475569'}`
        }}>
          <style>{`
            @keyframes slideIn {
              from { transform: translateY(-20px) scale(0.95); opacity: 0; }
              to { transform: translateY(0) scale(1); opacity: 1; }
            }
          `}</style>
          <div style={{ flexShrink: 0 }}>
            {toast.type === 'success' && <Check size={20} />}
            {toast.type === 'error' && <AlertTriangle size={20} />}
            {toast.type === 'info' && <Info size={20} />}
          </div>
          <div style={{ fontSize: '0.95rem', fontWeight: 700, lineHeight: 1.4 }}>
            {toast.message}
          </div>
          <button 
            onClick={() => setToast(null)}
            style={{
              background: 'none',
              border: 'none',
              color: 'rgba(255, 255, 255, 0.6)',
              cursor: 'pointer',
              marginLeft: 'auto',
              padding: '4px',
              display: 'flex',
              alignItems: 'center'
            }}
          >
            <X size={16} />
          </button>
        </div>
      )}

      {/* SHORTCUTS MANUAL MODAL */}
      {showShortcuts && (
        <div style={{
          position: 'fixed',
          top: 0, left: 0, right: 0, bottom: 0,
          backgroundColor: 'rgba(15, 23, 42, 0.4)',
          backdropFilter: 'blur(4px)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          zIndex: 9999,
          padding: '1rem',
          animation: 'fadeIn 0.2s ease-out'
        }}>
          <div style={{
            backgroundColor: 'white',
            borderRadius: '16px',
            width: '100%',
            maxWidth: '500px',
            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
            overflow: 'hidden',
            animation: 'slideUp 0.3s cubic-bezier(0.16, 1, 0.3, 1)'
          }}>
            <div style={{ padding: '1.5rem', borderBottom: '1px solid #E5E7EB', display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#FAFAFA' }}>
              <h2 style={{ margin: 0, fontSize: '1.25rem', fontWeight: 800, color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px' }}>
                <Keyboard size={24} color={THEME.colors.primary} /> Manual de Atajos
              </h2>
              <button 
                onClick={() => setShowShortcuts(false)}
                style={{ background: 'none', border: 'none', cursor: 'pointer', color: THEME.colors.textSecondary, display: 'flex', padding: '4px' }}
              >
                <X size={20} />
              </button>
            </div>
            
            <div style={{ padding: '1.5rem' }}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem' }}>
                
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.75rem', borderBottom: `1px solid ${THEME.colors.border}` }}>
                  <span style={{ fontSize: '0.95rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>Cerrar ventanas y modales</span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: THEME.colors.textMain, boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>Esc</kbd>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.75rem', borderBottom: `1px solid ${THEME.colors.border}` }}>
                  <span style={{ fontSize: '0.95rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>Abrir este manual</span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: THEME.colors.textMain, boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>Shift</kbd>
                    <span style={{ color: THEME.colors.textSecondary }}>+</span>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: THEME.colors.textMain, boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>?</kbd>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.75rem', borderBottom: `1px solid ${THEME.colors.border}` }}>
                  <span style={{ fontSize: '0.95rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>Aprobar y procesar pedido</span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: THEME.colors.textMain, boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>Ctrl</kbd>
                    <span style={{ color: THEME.colors.textSecondary }}>+</span>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: THEME.colors.textMain, boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>Enter</kbd>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.75rem', borderBottom: `1px solid ${THEME.colors.border}` }}>
                  <span style={{ fontSize: '0.95rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>Rechazar/Eliminar selección masiva</span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: '#EF4444', boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>Supr / Del</kbd>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.75rem', borderBottom: `1px solid ${THEME.colors.border}` }}>
                  <span style={{ fontSize: '0.95rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>Buscar pedido</span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: THEME.colors.textMain, boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>Ctrl</kbd>
                    <span style={{ color: THEME.colors.textSecondary }}>+</span>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: THEME.colors.textMain, boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>F</kbd>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingBottom: '0.75rem', borderBottom: `1px solid ${THEME.colors.border}` }}>
                  <span style={{ fontSize: '0.95rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>Modificar pedido actual</span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: THEME.colors.textMain, boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>Ctrl</kbd>
                    <span style={{ color: THEME.colors.textSecondary }}>+</span>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: THEME.colors.textMain, boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>E</kbd>
                  </div>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <span style={{ fontSize: '0.95rem', color: THEME.colors.textSecondary, fontWeight: 600 }}>Rechazar pedido actual</span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: '#EF4444', boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>Ctrl</kbd>
                    <span style={{ color: THEME.colors.textSecondary }}>+</span>
                    <kbd style={{ backgroundColor: THEME.colors.background, border: `1px solid ${THEME.colors.border}`, borderRadius: '4px', padding: '2px 8px', fontSize: '0.8rem', fontWeight: 700, color: '#EF4444', boxShadow: '0 1px 1px rgba(0,0,0,0.1)' }}>Retroceso (Back)</kbd>
                  </div>
                </div>

              </div>
            </div>
            
            <div style={{ padding: '1rem 1.5rem', backgroundColor: '#F9FAFB', display: 'flex', justifyContent: 'center' }}>
              <button 
                onClick={() => setShowShortcuts(false)}
                style={{
                  backgroundColor: THEME.colors.primary, color: 'white', border: 'none', borderRadius: '8px', padding: '0.6rem 2rem', fontSize: '0.9rem', fontWeight: 700, cursor: 'pointer', boxShadow: `0 2px 4px ${THEME.colors.primary}33`
                }}
              >
                Entendido
              </button>
            </div>
          </div>
        </div>
      )}
      <ProductsDatalist products={products} />

      {/* --- CONVERSIONS MANAGEMENT MODAL --- */}
      {manageConversionsProduct && (() => {
          const productConvs = conversions.filter(c => c.product_id === manageConversionsProduct.id);
          const DYNAMIC_UNITS = [
              'Unidad', 'Lata', 'Bandeja', 'Atado', 'Malla', 'Caja', 'Bolsa', 
              'Saco', 'Canastilla', 'Libras', 'Gramos', 'Kilos', 'Paquete', 'Bloque'
          ];

          const handleDelete = async (id: string) => {
              const { error } = await supabase
                  .from('product_conversions')
                  .delete()
                  .eq('id', id);
              if (!error) {
                  setConversions(prev => prev.filter(c => c.id !== id));
                  
                  // Trigger local storage for cross-tab sync (same browser)
                  localStorage.setItem('conversions_changed', Date.now().toString());
                  
                  // Trigger Supabase broadcast for cross-device sync
                  const chan = supabase.channel('master_conversions_changes');
                  chan.subscribe((status) => {
                      if (status === 'SUBSCRIBED') {
                          chan.send({ type: 'broadcast', event: 'conversion_update', payload: { action: 'refresh' } }).then(() => supabase.removeChannel(chan));
                      }
                  });
              }
          };

          const handleAdd = async () => {
              const qty1Input = document.getElementById('new-conv-qty-1') as HTMLInputElement;
              const unit1Input = document.getElementById('new-conv-unit-1') as HTMLSelectElement;
              const qty2Input = document.getElementById('new-conv-qty-2') as HTMLInputElement;

              if (!qty1Input || !unit1Input || !qty2Input) return;

              const qty1 = parseFloat(qty1Input.value);
              const unit1 = unit1Input.value;
              const qty2 = parseFloat(qty2Input.value);

              if (!unit1) {
                  alert('Por favor, selecciona una unidad de origen.');
                  return;
              }
              if (isNaN(qty1) || qty1 <= 0 || isNaN(qty2) || qty2 <= 0) {
                  alert('Las cantidades deben ser válidas y mayores a cero.');
                  return;
              }

              const factor = qty2 / qty1;
              const toUnit = manageConversionsProduct.unit_of_measure || 'Kg';
              if (normalizeCanonicalUnit(unit1) === normalizeCanonicalUnit(toUnit) && Math.abs(factor - 1) > 0.0001) {
                  alert(`No se puede crear una conversión de "${unit1}" a "${toUnit}" con factor ${factor}. Unidades idénticas siempre equivalen 1:1.`);
                  return;
              }

              const { data, error } = await supabase
                  .from('product_conversions')
                  .insert([{
                      product_id: manageConversionsProduct.id,
                      from_unit: unit1,
                      to_unit: toUnit,
                      conversion_factor: factor
                  }])
                  .select();

              if (!error && data && data.length > 0) {
                  setConversions(prev => [...prev, data[0]]);
                  qty1Input.value = '1';
                  unit1Input.value = '';
                  qty2Input.value = '';
                  
                  // Trigger local storage for cross-tab sync (same browser)
                  localStorage.setItem('conversions_changed', Date.now().toString());
                  
                  // Trigger Supabase broadcast for cross-device sync
                  const chan = supabase.channel('master_conversions_changes');
                  chan.subscribe((status) => {
                      if (status === 'SUBSCRIBED') {
                          chan.send({ type: 'broadcast', event: 'conversion_update', payload: { action: 'refresh' } }).then(() => supabase.removeChannel(chan));
                      }
                  });
              } else {
                  alert('Ocurrió un error al guardar la equivalencia.');
              }
          };

          return (
              <div style={{
                  position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
                  backgroundColor: 'rgba(0,0,0,0.6)', display: 'flex', alignItems: 'center', justifyContent: 'center',
                  zIndex: 25000, backdropFilter: 'blur(3px)'
              }} onClick={() => setManageConversionsProduct(null)}>

                  <div
                      style={{ backgroundColor: 'white', padding: '2.5rem', borderRadius: '24px', width: '95%', maxWidth: '550px', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.15)', textAlign: 'center' }}
                      onClick={e => e.stopPropagation()} // Prevent close
                  >
                      <header style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '1.5rem', alignItems: 'center' }}>
                          <div style={{ textAlign: 'left' }}>
                              <h3 style={{ margin: 0, fontSize: '1.4rem', fontWeight: '900', color: THEME.colors.textMain, display: 'flex', alignItems: 'center', gap: '8px', fontFamily: 'var(--font-outfit), sans-serif' }}>
                                  <Scale size={20} color={THEME.colors.primary} /> Equivalencias y Conversiones
                              </h3>
                              <span style={{ fontSize: '0.85rem', color: THEME.colors.textSecondary, fontWeight: '600' }}>
                                  {manageConversionsProduct.name}
                              </span>
                          </div>
                          <button
                              onClick={() => setManageConversionsProduct(null)}
                              style={{ border: 'none', background: 'none', cursor: 'pointer', color: '#9CA3AF', display: 'flex', alignItems: 'center' }}
                          >
                              <X size={20} />
                          </button>
                      </header>

                      {/* SECCIÓN DE UNIDAD BASE */}
                      <div style={{ backgroundColor: '#F8FAFC', padding: '1rem', borderRadius: '12px', marginBottom: '1.5rem', border: '1px solid #E2E8F0', textAlign: 'left' }}>
                          <label style={{ display: 'block', fontSize: '0.7rem', fontWeight: '800', color: '#6B7280', marginBottom: '6px', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                              Unidad de Inventario (Base)
                          </label>
                          <div style={{ display: 'flex', gap: '12px', alignItems: 'center' }}>
                              <div style={{ 
                                  padding: '0.5rem 1.25rem', 
                                  backgroundColor: '#EFF6FF', 
                                  border: '1px solid #BFDBFE', 
                                  borderRadius: '8px', 
                                  fontSize: '0.9rem', 
                                  fontWeight: '800', 
                                  color: '#1D4ED8',
                                  minWidth: '100px',
                                  textAlign: 'center'
                              }}>
                                  {manageConversionsProduct.unit_of_measure}
                              </div>
                              <div style={{ flex: 1, fontSize: '0.75rem', color: '#6B7280', lineHeight: '1.4' }}>
                                  Unidad base configurada para este SKU. Todas las equivalencias ingresadas abajo se convertirán a esta unidad base para el stock.
                              </div>
                          </div>
                      </div>

                      {/* EQUIVALENCIAS EXISTENTES */}
                      <div style={{ textAlign: 'left', marginBottom: '1.5rem' }}>
                          <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.75rem', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: '800' }}>
                              Equivalencias de Compra
                          </h4>
                          {productConvs.length === 0 ? (
                              <div style={{ fontSize: '0.85rem', color: '#6B7280', textAlign: 'center', padding: '1rem', border: '1px dashed #D1D5DB', borderRadius: '12px' }}>
                                  Solo se opera en {manageConversionsProduct.unit_of_measure}.
                              </div>
                          ) : (
                              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                  {productConvs.map(c => (
                                      <div key={c.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', backgroundColor: '#F8FAFC', padding: '0.6rem 0.8rem', borderRadius: '8px', border: '1px solid #E2E8F0' }}>
                                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '0.9rem' }}>
                                              <span style={{ fontWeight: '700', color: '#1F2937' }}>1 {c.from_unit}</span>
                                              <span style={{ color: '#9CA3AF' }}>=</span>
                                              <span style={{ fontWeight: '700', color: '#10B981' }}>{c.conversion_factor} {manageConversionsProduct.unit_of_measure}</span>
                                          </div>
                                          <button 
                                              onClick={() => handleDelete(c.id)} 
                                              style={{ color: '#EF4444', background: '#FEF2F2', border: '1px solid #FECACA', padding: '4px 10px', borderRadius: '6px', fontWeight: '700', cursor: 'pointer', fontSize: '0.75rem', transition: 'all 0.15s' }}
                                          >
                                              Eliminar
                                          </button>
                                      </div>
                                  ))}
                              </div>
                          )}
                      </div>

                      {/* AGREGAR NUEVA RELACIÓN */}
                      <div style={{ borderTop: '1px dashed #E2E8F0', paddingTop: '1.25rem', textAlign: 'left' }}>
                          <h4 style={{ margin: '0 0 0.75rem 0', fontSize: '0.75rem', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', fontWeight: '800', textAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '4px' }}>
                              <Plus size={14} /> DEFINIR NUEVA RELACIÓN
                          </h4>
                          
                          <div style={{ 
                              display: 'flex', 
                              flexDirection: 'column',
                              gap: '8px', 
                              backgroundColor: '#F0FDF4', 
                              padding: '1.2rem', 
                              borderRadius: '12px',
                              border: '1px solid #DCFCE7'
                          }}>
                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <div style={{ flex: 1 }}>
                                      <input 
                                          id="new-conv-qty-1" 
                                          type="number" 
                                          defaultValue="1" 
                                          onKeyDown={(e) => {
                                              if (e.key === 'Enter' || e.key === 'ArrowRight' || e.key === 'ArrowDown') {
                                                  e.preventDefault();
                                                  document.getElementById('new-conv-unit-1')?.focus();
                                              }
                                          }}
                                          style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontWeight: '700', textAlign: 'center', fontSize: '0.9rem' }} 
                                      />
                                  </div>
                                  <div style={{ flex: 2 }}>
                                      <select 
                                          id="new-conv-unit-1" 
                                          onKeyDown={(e) => {
                                              if (e.key === 'Enter' || e.key === 'ArrowRight') {
                                                  e.preventDefault();
                                                  const qty2 = document.getElementById('new-conv-qty-2');
                                                  if (qty2) {
                                                      qty2.focus();
                                                      (qty2 as HTMLInputElement).select();
                                                  }
                                              } else if (e.key === 'ArrowLeft') {
                                                  e.preventDefault();
                                                  document.getElementById('new-conv-qty-1')?.focus();
                                              }
                                          }}
                                          style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontWeight: '700', backgroundColor: 'white', fontSize: '0.9rem' }}
                                      >
                                          <option value="">Selecciona unidad</option>
                                          {DYNAMIC_UNITS.map(u => (
                                              <option key={u} value={u}>{u}</option>
                                          ))}
                                      </select>
                                  </div>
                              </div>

                              <div style={{ textAlign: 'center', color: '#15803D', fontWeight: '800', fontSize: '0.75rem', textTransform: 'uppercase' }}>
                                  EQUIVALE A
                              </div>

                              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <div style={{ flex: 1 }}>
                                      <input 
                                          id="new-conv-qty-2" 
                                          type="number" 
                                          placeholder="Ej: 0.3" 
                                          onKeyDown={(e) => {
                                              if (e.key === 'Enter') {
                                                  e.preventDefault();
                                                  handleAdd();
                                              } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                                                  e.preventDefault();
                                                  document.getElementById('new-conv-unit-1')?.focus();
                                              }
                                          }}
                                          style={{ width: '100%', padding: '0.5rem', borderRadius: '8px', border: '1px solid #D1D5DB', fontWeight: '700', textAlign: 'center', fontSize: '0.9rem' }} 
                                      />
                                  </div>
                                  <div style={{ flex: 2 }}>
                                      <div style={{ width: '100%', padding: '0.5rem', backgroundColor: '#FFFFFF', border: '1px solid #D1D5DB', borderRadius: '8px', fontWeight: '800', textAlign: 'center', color: '#15803D', fontSize: '0.9rem' }}>
                                          {manageConversionsProduct.unit_of_measure}
                                      </div>
                                  </div>
                              </div>
                          </div>

                          <button 
                              onClick={handleAdd} 
                              style={{ width: '100%', marginTop: '1rem', padding: '0.8rem', borderRadius: '10px', border: 'none', backgroundColor: '#059669', color: 'white', fontWeight: '700', fontSize: '0.95rem', cursor: 'pointer', transition: 'all 0.15s' }}
                          >
                              Vincular Unidades
                          </button>
                      </div>
                  </div>
              </div>
          );
      })()}

      {/* PRODUCT CUSTOMIZATION MODAL (EXACT STANDARD REPLICA) */}
      {customizingModalItem && (() => {
        const { product, originalText, originalQuantity, originalUnit, options, quantity, unit, factor } = customizingModalItem;
        const exc = clientExceptions.find(e => e.product_id === product.id);
        const itemConversions = conversions.filter(c => c.product_id === product.id);

        // Normalizar y ordenar alfabéticamente los atributos por su nombre (A-Z), priorizando Presentación y Gramaje
        const rawModalOpts: any[] = (product.options_config || [])
          .filter((opt: any) => {
            const optName = (opt.name || '').toLowerCase();
            if (optName.includes('tamaño') || optName.includes('tamano')) return false;
            return true;
          })
          .map((opt: any) => {
            if (opt.name && opt.name.toLowerCase().trim() === 'gramaje frutas') {
              return { ...opt, name: 'Gramaje' };
            }
            return opt;
          });

        const normalizedOptionsConfig = rawModalOpts
          .slice()
          .sort((a: any, b: any) => {
            const nameA = (a.name || '').toLowerCase();
            const nameB = (b.name || '').toLowerCase();
            const isPresA = nameA.includes('presentaci') || nameA.includes('unidad');
            const isPresB = nameB.includes('presentaci') || nameB.includes('unidad');
            if (isPresA && !isPresB) return -1;
            if (!isPresA && isPresB) return 1;

            const isGramA = nameA.includes('gramaje');
            const isGramB = nameB.includes('gramaje');
            if (isGramA && !isGramB) return -1;
            if (!isGramA && isGramB) return 1;

            return (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' });
          })
          .map((opt: any) => {
            let values: string[] = opt.values || [];
            const isPresentation = opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad');
            const isGram = opt.name.toLowerCase().includes('gramaje');
            const baseUnitLower = (product.unit_of_measure || 'Kg').toLowerCase();
            const isKgProduct = baseUnitLower === 'kg' || baseUnitLower === 'kilo' || baseUnitLower === 'kilogramo';

            if (isGram) {
              const hasStd = values.some((v: string) => v.toLowerCase().includes('estandar') || v.toLowerCase().includes('estándar'));
              if (!hasStd) {
                values = ['Estándar', ...values];
              }
            }

            if (isPresentation) {
              values = values.filter((v: string) => {
                const clean = v.toLowerCase();
                return !clean.includes('libra') && !clean.includes('pound') && !clean.includes('unidad web');
              });
              
              if (isKgProduct) {
                const hasKg = values.some(v => {
                  const clean = (v.includes('|') ? v.split('|')[0] : v).trim().toLowerCase();
                  return clean === 'kg' || clean === 'kilo' || clean === 'kilogramo';
                });
                if (!hasKg) {
                  values = ['Kg', ...values];
                }
              } else if (values.length === 0) {
                values = [product.unit_of_measure || 'Unidad'];
              }
            }
            
            const sortedValues = values.slice().sort((valA: string, valB: string) => {
              const cleanA = (valA.includes('|') ? valA.split('|')[0] : valA).trim().toLowerCase();
              const cleanB = (valB.includes('|') ? valB.split('|')[0] : valB).trim().toLowerCase();
              
              const isKgA = cleanA === 'kg' || cleanA === 'kilo' || cleanA === 'kilogramo' || cleanA === baseUnitLower;
              const isKgB = cleanB === 'kg' || cleanB === 'kilo' || cleanB === 'kilogramo' || cleanB === baseUnitLower;

              if (isKgA && !isKgB) return -1;
              if (!isKgA && isKgB) return 1;

              const weightA = getParsedWeight(valA);
              const weightB = getParsedWeight(valB);
              if (weightA !== null && weightB !== null) {
                if (weightA !== weightB) return weightA - weightB;
              }
              
              return cleanA.localeCompare(cleanB, undefined, { numeric: true, sensitivity: 'base' });
            });
            
            return { ...opt, values: sortedValues };
          })
          .filter((opt: any) => opt.values && opt.values.length > 0);

        const modalOptionsList: { unit: string; factor: number; label: string }[] = [];
        const baseUnit = product.unit_of_measure || 'Kg';
        const isKgProd = baseUnit.toLowerCase() === 'kg' || baseUnit.toLowerCase() === 'kilo';
        const nominalBaseWeight = !isKgProd && product.weight_kg && Number(product.weight_kg) > 0
          ? Number(product.weight_kg)
          : 1;
        modalOptionsList.push({
          unit: baseUnit,
          factor: nominalBaseWeight,
          label: `${baseUnit} (Base)`
        });
        
        // Include presentation options from product options_config (e.g. Unidad 200 gr, etc.)
        normalizedOptionsConfig.forEach((opt: any) => {
          if (opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad')) {
            opt.values?.forEach((val: string) => {
              const cleanVal = (val.includes('|') ? val.split('|')[0] : val).trim();
              if (!cleanVal) return;
              const cleanLower = cleanVal.toLowerCase();
              if (cleanLower === 'kg' || cleanLower === 'kilo' || cleanLower === 'kilogramo' || cleanLower === baseUnit.toLowerCase()) {
                return;
              }
              const isDuplicate = modalOptionsList.some(o => o.unit.toLowerCase() === cleanVal.toLowerCase());
              if (!isDuplicate) {
                const pw = getParsedWeight(val);
                const convFactor = pw !== null ? pw : 1;
                modalOptionsList.push({
                  unit: cleanVal,
                  factor: convFactor,
                  label: pw !== null ? `${cleanVal} (${pw} ${baseUnit})` : cleanVal
                });
              }
            });
          }
        });
        
        // Include conversions from product_conversions table
        itemConversions.forEach(c => {
          const fromLower = c.from_unit.toLowerCase();
          if (fromLower.includes('libra') || fromLower.includes('pound') || fromLower.includes('unidad web')) return;
          const isDuplicate = modalOptionsList.some(o => o.unit.toLowerCase() === c.from_unit.toLowerCase());
          if (!isDuplicate) {
            modalOptionsList.push({
              unit: c.from_unit,
              factor: parseFloat(c.conversion_factor) || 1,
              label: `${c.from_unit} (${c.conversion_factor} ${c.to_unit})`
            });
          }
        });

        const evaluatedQty = evaluateMathExpression(quantity);
        const parsedQty = evaluatedQty > 0 ? evaluatedQty : (parseFloat(String(quantity).replace(',', '.')) || 0);
        const calculatedTotalKg = parsedQty * factor;
        const minSaleKg = getProductMinSaleKg(product);
        const hasSpecialMinSale = minSaleKg !== null && minSaleKg > 0.1;

        return (
          <div style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0,0,0,0.6)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 15000,
            backdropFilter: 'blur(3px)'
          }} onClick={() => setCustomizingModalItem(null)}>
            <div
              style={{
                backgroundColor: 'white',
                padding: '1.25rem 1.75rem',
                borderRadius: '20px',
                width: '95%',
                maxWidth: '680px',
                maxHeight: '90vh',
                overflowY: 'auto',
                boxShadow: '0 20px 25px -5px rgba(0,0,0,0.15)',
                textAlign: 'left',
                position: 'relative'
              }}
              onClick={e => e.stopPropagation()}
            >
              {/* Horizontal flex container for header */}
              <div style={{ display: 'flex', gap: '1rem', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.65rem', borderBottom: '1px solid #F1F5F9', paddingBottom: '0.65rem', flexWrap: 'wrap' }}>
                {/* Left side: Image and Title */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                  {product.image_url ? (
                    <img
                      src={product.image_url}
                      alt={product.name}
                      style={{ width: '48px', height: '48px', borderRadius: '10px', objectFit: 'cover', boxShadow: '0 2px 6px rgba(0,0,0,0.06)' }}
                    />
                  ) : (
                    <div style={{
                      width: '48px',
                      height: '48px',
                      borderRadius: '10px',
                      backgroundColor: '#F3F4F6',
                      border: '1px solid #E5E7EB',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      justifyContent: 'center',
                      boxShadow: '0 2px 6px rgba(0,0,0,0.04)'
                    }}>
                      <Package size={22} color="#9CA3AF" />
                    </div>
                  )}
                  <div>
                    <h3 style={{ fontSize: '1.25rem', fontWeight: '900', color: '#111827', margin: 0, fontFamily: 'var(--font-outfit), sans-serif' }}>
                      {product.name}
                    </h3>
                    <p style={{ color: '#6B7280', fontSize: '0.8rem', margin: '2px 0 0 0', fontWeight: '600' }}>
                      {product.options_config && product.options_config.length > 0
                        ? 'Personaliza tu producto:'
                        : 'Especifica la cantidad y unidad de medida:'}
                    </p>
                  </div>
                </div>

                {/* Right side: Helper box (detected context) */}
                {originalText && (
                  <div style={{
                    backgroundColor: '#F8FAFC',
                    border: '1px dashed #CBD5E1',
                    borderRadius: '12px',
                    padding: '0.8rem 1.2rem',
                    textAlign: 'left',
                    fontSize: '0.85rem',
                    color: '#475569',
                    minWidth: '280px',
                    flex: '1 1 auto',
                    maxWidth: '360px'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px', gap: '8px' }}>
                      <span style={{ fontWeight: '800', color: '#1E293B' }}>Texto detectado:</span>
                      <span style={{ backgroundColor: '#FFFBEB', color: '#B45309', border: '1.5px solid #FBBF24', boxShadow: '0 2px 6px rgba(245, 158, 11, 0.1)', padding: '2px 8px', borderRadius: '6px', fontWeight: '900', fontSize: '0.75rem' }}>
                        {formatDetectedUnit(originalQuantity, originalUnit)}
                      </span>
                    </div>
                    <div style={{ fontStyle: 'italic', color: '#64748B', fontWeight: '600', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }} title={originalText}>
                      &quot;{originalText}&quot;
                    </div>
                  </div>
                )}
              </div>

              {/* CLIENT CUSTOM REQUIREMENT / STRUCTURED PREFERENCES BANNER */}
              {(() => {
                const hasStructuredPreference = Boolean(
                  exc?.preferred_options && 
                  typeof exc.preferred_options === 'object' && 
                  Object.keys(exc.preferred_options).length > 0
                );
                const hasClientNote = Boolean(exc?.picking_note || exc?.delivery_note);
                const isInheritedFromParent = Boolean(
                  exc?.customer_id &&
                  selectedDraft?.profile_id &&
                  exc.customer_id !== selectedDraft.profile_id
                );
                const clientDisplayName = selectedDraft?.client_detected_name || 'este cliente';

                if (!hasStructuredPreference && !hasClientNote && !hasSpecialMinSale && !(selectedDraft?.profile_id && normalizedOptionsConfig.length > 0)) return null;

                return (
                  <div style={{
                    backgroundColor: hasStructuredPreference ? '#ECFDF5' : (hasClientNote ? '#FEF3C7' : '#F8FAFC'),
                    border: `1.5px solid ${hasStructuredPreference ? '#A7F3D0' : (hasClientNote ? '#FCD34D' : '#E2E8F0')}`,
                    borderRadius: '16px',
                    padding: '0.9rem 1.3rem',
                    margin: '0.5rem 0 1.2rem 0',
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    gap: '1.2rem',
                    flexWrap: 'wrap',
                    textAlign: 'left',
                    fontSize: '0.84rem',
                    color: hasStructuredPreference ? '#065F46' : (hasClientNote ? '#92400E' : '#334155'),
                    lineHeight: '1.4',
                    boxShadow: hasStructuredPreference ? '0 4px 14px rgba(16, 185, 129, 0.1)' : 'none',
                    transition: 'all 0.3s ease'
                  }}>
                    {/* Left: Requerimiento / Preferencia */}
                    <div style={{ flex: '1 1 auto', minWidth: '240px' }}>
                      {hasStructuredPreference ? (
                        <div>
                          <div style={{ fontWeight: '900', marginBottom: '4px', textTransform: 'uppercase', fontSize: '0.72rem', color: '#047857', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap' }}>
                            <CheckCircle2 size={15} color="#059669" /> PREFERENCIA ESTRUCTURADA ACTIVA:
                            {isInheritedFromParent && (
                              <span style={{ backgroundColor: '#D1FAE5', color: '#065F46', border: '1px solid #6EE7B7', padding: '1px 7px', borderRadius: '999px', fontSize: '0.66rem', fontWeight: '800', textTransform: 'none' }}>
                                (Casa Matriz)
                              </span>
                            )}
                          </div>
                          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', flexWrap: 'wrap', marginTop: '4px' }}>
                            {Object.entries(exc.preferred_options).map(([k, v]) => (
                              <span key={k} style={{
                                backgroundColor: '#D1FAE5',
                                color: '#065F46',
                                border: '1px solid #6EE7B7',
                                padding: '3px 9px',
                                borderRadius: '8px',
                                fontWeight: '800',
                                fontSize: '0.8rem',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px'
                              }}>
                                <span>{k}:</span> <strong>{String(v)}</strong>
                              </span>
                            ))}
                          </div>
                          {exc.picking_note && (
                            <div style={{ fontSize: '0.78rem', color: '#059669', marginTop: '4px', fontStyle: 'italic', display: 'flex', alignItems: 'center', gap: '4px' }}>
                              <FileText size={12} color="#059669" /> Nota origen: &quot;{exc.picking_note}&quot;
                            </div>
                          )}
                        </div>
                      ) : hasClientNote ? (
                        <div>
                          <div style={{ fontWeight: '800', marginBottom: '3px', textTransform: 'uppercase', fontSize: '0.72rem', color: '#B45309', letterSpacing: '0.05em', display: 'flex', alignItems: 'center', gap: '5px', flexWrap: 'wrap' }}>
                            <FileText size={13} strokeWidth={2.2} /> NOTA INFORMAL DEL CLIENTE (SIN ESTRUCTURAR):
                            {isInheritedFromParent && (
                              <span style={{ backgroundColor: '#FDE68A', color: '#78350F', border: '1px solid #F59E0B', padding: '1px 7px', borderRadius: '999px', fontSize: '0.66rem', fontWeight: '800', textTransform: 'none' }}>
                                (Casa Matriz)
                              </span>
                            )}
                          </div>
                          {exc?.nickname && exc.nickname.trim().toLowerCase() !== product.name.trim().toLowerCase() && (
                            <div style={{ marginBottom: '2px' }}><strong>Alias Comercial:</strong> {exc.nickname}</div>
                          )}
                          {exc?.picking_note && (
                            <div style={{ fontSize: '0.9rem', fontWeight: '800', color: '#78350F', backgroundColor: 'rgba(254, 243, 199, 0.7)', padding: '2px 8px', borderRadius: '6px', display: 'inline-block' }}>
                              Nota: &quot;{exc.picking_note}&quot;
                            </div>
                          )}
                        </div>
                      ) : (
                        <div style={{ fontSize: '0.82rem', color: '#64748B', fontWeight: '600' }}>
                          Personaliza y fija la regla para que el sistema la recuerde en futuros pedidos de este cliente.
                        </div>
                      )}
                    </div>

                    {/* Right: Botón para Fijar / Desfijar la combinación actual */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                      {selectedDraft?.profile_id && normalizedOptionsConfig && normalizedOptionsConfig.length > 0 && (
                        hasStructuredPreference ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <button
                              type="button"
                              id="btn-update-preference"
                              onClick={() => handleSaveCustomerOptionPreference(product.id, options, false)}
                              disabled={savingPreference}
                              style={{
                                backgroundColor: '#0D7A57',
                                color: 'white',
                                border: 'none',
                                padding: '6px 14px',
                                borderRadius: '10px',
                                fontWeight: '800',
                                fontSize: '0.78rem',
                                cursor: savingPreference ? 'wait' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                boxShadow: '0 2px 6px rgba(13, 122, 87, 0.25)',
                                transition: 'all 0.2s'
                              }}
                              onMouseOver={e => e.currentTarget.style.backgroundColor = '#0A5F43'}
                              onMouseOut={e => e.currentTarget.style.backgroundColor = '#0D7A57'}
                              title="Actualiza la regla fija con la combinación actualmente seleccionada"
                            >
                              <RefreshCw size={13} /> Actualizar regla fija
                            </button>
                            <button
                              type="button"
                              id="btn-clear-preference"
                              onClick={() => handleSaveCustomerOptionPreference(product.id, {}, true)}
                              disabled={savingPreference}
                              style={{
                                backgroundColor: 'white',
                                color: '#DC2626',
                                border: '1px solid #FECACA',
                                padding: '5px 10px',
                                borderRadius: '10px',
                                fontWeight: '700',
                                fontSize: '0.75rem',
                                cursor: savingPreference ? 'wait' : 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                transition: 'all 0.2s'
                              }}
                              onMouseOver={e => e.currentTarget.style.backgroundColor = '#FEF2F2'}
                              onMouseOut={e => e.currentTarget.style.backgroundColor = 'white'}
                              title={isInheritedFromParent
                                ? 'Desactivar esta preferencia solo para esta sucursal sin modificar la regla de Casa Matriz'
                                : 'Eliminar regla fija para volver a la configuración estándar'}
                            >
                              <X size={13} /> Desfijar
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            id="btn-pin-preference"
                            onClick={() => handleSaveCustomerOptionPreference(product.id, options, false)}
                            disabled={savingPreference}
                            style={{
                              backgroundColor: '#0D7A57',
                              color: 'white',
                              border: 'none',
                              padding: '8px 18px',
                              borderRadius: '12px',
                              fontWeight: '800',
                              fontSize: '0.84rem',
                              cursor: savingPreference ? 'wait' : 'pointer',
                              display: 'inline-flex',
                              alignItems: 'center',
                              gap: '6px',
                              boxShadow: '0 4px 14px rgba(13, 122, 87, 0.35)',
                              transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)'
                            }}
                            onMouseOver={e => {
                              e.currentTarget.style.backgroundColor = '#0A5F43';
                              e.currentTarget.style.transform = 'translateY(-1px)';
                            }}
                            onMouseOut={e => {
                              e.currentTarget.style.backgroundColor = '#0D7A57';
                              e.currentTarget.style.transform = 'translateY(0)';
                            }}
                          >
                            <Pin size={14} /> Fijar combinación para {clientDisplayName.split(' ')[0]}
                          </button>
                        )
                      )}

                      {/* Cantidad Mínima Prominente */}
                      {hasSpecialMinSale && (
                        <div style={{
                          backgroundColor: '#FFFBEB',
                          color: '#92400E',
                          border: '1.5px solid #F59E0B',
                          boxShadow: '0 2px 6px rgba(245, 158, 11, 0.15)',
                          padding: '6px 14px',
                          borderRadius: '10px',
                          fontSize: '0.82rem',
                          fontWeight: '800',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '6px'
                        }}>
                          <Info size={16} style={{ color: '#D97706', flexShrink: 0 }} />
                          <span>Mínimo: <strong style={{ color: '#78350F' }}>{formatWeightKg(minSaleKg)} kg</strong></span>
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}

              {/* DISCRETE PRODUCT CONFIG ACTION BAR */}
              <div style={{
                display: 'flex',
                justifyContent: 'center',
                gap: '12px',
                fontSize: '0.75rem',
                color: '#9CA3AF',
                marginBottom: '1.5rem',
                fontWeight: '700'
              }}>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setVariantConfigProduct(products.find(p => p.id === product.id) || product)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#4B5563',
                    fontWeight: '700',
                    cursor: 'pointer',
                    padding: 0,
                    fontSize: 'inherit',
                    textDecoration: 'underline',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px'
                  }}
                >
                  <Settings size={12} strokeWidth={2} /> Editar Variantes
                </button>
                <span>|</span>
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={() => setManageConversionsProduct(products.find(p => p.id === product.id) || product)}
                  style={{
                    background: 'none',
                    border: 'none',
                    color: '#4B5563',
                    fontWeight: '700',
                    cursor: 'pointer',
                    padding: 0,
                    fontSize: 'inherit',
                    textDecoration: 'underline',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '4px'
                  }}
                >
                  <RefreshCw size={12} strokeWidth={2} /> Editar Equivalencias
                </button>
              </div>

              {/* RENDER OPTIONS DYNAMICALLY */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '0.75rem', marginBottom: '0.75rem' }}>
              {normalizedOptionsConfig && normalizedOptionsConfig.map((opt: any, index: number) => {
                const isPresentation = opt.name.toLowerCase().includes('presentaci') || opt.name.toLowerCase().includes('unidad');
                const isGram = opt.name.toLowerCase().includes('gramaje');
                const baseUnitLower = (product.unit_of_measure || 'Kg').toLowerCase();
                const isKg = isKgUnitName(product.unit_of_measure || 'Kg');
                const nominalBaseWeight = !isKg && product.weight_kg && Number(product.weight_kg) > 0 ? Number(product.weight_kg) : 1;

                // Evaluar presentación actual para regla condicional de Gramaje (Escenario 51 SDD)
                const presOpt = normalizedOptionsConfig.find((o: any) => o.name.toLowerCase().includes('presentaci') || o.name.toLowerCase().includes('unidad'));
                const currentPresVal = presOpt ? (options[presOpt.name] !== undefined && options[presOpt.name] !== '' ? options[presOpt.name] : (isKg ? 'Kg' : (presOpt.values?.[0] || ''))) : '';
                const cleanPres = (currentPresVal.includes('|') ? currentPresVal.split('|')[0] : currentPresVal).trim().toLowerCase();
                const isPresKg = isKgUnitName(cleanPres) || cleanPres === baseUnitLower;

                // POKA-YOKE CONDICIONAL: Si es Gramaje y la presentación NO es Kg (es por unidad/empaque discreto), ocultar Gramaje!
                if (isGram && !isPresKg) {
                  return null;
                }

                const kgValInOpt = isPresentation ? ((opt.values || []).find((v: string) => {
                  const clean = (v.includes('|') ? v.split('|')[0] : v).trim().toLowerCase();
                  return isKgUnitName(clean);
                }) || (isKg ? 'Kg' : (opt.values?.[0] || ''))) : '';

                const defaultVal = isPresentation ? kgValInOpt : (isGram ? 'Estándar' : '');
                const selectVal = options[opt.name] !== undefined && options[opt.name] !== '' ? options[opt.name] : defaultVal;

                return (
                  <div key={opt.name} style={{ marginBottom: '0.25rem', textAlign: 'left' }}>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', marginBottom: '0.4rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>
                      {opt.name}
                    </label>
                    <select
                      id={`modal-opt-select-${index}`}
                      ref={index === 0 ? firstModalSelectRef : undefined}
                      value={selectVal}
                      onChange={(e) => {
                        const val = e.target.value;
                        let newFactor = factor;
                        let newUnit = unit;
                        const nextOptions = { ...options, [opt.name]: val };

                        if (isPresentation) {
                          const cleanUnit = val.includes('|') ? val.split('|')[0] : val;
                          const defaultUnit = product.unit_of_measure || 'Kg';
                          const isKgSel = isKgUnitName(cleanUnit);
                          const isDefaultUnit = cleanUnit.toLowerCase() === defaultUnit.toLowerCase();

                          if (!isKgSel && !isDefaultUnit) {
                            // Si se cambia la Presentación a una unidad discreta (no Kg), limpiar Gramaje
                            Object.keys(nextOptions).forEach(k => {
                              if (k.toLowerCase().includes('gramaje')) delete nextOptions[k];
                            });
                          }

                          if (isKgSel) {
                            newUnit = defaultUnit;
                            newFactor = 1;
                          } else if (isDefaultUnit) {
                            newUnit = defaultUnit;
                            newFactor = nominalBaseWeight;
                          } else {
                            const matchedUnit = modalOptionsList.find(o => o.unit.toLowerCase() === cleanUnit.toLowerCase());
                            if (matchedUnit) {
                              newUnit = matchedUnit.unit;
                              newFactor = matchedUnit.factor;
                            } else {
                              const parsedWeight = getParsedWeight(cleanUnit);
                              if (parsedWeight !== null) {
                                newUnit = cleanUnit;
                                newFactor = parsedWeight;
                              } else {
                                newUnit = cleanUnit;
                                newFactor = 1;
                              }
                            }
                          }
                        }

                        setCustomizingModalItem(prev => prev ? {
                          ...prev,
                          options: nextOptions,
                          unit: newUnit,
                          factor: newFactor
                        } : null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' || (e.key === 'Tab' && !e.shiftKey)) {
                          e.preventDefault();
                          e.stopPropagation();
                          let nextEl: HTMLElement | null = null;
                          for (let k = index + 1; k < normalizedOptionsConfig.length; k++) {
                            const el = document.getElementById(`modal-opt-select-${k}`);
                            if (el) {
                              nextEl = el;
                              break;
                            }
                          }
                          if (nextEl) {
                            nextEl.focus();
                          } else {
                            const qtyInput = document.getElementById('modal-qty-input') as HTMLInputElement | null;
                            if (qtyInput) {
                              qtyInput.focus();
                              qtyInput.select();
                            }
                          }
                        } else if (e.key === 'Tab' && e.shiftKey) {
                          e.preventDefault();
                          let prevEl: HTMLElement | null = null;
                          for (let k = index - 1; k >= 0; k--) {
                            const el = document.getElementById(`modal-opt-select-${k}`);
                            if (el) {
                              prevEl = el;
                              break;
                            }
                          }
                          if (prevEl) {
                            prevEl.focus();
                          }
                        }
                      }}
                      tabIndex={index + 1}
                      style={{
                        width: '100%',
                        padding: '0.8rem',
                        border: '2px solid #E2E8F0',
                        borderRadius: '10px',
                        fontSize: '1rem',
                        backgroundColor: '#F9FAFB',
                        outline: 'none',
                        transition: 'all 0.2s ease-in-out'
                      }}
                      onFocus={(e) => {
                        e.target.style.borderColor = '#3B82F6';
                        e.target.style.backgroundColor = 'white';
                        e.target.style.boxShadow = '0 0 0 3px rgba(59, 130, 246, 0.15)';
                      }}
                      onBlur={(e) => {
                        e.target.style.borderColor = '#E2E8F0';
                        e.target.style.backgroundColor = '#F9FAFB';
                        e.target.style.boxShadow = 'none';
                      }}
                    >
                      {!isPresentation && <option value="">Seleccionar {opt.name}...</option>}
                      {opt.values?.map((val: string) => {
                        const displayVal = val.includes('|') 
                          ? `${val.split('|')[0]} (${val.split('|')[1]} gr)` 
                          : val;
                        return (
                          <option key={val} value={val}>{displayVal}</option>
                        );
                      })}
                    </select>
                  </div>
                );
              })}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '1rem', margin: '0.75rem 0', textAlign: 'left' }}>
                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', margin: 0 }}>
                      Cantidad
                    </label>
                    {minSaleKg !== null && minSaleKg > 0.1 && (
                      <span style={{
                        backgroundColor: '#FFFBEB',
                        color: '#B45309',
                        border: '1px solid #FDE68A',
                        padding: '2px 8px',
                        borderRadius: '12px',
                        fontSize: '0.72rem',
                        fontWeight: '800',
                        display: 'inline-flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}>
                        <Info size={12} style={{ color: '#D97706' }} />
                        Mín. {formatWeightKg(minSaleKg)} kg
                      </span>
                    )}
                  </div>
                  <input
                    id="modal-qty-input"
                    tabIndex={(normalizedOptionsConfig?.length || 0) + 1}
                    autoComplete="off"
                    type="text"
                    value={quantity}
                    onChange={(e) => {
                      const val = e.target.value.replace(/[^0-9.,+\-*/()=xX ]/g, '');
                      setCustomizingModalItem(prev => prev ? { ...prev, quantity: val } : null);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        e.stopPropagation();
                        const evaluated = evaluateMathExpression(quantity);
                        const finalVal = evaluated > 0 ? String(evaluated).replace('.', ',') : (quantity || '1');
                        setCustomizingModalItem(prev => prev ? { ...prev, quantity: finalVal } : null);
                        saveCustomizingModal();
                      } else if (e.key === 'Tab' && !e.shiftKey) {
                        e.preventDefault();
                        e.stopPropagation();
                        const evaluated = evaluateMathExpression(quantity);
                        const finalVal = evaluated > 0 ? String(evaluated).replace('.', ',') : (quantity || '1');
                        setCustomizingModalItem(prev => prev ? { ...prev, quantity: finalVal } : null);
                        const confirmBtn = document.getElementById('btn-modal-add');
                        if (confirmBtn) confirmBtn.focus();
                      } else if (e.key === 'Tab' && e.shiftKey) {
                        e.preventDefault();
                        e.stopPropagation();
                        let prevEl: HTMLElement | null = null;
                        for (let k = (normalizedOptionsConfig?.length || 0) - 1; k >= 0; k--) {
                          const el = document.getElementById(`modal-opt-select-${k}`);
                          if (el) {
                            prevEl = el;
                            break;
                          }
                        }
                        if (prevEl) {
                          prevEl.focus();
                        }
                      }
                    }}
                    style={{
                      width: '100%',
                      padding: '0.7rem 0.8rem',
                      borderRadius: '10px',
                      border: '2px solid #E2E8F0',
                      fontWeight: '700',
                      fontSize: '1.1rem',
                      textAlign: 'center',
                      outline: 'none',
                      transition: 'all 0.2s ease-in-out'
                    }}
                    onFocus={(e) => {
                      e.target.style.borderColor = '#3B82F6';
                      e.target.style.boxShadow = '0 0 0 3px rgba(59, 130, 246, 0.15)';
                      e.target.select();
                    }}
                    onBlur={(e) => {
                      e.target.style.borderColor = '#E2E8F0';
                      e.target.style.boxShadow = 'none';
                      const evaluated = evaluateMathExpression(quantity);
                      const finalVal = evaluated > 0 ? String(evaluated).replace('.', ',') : (quantity || '1');
                      setCustomizingModalItem(prev => prev ? { ...prev, quantity: finalVal } : null);
                    }}
                  />
                </div>

                {/* Campo Excepcional de Nota de Alistamiento Físico (Solo este pedido) */}
                <div style={{ textAlign: 'left', marginBottom: '0.25rem' }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', margin: 0 }}>
                      Nota de Alistamiento (Excepcional)
                    </label>
                    <span style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: '500' }}>
                      Solo para este pedido (permanente solo en Ficha del Cliente)
                    </span>
                  </div>
                  <input
                    type="text"
                    placeholder="Ej: Sin malla, llamar al cliente, limpia..."
                    value={options['nota_alistamiento'] || ''}
                    onChange={(e) => {
                      const val = e.target.value;
                      setCustomizingModalItem((prev: any) => prev ? {
                        ...prev,
                        options: { ...(prev.options || {}), nota_alistamiento: val }
                      } : null);
                    }}
                    style={{
                      width: '100%',
                      padding: '0.45rem 0.75rem',
                      borderRadius: '10px',
                      border: '1.5px solid #CBD5E1',
                      fontSize: '0.88rem',
                      backgroundColor: '#F8FAFC',
                      outline: 'none'
                    }}
                  />
                </div>

                <div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.4rem' }}>
                    <label style={{ display: 'block', fontSize: '0.75rem', fontWeight: '800', color: '#4B5563', textTransform: 'uppercase', letterSpacing: '0.05em', margin: 0 }}>
                      Unidad de Medida
                    </label>
                    {parsedQty > 0 && factor > 0 && (() => {
                      const selectedGramajeVal = options['Gramaje'] || '';
                      let pieceWeightGr = 0;
                      if (selectedGramajeVal && selectedGramajeVal.toLowerCase() !== 'estándar' && selectedGramajeVal.toLowerCase() !== 'estandar') {
                        const mg = String(selectedGramajeVal).match(/(\d+)\s*(?:gr|g)?/i);
                        if (mg) pieceWeightGr = parseInt(mg[1], 10);
                      }

                      const presOpt = normalizedOptionsConfig.find((o: any) => o.name.toLowerCase().includes('presentaci') || o.name.toLowerCase().includes('unidad'));
                      const currentPresVal = presOpt ? (options[presOpt.name] !== undefined && options[presOpt.name] !== '' ? options[presOpt.name] : (isKgProd ? 'Kg' : (presOpt.values?.[0] || ''))) : '';
                      const cleanPres = (currentPresVal.includes('|') ? currentPresVal.split('|')[0] : currentPresVal).trim().toLowerCase();
                      const isPresKg = cleanPres === 'kg' || cleanPres === 'kilo' || cleanPres === 'kilogramo' || cleanPres === baseUnit.toLowerCase();

                      const approxUnits = pieceWeightGr > 0 ? Math.round(calculatedTotalKg / (pieceWeightGr / 1000)) : 0;

                      return (
                        <span style={{
                          backgroundColor: '#ECFDF5',
                          color: '#065F46',
                          border: '1px solid #A7F3D0',
                          padding: '2px 8px',
                          borderRadius: '12px',
                          fontSize: '0.75rem',
                          fontWeight: '800',
                          display: 'inline-flex',
                          alignItems: 'center',
                          gap: '4px',
                          boxShadow: '0 1px 2px rgba(0,0,0,0.05)'
                        }}>
                          <Scale size={13} style={{ color: '#059669' }} />
                          <span>
                            {pieceWeightGr > 0 && isPresKg
                              ? `Total: ${formatWeightKg(calculatedTotalKg)} kg (~${approxUnits} und de ${pieceWeightGr} gr)`
                              : `Total: ${formatWeightKg(calculatedTotalKg)} kg`}
                          </span>
                        </span>
                      );
                    })()}
                  </div>
                  {(() => {
                    const matched = modalOptionsList.find(o => o.unit.toLowerCase() === unit.toLowerCase());
                    let displayLabel = matched ? matched.label : (factor !== 1 ? `${unit} (${factor} ${baseUnit})` : `${unit || baseUnit} (Base)`);
                    if (factor !== 1 && !displayLabel.includes('(')) {
                      displayLabel = `${displayLabel} (${factor} ${baseUnit})`;
                    }
                    return (
                      <div 
                        id="modal-unit-display"
                        tabIndex={-1}
                        style={{
                          width: '100%',
                          padding: '0.75rem 0.9rem',
                          borderRadius: '10px',
                          border: '2px solid #E2E8F0',
                          fontWeight: '800',
                          fontSize: '1rem',
                          backgroundColor: '#F8FAFC',
                          color: '#1E293B',
                          textAlign: 'center',
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'center',
                          gap: '8px',
                          userSelect: 'none',
                          boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.02)'
                        }}
                      >
                        <Scale size={16} color="#64748B" />
                        <span>{displayLabel}</span>
                      </div>
                    );
                  })()}
                </div>
              </div>

              {/* Action Buttons: Cancel and Add */}
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '1rem', marginTop: '2rem' }}>
                <button
                  id="btn-modal-cancel"
                  type="button"
                  tabIndex={-1}
                  onClick={() => {
                    const rowToFocus = customizingModalItem.rowIndex;
                    setCustomizingModalItem(null);
                    setTimeout(() => {
                      focusDraftSkuByOrigIdx(rowToFocus, 0);
                    }, 50);
                  }}
                  style={{
                    padding: '0.8rem 1.6rem',
                    borderRadius: '12px',
                    border: '1.5px solid #CBD5E1',
                    backgroundColor: 'white',
                    fontWeight: '800',
                    color: '#64748B',
                    cursor: 'pointer',
                    fontSize: '0.9rem',
                    transition: 'all 0.15s'
                  }}
                  onMouseOver={e => e.currentTarget.style.backgroundColor = '#F8FAFC'}
                  onMouseOut={e => e.currentTarget.style.backgroundColor = 'white'}
                >
                  Cancelar
                </button>

                <button
                  id="btn-modal-add"
                  type="button"
                  tabIndex={(normalizedOptionsConfig?.length || 0) + 2}
                  onClick={saveCustomizingModal}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      e.stopPropagation();
                      saveCustomizingModal();
                    } else if (e.key === 'Tab' && !e.shiftKey) {
                      e.preventDefault();
                      e.stopPropagation();
                      const firstSel = document.getElementById('modal-opt-select-0');
                      if (firstSel) {
                        firstSel.focus();
                      } else {
                        const qtyInput = document.getElementById('modal-qty-input') as HTMLInputElement | null;
                        if (qtyInput) {
                          qtyInput.focus();
                          qtyInput.select();
                        }
                      }
                    } else if (e.key === 'Tab' && e.shiftKey) {
                      e.preventDefault();
                      const qtyInput = document.getElementById('modal-qty-input') as HTMLInputElement | null;
                      if (qtyInput) {
                        qtyInput.focus();
                        qtyInput.select();
                      }
                    }
                  }}
                  style={{
                    flex: 1,
                    padding: '0.85rem 1.8rem',
                    borderRadius: '12px',
                    border: 'none',
                    backgroundColor: '#059669',
                    color: 'white',
                    fontWeight: '900',
                    fontSize: '1rem',
                    cursor: 'pointer',
                    boxShadow: '0 4px 12px rgba(5, 150, 105, 0.3)',
                    transition: 'all 0.2s cubic-bezier(0.4, 0, 0.2, 1)'
                  }}
                  onMouseOver={e => {
                    e.currentTarget.style.backgroundColor = '#047857';
                    e.currentTarget.style.transform = 'translateY(-1px)';
                  }}
                  onMouseOut={e => {
                    e.currentTarget.style.backgroundColor = '#059669';
                    e.currentTarget.style.transform = 'translateY(0)';
                  }}
                >
                  Agregar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* DELIVERY TIME & TOLERANCE MODAL (EXACT INGESTA PDF REPLICA) */}
      {showDeliveryTimeModal && (() => {
        const activeProfile = selectedDraft?.profile_id ? profiles.find(p => p.id === selectedDraft.profile_id) : null;
        return (
          <div style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.65)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 16000,
            padding: '1rem'
          }}>
            <div style={{
              backgroundColor: 'white',
              borderRadius: '20px',
              width: '100%',
              maxWidth: '440px',
              padding: '1.75rem',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
              border: '1px solid #E2E8F0',
              animation: 'fadeInUp 0.2s ease-out'
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1.25rem' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div style={{ width: '38px', height: '38px', borderRadius: '10px', backgroundColor: '#EFF6FF', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#2563EB' }}>
                    <Clock size={20} />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '900', color: '#0F172A' }}>Hora de Entrega</h3>
                    <p style={{ margin: '2px 0 0 0', fontSize: '0.75rem', color: '#64748B', fontWeight: '600' }}>Configura la hora y tolerancia para este pedido</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDeliveryTimeModal(false)}
                  style={{ border: 'none', background: '#F1F5F9', borderRadius: '50%', width: '28px', height: '28px', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', color: '#64748B' }}
                >
                  <X size={14} />
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '1rem', textAlign: 'left' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: '900', color: '#475569', marginBottom: '0.35rem', textTransform: 'uppercase' }}>
                    Hora Específica de Entrega
                  </label>
                  <input
                    type="time"
                    value={tempDeliveryTime}
                    onChange={e => setTempDeliveryTime(e.target.value)}
                    style={{
                      width: '100%',
                      padding: '0.7rem 0.9rem',
                      borderRadius: '10px',
                      border: '2px solid #CBD5E1',
                      fontSize: '1.1rem',
                      fontWeight: '800',
                      color: '#0F172A',
                      outline: 'none'
                    }}
                  />
                </div>

                <div>
                  <label style={{ display: 'block', fontSize: '0.72rem', fontWeight: '900', color: '#475569', marginBottom: '0.35rem', textTransform: 'uppercase' }}>
                    Margen de Tolerancia (± Minutos)
                  </label>
                  <select
                    value={tempDeliveryMargin}
                    onChange={e => setTempDeliveryMargin(Number(e.target.value))}
                    style={{
                      width: '100%',
                      padding: '0.7rem 0.9rem',
                      borderRadius: '10px',
                      border: '2px solid #CBD5E1',
                      fontSize: '0.95rem',
                      fontWeight: '700',
                      color: '#0F172A',
                      outline: 'none',
                      backgroundColor: '#F8FAFC'
                    }}
                  >
                    <option value={15}>± 15 Minutos</option>
                    <option value={30}>± 30 Minutos (Recomendado)</option>
                    <option value={45}>± 45 Minutos</option>
                    <option value={60}>± 60 Minutos (1 Hora)</option>
                  </select>
                </div>

                {activeProfile && (
                  <div style={{ padding: '0.75rem', backgroundColor: '#F8FAFC', borderRadius: '10px', border: '1px solid #E2E8F0', fontSize: '0.75rem', color: '#64748B' }}>
                    <strong>Horario habitual del cliente:</strong> {activeProfile?.delivery_restrictions || (activeProfile?.logistics_data?.start_time ? `${activeProfile.logistics_data.start_time} - ${activeProfile.logistics_data.end_time}` : '06:30 - 11:00')}
                  </div>
                )}

                <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginTop: '0.5rem' }}>
                  <button
                    type="button"
                    onClick={() => {
                      setIsManualDelivery(false);
                      setManualDeliveryTime('');
                      setShowDeliveryTimeModal(false);
                    }}
                    style={{
                      padding: '0.75rem',
                      borderRadius: '10px',
                      border: '1.5px solid #CBD5E1',
                      backgroundColor: 'white',
                      color: '#475569',
                      fontWeight: '800',
                      fontSize: '0.85rem',
                      cursor: 'pointer'
                    }}
                  >
                    Restablecer
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (tempDeliveryTime) {
                        setIsManualDelivery(true);
                        setManualDeliveryTime(tempDeliveryTime);
                        setManualDeliveryMargin(tempDeliveryMargin);
                        setShowDeliveryTimeModal(false);
                        showToast(`Hora de entrega fijada: ${tempDeliveryTime} (±${tempDeliveryMargin} min)`, 'success');
                      } else {
                        showToast('Por favor selecciona una hora', 'info');
                      }
                    }}
                    style={{
                      padding: '0.75rem',
                      borderRadius: '10px',
                      border: 'none',
                      backgroundColor: '#0D7A57',
                      color: 'white',
                      fontWeight: '800',
                      fontSize: '0.85rem',
                      cursor: 'pointer',
                      boxShadow: '0 4px 10px rgba(13, 122, 87, 0.2)'
                    }}
                  >
                    Guardar Horario
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}
      
      {variantConfigProduct && (
          <VariantModal
              product={products.find(p => p.id === variantConfigProduct.id) || variantConfigProduct}
              onClose={() => setVariantConfigProduct(null)}
              onSave={async (optionsConfig, variants) => {
                  const success = await handleSaveVariantsFromEmail(variantConfigProduct.id, optionsConfig, variants);
                  if (success) {
                      // 1. Actualizar array maestro de productos en memoria
                      setProducts(prev => prev.map(p => 
                          p.id === variantConfigProduct.id 
                              ? { ...p, options_config: optionsConfig, variants: variants } 
                              : p
                      ));

                      // 2. Actualizar selectedProductForVariant si está abierto
                      if (selectedProductForVariant && selectedProductForVariant.id === variantConfigProduct.id) {
                          setSelectedProductForVariant((prev: any) => ({ ...prev, options_config: optionsConfig, variants: variants }));
                      }

                      // 3. Actualizar customizingModalItem en vivo y depurar variables eliminadas
                      if (customizingModalItem && customizingModalItem.product?.id === variantConfigProduct.id) {
                          const validOptionNames = new Set((optionsConfig || []).map((o: any) => o.name.toLowerCase()));
                          const updatedSelectedOptions: Record<string, string> = {};
                          Object.entries(customizingModalItem.options || {}).forEach(([k, v]) => {
                              if (validOptionNames.has(k.toLowerCase())) {
                                  const optDef = (optionsConfig || []).find((o: any) => o.name.toLowerCase() === k.toLowerCase());
                                  if (optDef && Array.isArray(optDef.values) && optDef.values.includes(v)) {
                                      updatedSelectedOptions[k] = v;
                                  }
                              }
                          });

                          setCustomizingModalItem((prev: any) => prev ? {
                              ...prev,
                              product: { ...prev.product, options_config: optionsConfig, variants: variants },
                              options: updatedSelectedOptions
                          } : null);
                      }

                      // 4. Limpiar opciones obsoletas en editableItems del borrador
                      setEditableItems(prev => prev.map(it => {
                          if (it.matched_product_id === variantConfigProduct.id && it.selected_options) {
                              const validOptionNames = new Set((optionsConfig || []).map((o: any) => o.name.toLowerCase()));
                              const cleanOpts: Record<string, string> = {};
                              Object.entries(it.selected_options).forEach(([k, v]) => {
                                  if (k.startsWith('_') || validOptionNames.has(k.toLowerCase())) {
                                      cleanOpts[k] = v as string;
                                  }
                              });
                              return { ...it, selected_options: cleanOpts };
                          }
                          return it;
                      }));

                      showToast('Variantes del producto actualizadas', 'success');
                  }
                  return success;
              }}
              onUploadImage={handleVariantImageUploadFromEmail}
              readOnly={false}
          />
      )}

      {/* Inactive Client Unlock & Reactivation Modal */}
      {showInactiveUnlockModal && selectedDraft && (() => {
        const currentProfile = profiles.find(p => p.id === selectedDraft.profile_id);
        const clientName = currentProfile?.company_name || currentProfile?.contact_name || selectedDraft.client_detected_name || 'Cliente';

        return (
          <div style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(15, 23, 42, 0.75)',
            backdropFilter: 'blur(4px)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            zIndex: 100000,
            padding: '1.25rem'
          }}>
            <div style={{
              backgroundColor: 'white',
              borderRadius: '20px',
              maxWidth: '520px',
              width: '100%',
              padding: '1.75rem',
              boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
              border: '1.5px solid #FCD34D'
            }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: '14px', marginBottom: '1.2rem' }}>
                <div style={{ width: '44px', height: '44px', borderRadius: '12px', backgroundColor: '#FEF3C7', border: '1px solid #FDE68A', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                  <ShieldAlert size={22} color="#D97706" />
                </div>
                <div>
                  <h3 style={{ margin: 0, fontSize: '1.15rem', fontWeight: 900, color: '#0F172A', letterSpacing: '-0.02em' }}>
                    Sede Inactiva en Sistema
                  </h3>
                  <p style={{ margin: '4px 0 0 0', fontSize: '0.86rem', color: '#64748B', lineHeight: '1.4' }}>
                    La sede <strong>{clientName}</strong> se encuentra deshabilitada o inactiva en el catálogo corporativo.
                  </p>
                </div>
              </div>

              <div style={{ backgroundColor: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '12px', padding: '12px 14px', marginBottom: '1.5rem', fontSize: '0.82rem', color: '#92400E', lineHeight: '1.45' }}>
                <strong>¿Cómo deseas proceder con este pedido?</strong><br />
                Puedes autorizar el procesamiento de este pedido puntual sin alterar el catálogo, o reactivar la sede de forma permanente.
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                {/* Option 1: Reactivate permanently */}
                <button
                  type="button"
                  disabled={isReactivatingProfile}
                  onClick={async () => {
                    if (!currentProfile) return;
                    setIsReactivatingProfile(true);
                    try {
                      const { error } = await supabase
                        .from('profiles')
                        .update({ is_active: true })
                        .eq('id', currentProfile.id);
                      if (error) throw error;

                      setProfiles(prev => prev.map(p => p.id === currentProfile.id ? { ...p, is_active: true } : p));
                      setUnlockedInactiveDraftIds(prev => new Set([...prev, selectedDraft.id]));
                      setShowInactiveUnlockModal(false);
                      showToast(`Sede ${clientName} reactivada permanentemente con éxito`, 'success');
                    } catch (err: any) {
                      console.error('Error reactivating profile:', err);
                      showToast('Error al reactivar la sede en la base de datos', 'error');
                    } finally {
                      setIsReactivatingProfile(false);
                    }
                  }}
                  style={{
                    padding: '12px 16px',
                    borderRadius: '10px',
                    backgroundColor: '#10B981',
                    color: 'white',
                    border: 'none',
                    fontWeight: 800,
                    fontSize: '0.88rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px',
                    boxShadow: '0 4px 10px rgba(16, 185, 129, 0.25)'
                  }}
                >
                  {isReactivatingProfile ? <Loader2 size={16} className="animate-spin" /> : <CheckCircle2 size={16} />}
                  Reactivar Sede en el Sistema Permanentemente
                </button>

                {/* Option 2: Authorize for this order only */}
                <button
                  type="button"
                  onClick={() => {
                    setUnlockedInactiveDraftIds(prev => new Set([...prev, selectedDraft.id]));
                    setShowInactiveUnlockModal(false);
                    showToast(`Sede autorizada para este pedido`, 'info');
                  }}
                  style={{
                    padding: '12px 16px',
                    borderRadius: '10px',
                    backgroundColor: '#F8FAFC',
                    color: '#334155',
                    border: '1.5px solid #CBD5E1',
                    fontWeight: 800,
                    fontSize: '0.88rem',
                    cursor: 'pointer',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    gap: '8px'
                  }}
                >
                  <Check size={16} color="#0D7A57" />
                  Autorizar Solo para Este Pedido
                </button>

                {/* Cancel */}
                <button
                  type="button"
                  onClick={() => setShowInactiveUnlockModal(false)}
                  style={{
                    padding: '8px 16px',
                    background: 'none',
                    color: '#64748B',
                    border: 'none',
                    fontWeight: 700,
                    fontSize: '0.82rem',
                    cursor: 'pointer',
                    marginTop: '4px'
                  }}
                >
                  Cancelar
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Modal Liviano: Reasignar Fecha de Entrega y Bandeja Operativa (T-1) */}
      {reassignModalDraft && (() => {
        const meta = getDraftMetadata(reassignModalDraft);
        const opDateStr = getOperationalDateFromDelivery(reassignTargetDeliveryDate);
        const subject = cleanSubject(reassignModalDraft.email_subject) || 'Pedido';
        const client = reassignModalDraft.client_detected_name || 'Cliente';

        return (
          <div 
            style={{
              position: 'fixed',
              top: 0,
              left: 0,
              right: 0,
              bottom: 0,
              backgroundColor: 'rgba(15, 23, 42, 0.65)',
              backdropFilter: 'blur(4px)',
              zIndex: 99999,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '1rem'
            }}
            onClick={() => {
              if (!isSavingReassignDate) setReassignModalDraft(null);
            }}
          >
            <div 
              style={{
                backgroundColor: '#FFFFFF',
                borderRadius: '16px',
                width: '100%',
                maxWidth: '480px',
                boxShadow: '0 20px 25px -5px rgba(0, 0, 0, 0.2), 0 10px 10px -5px rgba(0, 0, 0, 0.1)',
                border: '1px solid #E2E8F0',
                overflow: 'hidden',
                animation: 'fadeIn 0.15s ease-out'
              }}
              onClick={(e) => e.stopPropagation()}
            >
              {/* Header */}
              <div style={{
                padding: '1.25rem 1.5rem',
                backgroundColor: '#F8FAFC',
                borderBottom: '1px solid #E2E8F0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between'
              }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                  <div style={{
                    width: '36px',
                    height: '36px',
                    borderRadius: '10px',
                    backgroundColor: '#ECFDF5',
                    border: '1px solid #A7F3D0',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center'
                  }}>
                    <CalendarClock size={20} color="#059669" />
                  </div>
                  <div>
                    <h3 style={{ margin: 0, fontSize: '1rem', fontWeight: 800, color: '#0F172A', letterSpacing: '-0.01em' }}>
                      Reasignar Fecha de Entrega
                    </h3>
                    <p style={{ margin: 0, fontSize: '0.74rem', color: '#64748B', fontWeight: 600 }}>
                      Programación logística del despacho
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={isSavingReassignDate}
                  onClick={() => setReassignModalDraft(null)}
                  style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: '#94A3B8',
                    padding: '4px',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderRadius: '6px'
                  }}
                >
                  <X size={18} />
                </button>
              </div>

              {/* Body */}
              <div style={{ padding: '1.5rem' }}>
                {/* Info Card del Borrador */}
                <div style={{
                  padding: '0.85rem 1rem',
                  backgroundColor: '#F8FAFC',
                  border: '1px solid #E2E8F0',
                  borderRadius: '10px',
                  marginBottom: '1.25rem'
                }}>
                  <div style={{ fontSize: '0.72rem', color: '#64748B', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em' }}>
                    Pedido Seleccionado
                  </div>
                  <div style={{ fontSize: '0.88rem', fontWeight: 800, color: '#0F172A', marginTop: '3px', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                    {subject}
                  </div>
                  <div style={{ fontSize: '0.76rem', color: '#059669', fontWeight: 700, marginTop: '2px' }}>
                    Cliente: {client}
                  </div>
                </div>

                {/* Input de Fecha de Entrega */}
                <div style={{ marginBottom: '1.25rem' }}>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 800, color: '#334155', marginBottom: '6px' }}>
                    Fecha solicitada por el cliente para la entrega:
                  </label>
                  <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    backgroundColor: '#FFFFFF',
                    border: '1.5px solid #CBD5E1',
                    borderRadius: '10px',
                    padding: '0.6rem 0.85rem'
                  }}>
                    <Calendar size={18} color="#0D7A57" />
                    <input
                      type="date"
                      value={reassignTargetDeliveryDate}
                      onChange={(e) => setReassignTargetDeliveryDate(e.target.value)}
                      style={{
                        flex: 1,
                        border: 'none',
                        outline: 'none',
                        fontSize: '0.92rem',
                        fontWeight: 700,
                        color: '#0F172A',
                        backgroundColor: 'transparent',
                        cursor: 'pointer'
                      }}
                    />
                  </div>
                </div>

                {/* Aviso Gemba: Visibilidad Inmutable por Fecha de Recepción */}
                <div style={{
                  padding: '0.85rem 1rem',
                  backgroundColor: '#EFF6FF',
                  border: '1px solid #BFDBFE',
                  borderRadius: '10px',
                  display: 'flex',
                  gap: '10px',
                  alignItems: 'flex-start'
                }}>
                  <Info size={18} color="#2563EB" style={{ flexShrink: 0, marginTop: '2px' }} />
                  <div style={{ fontSize: '0.78rem', color: '#1E40AF', lineHeight: '1.4' }}>
                    <strong>Inmutabilidad de Bandeja:</strong><br />
                    El correo permanecerá visible en la bandeja del día en que ingresó hasta que lo apruebes. Al aprobarlo, el pedido quedará programado para entregarse el <strong>{reassignTargetDeliveryDate || '...'}</strong>.
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div style={{
                padding: '1rem 1.5rem',
                backgroundColor: '#F8FAFC',
                borderTop: '1px solid #E2E8F0',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'flex-end',
                gap: '10px'
              }}>
                <button
                  type="button"
                  disabled={isSavingReassignDate}
                  onClick={() => setReassignModalDraft(null)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: '8px',
                    border: '1px solid #CBD5E1',
                    backgroundColor: '#FFFFFF',
                    color: '#475569',
                    fontSize: '0.82rem',
                    fontWeight: 700,
                    cursor: 'pointer'
                  }}
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isSavingReassignDate || !reassignTargetDeliveryDate}
                  onClick={handleConfirmReassignDate}
                  style={{
                    padding: '8px 18px',
                    borderRadius: '8px',
                    border: 'none',
                    backgroundColor: isSavingReassignDate ? '#94A3B8' : '#059669',
                    color: '#FFFFFF',
                    fontSize: '0.82rem',
                    fontWeight: 800,
                    cursor: isSavingReassignDate ? 'not-allowed' : 'pointer',
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: '6px',
                    boxShadow: '0 2px 4px rgba(5, 150, 105, 0.2)'
                  }}
                >
                  {isSavingReassignDate ? (
                    <>
                      <Loader2 size={14} className="animate-spin" />
                      <span>Guardando...</span>
                    </>
                  ) : (
                    <>
                      <Check size={14} strokeWidth={2.5} />
                      <span>Confirmar Traslado</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Escenario 502 SDD: Compuerta Explícita de Decisión Humana sobre Fecha */}
      {dateConflictModal?.isOpen && (
        <div
          style={{
            position: 'fixed',
            inset: 0,
            zIndex: 12500,
            backgroundColor: 'rgba(15, 23, 42, 0.55)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '1rem',
          }}
          onClick={() => setDateConflictModal(null)}
        >
          <div
            style={{
              backgroundColor: '#FFFFFF',
              borderRadius: '16px',
              maxWidth: '500px',
              width: '100%',
              padding: '1.25rem 1.5rem',
              boxShadow: '0 20px 45px rgba(15, 23, 42, 0.25)',
              border: '1px solid #E2E8F0',
            }}
            onClick={e => e.stopPropagation()}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#B45309', fontWeight: 800, fontSize: '0.96rem', marginBottom: '0.5rem' }}>
              <AlertTriangle size={18} />
              <span>Decisión Explícita de Fecha de Entrega</span>
            </div>
            <p style={{ fontSize: '0.84rem', color: '#334155', lineHeight: 1.45, margin: '0 0 1rem' }}>
              {dateConflictModal.message}
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
              <button
                type="button"
                onClick={() => dateConflictModal.onChoose(dateConflictModal.currentDate, 'exceptional')}
                style={{
                  padding: '9px 14px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: '#0D7A57',
                  color: '#FFFFFF',
                  fontSize: '0.82rem',
                  fontWeight: 800,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                Usar fecha actual ({dateConflictModal.currentDate}) — Despacho excepcional
              </button>
              <button
                type="button"
                onClick={() => dateConflictModal.onChoose(dateConflictModal.suggestedNextDate, 'rescheduled')}
                style={{
                  padding: '9px 14px',
                  borderRadius: '8px',
                  border: '1px solid #CBD5E1',
                  backgroundColor: '#F8FAFC',
                  color: '#0F172A',
                  fontSize: '0.82rem',
                  fontWeight: 700,
                  cursor: 'pointer',
                  textAlign: 'left',
                }}
              >
                Reprogramar al próximo día de frecuencia ({dateConflictModal.suggestedNextDate})
              </button>
              <button
                type="button"
                onClick={() => setDateConflictModal(null)}
                style={{
                  padding: '7px 12px',
                  borderRadius: '8px',
                  border: 'none',
                  backgroundColor: 'transparent',
                  color: '#64748B',
                  fontSize: '0.78rem',
                  fontWeight: 600,
                  cursor: 'pointer',
                }}
              >
                Cancelar y revisar manualmente
              </button>
            </div>
          </div>
        </div>
      )}
      <SplitOrderSpecialCloseModal
        data={splitSpecialClose}
        confirmLabel="Entendido"
        onConfirm={() => setSplitSpecialClose(null)}
      />
    </div>
  );
}
