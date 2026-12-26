'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef, useDeferredValue, startTransition } from 'react';
import { supabase } from '@/lib/supabase';
import { parseBlindCountQuantity } from '@/lib/pricingUtils';
import {
    resolveInitialInventory,
    getDailyManualChecklistStatus,
    saveDailyNovedadZero,
    PARTIAL_CLOSING_PREFIX,
    isPartialClosingNote,
    type DailyChecklistStatus,
    type NovedadColumnKey,
    type InventorySourceKind
} from '@/lib/inventory/resolveInitialInventory';
import { 
    FileSpreadsheet, 
    Calendar, 
    Search, 
    Filter, 
    RefreshCw, 
    Plus, 
    TrendingUp, 
    TrendingDown, 
    Scale, 
    Trash2, 
    AlertTriangle, 
    CheckCircle2, 
    Camera, 
    User, 
    UserCheck, 
    ShoppingCart, 
    Layers, 
    ChevronRight, 
    ChevronDown,
    ChevronsLeft,
    ChevronsRight,
    ChevronsUpDown,
    Check,
    FolderPlus,
    FolderMinus,
    ArrowUpDown, 
    ExternalLink,
    X,
    Eye,
    EyeOff,
    PenTool,
    BarChart3,
    Apple,
    Carrot,
    Salad,
    Boxes,
    Package,
    Milk,
    Sprout,
    Beef,
    Wheat,
    FileText,
    ArrowDownToLine,
    Columns,
    Database,
    Sparkles,
    Info,
    Dna,
    Upload,
    Zap,
    Lock,
    Unlock,
    ShieldCheck,
    Pin,
    PinOff,
    Maximize2,
    Minimize2,
    RotateCcw,
    GripVertical,
    ArrowUpAZ,
    ArrowDownZA,
    Circle
} from 'lucide-react';
import { useAuth, checkUserPermission } from '@/lib/authContext';
import { WorkCell } from '@/types/workCells';
import { THEME, formatMoney, formatNumber } from '@/lib/adminTheme';
import { AntigravityDotsSpinner } from '@/components/ui/AntigravityDotsSpinner';
import { compareChildProducts } from '@/lib/productHierarchyUtils';
import {
    groupPhysicalSheetDocsByColumn,
    type PhysicalSheetDocRecord,
} from '@/lib/inventory/physicalSheetDocs';
import { formatBogotaDate } from '@/lib/dateUtils';

const renderCellLucideIcon = (cell?: WorkCell | null, size = 12) => {
    if (!cell) return <Layers size={size} />;
    const iconKey = (cell.icon || '').toLowerCase();
    const name = (cell.short_name || cell.name || '').toLowerCase();
    if (iconKey === 'sprout' || iconKey === '' || name.includes('hortaliza')) return <Sprout size={size} />;
    if (iconKey === 'carrot' || iconKey === '' || name.includes('verdura')) return <Carrot size={size} />;
    if (iconKey === 'apple' || iconKey === '' || name.includes('fruta')) return <Apple size={size} />;
    if (iconKey === 'boxes' || iconKey === '' || name.includes('abarrote') || name.includes('seco')) return <Boxes size={size} />;
    if (iconKey === 'layers' || iconKey === '' || name.includes('tuberculo') || name.includes('papa') || name.includes('tomate')) return <Layers size={size} />;
    if (iconKey === 'milk' || iconKey === '' || name.includes('lacteo') || name.includes('lácteo')) return <Milk size={size} />;
    if (iconKey === 'beef' || iconKey === '' || name.includes('carne')) return <Beef size={size} />;
    if (iconKey === 'wheat' || iconKey === '' || name.includes('grano')) return <Wheat size={size} />;
    return <Package size={size} />;
};
import { INVENTORY_MOVEMENT_SUBTYPES } from '@/lib/constants';
import {
    ClearableBalanceColumn,
    CLEARABLE_COLUMN_META,
    groupMovementsByClearableBatch,
    isClearableBalanceColumn,
} from '@/lib/inventory/clearableBalanceColumns';
import { isBaseDiscreteInventoryUnit, type DailySalesApiPayload, type SerializedPostCutoffSale } from '@/lib/inventory/dailySalesAggregator';
import { computeDedupedPostCutoffKg } from '@/lib/orders/dispatchSnapshot';
import { buildOfficialExcelExportData } from '@/lib/inventory/officialExcelExport';
import { computeSkuMassBalance, computeFamilyBoundedMassBalance } from '@/lib/inventory/massBalanceEngine';
import { buildClosingAuditPayload } from '@/lib/inventory/closingAuditReport';
import { addBogotaDays, getBogotaDayRangeUtcIso, getBogotaDateString } from '@/lib/dateUtils';
import { fetchPurchaseReceptionTaskDeliveryDates, isMovementInOperationalDay } from '@/lib/inventory/purchaseReceptionDate';
import InventoryWasteModal from '@/components/InventoryWasteModal';
import InventoryPayrollModal from '@/components/InventoryPayrollModal';
import InventoryAdditionalSalesModal from '@/components/InventoryAdditionalSalesModal';
import DailyBalanceExcelImportModal from '@/components/DailyBalanceExcelImportModal';
import FastPlazaPurchasesModal from '@/components/FastPlazaPurchasesModal';
import PhysicalSheetIngestModal from '@/components/PhysicalSheetIngestModal';
import ClosingAuditReportModal from '@/components/ClosingAuditReportModal';
import { InventoryColumnFilterPopover, HierarchyFilterType, CellFilterOption } from './InventoryColumnFilterPopover';
import InventoryHeaderTooltip, { BalanceColumnMeta, closeInventoryHeaderTooltips } from '@/components/InventoryHeaderTooltip';

interface ProductItem {
    id: string;
    name: string;
    sku?: string;
    accounting_id?: number | null;
    unit_of_measure: string;
    category?: string;
    inventory_group?: string | null;
    base_price?: number;
    parent_id?: string | null;
    is_active?: boolean;
    weight_kg?: number | null;
    web_conversion_factor?: number | null;
    inventory_stocks?: {
        id?: string;
        warehouse_id?: string;
        quantity: number;
    }[];
}

interface RawMovement {
    id: string;
    product_id: string;
    warehouse_id?: string;
    quantity: number;
    type: string;
    reference_type?: string | null;
    reference_id?: string | null;
    notes?: string | null;
    evidence_url?: string | null;
    status_to?: string | null;
    created_at: string;
}

export interface InventoryDailyRow {
    productId: string;
    sku?: string;
    parent_id?: string | null;
    is_active?: boolean;
    isP?: boolean;
    isH?: boolean;
    // A: Fecha Inventario
    colA_date: string;
    // B: idProducto (accounting_id)
    colB_idProducto: number | string;
    // C: Lista de Inventario (Célula / Grupo)
    colC_inventoryGroup: string;
    // D: Producto
    colD_productName: string;
    unit_of_measure: string;
    base_price: number;
    // E: Inventario inicial (+)
    colE_initialStock: number;
    // F: Corrección de inventario (+/-)
    colF_corrections: number;
    // G: Compra del día (+)
    colG_purchases: number;
    // G2: Devoluciones en Compra con descuento en facturación (-)
    colG2_purchaseReturns: number;
    // GR: Compra Real (= G - G2)
    colGR_realPurchases: number;
    // H: Venta del día KG (-)
    colH_salesKg: number;
    colH_salesNotes?: string[];
    // I: Venta del día UN (Informativo)
    colI_salesUnits: number;
    colI_salesNotes?: string[];
    // J: Peso Venta UN (-)
    colJ_weightSalesUnits: number;
    // K: Producto escaso (-)
    colK_shortage: number;
    // L: Producto sin enviar (+)
    colL_unshipped: number;
    // M: Venta adicional cliente (-) — Automática (solo pedidos post-corte)
    colM_additionalSales: number;
    colM_additionalTooltip?: string;
    // SP: Peso adicional en envío (-) — Sobrepesos de remisión física cobrados al cliente
    colSP_overweightSales: number;
    colSP_overweightTooltip?: string;
    hasManualAdditionalSale?: boolean;
    // M2: Venta adicional no remisionada (-)
    colM2_unremissionedSales: number;
    // N: Venta adicional empleado (-)
    colN_employeeSales: number;
    colN_employeeTooltip?: string;
    // VT: Venta Total (-)
    colVT_totalSales: number;
    // O: Devoluciones (+)
    colO_returns: number;
    // O2: Faltante Devoluciones (-)
    colO2_returnShortage: number;
    // P: Pesada (-)
    colP_weighingWaste: number;
    // Q: Desperdicio (-)
    colQ_damageWaste: number;
    evidencePhotosQ: string[];
    // R: Basura (-)
    colR_cleaningWaste: number;
    evidencePhotosR: string[];
    // S: Inventario calculado
    // S = E + F + G - H - J - K + L - M - N + O - P - Q - R
    colS_calculated: number;
    // T: Inventario agregado bodega (conteo a ciegas)
    colT_physicalCount: number | null;
    hasPhysicalCount: boolean;
    // U: Inventario en bodega (devoluciones) (U = T + O)
    colU_bodegaPost10am: number | null;
    // V: Faltantes (min(0, T - S))
    colV_missing: number;
    // W: Sobrantes (max(0, T - S))
    colW_surplus: number;
    // X: Banco de alimentos (Informativo / donación)
    colX_foodBank: number;
    evidencePhotosX: string[];
}

export interface DailyFamily {
    id: string;
    parent: InventoryDailyRow;
    isParent: boolean;
    isP: boolean;
    isH: boolean;
    children: InventoryDailyRow[];
    consolidated: InventoryDailyRow;
}

interface InventoryDailyBalanceTabProps {
    workCells: WorkCell[];
    externalDate?: string;
    onDateChange?: (date: string) => void;
    onExitFullscreen?: () => void;
    initialFullscreen?: boolean;
}

export const DEFAULT_COLUMN_ORDER = [
    'E', 'F', 'G', 'G2', 'GR', 'H', 'I', 'K', 'L', 'M', 'SP', 'M2', 'N', 'VT', 'O', 'O2', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X'
];

export const OVERSCROLL_BUFFER_COLS = ['_B1', '_B2', '_B3', '_B4', '_B5', '_B6', '_B7', '_B8'] as const;
export const OVERSCROLL_COL_WIDTH = 105;

export const COLUMN_METADATA: Record<string, BalanceColumnMeta> = {
    E: {
        letter: 'E',
        title: 'Inventario Inicial',
        shortName: 'Inv. Inicial',
        sign: '(+)',
        block: 'ENTRADAS (+)',
        editMode: 'auto',
        effect: 'Saldo con el que arranca la bodega hoy. Hereda directamente del Inventario en Bodega cerrado el día anterior (Conteo Físico + Devoluciones netas). Solo lectura.',
        manualOrigin: 'Cierre oficial aprobado del día anterior en la Sábana.',
        digitalOrigin: 'Cierre oficial automático del día anterior en el sistema.',
        useCases: 'Si ayer cerraron 102,76 kg en Inventario en Bodega, hoy arranca exactamente en 102,76 kg.',
        massBalanceEffect: 'SUMA (+) como base inicial del Inventario Calculado.',
        color: '#34D399'
    },
    F: {
        letter: 'F',
        title: 'Corrección de Inventario',
        shortName: 'Corrección',
        sign: '(±)',
        block: 'ENTRADAS (±)',
        editMode: 'manual_inline',
        effect: 'Ajuste manual autorizado o transformación interna entre presentaciones (procesados o pelados).',
        manualOrigin: 'Digitación directa en celda en Modo Edición con nota de autorización.',
        digitalOrigin: 'Ajuste autorizado o transformación registrada desde operación.',
        useCases: 'Pelar 20 kg de papa sin lavar (-20) para convertirlos en papa lavada (+20), o corregir un saldo inicial.',
        massBalanceEffect: 'SUMA o RESTA (±) directamente sobre el Inventario Calculado.',
        color: '#34D399'
    },
    G: {
        letter: 'G',
        title: 'Compras del Día',
        shortName: 'Compras',
        sign: '(+)',
        block: 'ENTRADAS (+)',
        editMode: 'manual_inline',
        effect: 'Mercancía recibida físicamente en bodega desde plaza Corabastos o proveedores.',
        manualOrigin: 'Planilla física de Llegada/Compras (escáner IA), modal rápido de compras o digitación directa.',
        digitalOrigin: 'Terminal móvil de Compras en Plaza y recepción en muelle.',
        useCases: 'Ingresan 120 kg de tomate chonto recibidos en muelle de recepción.',
        massBalanceEffect: 'SUMA (+) dentro de Compra Real y aumenta el Inventario Calculado.',
        color: '#34D399'
    },
    G2: {
        letter: 'G2',
        title: 'Devolución en Compra',
        shortName: 'Dev. Compra',
        sign: '(-)',
        block: 'ENTRADAS (±)',
        editMode: 'manual_inline',
        effect: 'Mercancía devuelta al proveedor con descuento en su factura.',
        manualOrigin: 'Digitación directa en celda de la devolución reportada en patio.',
        digitalOrigin: 'Registro de rechazo o devolución en terminal de recepción.',
        useCases: 'De los 120 kg comprados se devuelven 15 kg por mala calidad y el proveedor los descuenta.',
        massBalanceEffect: 'RESTA (-) de Compras para obtener Compra Real (reduce el stock teórico).',
        color: '#F87171'
    },
    GR: {
        letter: 'GR',
        title: 'Compra Real',
        shortName: 'Compra Real',
        sign: '(=)',
        block: 'ENTRADAS (+)',
        editMode: 'auto',
        formula: 'Compra Real = Compras - Dev. Compra',
        effect: 'Subtotal automático de mercancía neta que efectivamente quedó comprada para bodega.',
        manualOrigin: 'Cálculo automático del sistema a partir de Compras y Dev. Compra.',
        digitalOrigin: 'Cálculo automático del sistema en tiempo real.',
        useCases: '120 kg comprados - 15 kg devueltos al proveedor = 105 kg de Compra Real.',
        massBalanceEffect: 'SUMA (+) como entrada neta de compras en el Inventario Calculado.',
        color: '#34D399',
        borderRight: '2px solid #334155'
    },
    H: {
        letter: 'H',
        title: 'Venta del Día (Kg)',
        shortName: 'Venta (Kg)',
        sign: '(-)',
        block: 'VENTAS & PEDIDOS (-)',
        editMode: 'auto',
        effect: 'Pedidos normales de la tanda principal vendidos por peso (kilogramos o libras convertidas a kg). Solo lectura.',
        manualOrigin: 'Pedidos consolidados antes de la hora de corte al lanzar la tanda.',
        digitalOrigin: 'Pedidos confirmados en Portal B2B, correo o administración antes del corte.',
        useCases: 'Todos los pedidos lanzados antes de la hora de corte que piden producto en Kg o Lb.',
        massBalanceEffect: 'RESTA (-) entrando en Venta Total y reduciendo el Inventario Calculado.',
        color: '#60A5FA'
    },
    I: {
        letter: 'I',
        title: 'Venta del Día (Und)',
        shortName: 'Venta (Und)',
        sign: '(-)',
        block: 'VENTAS & PEDIDOS (-)',
        editMode: 'auto',
        effect: 'Pedidos normales vendidos por unidad (cubetas, atados, lechugas), mostrando su peso equivalente en kilogramos cuando aplica. Solo lectura.',
        manualOrigin: 'Pedidos por unidad consolidados antes de la hora de corte.',
        digitalOrigin: 'Pedidos por unidad confirmados antes del corte y alistados en terminal.',
        useCases: '100 cubetas de huevos o 20 lechugas pedidas en la tanda normal (con su peso equivalente en kg).',
        massBalanceEffect: 'RESTA (-) mediante su peso equivalente en Venta Total y reduce el Inventario Calculado.',
        color: '#60A5FA',
        borderRight: '2px solid #334155'
    },
    J: {
        letter: 'J',
        title: 'Peso Venta (Und)',
        shortName: 'Peso (Und)',
        sign: '(-)',
        block: 'VENTAS & PEDIDOS (-)',
        editMode: 'auto',
        effect: 'Kilogramos equivalentes de los productos vendidos por unidad (columna auxiliar interna integrada en Venta Und).',
        manualOrigin: 'Conversión automática por peso estándar del catálogo.',
        digitalOrigin: 'Conversión automática o peso real capturado en alistamiento.',
        useCases: '10 unidades de 0,5 kg equivalen a 5 kg salidos de bodega.',
        massBalanceEffect: 'RESTA (-) entrando en Venta Total y reduciendo el Inventario Calculado.',
        color: '#60A5FA',
        borderRight: '2px solid #334155'
    },
    K: {
        letter: 'K',
        title: 'Producto Escaso',
        shortName: 'Escasos',
        sign: '(+)',
        block: 'ENTRADAS (+)',
        editMode: 'manual_inline',
        effect: 'Producto pedido por clientes que no se consiguió en compra y por tanto NO salió de bodega (en fila consolidada de familia se topa hasta Venta Total).',
        manualOrigin: 'Digitación directa en celda con base en el reporte del comprador de plaza.',
        digitalOrigin: 'Marcación de escasez desde la consola o terminal de Compras/Alistamiento.',
        useCases: 'Pidieron 10 kg de arándano, no hubo en plaza; se compensa para no restarlo del stock.',
        massBalanceEffect: 'SUMA (+) compensando la venta no despachada.',
        color: '#34D399'
    },
    L: {
        letter: 'L',
        title: 'Producto Sin Enviar',
        shortName: 'Sin Enviar',
        sign: '(+)',
        block: 'EXCEPCIONES (+)',
        editMode: 'manual_inline',
        effect: 'Producto pedido que finalmente quedó en bodega sin despachar en ruta (en fila consolidada de familia se topa hasta Venta Total).',
        manualOrigin: 'Digitación directa en celda tras verificación física en muelle.',
        digitalOrigin: 'Registro de ítem no despachado en terminal de alistamiento o despacho.',
        useCases: 'Un pedido se aplazó o quedó una caja sin subir al camión y permaneció en bodega.',
        massBalanceEffect: 'SUMA (+) devolviendo esa cantidad al Inventario Calculado.',
        color: '#34D399'
    },
    M: {
        letter: 'M',
        title: 'Venta Adicional (Post-Corte)',
        shortName: 'Vta. Adicional',
        sign: '(-)',
        block: 'EXCEPCIONES (-)',
        editMode: 'auto',
        effect: 'Pedidos completos o adiciones creadas desde oficina después de la hora de corte. Automática y de solo lectura para proteger pedidos ya facturados.',
        manualOrigin: 'Pedidos extemporáneos o de emergencia ingresados en plataforma después del corte.',
        digitalOrigin: 'Pedidos post-corte ingresados desde Portal B2B, correo o administración tras el corte.',
        useCases: 'CESAP solicita un pedido adicional de 70 kg de papa criolla a las 2:00 p. m. ya cerrada la tanda.',
        massBalanceEffect: 'RESTA (-) sumándose a Venta Total y descontando del Inventario Calculado.',
        color: '#C084FC'
    },
    SP: {
        letter: 'SP',
        title: 'Peso Adicional en Envío',
        shortName: 'Peso Adic. Envío',
        sign: '(-)',
        block: 'EXCEPCIONES (-)',
        editMode: 'manual_modal',
        effect: 'Excedente de peso despachado en remisión física sobre un pedido normal que SÍ se cobra al cliente. Se registra guiado (no en celda libre) para vincularlo al pedido.',
        manualOrigin: 'Botón + en la celda (asistente de 3 pasos), Planilla física de Sobrepesos (IA) o Excel.',
        digitalOrigin: 'Sobrepeso pesado y aprobado para cobro en terminal de alistamiento.',
        useCases: 'El cliente pidió 50 kg y en báscula se enviaron 52 kg; los +2 kg cobrados al cliente se registran aquí.',
        massBalanceEffect: 'RESTA (-) sumándose a Venta Total y descontando del Inventario Calculado.',
        color: '#D946EF'
    },
    M2: {
        letter: 'M2',
        title: 'Venta Adic. No Remisionada',
        shortName: 'Vta. No Remis.',
        sign: '(-)',
        block: 'EXCEPCIONES (-)',
        editMode: 'manual_inline',
        effect: 'Salidas adicionales entregadas desde bodega sin remisión creada en sistema.',
        manualOrigin: 'Digitación directa en celda de ventas de mostrador o despachos manuales reportados por bodega.',
        digitalOrigin: 'Registro manual de contingencia cuando aún no existe orden en plataforma.',
        useCases: 'Venta urgente de mostrador o despacho manual adjunto que aún no tiene orden en plataforma.',
        massBalanceEffect: 'RESTA (-) sumándose a Venta Total y descontando del Inventario Calculado.',
        color: '#A855F7'
    },
    N: {
        letter: 'N',
        title: 'Venta Nómina (Empleados)',
        shortName: 'Vta. Nómina',
        sign: '(-)',
        block: 'EXCEPCIONES (-)',
        editMode: 'manual_inline_and_modal',
        effect: 'Producto vendido internamente a colaboradores con descuento por nómina.',
        manualOrigin: 'Botón + en la celda (seleccionando empleado y cantidad) o digitación directa en celda.',
        digitalOrigin: 'Registro con empleado asignado que alimenta el Reporte de Descuentos de Nómina.',
        useCases: 'Un operario compra 3 kg de aguacate autorizados para descuento de nómina.',
        massBalanceEffect: 'RESTA (-) sumándose a Venta Total y descontando del Inventario Calculado.',
        color: '#60A5FA'
    },
    VT: {
        letter: 'VT',
        title: 'Venta Total',
        shortName: 'Venta Total',
        sign: '(-)',
        block: 'EXCEPCIONES (-)',
        editMode: 'auto',
        formula: 'Venta Total = Venta (Kg) + Venta (Und eq. Kg) + Vta. Adicional + Peso Adic. Envío + Vta. No Remis. + Vta. Nómina',
        effect: 'Consolidado automático de toda la mercancía vendida y despachada en la jornada.',
        manualOrigin: 'Cálculo automático del sistema sumando tanda principal y ventas adicionales.',
        digitalOrigin: 'Cálculo automático del sistema en tiempo real.',
        useCases: 'Permite ver en un solo número el total de kilos salidos por ventas antes de restarlo del inventario.',
        massBalanceEffect: 'RESTA (-) total de salidas comerciales dentro del Inventario Calculado.',
        color: '#38BDF8',
        borderRight: '2px solid #334155'
    },
    O: {
        letter: 'O',
        title: 'Devoluciones de Clientes',
        shortName: 'Devoluciones',
        sign: '(+)',
        block: 'DEVOLUCIONES & MERMAS (+)',
        editMode: 'manual_inline',
        effect: 'Producto rechazado por el cliente en ruta que regresa físicamente a la bodega.',
        manualOrigin: 'Digitación directa en celda tras retorno del camión y verificación de remisión firmada.',
        digitalOrigin: 'Liquidación de novedad en Calidad/SAC con retorno físico marcado en el camión.',
        useCases: 'Un hotel devuelve 5 kg de fresa porque llegó muy madura y el camión la retorna a bodega.',
        massBalanceEffect: 'SUMA (+) reintegrando esos kilos al Inventario Calculado y al Inventario en Bodega.',
        color: '#FBBF24'
    },
    O2: {
        letter: 'O2',
        title: 'Faltante de Devoluciones',
        shortName: 'Falt. Dev.',
        sign: '(-)',
        block: 'DEVOLUCIONES & MERMAS (-)',
        editMode: 'manual_inline',
        effect: 'Diferencia que NO llegó físicamente a bodega respecto a lo reportado devuelto en ruta.',
        manualOrigin: 'Digitación directa en celda al recibir y pesar el camión en patio.',
        digitalOrigin: 'Cruce entre lo reportado por conductor/SAC y recepción física en patio.',
        useCases: 'En ruta reportaron 5 kg devueltos pero al recibir el camión solo llegaron 3 kg (faltan 2 kg).',
        massBalanceEffect: 'RESTA (-) descontando la parte que no ingresó físicamente al Inventario Calculado.',
        color: '#F87171'
    },
    P: {
        letter: 'P',
        title: 'Pesada (Merma)',
        shortName: 'Pesada',
        sign: '(-)',
        block: 'DEVOLUCIONES & MERMAS (-)',
        editMode: 'manual_inline',
        effect: 'Excedente de báscula NO cobrado al cliente (asumido por FruFresco) o merma por calibración/humedad.',
        manualOrigin: 'Digitación directa en celda según tolerancia de pesaje.',
        digitalOrigin: 'Registro automático de sobrepesos no cobrables o ajuste de báscula.',
        useCases: 'Se enviaron +0,2 kg de más en un pedido (por debajo del umbral de cobro) y se asumen como merma.',
        massBalanceEffect: 'RESTA (-) reduciendo el Inventario Calculado como pérdida por pesaje.',
        color: '#FBBF24'
    },
    Q: {
        letter: 'Q',
        title: 'Desperdicio',
        shortName: 'Desperdicio',
        sign: '(-)',
        block: 'DEVOLUCIONES & MERMAS (-)',
        editMode: 'manual_inline',
        effect: 'Producto dañado, sobremaduro o perdido durante almacenamiento y selección.',
        manualOrigin: 'Planilla física de Desperdicio (escáner IA) o digitación directa en celda.',
        digitalOrigin: 'Registro en terminal de bodega o calidad con evidencia fotográfica.',
        useCases: '4 kg de tomate aplastado o podrido dados de baja con evidencia fotográfica.',
        massBalanceEffect: 'RESTA (-) reduciendo el Inventario Calculado.',
        color: '#F87171'
    },
    R: {
        letter: 'R',
        title: 'Basura / Descapote',
        shortName: 'Basura',
        sign: '(-)',
        block: 'DEVOLUCIONES & MERMAS (-)',
        editMode: 'manual_inline',
        effect: 'Descarte orgánico no aprovechable (hojas externas, cáscaras, tallos).',
        manualOrigin: 'Planilla física de Basura/Descapote (escáner IA) o digitación directa en celda.',
        digitalOrigin: 'Registro en terminal de alistamiento o procesamiento.',
        useCases: '6 kg de hojas externas de repollo o descapote de piña descartados en alistamiento.',
        massBalanceEffect: 'RESTA (-) reduciendo el Inventario Calculado.',
        color: '#FBBF24',
        borderRight: '2px solid #334155'
    },
    S: {
        letter: 'S',
        title: 'Inventario Calculado',
        shortName: 'Cálculo Final',
        sign: '(=)',
        block: 'CIERRE & BODEGA',
        editMode: 'auto',
        formula: 'Calculado = Inicial + Corrección + Compra Real - Venta Total + Escasos + Sin Enviar + Devoluciones - Falt. Dev. - Pesada - Desperdicio - Basura - Donaciones',
        effect: 'Existencia teórica exacta que debería haber físicamente en bodega al cerrar el día.',
        manualOrigin: 'Cálculo automático del sistema con todas las entradas y salidas registradas.',
        digitalOrigin: 'Cálculo automático del sistema en tiempo real.',
        useCases: 'Se compara directamente contra el Inventario en Bodega para detectar Faltantes o Sobrantes.',
        massBalanceEffect: 'RESULTADO (=) teórico del balance de masas del día.',
        color: '#5EEAD4'
    },
    T: {
        letter: 'T',
        title: 'Conteo Físico Bodega',
        shortName: 'Conteo Físico',
        sign: '(Físico)',
        block: 'CIERRE & BODEGA',
        editMode: 'manual_inline',
        effect: 'Cantidad real pesada y contada físicamente en bodega al finalizar la jornada (debe excluir físicamente las devoluciones para evitar doble conteo).',
        manualOrigin: 'Planilla física de Conteo en 6 Folios (escáner IA), Excel o digitación directa en celda.',
        digitalOrigin: 'Toma física de inventario registrada desde dispositivo en bodega.',
        useCases: 'Al cerrar turno, bodega pesa 102 kg reales en canastillas y lo registra aquí.',
        massBalanceEffect: 'BASE FÍSICA que al sumarse con Devoluciones netas conforma el Inventario en Bodega.',
        color: '#34D399',
        borderRight: '2px solid #334155'
    },
    U: {
        letter: 'U',
        title: 'Inventario en Bodega',
        shortName: 'Inv. Bodega',
        sign: '(Fís. + Dev.)',
        block: 'CIERRE & BODEGA',
        editMode: 'auto',
        formula: 'Inv. Bodega = Conteo Físico + Max(0, Devoluciones - Falt. Dev.)',
        effect: 'Saldo físico total disponible en bodega (Conteo Físico + Devoluciones netas) que alimenta Compras y el Inventario Inicial de mañana.',
        manualOrigin: 'Cálculo automático sumando Conteo Físico y Devoluciones netas.',
        digitalOrigin: 'Cálculo automático en tiempo real para Compras y cierre oficial.',
        useCases: 'Conteo físico de 102 kg + 0,76 kg devueltos de ruta = 102,76 kg disponibles en bodega para Compras.',
        massBalanceEffect: 'RESULTADO (=) físico real de cierre heredado a Compras y al día siguiente.',
        color: '#F8FAFC',
        borderRight: '2px solid #334155'
    },
    V: {
        letter: 'V',
        title: 'Faltantes',
        shortName: 'Faltantes',
        sign: '(-)',
        block: 'CONCILIACIÓN (-)',
        editMode: 'auto',
        formula: 'Faltantes = Max(0, Calculado - Inv. Bodega)  [solo si hay Conteo Físico; tol. 0,001]',
        effect: 'Diferencia negativa: aparece automáticamente tras registrar el Conteo Físico cuando hay MENOS producto real en bodega del que calcula el sistema.',
        manualOrigin: 'Cálculo automático al ingresar el Conteo Físico de cierre.',
        digitalOrigin: 'Cálculo automático al registrar el Conteo Físico de cierre.',
        useCases: 'El sistema calcula 20 kg pero Inv. Bodega es 17 kg → Faltante de 3 kg.',
        massBalanceEffect: 'CONCILIACIÓN (-): alerta de pérdida o salida sin registrar (solo en fila Consolidada/Estándar).',
        color: '#F87171'
    },
    W: {
        letter: 'W',
        title: 'Sobrantes',
        shortName: 'Sobrantes',
        sign: '(+)',
        block: 'CONCILIACIÓN (+)',
        editMode: 'auto',
        formula: 'Sobrantes = Max(0, Inv. Bodega - Calculado)  [solo si hay Conteo Físico; tol. 0,001]',
        effect: 'Diferencia positiva: aparece automáticamente tras registrar el Conteo Físico cuando hay MÁS producto real en bodega del que calcula el sistema.',
        manualOrigin: 'Cálculo automático al ingresar el Conteo Físico de cierre.',
        digitalOrigin: 'Cálculo automático al registrar el Conteo Físico de cierre.',
        useCases: 'El sistema calcula 15 kg pero Inv. Bodega es 18 kg → Sobrante de 3 kg.',
        massBalanceEffect: 'CONCILIACIÓN (+): alerta de entrada no registrada o pesaje a favor (solo en fila Consolidada/Estándar).',
        color: '#34D399'
    },
    X: {
        letter: 'X',
        title: 'Donaciones / Banco Alimentos',
        shortName: 'Donaciones',
        sign: '(-)',
        block: 'CONCILIACIÓN',
        editMode: 'manual_inline',
        effect: 'Mercancía retirada de bodega para donación autorizada o Banco de Alimentos.',
        manualOrigin: 'Planilla física de Donaciones (escáner IA) o digitación directa en celda.',
        digitalOrigin: 'Registro autorizado de salida por donación desde bodega.',
        useCases: '12 kg de fruta madura entregados al Banco de Alimentos con soporte.',
        massBalanceEffect: 'RESTA (-) reduciendo el Inventario Calculado.',
        color: '#F472B6'
    }
};

export const matchNumericFilter = (val: number | null | undefined, filterStr: string): boolean => {
    if (!filterStr || !filterStr.trim()) return true;
    const num = (typeof val === 'number' && !isNaN(val)) ? val : 0;
    const raw = filterStr.trim().toLowerCase();

    // 1. En blanco / sin datos / cero
    if (raw === 'en blanco' || raw === 'blanco' || raw === 'vacío' || raw === 'vacio' || raw === 'empty' || raw === 'null') {
        return Math.abs(num) <= 0.0001;
    }

    // 2. Con valores / con datos / no cero
    if (raw === 'con valores' || raw === 'con datos' || raw === 'not empty' || raw === 'lleno') {
        return Math.abs(num) > 0.0001;
    }

    // 3. En rango de (ej: "10..50", "10 a 50", "10 - 50", "rango 10..50")
    if (raw.includes('..') || raw.includes(' a ') || (raw.includes(' - ') && !raw.startsWith('-'))) {
        let parts: string[] = [];
        if (raw.includes('..')) parts = raw.split('..');
        else if (raw.includes(' a ')) parts = raw.split(' a ');
        else parts = raw.split(' - ');

        if (parts.length === 2) {
            const min = parseFloat(parts[0].replace(/[^0-9.-]/g, ''));
            const max = parseFloat(parts[1].replace(/[^0-9.-]/g, ''));
            if (!isNaN(min) && !isNaN(max)) {
                const low = Math.min(min, max);
                const high = Math.max(min, max);
                return num >= low && num <= high;
            }
        }
    }

    // 4. Operadores convencionales (!=, <>, >=, <=, >, <, =)
    if (raw.startsWith('!=') || raw.startsWith('<>')) {
        const target = parseFloat(raw.replace(/^(!=|<>)/, '').trim());
        return !isNaN(target) ? Math.abs(num - target) > 0.001 : true;
    }
    if (raw.startsWith('>=')) {
        const target = parseFloat(raw.substring(2).trim());
        return !isNaN(target) ? num >= target : true;
    }
    if (raw.startsWith('<=')) {
        const target = parseFloat(raw.substring(2).trim());
        return !isNaN(target) ? num <= target : true;
    }
    if (raw.startsWith('>')) {
        const target = parseFloat(raw.substring(1).trim());
        return !isNaN(target) ? num > target : true;
    }
    if (raw.startsWith('<')) {
        const target = parseFloat(raw.substring(1).trim());
        return !isNaN(target) ? num < target : true;
    }
    if (raw.startsWith('=')) {
        const target = parseFloat(raw.substring(1).trim());
        return !isNaN(target) ? Math.abs(num - target) <= 0.001 : true;
    }

    // Número directo (ej: "5" o "-19" => igualdad)
    const parsed = parseFloat(raw);
    if (!isNaN(parsed)) {
        return Math.abs(num - parsed) <= 0.001;
    }
    return true;
};

const getCompactCellLabel = (name: string, shortName?: string | null): string => {
    if (shortName && shortName.trim().length > 0 && shortName.trim().length <= 12) {
        return shortName.trim();
    }
    const lower = (name || '').toLowerCase();
    if (lower.includes('abarrote')) return 'Abarrotes';
    if (lower.includes('hortaliza')) return 'Hortalizas';
    if (lower.includes('verdura')) return 'Verduras';
    if (lower.includes('papa')) return 'Papas';
    if (lower.includes('fresa') || lower.includes('mora')) return 'Fresas';
    if (lower.includes('fruta')) return 'Frutas';
    return name.split(/[,&/]/)[0].trim();
};

export default function InventoryDailyBalanceTab({ 
    workCells, 
    externalDate, 
    onDateChange,
    onExitFullscreen,
    initialFullscreen = true
}: InventoryDailyBalanceTabProps) {
    const { user, profile, loading: authLoading } = useAuth();

    // Modo Consola Focus Fullscreen (SPEC.md §8.8.7)
    const [isFullscreen, setIsFullscreen] = useState<boolean>(initialFullscreen);

    // Escucha de tecla Escape para desmaximizar (sin cerrar Focus si se está editando una celda o input)
    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'Escape' || !isFullscreen || e.defaultPrevented) return;
            const target = e.target as HTMLElement | null;
            if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) {
                target.blur();
                return;
            }
            setIsFullscreen(false);
            if (onExitFullscreen) onExitFullscreen();
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isFullscreen, onExitFullscreen]);

    const handleExitFullscreen = useCallback(() => {
        setIsFullscreen(false);
        if (onExitFullscreen) onExitFullscreen();
    }, [onExitFullscreen]);

    // Arrastre y Reorganización de Columnas (SPEC.md §8.8.10)
    const [columnOrder, setColumnOrder] = useState<string[]>(() => {
        if (typeof window !== 'undefined') {
            try {
                const saved = localStorage.getItem('frufresco_inventory_col_order');
                if (saved) {
                    const parsed = JSON.parse(saved);
                    if (Array.isArray(parsed) && parsed.length > 0) {
                        const filtered = parsed.filter(k => k !== 'J');
                        if (!filtered.includes('SP')) {
                            const mIdx = filtered.indexOf('M');
                            if (mIdx !== -1) filtered.splice(mIdx + 1, 0, 'SP');
                            else filtered.push('SP');
                        }
                        if (!filtered.includes('M2')) {
                            const spIdx = filtered.indexOf('SP');
                            if (spIdx !== -1) filtered.splice(spIdx + 1, 0, 'M2');
                            else {
                                const mIdx = filtered.indexOf('M');
                                if (mIdx !== -1) filtered.splice(mIdx + 1, 0, 'M2');
                                else filtered.push('M2');
                            }
                        }
                        if (!filtered.includes('G2')) {
                            const gIdx = filtered.indexOf('G');
                            if (gIdx !== -1) filtered.splice(gIdx + 1, 0, 'G2');
                            else filtered.push('G2');
                        }
                        if (!filtered.includes('GR')) {
                            const g2Idx = filtered.indexOf('G2');
                            if (g2Idx !== -1) filtered.splice(g2Idx + 1, 0, 'GR');
                            else filtered.push('GR');
                        }
                        if (!filtered.includes('VT')) {
                            const nIdx = filtered.indexOf('N');
                            if (nIdx !== -1) filtered.splice(nIdx + 1, 0, 'VT');
                            else filtered.push('VT');
                        }
                        if (!filtered.includes('O2')) {
                            const oIdx = filtered.indexOf('O');
                            if (oIdx !== -1) filtered.splice(oIdx + 1, 0, 'O2');
                            else filtered.push('O2');
                        }
                        if (!filtered.includes('U')) {
                            const tIdx = filtered.indexOf('T');
                            if (tIdx !== -1) filtered.splice(tIdx + 1, 0, 'U');
                            else filtered.push('U');
                        }
                        return filtered;
                    }
                }
            } catch (e) {
                console.warn('[BalanceDiario] Error reading frufresco_inventory_col_order from localStorage:', e);
            }
        }
        return DEFAULT_COLUMN_ORDER;
    });
    const [draggedCol, setDraggedCol] = useState<string | null>(null);
    const [dragOverCol, setDragOverCol] = useState<string | null>(null);

    const handleDragStart = (e: React.DragEvent, colKey: string) => {
        e.dataTransfer.setData('text/plain', colKey);
        setDraggedCol(colKey);
    };

    const handleDragOver = (e: React.DragEvent, colKey: string) => {
        e.preventDefault();
        e.dataTransfer.dropEffect = 'move';
        if (dragOverCol !== colKey) {
            setDragOverCol(colKey);
        }
    };

    const handleDrop = (e: React.DragEvent, targetColKey: string) => {
        e.preventDefault();
        const sourceColKey = e.dataTransfer.getData('text/plain') || draggedCol;
        setDraggedCol(null);
        setDragOverCol(null);
        if (!sourceColKey || sourceColKey === targetColKey) return;

        setColumnOrder(prevOrder => {
            const newOrder = [...prevOrder];
            const sourceIdx = newOrder.indexOf(sourceColKey);
            const targetIdx = newOrder.indexOf(targetColKey);
            if (sourceIdx === -1 || targetIdx === -1) return prevOrder;
            newOrder.splice(sourceIdx, 1);
            newOrder.splice(targetIdx, 0, sourceColKey);
            return newOrder;
        });
    };

    const handleDragEnd = () => {
        setDraggedCol(null);
        setDragOverCol(null);
    };

    const resetColumnOrder = () => {
        setColumnOrder(DEFAULT_COLUMN_ORDER);
    };

    // Ancho dinámico de columnas redimensionables por arrastre (Opción 1 - SPEC.md §8.8.11)
    const [columnWidths, setColumnWidths] = useState<Record<string, number>>(() => {
        if (typeof window !== 'undefined') {
            try {
                const saved = localStorage.getItem('frufresco_inventory_col_widths');
                if (saved) return JSON.parse(saved);
            } catch (e) {
                console.warn('[BalanceDiario] Error reading frufresco_inventory_col_widths from localStorage:', e);
            }
        }
        return {};
    });

    const getColWidth = useCallback((colKey: string): number => {
        return columnWidths[colKey] || 95;
    }, [columnWidths]);

    const handleResetColWidth = useCallback((colKey: string) => {
        setColumnWidths(prev => {
            const next = { ...prev };
            delete next[colKey];
            try {
                localStorage.setItem('frufresco_inventory_col_widths', JSON.stringify(next));
            } catch (e) {
                console.warn('[BalanceDiario] Error saving frufresco_inventory_col_widths to localStorage:', e);
            }
            return next;
        });
    }, []);

    const resizingRef = useRef<{ colKey: string; startX: number; startWidth: number } | null>(null);

    const handleResizeStart = useCallback((e: React.MouseEvent, colKey: string) => {
        e.preventDefault();
        e.stopPropagation();
        closeInventoryHeaderTooltips();
        const startWidth = columnWidths[colKey] || 95;
        const startX = e.clientX;
        resizingRef.current = { colKey, startX, startWidth };

        const handleMouseMove = (moveEvent: MouseEvent) => {
            if (!resizingRef.current) return;
            const deltaX = moveEvent.clientX - startX;
            const newWidth = Math.max(50, Math.min(350, Math.round(startWidth + deltaX)));
            setColumnWidths(prev => {
                const next = { ...prev, [colKey]: newWidth };
                try {
                    localStorage.setItem('frufresco_inventory_col_widths', JSON.stringify(next));
                } catch (err) {
                    console.warn('[BalanceDiario] Error persisting col width resize:', err);
                }
                return next;
            });
        };

        const handleMouseUp = () => {
            resizingRef.current = null;
            window.removeEventListener('mousemove', handleMouseMove);
            window.removeEventListener('mouseup', handleMouseUp);
            document.body.style.cursor = '';
            document.body.style.userSelect = '';
        };

        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', handleMouseUp);
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
    }, [columnWidths]);

    const isColumnOrderCustom = useMemo(() => {
        return columnOrder.some((col, idx) => col !== DEFAULT_COLUMN_ORDER[idx]);
    }, [columnOrder]);

    // Fila de Filtros y Ordenamiento Conmutables por Columna (SPEC.md §8.8.9)
    const [isColumnFilterOpen, setIsColumnFilterOpen] = useState<boolean>(false);
    const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
    const [columnSort, setColumnSort] = useState<{ colKey: string; direction: 'asc' | 'desc' | 'parents_first' } | null>(null);
    const [selectedCellsFilter, setSelectedCellsFilter] = useState<string[]>([]);
    const [hierarchyFilter, setHierarchyFilter] = useState<HierarchyFilterType>('ALL');
    const [selectedUnitFilter, setSelectedUnitFilter] = useState<string>('ALL');
    const [activeFilterPopover, setActiveFilterPopover] = useState<{ colKey: string; anchorRect: DOMRect } | null>(null);

    const clearAllColumnFilters = useCallback(() => {
        setColumnFilters({});
        setColumnSort(null);
        setSelectedCellsFilter([]);
        setHierarchyFilter('ALL');
        setSelectedUnitFilter('ALL');
    }, []);

    // Atajo de teclado estándar Excel Ctrl+Shift+L para alternar filtros
    useEffect(() => {
        const handleFilterShortcut = (e: KeyboardEvent) => {
            if (e.ctrlKey && e.shiftKey && (e.key === 'L' || e.key === 'l')) {
                e.preventDefault();
                setIsColumnFilterOpen(prev => !prev);
            }
        };
        window.addEventListener('keydown', handleFilterShortcut);
        return () => window.removeEventListener('keydown', handleFilterShortcut);
    }, []);

    const activeFilterCount = useMemo(() => {
        let count = Object.values(columnFilters).filter(v => v && v.trim().length > 0).length;
        if (selectedCellsFilter.length > 0) count++;
        if (hierarchyFilter !== 'ALL') count++;
        if (selectedUnitFilter !== 'ALL') count++;
        if (columnSort) count++;
        return count;
    }, [columnFilters, selectedCellsFilter, hierarchyFilter, selectedUnitFilter, columnSort]);

    // Gobernanza SoD: Solo Yina Cortés (Jefatura de Inventario) o Superadmins tienen permiso de edición
    const canEditSheet = useMemo(() => {
        if (!profile) return false;
        if (profile.role === 'admin' || profile.role === 'sys_admin') return true;
        if (profile.role === 'inventory_manager' || profile.role === 'inventario') return true;

        const email = (user?.email || '').toLowerCase();
        const contactName = (profile.contact_name || '').toLowerCase();
        const companyName = (profile.company_name || '').toLowerCase();
        if (email.includes('yina') || contactName.includes('yina') || companyName.includes('yina')) {
            return true;
        }

        return (
            checkUserPermission(profile, 'commercial.inventory.edit') ||
            checkUserPermission(profile, 'admin.inventory.edit') ||
            checkUserPermission(profile, 'admin.commercial.inventory')
        );
    }, [profile, user]);

    const todayStr = getBogotaDateString();
    const balanceDateDefault = externalDate || todayStr;
    const [balanceDate, setBalanceDate] = useState<string>(balanceDateDefault);
    const [checklistStatus, setChecklistStatus] = useState<DailyChecklistStatus | null>(null);
    const [savingNovedadCol, setSavingNovedadCol] = useState<NovedadColumnKey | null>(null);
    const [initialResolutionMeta, setInitialResolutionMeta] = useState<{
        sourceDate: string | null;
        sourceKind: InventorySourceKind;
        hasConflicts: boolean;
        conflictCount: number;
    } | null>(null);

    const handleToggleNovedadZero = async (colKey: NovedadColumnKey) => {
        if (!canEditSheet || savingNovedadCol) return;
        const currentlyMarked = Boolean(checklistStatus?.novedades?.[colKey]?.marked);
        setSavingNovedadCol(colKey);
        try {
            await saveDailyNovedadZero({
                supabase,
                balanceDate,
                colKey,
                marked: !currentlyMarked,
                operatorName: profile?.contact_name || user?.email || 'Jefatura de Inventarios',
            });
            const refreshed = await getDailyManualChecklistStatus(supabase, balanceDate);
            setChecklistStatus(refreshed);
            notify(
                !currentlyMarked
                    ? `Columna ${colKey} marcada "Sin novedad hoy (0)" para ${balanceDate}.`
                    : `Marca "Sin novedad hoy (0)" removida en Columna ${colKey}.`,
                'success'
            );
        } catch (err: any) {
            console.error('Error toggling novedad zero:', err);
            notify('Error guardando estado sin novedad: ' + (err?.message || err), 'error');
        } finally {
            setSavingNovedadCol(null);
        }
    };

    // Escenario 488 §3: Estado y handlers del mini-modal guiado de 3 pasos para sobrepesos en Col M
    interface OverweightOrderCandidate {
        orderItemId: string;
        orderId: string;
        sequenceId: number | null;
        clientName: string;
        quantity: number;
        pickedQuantity: number | null;
        unitPrice: number;
        unit: string;
        status: string;
    }

    const [overweightModalProduct, setOverweightModalProduct] = useState<{
        productId: string;
        productName: string;
        accountingId: number | string;
        unitOfMeasure: string;
        currentColMTotal: number;
        currentColMDetails: string[];
        readOnly: boolean;
        mode: 'additional_detail' | 'overweight';
    } | null>(null);
    const [overweightStep, setOverweightStep] = useState<1 | 2 | 3>(1);
    const [overweightLoadingOrders, setOverweightLoadingOrders] = useState(false);
    const [overweightOrderItems, setOverweightOrderItems] = useState<OverweightOrderCandidate[]>([]);
    const [overweightSearch, setOverweightSearch] = useState('');
    const [selectedOverweightItem, setSelectedOverweightItem] = useState<OverweightOrderCandidate | null>(null);
    const [overweightPickedInput, setOverweightPickedInput] = useState('');
    const [overweightThresholdCop, setOverweightThresholdCop] = useState<number>(2000);
    const [overweightSubmitting, setOverweightSubmitting] = useState(false);

    const openOverweightModal = async (row: InventoryDailyRow, mode: 'additional_detail' | 'overweight' = 'overweight') => {
        const isAdditionalOnly = mode === 'additional_detail';
        const isReadOnlyModal = isAdditionalOnly || !canEditSheet || sheetMode !== 'manual_edit' || Boolean(closingRecord?.is_locked);
        const targetTotal = isAdditionalOnly ? (row.colM_additionalSales || 0) : (row.colSP_overweightSales || 0);
        const targetTooltip = isAdditionalOnly ? (row.colM_additionalTooltip || '') : (row.colSP_overweightTooltip || '');

        if (isReadOnlyModal && targetTotal <= 0) return;

        const details = targetTooltip
            .split('\n')
            .map(s => s.trim())
            .filter(Boolean);

        setOverweightModalProduct({
            productId: row.productId,
            productName: row.colD_productName,
            accountingId: row.colB_idProducto,
            unitOfMeasure: row.unit_of_measure || 'Kg',
            currentColMTotal: targetTotal,
            currentColMDetails: details,
            readOnly: isReadOnlyModal,
            mode,
        });
        setOverweightStep(1);
        setSelectedOverweightItem(null);
        setOverweightPickedInput('');
        setOverweightSearch('');
        setOverweightOrderItems([]);

        if (isReadOnlyModal) return;
        setOverweightLoadingOrders(true);

        try {
            const launchedStatuses = ['para_compra', 'in_preparation', 'picking', 'shipped', 'delivered'];
            const [{ data: ordersData, error: ordersErr }, { data: thresholdSetting, error: thresholdErr }] = await Promise.all([
                supabase
                    .from('orders')
                    .select('id, sequence_id, status, profiles(company_name, contact_name)')
                    .eq('delivery_date', balanceDate)
                    .in('status', launchedStatuses)
                    .order('sequence_id', { ascending: true })
                    .range(0, 999),
                supabase
                    .from('app_settings')
                    .select('value')
                    .eq('key', 'overweight_billing_threshold_cop')
                    .maybeSingle(),
            ]);

            if (ordersErr) throw ordersErr;
            if (thresholdErr) throw thresholdErr;

            const parsedThreshold = Number(thresholdSetting?.value);
            setOverweightThresholdCop(Number.isFinite(parsedThreshold) && parsedThreshold > 0 ? parsedThreshold : 2000);

            const orderIds = (ordersData || []).map((o: any) => o.id);
            if (orderIds.length === 0) {
                setOverweightOrderItems([]);
                return;
            }

            const orderMeta = new Map<string, { sequenceId: number | null; clientName: string; status: string }>(
                (ordersData || []).map((o: any) => {
                    const prof = Array.isArray(o.profiles) ? o.profiles[0] : o.profiles;
                    return [
                        o.id,
                        {
                            sequenceId: o.sequence_id ?? null,
                            clientName: prof?.company_name || prof?.contact_name || 'Cliente',
                            status: o.status || '',
                        },
                    ];
                })
            );

            const { data: itemsData, error: itemsErr } = await supabase
                .from('order_items')
                .select('id, order_id, quantity, picked_quantity, unit_price, unit')
                .eq('product_id', row.productId)
                .in('order_id', orderIds)
                .range(0, 999);

            if (itemsErr) throw itemsErr;

            const candidates: OverweightOrderCandidate[] = (itemsData || []).map((it: any) => {
                const meta = orderMeta.get(it.order_id);
                return {
                    orderItemId: it.id,
                    orderId: it.order_id,
                    sequenceId: meta?.sequenceId ?? null,
                    clientName: meta?.clientName || 'Cliente',
                    quantity: Number(it.quantity) || 0,
                    pickedQuantity: it.picked_quantity !== null && it.picked_quantity !== undefined ? Number(it.picked_quantity) : null,
                    unitPrice: Number(it.unit_price) || 0,
                    unit: it.unit || row.unit_of_measure || 'Kg',
                    status: meta?.status || '',
                };
            });

            setOverweightOrderItems(candidates);
        } catch (err: any) {
            console.error('Error cargando pedidos para sobrepeso:', err);
            notify('Error cargando pedidos lanzados: ' + (err?.message || err), 'error');
        } finally {
            setOverweightLoadingOrders(false);
        }
    };

    const handleSubmitOverweight = async (targetCol: 'M' | 'P') => {
        if (!overweightModalProduct || !selectedOverweightItem || overweightSubmitting) return;
        const parsedPicked = parseFloat(overweightPickedInput.replace(',', '.'));
        if (!Number.isFinite(parsedPicked) || parsedPicked <= 0) {
            notify('Ingresa un peso real enviado válido mayor a 0.', 'error');
            return;
        }

        const deltaKg = Number((parsedPicked - selectedOverweightItem.quantity).toFixed(3));
        setOverweightSubmitting(true);
        try {
            const { error: itemUpdErr } = await supabase
                .from('order_items')
                .update({ picked_quantity: parsedPicked })
                .eq('id', selectedOverweightItem.orderItemId);
            if (itemUpdErr) throw itemUpdErr;

            const refTypesToClear = isSandbox
                ? [`sandbox_${INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_SALE}`, `sandbox_${INVENTORY_MOVEMENT_SUBTYPES.WASTE_WEIGHING}`]
                : [INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_SALE, INVENTORY_MOVEMENT_SUBTYPES.WASTE_WEIGHING];

            const { error: delPrevErr } = await supabase
                .from('inventory_movements')
                .delete()
                .eq('reference_id', selectedOverweightItem.orderItemId)
                .in('reference_type', refTypesToClear);
            if (delPrevErr) throw delPrevErr;

            if (deltaKg > 0.0001) {
                const { data: whData, error: whErr } = await supabase
                    .from('warehouses')
                    .select('id')
                    .limit(1)
                    .maybeSingle();
                if (whErr) throw whErr;

                const baseRefType = targetCol === 'M'
                    ? INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_SALE
                    : INVENTORY_MOVEMENT_SUBTYPES.WASTE_WEIGHING;
                const effectiveRefType = isSandbox ? `sandbox_${baseRefType}` : baseRefType;
                const notePrefix = isSandbox ? '[SANDBOX] ' : '';

                const { error: insErr } = await supabase
                    .from('inventory_movements')
                    .insert({
                        product_id: overweightModalProduct.productId,
                        warehouse_id: whData?.id || null,
                        type: 'exit',
                        quantity: -deltaKg,
                        reference_type: effectiveRefType,
                        reference_id: selectedOverweightItem.orderItemId,
                        notes: `${notePrefix}Sobrepeso remisión #${selectedOverweightItem.sequenceId ?? '?'} · ${selectedOverweightItem.clientName}: +${formatNumber(deltaKg, 2)} kg`,
                        created_at: `${balanceDate}T12:00:00.000Z`,
                    });
                if (insErr) throw insErr;

                notify(
                    `Sobrepeso (+${formatNumber(deltaKg, 2)} kg) registrado en ${targetCol === 'M' ? 'Peso Adic. Envío (Cobrar al cliente)' : 'Pesada / Merma'}.`,
                    'success'
                );
            } else {
                notify('Peso real enviado actualizado sin excedente sobre lo pedido.', 'info');
            }

            setOverweightModalProduct(null);
            await loadDailyData(true);
        } catch (err: any) {
            console.error('Error guardando sobrepeso:', err);
            notify('Error guardando sobrepeso: ' + (err?.message || err), 'error');
        } finally {
            setOverweightSubmitting(false);
        }
    };

    const handleClearManualAdditionalSale = async (productId: string, productName: string) => {
        if (!canEditSheet || closingRecord?.is_locked) return;
        const confirmed = window.confirm(
            `¿Limpiar los ajustes manuales de Peso Adic. Envío para "${productName}" en ${balanceDate}? Los pedidos adicionales y sobrepesos anclados a pedidos no se eliminarán.`
        );
        if (!confirmed) return;

        try {
            const { startUtcIso, endUtcIso } = getBogotaDayRangeUtcIso(balanceDate);
            const effectiveRefType = isSandbox
                ? `sandbox_${INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_SALE}`
                : INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_SALE;

            const { error: delErr } = await supabase
                .from('inventory_movements')
                .delete()
                .eq('product_id', productId)
                .eq('reference_type', effectiveRefType)
                .is('reference_id', null)
                .gte('created_at', startUtcIso)
                .lte('created_at', endUtcIso);

            if (delErr) throw delErr;

            const startMs = new Date(startUtcIso).getTime();
            const endMs = new Date(endUtcIso).getTime();
            setMovements(prev => prev.filter(m => {
                const ref = (m.reference_type || '').toLowerCase();
                const ms = new Date(m.created_at).getTime();
                const isTargetMov = m.product_id === productId
                    && ref === effectiveRefType.toLowerCase()
                    && !m.reference_id
                    && ms >= startMs
                    && ms <= endMs;
                return !isTargetMov;
            }));
            notify('Ajuste manual de Peso Adic. Envío eliminado.', 'info');
        } catch (err: any) {
            console.error('Error limpiando ajuste manual Peso Adic. Envío:', err);
            notify('Error limpiando ajuste manual: ' + (err?.message || err), 'error');
        }
    };

    useEffect(() => {
        if (externalDate && externalDate !== balanceDate) {
            setBalanceDate(externalDate);
        }
    }, [externalDate]);



    const handleDateChange = (newDate: string) => {
        startTransition(() => {
            setBalanceDate(newDate);
            setCollapsedFamilies({});
            setColumnOrder(DEFAULT_COLUMN_ORDER);
            setColumnFilters({});
        });
        if (onDateChange) {
            onDateChange(newDate);
        }
    };

    const [sheetMode, setSheetMode] = useState<'view' | 'manual_edit'>('view');

    // MODO SANDBOX DE SIMULACIÓN AISLADA (SPEC.md §8.8.13)
    const [isSandbox, setIsSandbox] = useState<boolean>(false);
    const [isPurgeModalOpen, setIsPurgeModalOpen] = useState<boolean>(false);
    const [purgeConfirmText, setPurgeConfirmText] = useState<string>('');
    const [isPurging, setIsPurging] = useState<boolean>(false);
    // Estado persistido de visibilidad de indicadores (Por defecto colapsado para maximizar área de tabla)
    const [showKpis, setShowKpis] = useState<boolean>(false);

    useEffect(() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('frufresco_daily_balance_show_kpis');
            if (saved !== null) {
                setShowKpis(saved === 'true');
            }
        }
    }, []);

    const handleToggleKpis = useCallback(() => {
        setShowKpis(prev => {
            const next = !prev;
            if (typeof window !== 'undefined') {
                localStorage.setItem('frufresco_daily_balance_show_kpis', String(next));
            }
            return next;
        });
    }, []);

    const [selectedCell, setSelectedCell] = useState<string>('ALL');

    const cellOptions = useMemo(() => [
        { 
            value: 'ALL', 
            label: 'Todas', 
            fullLabel: `Todas las Células (${workCells.length})`
        },
        ...workCells.map(c => ({
            value: c.inventory_group || c.name,
            label: getCompactCellLabel(c.name, c.short_name),
            fullLabel: c.name
        }))
    ], [workCells]);

    const selectedCellOption = useMemo(() => {
        return cellOptions.find(opt => opt.value === selectedCell) || cellOptions[0];
    }, [cellOptions, selectedCell]);

    const [searchQuery, setSearchQuery] = useState<string>('');
    const deferredSearchQuery = useDeferredValue(searchQuery);
    const [showHelpTooltip, setShowHelpTooltip] = useState<boolean>(false);
    const [loading, setLoading] = useState<boolean>(true);
    const [refreshing, setRefreshing] = useState<boolean>(false);

interface CommittedSaleData {
    pureKg: number;
    totalUnits: number;
    totalUnitWeightKg: number;
    unitGroups: Map<string, { units: number; weightKg: number }>;
}

    const [products, setProducts] = useState<ProductItem[]>([]);
    const [movements, setMovements] = useState<RawMovement[]>([]);
    const [committedSalesMap, setCommittedSalesMap] = useState<Map<string, CommittedSaleData>>(new Map());
    const [postCutoffSalesMap, setPostCutoffSalesMap] = useState<Map<string, SerializedPostCutoffSale>>(new Map());
    const [salesLoadError, setSalesLoadError] = useState<string | null>(null);
    const [salesLoaded, setSalesLoaded] = useState<boolean>(false);
    const loadRequestIdRef = useRef<number>(0);
    const [costMatrixMap, setCostMatrixMap] = useState<Map<string, number>>(new Map());

    // Modales de apoyo
    const [isWasteModalOpen, setIsWasteModalOpen] = useState(false);
    const [isPayrollModalOpen, setIsPayrollModalOpen] = useState(false);
    const [quickPayrollModal, setQuickPayrollModal] = useState<{
        productId: string;
        productName: string;
        accountingId: number | string;
        unitOfMeasure: string;
    } | null>(null);
    const [quickPayrollEmployee, setQuickPayrollEmployee] = useState('');
    const [quickPayrollQty, setQuickPayrollQty] = useState('');
    const [quickPayrollNotes, setQuickPayrollNotes] = useState('');
    const [savingQuickPayroll, setSavingQuickPayroll] = useState(false);

    const openQuickPayrollModal = (row: InventoryDailyRow) => {
        if (!canEditSheet || closingRecord?.is_locked) return;
        setQuickPayrollModal({
            productId: row.productId,
            productName: row.colD_productName,
            accountingId: row.colB_idProducto,
            unitOfMeasure: row.unit_of_measure || 'Kg',
        });
        setQuickPayrollEmployee('');
        setQuickPayrollQty('');
        setQuickPayrollNotes('');
    };

    const handleSaveQuickPayrollSale = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!quickPayrollModal || savingQuickPayroll) return;
        const empName = quickPayrollEmployee.trim();
        const qtyVal = parseFloat(quickPayrollQty.replace(',', '.'));
        if (!empName) {
            notify('Ingresa el nombre del empleado.', 'warning');
            return;
        }
        if (!Number.isFinite(qtyVal) || qtyVal <= 0) {
            notify('Ingresa una cantidad mayor a 0.', 'warning');
            return;
        }

        setSavingQuickPayroll(true);
        try {
            const { data: whData } = await supabase.from('warehouses').select('id').limit(1).single();
            const warehouseId = whData?.id;
            const supervisorSignature = profile?.contact_name || user?.email || 'Jefatura de Inventarios';
            const unitCost = costMatrixMap.get(quickPayrollModal.productId) || 0;
            const totalPayroll = Math.round(qtyVal * unitCost);
            const payrollPart = totalPayroll > 0 ? ` | Valor Nómina: $${formatNumber(totalPayroll)}` : '';
            const obsPart = quickPayrollNotes.trim() ? ` | Obs: ${quickPayrollNotes.trim()}` : '';
            const rawNote = `[AJUSTE AUTORIZADO - ${supervisorSignature}] Columna N (Pedido adicional nómina): ${formatNumber(qtyVal, 2)} | Empleado: ${empName}${payrollPart}${obsPart}`;
            const effectiveRefType = isSandbox
                ? `sandbox_${INVENTORY_MOVEMENT_SUBTYPES.EMPLOYEE_SALE}`
                : INVENTORY_MOVEMENT_SUBTYPES.EMPLOYEE_SALE;
            const effectiveNote = isSandbox ? `[SANDBOX] ${rawNote}` : rawNote;

            const { data: insertedMov, error: insErr } = await supabase
                .from('inventory_movements')
                .insert([{
                    product_id: quickPayrollModal.productId,
                    warehouse_id: warehouseId,
                    quantity: -qtyVal,
                    type: 'exit',
                    reference_type: effectiveRefType,
                    notes: effectiveNote,
                    created_at: `${balanceDate}T12:00:00.000Z`,
                }])
                .select()
                .single();

            if (insErr) throw insErr;

            if (insertedMov) {
                setMovements(prev => [insertedMov as RawMovement, ...prev]);
            }
            notify(`Venta a empleado (${empName}: ${formatNumber(qtyVal, 2)}) registrada en Col N.`, 'success');
            setQuickPayrollModal(null);
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            console.error('Error registrando venta adicional empleado Col N:', err);
            notify(`Error guardando pedido adicional nómina: ${msg}`, 'error');
        } finally {
            setSavingQuickPayroll(false);
        }
    };
    const [isAdditionalSalesModalOpen, setIsAdditionalSalesModalOpen] = useState(false);
    const [isExcelImportModalOpen, setIsExcelImportModalOpen] = useState(false);
    const [isPhysicalSheetModalOpen, setIsPhysicalSheetModalOpen] = useState(false);
    const [isFastPlazaModalOpen, setIsFastPlazaModalOpen] = useState(false);
    const [previewImageUrl, setPreviewImageUrl] = useState<string | null>(null);
    const [physicalSheetDocs, setPhysicalSheetDocs] = useState<PhysicalSheetDocRecord[]>([]);
    const [sheetDocsModalCol, setSheetDocsModalCol] = useState<string | null>(null);
    const [activeSheetDocId, setActiveSheetDocId] = useState<string | null>(null);
    const physicalDocsByCol = useMemo(
        () => groupPhysicalSheetDocsByColumn(physicalSheetDocs),
        [physicalSheetDocs]
    );

    // Estado de Cierre Diario Oficial y Congelación Contable (SPEC.md v1.5.0)
    const [closingRecord, setClosingRecord] = useState<{
        id: string;
        closing_date: string;
        closed_at: string;
        closed_by_name: string;
        is_locked: boolean;
        notes?: string;
        total_calculated?: number;
        total_physical?: number;
        total_missing?: number;
        total_surplus?: number;
        snapshot_items?: any[];
    } | null>(null);
    const [isClosingModalOpen, setIsClosingModalOpen] = useState(false);
    const [isClosingReportModalOpen, setIsClosingReportModalOpen] = useState(false);
    const [closingNotes, setClosingNotes] = useState('');
    const [isSubmittingClosing, setIsSubmittingClosing] = useState(false);
    const [previousClosingMap, setPreviousClosingMap] = useState<Record<string, number>>({});
    const [purchaseTaskDeliveryMap, setPurchaseTaskDeliveryMap] = useState<Map<string, string>>(new Map());

    const [editingCell, setEditingCell] = useState<{
        rowKey: string;
        productId: string;
        colKey: string;
        initialValue: number;
        currentValue: string;
    } | null>(null);
    const [isSavingCell, setIsSavingCell] = useState(false);
    const isNavigatingRef = useRef(false);

    // Modal de Limpieza / Reversión por Lote o Columna Completa (Escenario 568)
    const [columnClearModal, setColumnClearModal] = useState<ClearableBalanceColumn | null>(null);
    const [pendingBatchKey, setPendingBatchKey] = useState<string | null>(null);
    const [clearAllConfirmText, setClearAllConfirmText] = useState<string>('');
    const [isClearingColumn, setIsClearingColumn] = useState<boolean>(false);

    // Estado persistido de Inmovilizar / Movilizar Paneles (Filas y Columnas tipo Excel)
    const [isPanesFrozen, setIsPanesFrozen] = useState<boolean>(true);

    useEffect(() => {
        if (typeof window !== 'undefined') {
            const saved = localStorage.getItem('frufresco_daily_balance_panes_frozen');
            if (saved !== null) {
                setIsPanesFrozen(saved === 'true');
            }
        }
    }, []);

    const togglePanesFrozen = useCallback(() => {
        setIsPanesFrozen(prev => {
            const next = !prev;
            if (typeof window !== 'undefined') {
                localStorage.setItem('frufresco_daily_balance_panes_frozen', String(next));
            }
            return next;
        });
    }, []);

    // Notificaciones corporativas tipo Toast accesibles (sin window.alert bloqueante)
    const [toast, setToast] = useState<{ message: string; type: 'success' | 'error' | 'warning' | 'info' } | null>(null);
    const notify = useCallback((message: string, type: 'success' | 'error' | 'warning' | 'info' = 'info') => {
        setToast({ message, type });
        if (typeof window !== 'undefined' && (window as any).showToast) {
            (window as any).showToast(message, type === 'warning' ? 'info' : type);
        }
        setTimeout(() => {
            setToast(prev => (prev?.message === message ? null : prev));
        }, 4500);
    }, []);

    const handleSwitchMode = useCallback((newMode: 'view' | 'manual_edit') => {
        if (newMode === 'manual_edit' && !canEditSheet) {
            notify('Acceso restringido: El Modo Edición está reservado exclusivamente para la jefatura de inventarios o administradores.', 'warning');
            return;
        }
        setSheetMode(newMode);
    }, [canEditSheet, notify]);

    // Menú desplegable para registrar novedades (Mermas, Nómina, Extra) en Modo Edición
    const [isNoveltyMenuOpen, setIsNoveltyMenuOpen] = useState(false);
    const noveltyMenuRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const handleClickOutside = (e: MouseEvent) => {
            if (noveltyMenuRef.current && !noveltyMenuRef.current.contains(e.target as Node)) {
                setIsNoveltyMenuOpen(false);
            }
        };
        if (isNoveltyMenuOpen) {
            document.addEventListener('mousedown', handleClickOutside);
        }
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
        };
    }, [isNoveltyMenuOpen]);

    // Referencia estable a la celda activa para auto-scroll sin re-ejecución por render (Escenario 566)
    const activeCellElRef = useRef<HTMLElement | null>(null);

    // Filtro para mostrar únicamente SKUs y familias con movimientos en el día
    const [onlyWithMovement, setOnlyWithMovement] = useState(false);

    // Control de ancho en columnas de identificación A-D (por defecto false para vista clásica tabular completa)
    const [isCompactIdentification, setIsCompactIdentification] = useState(false);

    // Modo colapsado de la columna Célula (auto al navegar a la derecha, o manual por clic)
    const [cellColumnMode, setCellColumnMode] = useState<'auto' | 'collapsed' | 'expanded'>('auto');
    const [isScrolledRight, setIsScrolledRight] = useState(false);

    const isCellCollapsed = !isCompactIdentification && (
        cellColumnMode === 'collapsed'
            ? true
            : (cellColumnMode === 'expanded' ? false : isScrolledRight)
    );

    type ColumnBlockId = 'identificacion' | 'entradas' | 'ventas' | 'excepciones' | 'mermas' | 'cierre' | 'conciliacion';
    const [activeBlock, setActiveBlock] = useState<ColumnBlockId>('identificacion');

    // Referencia al contenedor de la sábana de 24 columnas y helpers de navegación
    const tableScrollRef = useRef<HTMLDivElement>(null);

    const handleTableScroll = useCallback((e: React.UIEvent<HTMLDivElement>) => {
        const scrollX = e.currentTarget.scrollLeft;
        if (scrollX > 35) {
            setIsScrolledRight(true);
        } else if (scrollX <= 15) {
            setIsScrolledRight(false);
            setCellColumnMode('auto');
            setActiveBlock('identificacion');
        }
    }, []);

    // Centrado dinámico inteligente de bloque en el espacio disponible visible (a la derecha de Cols A-D)
    const scrollToColumnGroup = (blockId: ColumnBlockId) => {
        const container = tableScrollRef.current;
        if (!container) return;

        setActiveBlock(blockId);

        if (blockId === 'identificacion') {
            container.scrollTo({ left: 0, behavior: 'smooth' });
            setIsScrolledRight(false);
            setCellColumnMode('auto');
            return;
        }

        // Si Célula está en modo auto y aún no está colapsada, colapsarla para maximizar el espacio útil de lectura
        const shouldTriggerCollapse = !isCellCollapsed && !isCompactIdentification && cellColumnMode === 'auto';
        if (shouldTriggerCollapse) {
            setIsScrolledRight(true);
        }

        const doScroll = () => {
            if (!container) return;
            const containerRect = container.getBoundingClientRect();

            // Detectar el borde derecho exacto en pantalla donde terminan las columnas fijas (A-D)
            const stickyHeader = container.querySelector('[data-sticky-last="true"]');
            const stickyRect = stickyHeader?.getBoundingClientRect();
            const frozenWidth = stickyRect 
                ? Math.round(stickyRect.right - containerRect.left)
                : (isCompactIdentification ? 240 : (isCellCollapsed ? 529 : 615));

            // Espacio disponible en la pantalla para ver datos (ancho del viewport menos columnas fijas)
            const availableWidth = Math.max(100, container.clientWidth - frozenWidth);

            // Elemento cabecera del bloque correspondiente
            const blockHeader = container.querySelector(`[data-block-id="${blockId}"]`) as HTMLElement;
            if (!blockHeader) return;

            const blockRect = blockHeader.getBoundingClientRect();
            const blockWidth = blockRect.width;

            let targetScrollLeft: number;

            if (blockWidth >= availableWidth) {
                // Si el bloque es más ancho que el espacio disponible, alinear su inicio al borde de las columnas fijas
                const currentScreenLeft = blockRect.left - containerRect.left;
                const deltaX = currentScreenLeft - frozenWidth;
                targetScrollLeft = container.scrollLeft + deltaX;
            } else {
                // Centrar perfectamente el bloque en el espacio disponible:
                // 1. Centro deseado en coordenadas de pantalla del contenedor (entre frozenWidth y clientWidth):
                const desiredScreenCenter = frozenWidth + (availableWidth / 2);
                // 2. Centro actual del bloque en coordenadas de pantalla del contenedor:
                const currentScreenCenter = (blockRect.left - containerRect.left) + (blockWidth / 2);
                // 3. Ajuste de scroll:
                const deltaX = currentScreenCenter - desiredScreenCenter;
                targetScrollLeft = container.scrollLeft + deltaX;
            }

            const maxScrollLeft = container.scrollWidth - container.clientWidth;
            const clampedScroll = Math.max(0, Math.min(Math.round(targetScrollLeft), maxScrollLeft));

            container.scrollTo({ left: clampedScroll, behavior: 'smooth' });
        };

        if (shouldTriggerCollapse) {
            // Permitir que el navegador aplique el colapso de la Célula (ahorro de 86px) antes de medir
            requestAnimationFrame(() => {
                setTimeout(doScroll, 40);
            });
        } else {
            doScroll();
        }
    };


    // Carga de datos
    const loadDailyData = useCallback(async (silent = false) => {
        if (authLoading) return;
        const reqId = ++loadRequestIdRef.current;

        if (silent) setRefreshing(true);
        else setLoading(true);
        setSalesLoadError(null);
        setSalesLoaded(false);

        try {
            // 0. Cargar estado de cierre de la fecha seleccionada (Oficial vs Sandbox - SPEC.md §8.8.13)
            try {
                if (isSandbox) {
                    const { data: sbCloseSetting } = await supabase
                        .from('app_settings')
                        .select('value')
                        .eq('key', `sandbox_daily_closing_${balanceDate}`)
                        .maybeSingle();
                    if (sbCloseSetting?.value) {
                        const parsed = typeof sbCloseSetting.value === 'string' ? JSON.parse(sbCloseSetting.value) : sbCloseSetting.value;
                        setClosingRecord(parsed);
                    } else {
                        setClosingRecord(null);
                    }
                } else {
                    const { data: closeData } = await supabase
                        .from('daily_inventory_closings')
                        .select('*')
                        .eq('closing_date', balanceDate)
                        .maybeSingle();
                    setClosingRecord(closeData || null);
                }
            } catch (closeErr) {
                console.warn('daily_inventory_closings no disponible o tabla pendiente:', closeErr);
                setClosingRecord(null);
            }

            // 0.1 & 0.2 Cargar saldo inicial canónico desde resolveInitialInventory + checklist manual de la jornada
            const prevClosingSnapshots: Record<string, number> = {};
            try {
                const [resolvedInitial, checklist] = await Promise.all([
                    resolveInitialInventory({ supabase, targetDate: balanceDate, isSandbox }),
                    getDailyManualChecklistStatus(supabase, balanceDate),
                ]);

                if (resolvedInitial.sourceKind !== 'none') {
                    prevClosingSnapshots['__HAS_BASELINE__'] = 1;
                    Object.entries(resolvedInitial.stockMap).forEach(([pid, qty]) => {
                        prevClosingSnapshots[pid] = Math.max(0, Number(qty) || 0);
                    });
                }

                setInitialResolutionMeta({
                    sourceDate: resolvedInitial.sourceDate,
                    sourceKind: resolvedInitial.sourceKind,
                    hasConflicts: resolvedInitial.hasConflicts,
                    conflictCount: resolvedInitial.conflictProductIds.length,
                });
                setChecklistStatus(checklist);

                // Escenario 589: Cargar documentos escaneados de planillas físicas de la fecha
                try {
                    const { data: { session } } = await supabase.auth.getSession();
                    const docsRes = await fetch(
                        `/api/commercial/inventory/physical-sheets?date=${encodeURIComponent(balanceDate)}`,
                        {
                            headers: session?.access_token
                                ? { Authorization: `Bearer ${session.access_token}` }
                                : {},
                        }
                    );
                    if (docsRes.ok) {
                        const docsJson = (await docsRes.json().catch(() => ({}))) as {
                            success?: boolean;
                            docs?: PhysicalSheetDocRecord[];
                        };
                        if (reqId === loadRequestIdRef.current) {
                            setPhysicalSheetDocs(Array.isArray(docsJson.docs) ? docsJson.docs : []);
                        }
                    }
                } catch {
                    if (reqId === loadRequestIdRef.current) setPhysicalSheetDocs([]);
                }
            } catch (prevErr) {
                console.warn('No se pudo cargar conteo previo del día anterior:', prevErr);
            }

            if (reqId !== loadRequestIdRef.current) return;
            setPreviousClosingMap(prevClosingSnapshots);

            // 1. Cargar productos maestros con stock actual (ESTRICTAMENTE ACTIVOS)
            let allActiveProducts: ProductItem[] = [];
            let from = 0;
            const limit = 1000;
            let hasMore = true;

            while (hasMore) {
                const { data: batch, error: prodErr } = await supabase
                    .from('products')
                    .select(`
                        id, name, sku, accounting_id, unit_of_measure, category, inventory_group, parent_id, is_active,
                        weight_kg, web_conversion_factor,
                        inventory_stocks (id, warehouse_id, quantity)
                    `)
                    .eq('is_active', true)
                    .order('accounting_id', { ascending: true })
                    .range(from, from + limit - 1);

                if (prodErr) throw prodErr;

                if (batch && batch.length > 0) {
                    allActiveProducts = [...allActiveProducts, ...(batch as any)];
                    from += limit;
                    if (batch.length < limit) hasMore = false;
                } else {
                    hasMore = false;
                }
            }
            if (reqId !== loadRequestIdRef.current) return;
            setProducts(allActiveProducts);

            // Cargar matriz de costos para valuación real de inventario (erradicando base_price)
            try {
                const { data: costMatrixData } = await supabase
                    .from('commercial_cost_matrix')
                    .select('product_id, manual_cost')
                    .eq('is_active', true)
                    .range(0, 9999);
                const costMap = new Map<string, number>();
                (costMatrixData || []).forEach(cm => {
                    if (cm.manual_cost && Number(cm.manual_cost) > 0) {
                        costMap.set(cm.product_id, Number(cm.manual_cost));
                    }
                });
                setCostMatrixMap(costMap);
            } catch (cmErr) {
                console.warn('Error cargando commercial_cost_matrix en balance diario:', cmErr);
            }

            // 2. Cargar movimientos desde ventana nocturna operativa (D-1 17:00 COT) hasta el cierre de balanceDate (con paginación exhaustiva anti-corte 1000)
            const { endUtcIso: endOfDayIso } = getBogotaDayRangeUtcIso(balanceDate);
            const prevWindowStartIso = `${addBogotaDays(balanceDate, -1)}T17:00:00.000-05:00`;

            let allMovData: any[] = [];
            let fromMov = 0;
            const movStep = 1000;
            let hasMoreMov = true;

            while (hasMoreMov) {
                const { data: movBatch, error: movErr } = await supabase
                    .from('inventory_movements')
                    .select(`
                        id, product_id, warehouse_id, quantity, type, reference_type, reference_id, notes, evidence_url, status_to, created_at
                    `)
                    .gte('created_at', prevWindowStartIso)
                    .lte('created_at', endOfDayIso)
                    .order('created_at', { ascending: false })
                    .range(fromMov, fromMov + movStep - 1);

                if (movErr) throw movErr;
                if (movBatch && movBatch.length > 0) {
                    allMovData = allMovData.concat(movBatch);
                    fromMov += movStep;
                    if (movBatch.length < movStep) hasMoreMov = false;
                } else {
                    hasMoreMov = false;
                }
            }

            // Blindaje de Entorno: En Producción filtrar estrictamente movimientos de sandbox (SPEC.md §8.8.13)
            const rawMovsList = allMovData;
            const segregatedMovs = rawMovsList.filter(m => {
                const isSbMov = (m.reference_type || '').startsWith('sandbox_') || (m.notes || '').includes('[SANDBOX]');
                return isSandbox ? true : !isSbMov;
            });
            if (reqId !== loadRequestIdRef.current) return;
            const taskDeliveryMap = await fetchPurchaseReceptionTaskDeliveryDates(supabase, segregatedMovs, isSandbox);
            if (reqId !== loadRequestIdRef.current) return;
            setPurchaseTaskDeliveryMap(taskDeliveryMap);
            setMovements(segregatedMovs);

            // 3. Cargar ventas diarias desde endpoint server-side determinista (Escenario 529)
            try {
                const fetchDailySalesWithRetry = async (): Promise<DailySalesApiPayload> => {
                    let { data: sessionData } = await supabase.auth.getSession();
                    let token = sessionData?.session?.access_token;
                    if (!token) {
                        const { data: refreshed } = await supabase.auth.refreshSession();
                        token = refreshed?.session?.access_token;
                    }
                    if (!token) {
                        throw new Error('Sesión no hidratada o expirada. Inicia sesión nuevamente para consultar las ventas del día.');
                    }

                    const callEndpoint = (bearerToken: string) =>
                        fetch(`/api/inventory/daily-sales?date=${encodeURIComponent(balanceDate)}`, {
                            headers: { Authorization: `Bearer ${bearerToken}` },
                            cache: 'no-store',
                        });

                    let res = await callEndpoint(token);
                    if (res.status === 401) {
                        const { data: refreshed } = await supabase.auth.refreshSession();
                        const newToken = refreshed?.session?.access_token;
                        if (newToken) {
                            res = await callEndpoint(newToken);
                        }
                    } else if (res.status >= 500) {
                        await new Promise((resolve) => setTimeout(resolve, 500));
                        res = await callEndpoint(token);
                    }

                    const json = await res.json().catch(() => null);
                    if (!res.ok || !json?.success) {
                        throw new Error(json?.error || `Error HTTP ${res.status} cargando ventas comprometidas del día.`);
                    }
                    return json as DailySalesApiPayload;
                };

                const salesPayload = await fetchDailySalesWithRetry();
                if (reqId !== loadRequestIdRef.current) return;

                const salesMap = new Map<string, CommittedSaleData>();
                Object.entries(salesPayload.committedSales || {}).forEach(([productId, item]) => {
                    salesMap.set(productId, {
                        pureKg: Number(item.pureKg) || 0,
                        totalUnits: Number(item.totalUnits) || 0,
                        totalUnitWeightKg: Number(item.totalUnitWeightKg) || 0,
                        unitGroups: new Map(Object.entries(item.unitGroups || {})),
                    });
                });

                const postCutoffMap = new Map<string, SerializedPostCutoffSale>();
                Object.entries(salesPayload.postCutoffSales || {}).forEach(([productId, item]) => {
                    postCutoffMap.set(productId, {
                        pureKg: Number(item.pureKg) || 0,
                        totalUnits: Number(item.totalUnits) || 0,
                        totalUnitWeightKg: Number(item.totalUnitWeightKg) || 0,
                        details: Array.isArray(item.details) ? item.details : [],
                    });
                });

                startTransition(() => {
                    setCommittedSalesMap(salesMap);
                    setPostCutoffSalesMap(postCutoffMap);
                    setSalesLoadError(null);
                    setSalesLoaded(true);
                });
            } catch (salesErr: any) {
                if (reqId !== loadRequestIdRef.current) return;
                const msg = salesErr?.message || 'Error desconocido consultando ventas de pedidos.';
                console.error('[Escenario 529] Error cargando ventas diarias:', salesErr);
                setCommittedSalesMap(new Map());
                setPostCutoffSalesMap(new Map());
                setSalesLoaded(false);
                setSalesLoadError(msg);
            }
        } catch (err: any) {
            console.error('Error cargando balance diario de inventario:', err);
        } finally {
            if (reqId === loadRequestIdRef.current) {
                startTransition(() => {
                    setLoading(false);
                    setRefreshing(false);
                });
            }
        }
    }, [balanceDate, isSandbox, authLoading, user?.id]);

    useEffect(() => {
        if (!authLoading) {
            loadDailyData();
        }
    }, [authLoading, loadDailyData]);

    // Mapeo Células de Trabajo
    const cellByGroup = useMemo(() => {
        const map = new Map<string, WorkCell>();
        workCells.forEach(c => {
            if (c.inventory_group) {
                map.set(c.inventory_group.trim().toUpperCase(), c);
            }
        });
        return map;
    }, [workCells]);

    // Procesar las 24 columnas para cada producto
    const dailyRows: InventoryDailyRow[] = useMemo(() => {
        const { startUtcIso, endUtcIso } = getBogotaDayRangeUtcIso(balanceDate);
        const startMs = new Date(startUtcIso).getTime();
        const endMs = new Date(endUtcIso).getTime();

        // Agrupar movimientos por producto que ocurrieron en el día específico (hora Bogotá -05:00)
        const dayMovementsByProduct = new Map<string, RawMovement[]>();
        // Agrupar movimientos ocurridos DESPUÉS del final del día (para retroactividad en fechas pasadas)
        const laterMovementsByProduct = new Map<string, RawMovement[]>();

        movements.forEach(m => {
            const createdMs = new Date(m.created_at).getTime();
            if (isMovementInOperationalDay(m, balanceDate, purchaseTaskDeliveryMap, isSandbox)) {
                const list = dayMovementsByProduct.get(m.product_id) || [];
                list.push(m);
                dayMovementsByProduct.set(m.product_id, list);
            } else if (createdMs > endMs) {
                const list = laterMovementsByProduct.get(m.product_id) || [];
                list.push(m);
                laterMovementsByProduct.set(m.product_id, list);
            }
        });

        // Pre-calcular Set indexado O(1) de padres con hijos para evitar cuello de botella O(N^2)
        const parentIdsWithChildren = new Set<string>();
        products.forEach(p => {
            if (p.parent_id && p.parent_id !== p.id) {
                parentIdsWithChildren.add(p.parent_id);
            }
        });

        return products.map(p => {
            const currentStock = p.inventory_stocks?.reduce((acc, s) => acc + (Number(s.quantity) || 0), 0) ?? 0;
            const dayMovs = dayMovementsByProduct.get(p.id) || [];
            const laterMovs = laterMovementsByProduct.get(p.id) || [];

            // Suma de movimientos del día
            let f_corrections = 0;
            let g_purchases = 0;
            let g2_purchaseReturns = 0;
            let h_salesKg = 0;
            const h_salesNotes: string[] = [];
            let i_salesUnits = 0;
            const i_salesNotes: string[] = [];
            let j_weightSalesUnits = 0;
            let k_shortage = 0;
            let l_unshipped = 0;
            let m_additionalSales = 0;
            const m_additionalDetails: string[] = [];
            let sp_overweightSales = 0;
            const sp_overweightDetails: string[] = [];
            let m2_unremissionedSales = 0;
            let n_employeeSales = 0;
            const n_employeeDetails: string[] = [];
            let o_returns = 0;
            let o2_returnShortage = 0;
            let p_weighingWaste = 0;
            let q_damageWaste = 0;
            let r_cleaningWaste = 0;
            let x_foodBank = 0;

            let physicalCount: number | null = null;
            let hasPhysical = false;

            const evidenceQ: string[] = [];
            const evidenceR: string[] = [];
            const evidenceX: string[] = [];
            const manualAdditionalRefIds = new Set<string>();

            const isProductBaseUnit = isBaseDiscreteInventoryUnit(p.unit_of_measure);

            // Venta del día (Comprometida por lanzamiento de tanda de pedidos para_compra)
            const saleData = committedSalesMap.get(p.id);
            if (saleData) {
                if (isProductBaseUnit) {
                    // Producto discreto (ej. Cubeta de huevos / Unidad / Litro): 1:1 en unidades (sin multiplicar por weight_kg)
                    const totalUnits = saleData.totalUnits > 0 ? saleData.totalUnits : saleData.pureKg;
                    i_salesUnits += totalUnits;
                    j_weightSalesUnits += totalUnits;
                } else {
                    // Producto cuya unidad de catálogo es KILOS (ej. Banano urabá, Mandarina arrayana):
                    // 1. Kilos puros vendidos por peso -> Col H: VENTA (KG)
                    h_salesKg += saleData.pureKg;

                    // 2. Unidades físicas vendidas -> Col I: VENTA (UND) y Col J: PESO (UND)
                    if (saleData.totalUnits > 0) {
                        i_salesUnits += saleData.totalUnits;
                        const defaultWeightKg = Number(p.weight_kg) || 0.16;
                        const w = saleData.totalUnitWeightKg > 0 ? saleData.totalUnitWeightKg : (saleData.totalUnits * defaultWeightKg);
                        j_weightSalesUnits += w;

                        // Agrupar micro-badges de unidades por gramaje/presentación
                        if (saleData.unitGroups && saleData.unitGroups.size > 0) {
                            saleData.unitGroups.forEach((val, desc) => {
                                const badge = (desc && desc !== 'und') ? `${val.units} und de ${desc}` : `${val.units} und`;
                                if (!i_salesNotes.includes(badge)) i_salesNotes.push(badge);
                            });
                        }
                    }
                }
            }

            let hasManualOrSheetPurchaseOverride = false;
            let hasManualAdditionalSale = false;

            dayMovs.forEach(m => {
                const rawQty = Math.abs(Number(m.quantity) || 0);
                const signedQty = Number(m.quantity) || 0;
                const ref = (m.reference_type || '').toLowerCase();

                // F: Corrección de inventario (incluyendo transferencias internas Padre <-> Hijo de /ops/procesados)
                if (ref === INVENTORY_MOVEMENT_SUBTYPES.CORRECTION || ref === 'production_transform' || (m.type === 'adjustment' && ref !== INVENTORY_MOVEMENT_SUBTYPES.BLIND_COUNT)) {
                    f_corrections += signedQty;
                }
                // G: Compra del día (+) — Excluye cuarentenas/excedentes 'in_process' y 'rejected' hasta aprobación
                else if (m.type === 'entry' && (ref === 'purchase_reception' || (isSandbox && ref === 'sandbox_purchase_reception') || ref === 'purchase' || ref === 'entry') && m.status_to !== 'in_process' && m.status_to !== 'rejected') {
                    g_purchases += rawQty;
                    if ((m.notes || '').includes('AJUSTE AUTORIZADO') || (m.notes || '').includes('CONCILIACION_REEMPLAZO_OPS')) {
                        hasManualOrSheetPurchaseOverride = true;
                    }
                }
                // G2: Devoluciones en Compra con descuento en facturación (-)
                else if (ref === INVENTORY_MOVEMENT_SUBTYPES.PURCHASE_RETURN_DISCOUNT || (isSandbox && ref === `sandbox_${INVENTORY_MOVEMENT_SUBTYPES.PURCHASE_RETURN_DISCOUNT}`)) {
                    g2_purchaseReturns += rawQty;
                }
                // H: Venta del día KG (-) & I/J: Venta UN — Evitar doble descuento 2x cuando committedSalesMap ya leyó orders/order_items
                else if (m.type === 'exit' && ((ref === 'order_item' && !salesLoadError && salesLoaded && committedSalesMap.size === 0) || ref === 'sale' || ref === 'dispatch')) {
                    const weightMatch = (m.notes || '').match(/peso:\s*([0-9.,]+)/i);
                    const unitMatch = (m.notes || '').match(/(\d+)\s*(?:unds?|unidades?)(?:\s*de\s*([0-9.,]+\s*(?:gr|g|kg)))?/i);

                    if (isProductBaseUnit) {
                        const parsedUnits = unitMatch ? parseInt(unitMatch[1], 10) : rawQty;
                        i_salesUnits += parsedUnits;
                        j_weightSalesUnits += parsedUnits;
                    } else if (unitMatch) {
                        const parsedUnits = parseInt(unitMatch[1], 10);
                        i_salesUnits += parsedUnits;
                        if (weightMatch) {
                            j_weightSalesUnits += parseFloat(weightMatch[1].replace(',', '.'));
                        } else {
                            j_weightSalesUnits += (rawQty * (Number(p.weight_kg) || 1));
                        }
                        const badge = unitMatch[2] ? `${parsedUnits} und de ${unitMatch[2]}` : `${parsedUnits} und`;
                        if (!i_salesNotes.includes(badge)) i_salesNotes.push(badge);
                    } else {
                        h_salesKg += rawQty;
                    }
                }
                // K: Producto escaso (+)
                else if (ref === INVENTORY_MOVEMENT_SUBTYPES.ORDER_SHORTAGE || (isSandbox && ref === `sandbox_${INVENTORY_MOVEMENT_SUBTYPES.ORDER_SHORTAGE}`) || ref === 'shortage') {
                    k_shortage += rawQty;
                }
                // L: Producto sin enviar (+)
                else if (ref === INVENTORY_MOVEMENT_SUBTYPES.ORDER_UNSHIPPED || (isSandbox && ref === `sandbox_${INVENTORY_MOVEMENT_SUBTYPES.ORDER_UNSHIPPED}`) || ref === 'unshipped') {
                    l_unshipped += rawQty;
                }
                // SP: Peso adicional en envío (-) — Sobrepesos cobrados de remisión física / ajustes manuales additional_sale
                else if (ref === INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_SALE || (isSandbox && ref === `sandbox_${INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_SALE}`)) {
                    sp_overweightSales += rawQty;
                    if (!m.reference_id) {
                        hasManualAdditionalSale = true;
                    } else {
                        manualAdditionalRefIds.add(String(m.reference_id));
                    }
                    const cleanNote = (m.notes || '').replace(/^\[SANDBOX\]\s*/i, '').trim();
                    sp_overweightDetails.push(
                        cleanNote
                            ? `${cleanNote}`
                            : `Ajuste manual: ${formatNumber(rawQty, 2)} kg`
                    );
                }
                // M2: Venta adicional no remisionada (-)
                else if (ref === INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_UNREMISSIONED_SALE || (isSandbox && ref === `sandbox_${INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_UNREMISSIONED_SALE}`)) {
                    m2_unremissionedSales += rawQty;
                }
                // N: Venta adicional empleado (-)
                else if (ref === INVENTORY_MOVEMENT_SUBTYPES.EMPLOYEE_SALE || (isSandbox && ref === `sandbox_${INVENTORY_MOVEMENT_SUBTYPES.EMPLOYEE_SALE}`)) {
                    n_employeeSales += rawQty;
                    const empMatch = (m.notes || '').match(/\|\s*Empleado:\s*([^|]+)/i);
                    const empLabel = empMatch ? empMatch[1].trim() : 'Empleado no especificado';
                    n_employeeDetails.push(`${empLabel}: ${formatNumber(rawQty, 2)} ${p.unit_of_measure || 'Kg'}`);
                }
                // O: Devoluciones (+)
                else if (ref === 'route_return' || ref === 'return' || ref === 'devolucion' || (isSandbox && ref === 'sandbox_route_return')) {
                    o_returns += rawQty;
                }
                // O2: Faltante Devoluciones (-)
                else if (ref === INVENTORY_MOVEMENT_SUBTYPES.RETURN_SHORTAGE || ref === 'return_shortage') {
                    o2_returnShortage += rawQty;
                }
                // P: Pesada (-)
                else if (ref === INVENTORY_MOVEMENT_SUBTYPES.WASTE_WEIGHING || (isSandbox && ref === `sandbox_${INVENTORY_MOVEMENT_SUBTYPES.WASTE_WEIGHING}`)) {
                    p_weighingWaste += rawQty;
                }
                // Q: Desperdicio (-)
                else if (ref === INVENTORY_MOVEMENT_SUBTYPES.WASTE_DAMAGE) {
                    q_damageWaste += rawQty;
                    if (m.evidence_url) evidenceQ.push(m.evidence_url);
                }
                // R: Basura / Descapote (-)
                else if (ref === INVENTORY_MOVEMENT_SUBTYPES.WASTE_CLEANING) {
                    r_cleaningWaste += rawQty;
                    if (m.evidence_url) evidenceR.push(m.evidence_url);
                }
                // X: Banco de Alimentos
                else if (ref === INVENTORY_MOVEMENT_SUBTYPES.FOOD_BANK) {
                    x_foodBank += rawQty;
                    if (m.evidence_url) evidenceX.push(m.evidence_url);
                }
                // T: Conteo Agregado Bodega (Cruce a ciegas) — Lectura estructurada tipada con fallback (SDD §351-352 / DT-04)
                // dayMovs viene ordenado DESC por created_at: se respeta el conteo más reciente (!hasPhysical)
                else if (!hasPhysical && (ref === INVENTORY_MOVEMENT_SUBTYPES.BLIND_COUNT || ref === 'blind_count' || (m.notes && m.notes.includes('Cruce a ciegas')))) {
                    hasPhysical = true;
                    const resolvedCount = parseBlindCountQuantity(m.notes);
                    physicalCount = resolvedCount !== null ? resolvedCount : currentStock;
                }
            });

            // DT-17: Columna G (COMPRAS (+)) se alimenta exclusivamente de Recepción de Bodega (/ops/recepcion -> purchase_reception) o planilla física/manual; se excluye /ops/compras (opsPurchasesMap) para no inflar con compras aún no recibidas en bodega.

            // DT-14 (SDD Escenario 389 & Escenario 542): Sumar masa neta (Kg) de pedidos extemporáneos post-corte y deltas post-lanzamiento en Columna M sin doble conteo con Escenario 488
            const postCutoffData = postCutoffSalesMap.get(p.id);
            if (postCutoffData) {
                const fallbackUnitWeightKg = Number(p.weight_kg) || (isProductBaseUnit ? 1 : 0.16);
                const { effectiveKg: postKg, activeDetails } = computeDedupedPostCutoffKg(
                    postCutoffData,
                    fallbackUnitWeightKg,
                    manualAdditionalRefIds,
                    isProductBaseUnit
                );
                m_additionalSales += postKg;
                const postUnitLabel = isProductBaseUnit ? 'und' : 'kg';
                const sanitizeInline = (v?: string | null) => String(v || '').replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
                if (activeDetails.length > 0) {
                    activeDetails.forEach(d => {
                        const qtyToDisplay = isProductBaseUnit
                            ? (d.units !== undefined ? Number(d.units) : Number(d.kg))
                            : Number(d.kg);
                        let traceLabel = '';
                        if (d.reason === 'post_launch_delta') {
                            traceLabel = 'Modificado después del cierre';
                            if (d.adjustedByName) traceLabel += ` por ${sanitizeInline(d.adjustedByName)}`;
                            if (d.eventTimeCot) traceLabel += ` (${d.eventTimeCot})`;
                            if (d.adjustmentReason) traceLabel += ` — Motivo: "${sanitizeInline(d.adjustmentReason)}"`;
                        } else {
                            traceLabel = d.eventTimeCot
                                ? `Pedido adicional después del corte (${d.eventTimeCot})`
                                : 'Pedido adicional después del corte';
                            if (d.adjustedByName && (!d.history || d.history.length === 0)) {
                                traceLabel += ` · Editado por ${sanitizeInline(d.adjustedByName)}`;
                                if (d.adjustmentReason) traceLabel += ` — Motivo: "${sanitizeInline(d.adjustmentReason)}"`;
                            }
                        }
                        if (Array.isArray(d.history) && d.history.length > 0) {
                            const histText = d.history
                                .map(h => {
                                    const who = sanitizeInline(h.adjustedByName) || 'Operador';
                                    const when = h.eventTimeCot ? ` ${h.eventTimeCot}` : '';
                                    const why = h.reason ? ` "${sanitizeInline(h.reason)}"` : '';
                                    return `${who}${when}: ${formatNumber(h.oldQty, 2)}→${formatNumber(h.newQty, 2)}${why}`;
                                })
                                .join(' | ');
                            traceLabel += ` · Historial: [${histText}]`;
                        }
                        m_additionalDetails.push(`Pedido #${d.orderSeq ?? '?'} · ${sanitizeInline(d.clientName)}: ${formatNumber(qtyToDisplay, 2)} ${postUnitLabel} — ${traceLabel}`);
                    });
                } else if (postKg > 0) {
                    m_additionalDetails.push(`Pedidos adicionales después del corte: ${formatNumber(postKg, 2)} ${postUnitLabel}`);
                }
            }

            // Inventario Inicial (Col E):
            // 1. Si existe Cierre Oficial previo (D-1), se hereda su saldo de Columna U (Inventario en bodega [devoluciones]) de forma inmutable
            // 2. Si es una fecha futura (balanceDate > todayStr) sin cierre, el saldo inicial es 0 (no proyectar stock vivo al futuro)
            // 3. Si es la jornada actual en curso (balanceDate === todayStr), se calcula: Stock Actual - movimientos de hoy
            // 4. Si es una fecha pasada sin cierre formal previo, solo si hubo movimientos registrados en ese día o posteriores se computa el delta, de lo contrario 0
            const initialStock = previousClosingMap[p.id] !== undefined
                ? previousClosingMap[p.id]
                : 0;

            // Motor Determinístico Headless de Balance de Masas (Escenario 633)
            const {
                gr_realPurchases,
                vt_totalSales,
                calculatedStock,
                bodegaPost10,
                missing,
                surplus,
            } = computeSkuMassBalance({
                initialStock,
                corrections: f_corrections,
                purchases: g_purchases,
                purchaseReturns: g2_purchaseReturns,
                salesKg: h_salesKg,
                weightSalesUnits: j_weightSalesUnits,
                additionalSales: m_additionalSales,
                overweightSales: sp_overweightSales,
                unremissionedSales: m2_unremissionedSales,
                employeeSales: n_employeeSales,
                shortage: k_shortage,
                unshipped: l_unshipped,
                returns: o_returns,
                returnShortage: o2_returnShortage,
                weighingWaste: p_weighingWaste,
                damageWaste: q_damageWaste,
                cleaningWaste: r_cleaningWaste,
                foodBank: x_foodBank,
                physicalCount,
            });

            // Jerarquía dual P/H (Sincronizada con Maestro SKU)
            const isSelfParentChild = p.parent_id === p.id;
            const hasOtherChildren = parentIdsWithChildren.has(p.id);
            const isP = isSelfParentChild || hasOtherChildren;
            const isH = isSelfParentChild || Boolean(p.parent_id && p.parent_id !== p.id);

            return {
                productId: p.id,
                sku: p.sku || '',
                parent_id: p.parent_id,
                is_active: p.is_active !== false,
                isP,
                isH,
                colA_date: balanceDate,
                colB_idProducto: p.accounting_id || p.sku || 'S/N',
                colC_inventoryGroup: p.inventory_group || 'GENERAL',
                colD_productName: p.name,
                unit_of_measure: p.unit_of_measure || 'KG',
                base_price: costMatrixMap.get(p.id) || 0,
                colE_initialStock: initialStock,
                colF_corrections: f_corrections,
                colG_purchases: g_purchases,
                colG2_purchaseReturns: g2_purchaseReturns,
                colGR_realPurchases: gr_realPurchases,
                colH_salesKg: h_salesKg,
                colH_salesNotes: h_salesNotes,
                colI_salesUnits: i_salesUnits,
                colI_salesNotes: i_salesNotes,
                colJ_weightSalesUnits: j_weightSalesUnits,
                colK_shortage: k_shortage,
                colL_unshipped: l_unshipped,
                colM_additionalSales: m_additionalSales,
                colM_additionalTooltip: m_additionalDetails.length > 0 ? m_additionalDetails.join('\n') : undefined,
                colSP_overweightSales: sp_overweightSales,
                colSP_overweightTooltip: sp_overweightDetails.length > 0 ? sp_overweightDetails.join('\n') : undefined,
                hasManualAdditionalSale,
                colM2_unremissionedSales: m2_unremissionedSales,
                colN_employeeSales: n_employeeSales,
                colN_employeeTooltip: n_employeeDetails.length > 0 ? n_employeeDetails.join('\n') : undefined,
                colVT_totalSales: vt_totalSales,
                colO_returns: o_returns,
                colO2_returnShortage: o2_returnShortage,
                colP_weighingWaste: p_weighingWaste,
                colQ_damageWaste: q_damageWaste,
                evidencePhotosQ: evidenceQ,
                colR_cleaningWaste: r_cleaningWaste,
                evidencePhotosR: evidenceR,
                colS_calculated: calculatedStock,
                colT_physicalCount: physicalCount,
                hasPhysicalCount: hasPhysical,
                colU_bodegaPost10am: bodegaPost10,
                colV_missing: missing,
                colW_surplus: surplus,
                colX_foodBank: x_foodBank,
                evidencePhotosX: evidenceX
            };
        });
    }, [balanceDate, products, movements, previousClosingMap, costMatrixMap, committedSalesMap, postCutoffSalesMap, purchaseTaskDeliveryMap, isSandbox]);

    // Mapa en vivo para arbitraje Anti-Colisión OPS en Lector Multimodal de Planillas Físicas (SDD Escenario 391 / DT-19 / 632)
    const opsCurrentByProductAndCol = useMemo(() => {
        const map = new Map<string, { G: number; T: number; Q: number; R: number; X?: number; SP?: number }>();
        dailyRows.forEach(r => {
            map.set(r.productId, {
                G: r.colG_purchases || 0,
                T: r.colT_physicalCount ?? 0,
                Q: r.colQ_damageWaste || 0,
                R: r.colR_cleaningWaste || 0,
                X: r.colX_foodBank || 0,
                SP: r.colSP_overweightSales || 0
            });
        });
        return map;
    }, [dailyRows]);

    const catalogForPhysicalModal = useMemo(() => {
        return products.map(p => ({
            id: p.id,
            name: p.name,
            sku: p.sku || '',
            accounting_id: p.accounting_id !== null && p.accounting_id !== undefined ? String(p.accounting_id) : null,
            unit_of_measure: p.unit_of_measure || 'Kg',
            category: p.category,
            inventory_group: p.inventory_group || undefined,
            parent_id: p.parent_id
        }));
    }, [products]);

    // Agrupamiento Jerárquico Padre - Hijo (Familias de Inventario tipo Kardex)
    const dailyFamilies: DailyFamily[] = useMemo(() => {
        // 1. Identificar hijos activos y mapear por parent_id
        const childrenByParent = new Map<string, InventoryDailyRow[]>();
        const childProductIds = new Set<string>();

        dailyRows.forEach(row => {
            if (row.parent_id && row.parent_id !== row.productId) {
                childProductIds.add(row.productId);
                const list = childrenByParent.get(row.parent_id) || [];
                list.push(row);
                childrenByParent.set(row.parent_id, list);
            }
        });

        // 2. Construir familias a partir de productos padres o independientes
        const families: DailyFamily[] = [];
        const processedIds = new Set<string>();
        const dailyRowProductIds = new Set<string>(dailyRows.map(r => r.productId));

        dailyRows.forEach(row => {
            if (childProductIds.has(row.productId)) {
                // Si el padre existe en dailyRows, este hijo se anidará bajo él
                const parentExists = row.parent_id ? dailyRowProductIds.has(row.parent_id) : false;
                if (parentExists) return;
            }

            if (processedIds.has(row.productId)) return;
            processedIds.add(row.productId);

            const hasChildren = childrenByParent.has(row.productId);
            const children = (childrenByParent.get(row.productId) || []).sort(compareChildProducts);

            // Calcular consolidado de la familia (o independiente) y aplicar effectiveKL = min(K + L, max(0, VT))
            const baseConsolidated: InventoryDailyRow = hasChildren ? {
                ...row,
                colD_productName: row.colD_productName,
                colE_initialStock: row.colE_initialStock + children.reduce((s, c) => s + c.colE_initialStock, 0),
                colF_corrections: row.colF_corrections + children.reduce((s, c) => s + c.colF_corrections, 0),
                colG_purchases: row.colG_purchases + children.reduce((s, c) => s + c.colG_purchases, 0),
                colG2_purchaseReturns: row.colG2_purchaseReturns + children.reduce((s, c) => s + c.colG2_purchaseReturns, 0),
                colGR_realPurchases: row.colGR_realPurchases + children.reduce((s, c) => s + c.colGR_realPurchases, 0),
                colH_salesKg: row.colH_salesKg + children.reduce((s, c) => s + c.colH_salesKg, 0),
                colH_salesNotes: Array.from(new Set([
                    ...(row.colH_salesNotes || []),
                    ...children.flatMap(c => c.colH_salesNotes || [])
                ])),
                colI_salesUnits: row.colI_salesUnits + children.reduce((s, c) => s + c.colI_salesUnits, 0),
                colI_salesNotes: Array.from(new Set([
                    ...(row.colI_salesNotes || []),
                    ...children.flatMap(c => c.colI_salesNotes || [])
                ])),
                colJ_weightSalesUnits: row.colJ_weightSalesUnits + children.reduce((s, c) => s + c.colJ_weightSalesUnits, 0),
                colK_shortage: row.colK_shortage + children.reduce((s, c) => s + c.colK_shortage, 0),
                colL_unshipped: row.colL_unshipped + children.reduce((s, c) => s + c.colL_unshipped, 0),
                colM_additionalSales: row.colM_additionalSales + children.reduce((s, c) => {
                    const parentIsDiscrete = isBaseDiscreteInventoryUnit(row.unit_of_measure);
                    const childIsDiscrete = isBaseDiscreteInventoryUnit(c.unit_of_measure);
                    return parentIsDiscrete === childIsDiscrete ? s + c.colM_additionalSales : s;
                }, 0),
                colM_additionalTooltip: [
                    row.colM_additionalTooltip,
                    ...children
                        .filter(c => isBaseDiscreteInventoryUnit(c.unit_of_measure) === isBaseDiscreteInventoryUnit(row.unit_of_measure))
                        .map(c => c.colM_additionalTooltip),
                ].filter(Boolean).join('\n') || undefined,
                colSP_overweightSales: row.colSP_overweightSales + children.reduce((s, c) => s + c.colSP_overweightSales, 0),
                colSP_overweightTooltip: [row.colSP_overweightTooltip, ...children.map(c => c.colSP_overweightTooltip)].filter(Boolean).join('\n') || undefined,
                hasManualAdditionalSale: Boolean(row.hasManualAdditionalSale || children.some(c => c.hasManualAdditionalSale)),
                colM2_unremissionedSales: row.colM2_unremissionedSales + children.reduce((s, c) => s + c.colM2_unremissionedSales, 0),
                colN_employeeSales: row.colN_employeeSales + children.reduce((s, c) => s + c.colN_employeeSales, 0),
                colN_employeeTooltip: [row.colN_employeeTooltip, ...children.map(c => c.colN_employeeTooltip)].filter(Boolean).join('\n') || undefined,
                colVT_totalSales: row.colVT_totalSales + children.reduce((s, c) => s + c.colVT_totalSales, 0),
                colO_returns: row.colO_returns + children.reduce((s, c) => s + c.colO_returns, 0),
                colO2_returnShortage: row.colO2_returnShortage + children.reduce((s, c) => s + c.colO2_returnShortage, 0),
                colP_weighingWaste: row.colP_weighingWaste + children.reduce((s, c) => s + c.colP_weighingWaste, 0),
                colQ_damageWaste: row.colQ_damageWaste + children.reduce((s, c) => s + c.colQ_damageWaste, 0),
                colR_cleaningWaste: row.colR_cleaningWaste + children.reduce((s, c) => s + c.colR_cleaningWaste, 0),
                colS_calculated: row.colS_calculated + children.reduce((s, c) => s + c.colS_calculated, 0),
                colT_physicalCount: (row.hasPhysicalCount || children.some(c => c.hasPhysicalCount)) 
                    ? ((row.colT_physicalCount || 0) + children.reduce((s, c) => s + (c.colT_physicalCount || 0), 0))
                    : null,
                hasPhysicalCount: row.hasPhysicalCount || children.some(c => c.hasPhysicalCount),
                colU_bodegaPost10am: (row.hasPhysicalCount || children.some(c => c.hasPhysicalCount))
                    ? ((row.colT_physicalCount || 0) + children.reduce((s, c) => s + (c.colT_physicalCount || 0), 0))
                    : 0,
                colV_missing: 0,
                colW_surplus: 0,
                colX_foodBank: row.colX_foodBank + children.reduce((s, c) => s + c.colX_foodBank, 0),
                evidencePhotosQ: [...row.evidencePhotosQ, ...children.flatMap(c => c.evidencePhotosQ)],
                evidencePhotosR: [...row.evidencePhotosR, ...children.flatMap(c => c.evidencePhotosR)],
                evidencePhotosX: [...row.evidencePhotosX, ...children.flatMap(c => c.evidencePhotosX)]
            } : row;

            const consolidatedPhysical = baseConsolidated.hasPhysicalCount ? (baseConsolidated.colT_physicalCount || 0) : null;
            const {
                boundedCalcStock,
                bodegaPost10: consolidatedBodegaPost10,
                missing: consolidatedMissing,
                surplus: consolidatedSurplus,
            } = computeFamilyBoundedMassBalance({
                linearCalculatedStock: baseConsolidated.colS_calculated,
                shortage: baseConsolidated.colK_shortage,
                unshipped: baseConsolidated.colL_unshipped,
                totalSales: baseConsolidated.colVT_totalSales,
                physicalCount: consolidatedPhysical,
                returns: baseConsolidated.colO_returns,
                returnShortage: baseConsolidated.colO2_returnShortage,
            });

            const consolidated: InventoryDailyRow = {
                ...baseConsolidated,
                colS_calculated: boundedCalcStock,
                colU_bodegaPost10am: consolidatedBodegaPost10,
                colV_missing: consolidatedMissing,
                colW_surplus: consolidatedSurplus
            };

            families.push({
                id: row.productId,
                parent: hasChildren ? row : consolidated,
                isParent: hasChildren,
                isP: Boolean(row.isP),
                isH: Boolean(row.isH),
                children,
                consolidated
            });
        });

        return families;
    }, [dailyRows]);

    const currentPurchasesMap = useMemo(() => {
        const map: Record<string, number> = {};
        dailyRows.forEach(r => {
            if (r.colG_purchases > 0) {
                map[r.productId] = r.colG_purchases;
            }
        });
        return map;
    }, [dailyRows]);

    // Lógica de búsqueda inteligente y etiquetas (#ID, @tags, multi-búsqueda por comas)
    const normalizeSearchText = (val: string | number | null | undefined): string =>
        String(val || '')
            .toLowerCase()
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .trim();

    const matchSearchSegment = (row: InventoryDailyRow, segment: string, isFamilyMember = false): boolean => {
        const trimmed = segment.trim();
        if (!trimmed) return true;

        // Soporte #ID (ej: #15, #1528)
        if (trimmed.startsWith('#')) {
            const id = trimmed.slice(1).trim();
            return row.colB_idProducto?.toString() === id;
        }

        const parts = trimmed.split(/\s+/);
        const tags = parts.filter(pt => pt.startsWith('@')).map(t => normalizeSearchText(t.slice(1)));
        const searchTerms = parts.filter(pt => !pt.startsWith('@')).map(t => normalizeSearchText(t)).filter(Boolean);

        const normName = normalizeSearchText(row.colD_productName);
        const normSku = normalizeSearchText(row.sku);
        const normId = normalizeSearchText(row.colB_idProducto);

        const matchesText = searchTerms.every(term => 
            normName.includes(term) ||
            normSku.includes(term) ||
            normId.includes(term)
        );

        if (!matchesText && searchTerms.length > 0) return false;

        const matchesTags = tags.every(tag => {
            if (tag === 'alerta' || tag === 'bajo' || tag === 'critico') {
                return isFamilyMember ? false : row.colV_missing > 0;
            }
            if (tag === 'disponible' || tag === 'ok' || tag === 'positivo' || tag === 'constock' || tag === 'con_stock') {
                return (row.colS_calculated || 0) > 0;
            }
            if (tag === 'agotado' || tag === 'cero' || tag === 'sin_stock' || tag === 'sinstock') {
                return (row.colS_calculated || 0) <= 0;
            }
            if (tag === 'sobrante' || tag === 'sobrantes') return isFamilyMember ? false : row.colW_surplus > 0;
            if (tag === 'faltante' || tag === 'faltantes') return isFamilyMember ? false : row.colV_missing > 0;
            if (tag === 'merma' || tag === 'desperdicio') return (row.colQ_damageWaste > 0 || row.colR_cleaningWaste > 0 || row.colP_weighingWaste > 0);
            
            // Filtros de Jerarquía 1:1 con Maestro SKU
            if (tag === 'padre') return Boolean(row.isP);
            if (tag === 'hijo') return Boolean(row.isH);
            if (tag === 'padrehijo' || tag === 'padre-hijo' || tag === 'ambos') return Boolean(row.isP && row.isH);

            // Filtro por grupo / célula de inventario (@fresas, @hortalizas, @verduras, @frutas, @papas, @abarrotes...)
            if (row.colC_inventoryGroup?.toLowerCase().includes(tag)) return true;

            return false;
        });

        return matchesTags;
    };

    // Helper para determinar si una fila específica tiene cualquier movimiento o saldo en las columnas E a X
    const hasRowMovement = useCallback((r: InventoryDailyRow | undefined | null): boolean => {
        if (!r) return false;
        return (
            (r.colE_initialStock || 0) > 0.001 ||
            Math.abs(r.colF_corrections || 0) > 0.001 ||
            (r.colG_purchases || 0) > 0.001 ||
            (r.colG2_purchaseReturns || 0) > 0.001 ||
            Math.abs(r.colGR_realPurchases || 0) > 0.001 ||
            (r.colH_salesKg || 0) > 0.001 ||
            (r.colI_salesUnits || 0) > 0.001 ||
            (r.colJ_weightSalesUnits || 0) > 0.001 ||
            (r.colK_shortage || 0) > 0.001 ||
            (r.colL_unshipped || 0) > 0.001 ||
            (r.colM_additionalSales || 0) > 0.001 ||
            (r.colSP_overweightSales || 0) > 0.001 ||
            (r.colM2_unremissionedSales || 0) > 0.001 ||
            (r.colN_employeeSales || 0) > 0.001 ||
            (r.colVT_totalSales || 0) > 0.001 ||
            (r.colO_returns || 0) > 0.001 ||
            (r.colO2_returnShortage || 0) > 0.001 ||
            (r.colP_weighingWaste || 0) > 0.001 ||
            (r.colQ_damageWaste || 0) > 0.001 ||
            (r.colR_cleaningWaste || 0) > 0.001 ||
            Math.abs(r.colS_calculated || 0) > 0.001 ||
            (Boolean(r.hasPhysicalCount) && r.colT_physicalCount !== null) ||
            (r.colU_bodegaPost10am !== null && (r.colU_bodegaPost10am || 0) > 0.001) ||
            (r.colV_missing || 0) > 0.001 ||
            (r.colW_surplus || 0) > 0.001 ||
            (r.colX_foodBank || 0) > 0.001
        );
    }, []);

    // Helper para determinar si una familia entera (padre o cualquiera de sus hijos) tuvo movimientos
    const hasFamilyMovement = useCallback((family: DailyFamily): boolean => {
        if (family.isParent) {
            if (hasRowMovement(family.consolidated)) return true;
            if (hasRowMovement(family.parent)) return true;
            return family.children.some(child => hasRowMovement(child));
        }
        return hasRowMovement(family.parent);
    }, [hasRowMovement]);

    // Conteo total de familias que registraron movimientos en el día
    const countFamiliesWithMovement = useMemo(() => {
        return dailyFamilies.filter(f => hasFamilyMovement(f)).length;
    }, [dailyFamilies, hasFamilyMovement]);

    // Filtrado interactivo sobre las familias
    const filteredFamilies = useMemo(() => {
        const query = deferredSearchQuery.trim().toLowerCase();
        const segments = query ? query.split(',').map(s => s.trim()).filter(Boolean) : [];
        const result: DailyFamily[] = [];

        for (const family of dailyFamilies) {
            // Filtro exclusivo: Solo familias/SKUs con movimiento en el turno
            if (onlyWithMovement && !hasFamilyMovement(family)) {
                continue;
            }

            // Filtro por Célula / Grupo
            if (selectedCell !== 'ALL') {
                const groupUpper = (family.parent.colC_inventoryGroup || '').toUpperCase();
                const cellUpper = selectedCell.toUpperCase();
                const parentMatchesCell = groupUpper.includes(cellUpper) || cellUpper.includes(groupUpper);
                const childMatchesCell = family.children.some(c => {
                    const g = (c.colC_inventoryGroup || '').toUpperCase();
                    return g.includes(cellUpper) || cellUpper.includes(g);
                });
                if (!parentMatchesCell && !childMatchesCell) continue;
            }

            // Filtro por búsqueda inteligente avanzada (exclusivo sobre nombre de producto, SKU e ID)
            if (segments.length > 0) {
                const parentMatches = segments.some(seg =>
                    family.isParent
                        ? (matchSearchSegment(family.parent, seg, true) || matchSearchSegment(family.consolidated, seg, false))
                        : matchSearchSegment(family.parent, seg, false)
                );
                const matchingChildren = family.children.filter(child =>
                    segments.some(seg => matchSearchSegment(child, seg, true))
                );

                if (!parentMatches && matchingChildren.length === 0) {
                    continue;
                }

                if (family.isParent && !parentMatches && matchingChildren.length > 0) {
                    result.push({
                        ...family,
                        children: matchingChildren
                    });
                    continue;
                }
            }

            result.push(family);
        }

        return result;
    }, [dailyFamilies, selectedCell, deferredSearchQuery, onlyWithMovement, hasFamilyMovement]);

    // Total de SKUs activos representados (padres + hijos)
    const totalActiveSkusCount = useMemo(() => {
        return filteredFamilies.reduce((acc, f) => acc + 1 + f.children.length, 0);
    }, [filteredFamilies]);

    // Opciones y conteos enriquecidos para los Popovers de Columna C (Célula) y Columna D (Producto)
    const cellOptionsWithCounts = useMemo<CellFilterOption[]>(() => {
        return cellOptions.map(opt => {
            const count = opt.value === 'ALL'
                ? filteredFamilies.length
                : filteredFamilies.filter(f => {
                    const g = (f.consolidated.colC_inventoryGroup || '').toUpperCase();
                    const v = opt.value.toUpperCase();
                    return g.includes(v) || v.includes(g);
                }).length;
            return {
                value: opt.value,
                label: opt.label,
                fullLabel: opt.fullLabel || opt.label,
                count
            };
        });
    }, [cellOptions, filteredFamilies]);

    const hierarchyCounts = useMemo(() => {
        let parents = 0;
        let children = 0;
        let independents = 0;
        for (const f of filteredFamilies) {
            if (f.isParent || f.isP) parents++;
            if (f.isParent && f.children.length > 0) children++;
            if (!f.isParent && !f.isP && !f.isH) independents++;
        }
        return {
            all: filteredFamilies.length,
            parents,
            children,
            independents
        };
    }, [filteredFamilies]);

    const unitOptionsWithCounts = useMemo(() => {
        const map = new Map<string, number>();
        for (const f of filteredFamilies) {
            const uParent = (f.parent.unit_of_measure || '').trim();
            if (uParent) {
                map.set(uParent, (map.get(uParent) || 0) + 1);
            }
            for (const c of f.children) {
                const uChild = (c.unit_of_measure || '').trim();
                if (uChild && uChild !== uParent) {
                    map.set(uChild, (map.get(uChild) || 0) + 1);
                }
            }
        }
        return Array.from(map.entries())
            .map(([unit, count]) => ({ unit, count }))
            .sort((a, b) => b.count - a.count);
    }, [filteredFamilies]);

    // Modo Lista Continua con Soporte de Filtros y Ordenamiento Conmutables en Cabecera (SPEC.md §8.8.9)
    const displayedFamilies = useMemo(() => {
        const activeFilters = Object.entries(columnFilters).filter(([_, v]) => v && v.trim().length > 0);

        const matchIdFilter = (idVal: string | number | null | undefined, filterStr: string): boolean => {
            const raw = (filterStr || '').trim();
            if (!raw) return true;
            const idStr = String(idVal || '').trim();
            const idNum = Number(idStr);

            if (raw.includes(',')) {
                const tokens = raw.split(',').map(t => t.replace(/^#/, '').trim()).filter(Boolean);
                return tokens.some(tok => idStr === tok);
            }
            if (raw.includes('..') || raw.startsWith('>') || raw.startsWith('<') || raw.startsWith('=') || raw.startsWith('!')) {
                return !isNaN(idNum) && matchNumericFilter(idNum, raw.replace(/^#/, ''));
            }
            if (raw.startsWith('#')) {
                return idStr === raw.slice(1).trim();
            }
            return idStr === raw || idStr.startsWith(raw);
        };

        const getColSortValue = (row: InventoryDailyRow, colKey: string): number => {
            switch (colKey) {
                case 'E': return row.colE_initialStock;
                case 'F': return row.colF_corrections;
                case 'G': return row.colG_purchases;
                case 'G2': return row.colG2_purchaseReturns;
                case 'GR': return row.colGR_realPurchases;
                case 'H': return row.colH_salesKg;
                case 'I': return row.colJ_weightSalesUnits > 0 ? row.colJ_weightSalesUnits : row.colI_salesUnits;
                case 'J': return row.colJ_weightSalesUnits;
                case 'K': return row.colK_shortage;
                case 'L': return row.colL_unshipped;
                case 'M': return row.colM_additionalSales;
                case 'SP': return row.colSP_overweightSales;
                case 'M2': return row.colM2_unremissionedSales;
                case 'N': return row.colN_employeeSales;
                case 'VT': return row.colVT_totalSales;
                case 'O': return row.colO_returns;
                case 'O2': return row.colO2_returnShortage;
                case 'P': return row.colP_weighingWaste;
                case 'Q': return row.colQ_damageWaste;
                case 'R': return row.colR_cleaningWaste;
                case 'S': return row.colS_calculated;
                case 'T': return row.colT_physicalCount ?? -999999;
                case 'U': return row.colU_bodegaPost10am ?? -999999;
                case 'V': return row.colV_missing;
                case 'W': return row.colW_surplus;
                case 'X': return row.colX_foodBank;
                default: return 0;
            }
        };

        const filtered = filteredFamilies.filter(family => {
            // 1. Filtro visual multi-célula en Columna C
            if (selectedCellsFilter.length > 0) {
                const groupUpper = (family.consolidated.colC_inventoryGroup || '').toUpperCase();
                const matchesSelectedCell = selectedCellsFilter.some(cellVal => {
                    const cu = cellVal.toUpperCase();
                    return groupUpper.includes(cu) || cu.includes(groupUpper);
                });
                if (!matchesSelectedCell) return false;
            }

            // 2. Filtro de Jerarquía en 1 Clic (Padres P / Hijos H / Independientes)
            if (hierarchyFilter === 'PARENTS_ONLY' && !(family.isParent || family.isP)) {
                return false;
            }
            if (hierarchyFilter === 'CHILDREN_ONLY' && !(family.isParent && family.children.length > 0)) {
                return false;
            }
            if (hierarchyFilter === 'INDEPENDENTS_ONLY' && (family.isParent || family.isP || family.isH)) {
                return false;
            }

            // 3. Filtro por Unidad de Medida
            if (selectedUnitFilter !== 'ALL') {
                const parentUnitMatch = (family.parent.unit_of_measure || '') === selectedUnitFilter;
                const childUnitMatch = family.children.some(c => (c.unit_of_measure || '') === selectedUnitFilter);
                if (!parentUnitMatch && !childUnitMatch) return false;
            }

            if (activeFilters.length === 0) return true;

            const testRow = (row: InventoryDailyRow, isFamilyMember = false): boolean => {
                return activeFilters.every(([colKey, filterStr]) => {
                    switch (colKey) {
                        case 'A':
                        case 'date': return (row.colA_date || '').toLowerCase().includes(filterStr.toLowerCase());
                        case 'B':
                        case 'id': return matchIdFilter(row.colB_idProducto, filterStr);
                        case 'C':
                        case 'cell': return normalizeSearchText(row.colC_inventoryGroup).includes(normalizeSearchText(filterStr));
                        case 'D':
                        case 'product': return normalizeSearchText(row.colD_productName).includes(normalizeSearchText(filterStr));
                        case 'E': return matchNumericFilter(row.colE_initialStock, filterStr);
                        case 'F': return matchNumericFilter(row.colF_corrections, filterStr);
                        case 'G': return matchNumericFilter(row.colG_purchases, filterStr);
                        case 'G2': return matchNumericFilter(row.colG2_purchaseReturns, filterStr);
                        case 'GR': return matchNumericFilter(row.colGR_realPurchases, filterStr);
                        case 'H': return matchNumericFilter(row.colH_salesKg, filterStr);
                        case 'I': return matchNumericFilter(row.colJ_weightSalesUnits > 0 ? row.colJ_weightSalesUnits : row.colI_salesUnits, filterStr);
                        case 'J': return matchNumericFilter(row.colJ_weightSalesUnits, filterStr);
                        case 'K': return matchNumericFilter(row.colK_shortage, filterStr);
                        case 'L': return matchNumericFilter(row.colL_unshipped, filterStr);
                        case 'M': return matchNumericFilter(row.colM_additionalSales, filterStr);
                        case 'SP': return matchNumericFilter(row.colSP_overweightSales, filterStr);
                        case 'M2': return matchNumericFilter(row.colM2_unremissionedSales, filterStr);
                        case 'N': return matchNumericFilter(row.colN_employeeSales, filterStr);
                        case 'VT': return matchNumericFilter(row.colVT_totalSales, filterStr);
                        case 'O': return matchNumericFilter(row.colO_returns, filterStr);
                        case 'O2': return matchNumericFilter(row.colO2_returnShortage, filterStr);
                        case 'P': return matchNumericFilter(row.colP_weighingWaste, filterStr);
                        case 'Q': return matchNumericFilter(row.colQ_damageWaste, filterStr);
                        case 'R': return matchNumericFilter(row.colR_cleaningWaste, filterStr);
                        case 'S': return matchNumericFilter(row.colS_calculated, filterStr);
                        case 'T': return matchNumericFilter(row.colT_physicalCount ?? 0, filterStr);
                        case 'U': return matchNumericFilter(row.colU_bodegaPost10am ?? 0, filterStr);
                        case 'V': return isFamilyMember ? false : matchNumericFilter(row.colV_missing, filterStr);
                        case 'W': return isFamilyMember ? false : matchNumericFilter(row.colW_surplus, filterStr);
                        case 'X': return matchNumericFilter(row.colX_foodBank, filterStr);
                        default: return true;
                    }
                });
            };

            if (family.isParent) {
                return testRow(family.consolidated, false) || testRow(family.parent, true) || family.children.some(ch => testRow(ch, true));
            }
            return testRow(family.parent, false);
        });

        if (!columnSort) return filtered;

        const { colKey, direction } = columnSort;
        const factor = direction === 'desc' ? -1 : 1;

        return [...filtered].map(fam => {
            if ((colKey === 'product' || colKey === 'D') && fam.children.length > 1) {
                return {
                    ...fam,
                    children: [...fam.children].sort((a, b) =>
                        factor * (a.colD_productName || '').localeCompare(b.colD_productName || '', 'es', { sensitivity: 'base' })
                    )
                };
            }
            return fam;
        }).sort((a, b) => {
            if (colKey === 'product' || colKey === 'D') {
                if (direction === 'parents_first') {
                    const isParentA = (a.isParent || a.isP) ? 1 : 0;
                    const isParentB = (b.isParent || b.isP) ? 1 : 0;
                    if (isParentA !== isParentB) {
                        return isParentB - isParentA;
                    }
                    return (a.consolidated.colD_productName || '').localeCompare(b.consolidated.colD_productName || '', 'es', { sensitivity: 'base' });
                }
                return factor * (a.consolidated.colD_productName || '').localeCompare(b.consolidated.colD_productName || '', 'es', { sensitivity: 'base' });
            }
            if (colKey === 'cell' || colKey === 'C') {
                const cellA = getCompactCellLabel(a.consolidated.colC_inventoryGroup || '');
                const cellB = getCompactCellLabel(b.consolidated.colC_inventoryGroup || '');
                const cmp = cellA.localeCompare(cellB, 'es', { sensitivity: 'base' });
                if (cmp !== 0) return factor * cmp;
                return (a.consolidated.colD_productName || '').localeCompare(b.consolidated.colD_productName || '', 'es', { sensitivity: 'base' });
            }
            if (colKey === 'id' || colKey === 'B') {
                const idA = Number(a.consolidated.colB_idProducto) || 0;
                const idB = Number(b.consolidated.colB_idProducto) || 0;
                return factor * (idA - idB);
            }
            const valA = getColSortValue(a.consolidated, colKey);
            const valB = getColSortValue(b.consolidated, colKey);
            if (Math.abs(valA - valB) > 0.0001) {
                return factor * (valA - valB);
            }
            return (a.consolidated.colD_productName || '').localeCompare(b.consolidated.colD_productName || '', 'es', { sensitivity: 'base' });
        });
    }, [filteredFamilies, columnFilters, selectedCellsFilter, hierarchyFilter, selectedUnitFilter, columnSort]);

    // Estado colapsado de familias (por defecto colapsadas para vista ejecutiva compacta, auto-expandidas al buscar o filtrar hijos)
    const [collapsedFamilies, setCollapsedFamilies] = useState<Record<string, boolean>>({});
    const isSearchActive = (searchQuery.trim().length > 0 || hierarchyFilter === 'CHILDREN_ONLY' || Boolean(columnFilters['product']?.trim()))
        && !(columnSort?.colKey === 'product' && columnSort.direction === 'parents_first');

    const cycleProductSort = useCallback(() => {
        setColumnSort(prev => {
            if (prev?.colKey !== 'product') {
                return { colKey: 'product', direction: 'asc' };
            }
            if (prev.direction === 'asc') {
                return { colKey: 'product', direction: 'desc' };
            }
            if (prev.direction === 'desc') {
                // 3er clic: Padres arriba ordenados A→Z (colapsados sin expandir) y SKUs sueltos abajo A→Z
                setCollapsedFamilies({});
                return { colKey: 'product', direction: 'parents_first' };
            }
            return null;
        });
    }, []);

    const toggleFamily = useCallback((familyId: string) => {
        setCollapsedFamilies(prev => {
            const isCurrentlyCollapsed = isSearchActive
                ? (prev[familyId] === true)
                : (prev[familyId] !== false);
            return {
                ...prev,
                [familyId]: !isCurrentlyCollapsed
            };
        });
    }, [isSearchActive]);

    // Determinar si todas las familias con hijos en el filtro están colapsadas
    const allCollapsed = useMemo(() => {
        const parents = filteredFamilies.filter(f => f.isParent);
        if (parents.length === 0) return true;
        return parents.every(f => isSearchActive ? (collapsedFamilies[f.id] === true) : (collapsedFamilies[f.id] !== false));
    }, [filteredFamilies, collapsedFamilies, isSearchActive]);

    const toggleAllFamilies = useCallback(() => {
        setCollapsedFamilies(prev => {
            const newTarget = !allCollapsed;
            const updated: Record<string, boolean> = { ...prev };
            filteredFamilies.forEach(f => {
                if (f.isParent) {
                    updated[f.id] = newTarget;
                }
            });
            return updated;
        });
    }, [allCollapsed, filteredFamilies]);

    // Columnas editables en orden visual activo para navegación Excel (Flechas / Enter / Tab) — Excluye columnas de solo lectura (E, H, I, J, O, S, V, W)
    const EDITABLE_COLUMNS = useMemo(() => {
        const editableSet = new Set(['F', 'G', 'G2', 'K', 'L', 'M2', 'N', 'O', 'O2', 'P', 'Q', 'R', 'T', 'X']);
        return columnOrder.filter(col => editableSet.has(col));
    }, [columnOrder]);

    const getRowColumnValue = (row: InventoryDailyRow, colKey: string): number | null => {
        switch (colKey) {
            case 'F': return row.colF_corrections;
            case 'G': return row.colG_purchases;
            case 'G2': return row.colG2_purchaseReturns;
            case 'GR': return row.colGR_realPurchases;
            case 'H': return row.colH_salesKg;
            case 'I': return row.colI_salesUnits;
            case 'J': return row.colJ_weightSalesUnits;
            case 'K': return row.colK_shortage;
            case 'L': return row.colL_unshipped;
            case 'M': return row.colM_additionalSales;
            case 'SP': return row.colSP_overweightSales;
            case 'M2': return row.colM2_unremissionedSales;
            case 'N': return row.colN_employeeSales;
            case 'VT': return row.colVT_totalSales;
            case 'O': return row.colO_returns;
            case 'O2': return row.colO2_returnShortage;
            case 'P': return row.colP_weighingWaste;
            case 'Q': return row.colQ_damageWaste;
            case 'R': return row.colR_cleaningWaste;
            case 'T': return row.colT_physicalCount;
            case 'X': return row.colX_foodBank;
            default: return 0;
        }
    };

    const getColumnDecimals = (colKey: string): number => {
        return colKey === 'I' ? 0 : 2;
    };

    interface FlatRowItem {
        rowKey: string;
        productId: string;
        row: InventoryDailyRow;
        isParent?: boolean;
        isChild?: boolean;
        isBaseChild?: boolean;
    }

    // Lista aplanada en tiempo real de filas visibles para navegación fluida con teclado
    const flatVisibleRows = useMemo<FlatRowItem[]>(() => {
        const list: FlatRowItem[] = [];
        for (const family of displayedFamilies) {
            const isCollapsed = isSearchActive
                ? (collapsedFamilies[family.id] === true)
                : (collapsedFamilies[family.id] !== false);
            if (family.isParent) {
                list.push({
                    rowKey: `parent-${family.id}`,
                    productId: family.consolidated.productId,
                    row: family.consolidated,
                    isParent: true
                });
                if (!isCollapsed) {
                    list.push({
                        rowKey: `child-base-${family.parent.productId}`,
                        productId: family.parent.productId,
                        row: family.parent,
                        isChild: true,
                        isBaseChild: true
                    });
                    for (const child of family.children) {
                        list.push({
                            rowKey: `child-${child.productId}`,
                            productId: child.productId,
                            row: child,
                            isChild: true,
                            isBaseChild: false
                        });
                    }
                }
            } else {
                list.push({
                    rowKey: `standalone-${family.id}`,
                    productId: family.parent.productId,
                    row: family.parent,
                    isParent: false,
                    isChild: false
                });
            }
        }
        return list;
    }, [displayedFamilies, collapsedFamilies, isSearchActive]);

    // KPIs Lean Agregados sobre todas las familias filtradas
    const kpis = useMemo(() => {
        let totalEntradas = 0;
        let totalSalidas = 0;
        let totalWasteKg = 0;
        let totalDamageKg = 0;
        let totalCleaningKg = 0;
        let totalMissingKg = 0;
        let totalMissingVal = 0;
        let totalSurplusKg = 0;
        let totalSurplusVal = 0;
        let totalFoodBankKg = 0;
        let totalEmployeeSalesKg = 0;
        let totalEmployeeSalesVal = 0;

        filteredFamilies.forEach(f => {
            const r = f.isParent ? f.consolidated : f.parent;
            const effectiveKL = Math.min(r.colK_shortage + r.colL_unshipped, Math.max(0, r.colVT_totalSales));
            const entradas = r.colE_initialStock + (r.colF_corrections > 0 ? r.colF_corrections : 0) + r.colGR_realPurchases + effectiveKL + r.colO_returns;
            const salidas = r.colH_salesKg + r.colJ_weightSalesUnits + r.colM_additionalSales + r.colSP_overweightSales + r.colM2_unremissionedSales + r.colN_employeeSales + r.colO2_returnShortage + r.colP_weighingWaste + r.colQ_damageWaste + r.colR_cleaningWaste + r.colX_foodBank;

            totalEntradas += entradas;
            totalSalidas += salidas;
            totalWasteKg += (r.colP_weighingWaste + r.colQ_damageWaste + r.colR_cleaningWaste);
            totalDamageKg += r.colQ_damageWaste;
            totalCleaningKg += r.colR_cleaningWaste;
            totalFoodBankKg += r.colX_foodBank;
            totalEmployeeSalesKg += r.colN_employeeSales;
            totalEmployeeSalesVal += (r.colN_employeeSales * r.base_price);

            if (r.colV_missing > 0) {
                totalMissingKg += r.colV_missing;
                totalMissingVal += (r.colV_missing * r.base_price);
            }
            if (r.colW_surplus > 0) {
                totalSurplusKg += r.colW_surplus;
                totalSurplusVal += (r.colW_surplus * r.base_price);
            }
        });

        const wastePercent = totalEntradas > 0 ? (totalWasteKg / totalEntradas) * 100 : 0;

        return {
            totalEntradas,
            totalSalidas,
            totalWasteKg,
            totalDamageKg,
            totalCleaningKg,
            wastePercent,
            totalMissingKg,
            totalMissingVal,
            totalSurplusKg,
            totalSurplusVal,
            totalFoodBankKg,
            totalEmployeeSalesKg,
            totalEmployeeSalesVal
        };
    }, [filteredFamilies]);

    // Totales verticales para cada una de las 24 columnas (Consolidado reactivo a filtros de columna)
    const columnTotals = useMemo(() => {
        const list = displayedFamilies.map(f => f.isParent ? f.consolidated : f.parent);
        return {
            totalE: list.reduce((acc, r) => acc + (r.colE_initialStock || 0), 0),
            totalF: list.reduce((acc, r) => acc + (r.colF_corrections || 0), 0),
            totalG: list.reduce((acc, r) => acc + (r.colG_purchases || 0), 0),
            totalG2: list.reduce((acc, r) => acc + (r.colG2_purchaseReturns || 0), 0),
            totalGR: list.reduce((acc, r) => acc + (r.colGR_realPurchases || 0), 0),
            totalH: list.reduce((acc, r) => acc + (r.colH_salesKg || 0), 0),
            totalI: list.reduce((acc, r) => acc + (r.colJ_weightSalesUnits || 0), 0),
            totalJ: list.reduce((acc, r) => acc + (r.colJ_weightSalesUnits || 0), 0),
            totalK: list.reduce((acc, r) => acc + (r.colK_shortage || 0), 0),
            totalL: list.reduce((acc, r) => acc + (r.colL_unshipped || 0), 0),
            totalM: list.reduce((acc, r) => acc + (r.colM_additionalSales || 0), 0),
            totalSP: list.reduce((acc, r) => acc + (r.colSP_overweightSales || 0), 0),
            totalM2: list.reduce((acc, r) => acc + (r.colM2_unremissionedSales || 0), 0),
            totalN: list.reduce((acc, r) => acc + (r.colN_employeeSales || 0), 0),
            totalVT: list.reduce((acc, r) => acc + (r.colVT_totalSales || 0), 0),
            totalO: list.reduce((acc, r) => acc + (r.colO_returns || 0), 0),
            totalO2: list.reduce((acc, r) => acc + (r.colO2_returnShortage || 0), 0),
            totalP: list.reduce((acc, r) => acc + (r.colP_weighingWaste || 0), 0),
            totalQ: list.reduce((acc, r) => acc + (r.colQ_damageWaste || 0), 0),
            totalR: list.reduce((acc, r) => acc + (r.colR_cleaningWaste || 0), 0),
            totalS: list.reduce((acc, r) => acc + (r.colS_calculated || 0), 0),
            totalT: list.reduce((acc, r) => acc + (r.hasPhysicalCount && r.colT_physicalCount !== null ? r.colT_physicalCount : 0), 0),
            totalU: list.reduce((acc, r) => acc + (r.colU_bodegaPost10am || 0), 0),
            totalV: list.reduce((acc, r) => acc + (r.colV_missing || 0), 0),
            totalW: list.reduce((acc, r) => acc + (r.colW_surplus || 0), 0),
            totalX: list.reduce((acc, r) => acc + (r.colX_foodBank || 0), 0),
        };
    }, [displayedFamilies]);

    const overallTotalPhysical = useMemo(
        () => dailyRows.reduce((acc, r) => acc + (r.colT_physicalCount !== null ? r.colT_physicalCount : 0), 0),
        [dailyRows]
    );
    const isFutureBalanceDate = balanceDate > getBogotaDateString();
    const isZeroPhysicalBlocked = !isSandbox && overallTotalPhysical <= 0.0001;
    const stripPartialPrefix = (text?: string | null) => String(text || '').replace(/^\[CIERRE_PARCIAL\]\s*/i, '').trim();
    const isPartialClosing = Boolean(closingRecord && !closingRecord.is_locked && isPartialClosingNote(closingRecord.notes));

    // Realizar Cierre Diario (Parcial Operativo o Definitivo Contable - SPEC.md Escenario 486)
    const handleOfficialClosing = async (mode: 'partial' | 'definitive' = 'definitive') => {
        if (closingRecord?.is_locked) {
            notify(`La jornada ${balanceDate} ya tiene Cierre Definitivo sellado (is_locked=true) y es inmutable.`, 'error');
            return;
        }
        if (salesLoadError || loading || !salesLoaded) {
            notify('Bloqueado: no se puede cerrar el día mientras las ventas de pedidos no hayan cargado al 100%.', 'error');
            return;
        }
        if (dailyRows.length === 0) {
            notify('No hay datos en la sábana para cerrar la jornada.', 'warning');
            return;
        }
        if (balanceDate > getBogotaDateString()) {
            notify('No se puede cerrar una jornada futura (posterior a hoy en hora Colombia).', 'warning');
            return;
        }

        const isPartialMode = mode === 'partial';
        const cleanUserNotes = stripPartialPrefix(closingNotes);

        try {
            setIsSubmittingClosing(true);

            const closingConsolidatedRows = dailyFamilies.map(f => f.consolidated);
            const totalCalculated = closingConsolidatedRows.reduce((acc, r) => acc + (r.colS_calculated || 0), 0);
            const totalPhysical = dailyRows.reduce((acc, r) => acc + (r.colT_physicalCount !== null ? r.colT_physicalCount : 0), 0);
            if (!isSandbox && totalPhysical <= 0.0001) {
                notify('No se puede cerrar la jornada oficial con Conteo Físico en 0. Carga primero la Columna T (Conteo Físico).', 'warning');
                return;
            }
            const totalMissing = closingConsolidatedRows.reduce((acc, r) => acc + (r.colV_missing || 0), 0);
            const totalSurplus = closingConsolidatedRows.reduce((acc, r) => acc + (r.colW_surplus || 0), 0);

            const familyConcMap = new Map<string, { missing: number; surplus: number; deltaKL: number }>();
            const standaloneCalcMap = new Map<string, number>();
            const familyChildIds = new Set<string>();
            dailyFamilies.forEach(f => {
                const rawKL = f.consolidated.colK_shortage + f.consolidated.colL_unshipped;
                const effKL = Math.min(rawKL, Math.max(0, f.consolidated.colVT_totalSales));
                const deltaKL = effKL - rawKL;
                if (f.isParent) {
                    familyConcMap.set(f.parent.productId, {
                        missing: f.consolidated.colV_missing,
                        surplus: f.consolidated.colW_surplus,
                        deltaKL
                    });
                    f.children.forEach(c => familyChildIds.add(c.productId));
                } else {
                    standaloneCalcMap.set(f.parent.productId, f.consolidated.colS_calculated);
                }
            });

            // Generar Snapshot inmutable de las 24 columnas (con conciliación de faltantes/sobrantes exclusiva en padre)
            const snapshotItems = dailyRows.map(r => {
                const concOverride = familyConcMap.get(r.productId);
                const isFamilyChild = familyChildIds.has(r.productId);
                const adjustedCalculated = concOverride
                    ? r.colS_calculated + concOverride.deltaKL
                    : (standaloneCalcMap.get(r.productId) ?? r.colS_calculated);
                return {
                    productId: r.productId,
                    sku: r.sku,
                    accountingId: r.colB_idProducto,
                    inventoryGroup: r.colC_inventoryGroup,
                    productName: r.colD_productName,
                    initialStock: r.colE_initialStock,
                    corrections: r.colF_corrections,
                    purchases: r.colG_purchases,
                    purchaseReturns: r.colG2_purchaseReturns,
                    realPurchases: r.colGR_realPurchases,
                    salesKg: r.colH_salesKg,
                    salesUnits: r.colI_salesUnits,
                    weightSalesUnits: r.colJ_weightSalesUnits,
                    shortage: r.colK_shortage,
                    unshipped: r.colL_unshipped,
                    additionalSales: r.colM_additionalSales,
                    overweightSales: r.colSP_overweightSales,
                    unremissionedSales: r.colM2_unremissionedSales,
                    employeeSales: r.colN_employeeSales,
                    totalSales: r.colVT_totalSales,
                    returns: r.colO_returns,
                    returnShortage: r.colO2_returnShortage,
                    weighingWaste: r.colP_weighingWaste,
                    damageWaste: r.colQ_damageWaste,
                    cleaningWaste: r.colR_cleaningWaste,
                    calculatedStock: adjustedCalculated,
                    physicalCount: r.colT_physicalCount,
                    bodegaPost10am: r.colU_bodegaPost10am,
                    missing: concOverride ? concOverride.missing : (isFamilyChild ? 0 : r.colV_missing),
                    surplus: concOverride ? concOverride.surplus : (isFamilyChild ? 0 : r.colW_surplus),
                    foodBank: r.colX_foodBank
                };
            });

            if (isSandbox) {
                const sbClosingRecord = {
                    id: `sandbox-close-${balanceDate}-${Date.now()}`,
                    closing_date: balanceDate,
                    closed_at: new Date().toISOString(),
                    closed_by_name: profile?.contact_name || user?.email || 'Supervisor Sandbox (Pruebas)',
                    notes: isPartialMode
                        ? `${PARTIAL_CLOSING_PREFIX} ${cleanUserNotes || 'Cierre parcial Sandbox (Solo Conteo Físico)'}`
                        : (cleanUserNotes || 'Cierre definitivo ejecutado en Modo Sandbox'),
                    total_calculated: totalCalculated,
                    total_physical: totalPhysical,
                    total_missing: totalMissing,
                    total_surplus: totalSurplus,
                    is_locked: !isPartialMode,
                    is_sandbox: true,
                    snapshot_items: snapshotItems,
                    created_at: new Date().toISOString(),
                    updated_at: new Date().toISOString()
                };

                const { error: sbCloseErr } = await supabase
                    .from('app_settings')
                    .upsert({
                        key: `sandbox_daily_closing_${balanceDate}`,
                        value: JSON.stringify(sbClosingRecord),
                        description: `Cierre de prueba Sandbox para la fecha ${balanceDate}`,
                        updated_at: new Date().toISOString()
                    }, { onConflict: 'key' });

                if (sbCloseErr) throw sbCloseErr;

                setClosingRecord(sbClosingRecord as any);
                setIsClosingModalOpen(false);
                setClosingNotes('');
                notify(
                    isPartialMode
                        ? `Cierre Parcial Sandbox del ${balanceDate} guardado (Conteo Físico avalado; sábana abierta).`
                        : `Jornada Sandbox del ${balanceDate} cerrada y congelada en modo simulación.`,
                    'success'
                );
                return;
            }

            // Respaldo histórico en app_settings antes de sobreescribir un cierre previo de la misma fecha
            if (closingRecord?.snapshot_items) {
                try {
                    await supabase.from('app_settings').insert({
                        key: `closing_history_${balanceDate}_${Date.now()}`,
                        value: JSON.stringify({
                            closing_date: balanceDate,
                            previous_closed_at: closingRecord.closed_at,
                            previous_closed_by: closingRecord.closed_by_name,
                            previous_notes: closingRecord.notes,
                            snapshot_items: closingRecord.snapshot_items,
                            archived_at: new Date().toISOString(),
                        }),
                        description: `Respaldo histórico antes de recerrar jornada ${balanceDate}`,
                        updated_at: new Date().toISOString(),
                    });
                } catch (bkErr) {
                    console.warn('No se pudo archivar historial de cierre previo:', bkErr);
                }
            }

            const { data, error } = await supabase
                .from('daily_inventory_closings')
                .upsert({
                    closing_date: balanceDate,
                    closed_at: new Date().toISOString(),
                    closed_by_name: profile?.contact_name || user?.email || 'Supervisor de Operaciones',
                    notes: isPartialMode
                        ? `${PARTIAL_CLOSING_PREFIX} ${cleanUserNotes || 'Cierre parcial operativo (Solo Conteo Físico) — Pendiente cierre contable definitivo'}`
                        : (cleanUserNotes || 'Cierre oficial definitivo ejecutado desde la Sábana Diaria'),
                    total_calculated: totalCalculated,
                    total_physical: totalPhysical,
                    total_missing: totalMissing,
                    total_surplus: totalSurplus,
                    is_locked: !isPartialMode,
                    snapshot_items: snapshotItems,
                    updated_at: new Date().toISOString()
                }, { onConflict: 'closing_date' })
                .select()
                .single();

            if (error) throw error;

            setClosingRecord(data);
            setIsClosingModalOpen(false);
            setClosingNotes('');
            getDailyManualChecklistStatus(supabase, balanceDate).then(setChecklistStatus).catch(() => {});
            notify(
                isPartialMode
                    ? `Cierre Parcial del ${balanceDate} guardado: Conteo Físico avalado para lanzar operación. Puedes completar el cierre definitivo cuando termines.`
                    : `Jornada del ${balanceDate} cerrada definitivamente y congelada para contabilidad.`,
                'success'
            );
        } catch (err: any) {
            console.error('Error al realizar cierre oficial:', err);
            notify('Error al realizar cierre oficial: ' + (err.message || err), 'error');
        } finally {
            setIsSubmittingClosing(false);
        }
    };

    const handleReopenClosing = async () => {
        if (!canEditSheet) {
            notify('Solo la jefatura de inventarios o administradores tienen autorización para reabrir una jornada contable.', 'warning');
            return;
        }

        if (!confirm(`¿Estás seguro de reabrir la jornada contable del ${balanceDate}? Se desbloqueará la edición de registros para esta fecha.`)) {
            return;
        }

        try {
            if (isSandbox) {
                if (closingRecord) {
                    const updated = {
                        ...closingRecord,
                        is_locked: false,
                        notes: `${stripPartialPrefix(closingRecord.notes)} | Reabierto en Sandbox el ${new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })}`.trim(),
                        updated_at: new Date().toISOString()
                    };
                    const { error: sbReopenErr } = await supabase
                        .from('app_settings')
                        .upsert({
                            key: `sandbox_daily_closing_${balanceDate}`,
                            value: JSON.stringify(updated),
                            description: `Cierre de prueba Sandbox para la fecha ${balanceDate}`,
                            updated_at: new Date().toISOString()
                        }, { onConflict: 'key' });

                    if (sbReopenErr) throw sbReopenErr;
                    setClosingRecord(prev => prev ? { ...prev, is_locked: false } : null);
                    notify(`Jornada Sandbox del ${balanceDate} reabierta en modo simulación.`, 'success');
                }
                return;
            }

            const { error } = await supabase
                .from('daily_inventory_closings')
                .update({
                    is_locked: false,
                    notes: `${stripPartialPrefix(closingRecord?.notes)} | Reabierto el ${new Date().toLocaleString('es-CO', { timeZone: 'America/Bogota' })}`.trim(),
                    updated_at: new Date().toISOString()
                })
                .eq('closing_date', balanceDate);

            if (error) throw error;

            setClosingRecord(prev => prev ? { ...prev, is_locked: false } : null);
            notify(`Jornada del ${balanceDate} reabierta exitosamente.`, 'success');
        } catch (err: any) {
            console.error('Error al reabrir jornada:', err);
            notify('Error al reabrir jornada: ' + (err.message || err), 'error');
        }
    };

    // Exportador XLSX exacto de las 24 columnas con FÓRMULAS NATIVAS de Excel y Jerarquía (SPEC.md v1.5.0)
    const handleExportOfficialExcel = async () => {
        if (salesLoadError || loading || !salesLoaded) {
            notify('Bloqueado: no se puede exportar el Balance Diario porque las ventas de pedidos no cargaron correctamente. Pulsa «Reintentar».', 'error');
            return;
        }
        try {
            const XLSX = await import('xlsx');
            const { rowsForExcel, rowCells } = buildOfficialExcelExportData(displayedFamilies);

            const ws = XLSX.utils.json_to_sheet(rowsForExcel);

            // Inyectar Fórmulas Nativas de Excel sincronizadas fila por fila (Row 2 a Row N) — Paridad 1:1 A1:AE (Escenario 629)
            for (let i = 0; i < rowCells.length; i++) {
                const rNum = i + 2; // Fila 1 es cabecera (1-indexed)
                const cells = rowCells[i];
                ws[`J${rNum}`] = cells.J;
                ws[`T${rNum}`] = cells.T;
                ws[`Z${rNum}`] = cells.Z;
                ws[`AB${rNum}`] = cells.AB;
                ws[`AC${rNum}`] = cells.AC;
                ws[`AD${rNum}`] = cells.AD;
            }

            // Agregar Fila de Totales Matemáticos al pie
            const lastDataRow = rowsForExcel.length + 1;
            const totalRow = lastDataRow + 1;

            const formulaCols = ['F', 'G', 'H', 'I', 'J', 'K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V', 'W', 'X', 'Y', 'Z', 'AA', 'AB', 'AC', 'AD', 'AE'];
            ws[`E${totalRow}`] = { t: 's', v: 'TOTALES GENERALES:' };
            formulaCols.forEach(c => {
                ws[`${c}${totalRow}`] = {
                    t: 'n',
                    f: `SUMIF(D2:D${lastDataRow}, "<>↳ Presentación", ${c}2:${c}${lastDataRow})`
                };
            });

            // Actualizar rango !ref
            ws['!ref'] = `A1:AE${totalRow}`;

            // Anchos de columna optimizados
            ws['!cols'] = [
                { wch: 14 }, // A Fecha
                { wch: 12 }, // B idProducto
                { wch: 28 }, // C Lista de Inventario
                { wch: 16 }, // D Tipo Registro
                { wch: 34 }, // E Producto
                { wch: 16 }, // F Inicial
                { wch: 18 }, // G Corrección
                { wch: 15 }, // H Compras
                { wch: 18 }, // I Dev. Compra (Desc. Fact.)
                { wch: 16 }, // J Compra Real
                { wch: 16 }, // K Venta KG
                { wch: 15 }, // L Venta UN
                { wch: 15 }, // M Peso UN
                { wch: 15 }, // N Escaso
                { wch: 17 }, // O Sin Enviar
                { wch: 18 }, // P Venta Adicional (Post-Corte)
                { wch: 18 }, // Q Peso Adic. Envío
                { wch: 18 }, // R Vta. No Remis.
                { wch: 18 }, // S Venta Adic Empleado
                { wch: 16 }, // T Venta Total
                { wch: 14 }, // U Devoluciones
                { wch: 22 }, // V Faltante de devoluciones
                { wch: 12 }, // W Pesada
                { wch: 14 }, // X Desperdicio
                { wch: 12 }, // Y Basura
                { wch: 18 }, // Z Calculado
                { wch: 20 }, // AA Agregado Bodega
                { wch: 20 }, // AB Inventario en bodega
                { wch: 14 }, // AC Faltantes
                { wch: 14 }, // AD Sobrantes
                { wch: 16 }  // AE Banco Alimentos
            ];

            const wb = XLSX.utils.book_new();
            XLSX.utils.book_append_sheet(wb, ws, 'Balance_Diario_24Col');
            XLSX.writeFile(wb, `Balance_Diario_FruFresco_24Col_${balanceDate}.xlsx`);
            notify('Reporte Excel oficial con fórmulas descargado con éxito', 'success');
        } catch (err: any) {
            console.error('Error exportando Excel con fórmulas:', err);
            const msg = String(err?.message || err || '');
            if (err?.name === 'ChunkLoadError' || /ChunkLoadError|Loading chunk/i.test(msg)) {
                notify('Nueva versión publicada — recarga con Ctrl + F5 e intenta descargar nuevamente.', 'warning');
            } else {
                notify('Error al exportar reporte: ' + msg, 'error');
            }
        }
    };

    // Helper de parseo numérico con norma colombiana (punto = miles, coma = decimales)
    const parseColombianInput = (val: string): number => {
        const trimmed = val.trim();
        if (!trimmed) return 0;
        if (trimmed.includes(',')) {
            const normalized = trimmed.replace(/\./g, '').replace(',', '.');
            const parsed = parseFloat(normalized);
            return isNaN(parsed) ? 0 : parsed;
        }
        if (trimmed.includes('.')) {
            const parts = trimmed.split('.');
            if (parts.length > 2 || parts[1].length === 3) {
                const normalized = trimmed.replace(/\./g, '');
                const parsed = parseFloat(normalized);
                return isNaN(parsed) ? 0 : parsed;
            }
            const parsed = parseFloat(trimmed);
            return isNaN(parsed) ? 0 : parsed;
        }
        const parsed = parseFloat(trimmed);
        return isNaN(parsed) ? 0 : parsed;
    };

    // Evaluador seguro de expresiones aritméticas tipo Excel (=10+20, +15-5, etc.)
    const evaluateExcelExpression = (val: string | number | null | undefined): number => {
        if (val === undefined || val === null || val === '') return 0;
        if (typeof val === 'number') return isNaN(val) ? 0 : val;

        let str = String(val).trim();
        if (!str) return 0;

        // Si empieza con '=', quitarlo
        if (str.startsWith('=')) {
            str = str.substring(1).trim();
        }

        // Si no contiene operadores aritméticos (+, -, *, /, x, X), usar el parseo directo colombiano
        const hasOperators = /[+\-*/xX]/.test(str);
        if (!hasOperators) {
            return parseColombianInput(str);
        }

        // Normalizar operadores: 'x' o 'X' a '*'
        let expr = str.replace(/x/gi, '*');

        // Si tiene comas decimales, normalizarlas a puntos (ej: 2,5 + 3,5 -> 2.5 + 3.5)
        expr = expr.replace(/,/g, '.');

        // Validación estricta de seguridad: solo dígitos, espacios, puntos decimales, operadores y paréntesis
        if (!/^[\d\s.+\-*/()]+$/.test(expr)) {
            const fallback = parseColombianInput(str);
            return isNaN(fallback) ? 0 : fallback;
        }

        try {
            const result = new Function(`'use strict'; return (${expr});`)();
            if (typeof result === 'number' && !isNaN(result) && isFinite(result)) {
                return parseFloat(result.toFixed(4));
            }
        } catch {
            const sanitized = expr.replace(/[+\-*/]+$/, '');
            try {
                const result = new Function(`'use strict'; return (${sanitized});`)();
                if (typeof result === 'number' && !isNaN(result) && isFinite(result)) {
                    return parseFloat(result.toFixed(4));
                }
            } catch {
                return parseColombianInput(str);
            }
        }

        return parseColombianInput(str);
    };

    const numFormat = (n: number | null | undefined, decimals = 2) => {
        if (n === null || n === undefined || isNaN(n) || n === 0) return '-';
        return formatNumber(n, decimals);
    };

    const renderNumericCell = (n: number | null | undefined, decimals = 2, prefix = '') => {
        if (n === null || n === undefined || isNaN(n) || n === 0) {
            return <span style={{ color: '#CBD5E1', fontWeight: '400' }}>-</span>;
        }
        return (
            <span style={{ fontVariantNumeric: 'tabular-nums', fontFamily: 'monospace, sans-serif' }}>
                {prefix}{formatNumber(n, decimals)}
            </span>
        );
    };

    // Persistencia asíncrona de cambios en celdas estilo Excel con actualización optimista inmediata
    const persistCellChange = async (
        productId: string,
        colKey: string,
        newVal: number,
        currentValue: string
    ) => {
        if (colKey === 'M' || colKey === 'SP') return;
        try {
            const supervisorSignature = profile?.contact_name || user?.email || 'Jefatura de Inventarios';

            const effectiveNewVal = newVal;

            let movType: 'entry' | 'exit' | 'adjustment' = 'adjustment';
            let refType: string = INVENTORY_MOVEMENT_SUBTYPES.CORRECTION;
            let qty = effectiveNewVal;
            const formulaAudit = (currentValue.trim() !== String(newVal) && /[+\-*/xX=]/.test(currentValue)) ? ` (Fórmula: ${currentValue.trim()})` : '';
            let noteDesc = `[AJUSTE AUTORIZADO - ${supervisorSignature}] Columna ${colKey}: ${formatNumber(effectiveNewVal, 2)}${formulaAudit}`;

            if (colKey === 'E' || colKey === 'F') {
                movType = 'adjustment';
                refType = INVENTORY_MOVEMENT_SUBTYPES.CORRECTION;
                qty = newVal;
            } else if (colKey === 'G') {
                movType = 'entry';
                refType = 'purchase_reception';
                qty = newVal;
            } else if (colKey === 'G2') {
                movType = 'exit';
                refType = INVENTORY_MOVEMENT_SUBTYPES.PURCHASE_RETURN_DISCOUNT;
                qty = -newVal;
                noteDesc = `[AJUSTE AUTORIZADO - ${supervisorSignature}] Columna G2 (Dev. Compra Desc. Factura): ${formatNumber(newVal, 2)}${formulaAudit}`;
            } else if (colKey === 'H' || colKey === 'J') {
                movType = 'exit';
                refType = 'order_item';
                qty = -newVal;
            } else if (colKey === 'I') {
                movType = 'exit';
                refType = 'order_item';
                qty = -newVal;
                noteDesc = `[AJUSTE AUTORIZADO - ${supervisorSignature}] Venta UN: ${newVal} un`;
            } else if (colKey === 'K') {
                movType = 'entry';
                refType = INVENTORY_MOVEMENT_SUBTYPES.ORDER_SHORTAGE;
                qty = newVal;
            } else if (colKey === 'L') {
                movType = 'entry';
                refType = INVENTORY_MOVEMENT_SUBTYPES.ORDER_UNSHIPPED;
                qty = newVal;
            } else if (colKey === 'M2') {
                movType = 'exit';
                refType = INVENTORY_MOVEMENT_SUBTYPES.ADDITIONAL_UNREMISSIONED_SALE;
                qty = -newVal;
                noteDesc = `[AJUSTE AUTORIZADO - ${supervisorSignature}] Columna M2 (Vta. No Remis.): ${formatNumber(newVal, 2)}${formulaAudit}`;
            } else if (colKey === 'N') {
                movType = 'exit';
                refType = INVENTORY_MOVEMENT_SUBTYPES.EMPLOYEE_SALE;
                qty = -newVal;
                const unitPrice = costMatrixMap.get(productId) || 0;
                const totalPayroll = Math.round(newVal * unitPrice);

                // Si ya existía un movimiento con colaborador asignado previamente en esta fecha, preservarlo
                const existingEmpMov = movements.find(m => 
                    m.product_id === productId && 
                    m.reference_type === INVENTORY_MOVEMENT_SUBTYPES.EMPLOYEE_SALE &&
                    (m.created_at || '').startsWith(balanceDate)
                );
                let preservedEmp = '';
                if (existingEmpMov?.notes) {
                    const match = existingEmpMov.notes.match(/Empleado:\s*([^|]+)/i);
                    if (match && match[1].trim() && match[1].trim().toLowerCase() !== 'empleado no especificado') {
                        preservedEmp = match[1].trim();
                    }
                }
                const empPart = preservedEmp ? ` | Empleado: ${preservedEmp}` : ' | Empleado: Empleado no especificado';
                const payrollPart = totalPayroll > 0 ? ` | Valor Nómina: $${formatNumber(totalPayroll)}` : '';
                noteDesc = `[AJUSTE AUTORIZADO - ${supervisorSignature}] Columna N: ${formatNumber(newVal, 2)}${formulaAudit}${empPart}${payrollPart}`;
            } else if (colKey === 'O') {
                movType = 'entry';
                refType = 'route_return';
                qty = newVal;
            } else if (colKey === 'O2') {
                movType = 'exit';
                refType = INVENTORY_MOVEMENT_SUBTYPES.RETURN_SHORTAGE;
                qty = -newVal;
            } else if (colKey === 'P') {
                movType = 'exit';
                refType = INVENTORY_MOVEMENT_SUBTYPES.WASTE_WEIGHING;
                qty = -newVal;
            } else if (colKey === 'Q') {
                movType = 'exit';
                refType = INVENTORY_MOVEMENT_SUBTYPES.WASTE_DAMAGE;
                qty = -newVal;
            } else if (colKey === 'R') {
                movType = 'exit';
                refType = INVENTORY_MOVEMENT_SUBTYPES.WASTE_CLEANING;
                qty = -newVal;
            } else if (colKey === 'X') {
                movType = 'exit';
                refType = INVENTORY_MOVEMENT_SUBTYPES.FOOD_BANK;
                qty = -newVal;
            } else if (colKey === 'T') {
                movType = 'adjustment';
                refType = INVENTORY_MOVEMENT_SUBTYPES.BLIND_COUNT;
                qty = 0;
                const supMeta = JSON.stringify({ counted_quantity: newVal, operator: supervisorSignature });
                noteDesc = `[AJUSTE AUTORIZADO - ${supervisorSignature}] Cruce a ciegas fin de turno | Contado: ${formatNumber(newVal, 2)} [BLIND_COUNT_META: ${supMeta}]`;
            }

            // Actualización optimista inmediata en memoria usando rango Bogotá (evita duplicados post-7PM COT)
            const { startUtcIso: dayStartUtcIso, endUtcIso: dayEndUtcIso } = getBogotaDayRangeUtcIso(balanceDate);
            const inCurrentBogotaDay = (createdAt?: string | null) => {
                if (!createdAt) return false;
                const ms = new Date(createdAt).getTime();
                return ms >= new Date(dayStartUtcIso).getTime() && ms <= new Date(dayEndUtcIso).getTime();
            };
            const effectiveRefType = isSandbox ? `sandbox_${refType}` : refType;
            const effectiveNote = isSandbox ? `[SANDBOX] ${noteDesc}` : noteDesc;
            const timestampIso = `${balanceDate}T12:00:00.000-05:00`;
            const isNeutralKL = colKey === 'K' || colKey === 'L';

            // Actualización optimista inmediata para retroalimentación fluida en tabla
            const optimisticId = `opt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            if (Math.abs(effectiveNewVal) < 0.0001) {
                setMovements(prev => prev.filter(m => !(m.product_id === productId && (m.reference_type === effectiveRefType || m.reference_type === refType) && inCurrentBogotaDay(m.created_at))));
            } else {
                setMovements(prev => {
                    const existingIdx = prev.findIndex(m => m.product_id === productId && (m.reference_type === effectiveRefType || m.reference_type === refType) && inCurrentBogotaDay(m.created_at));
                    if (existingIdx >= 0) {
                        const updated = [...prev];
                        updated[existingIdx] = {
                            ...updated[existingIdx],
                            quantity: qty,
                            type: movType,
                            notes: noteDesc
                        };
                        return updated.filter((m, idx) => idx === existingIdx || !(m.product_id === productId && (m.reference_type === effectiveRefType || m.reference_type === refType) && inCurrentBogotaDay(m.created_at)));
                    } else {
                        const newOptMov: RawMovement = {
                            id: optimisticId,
                            product_id: productId,
                            quantity: qty,
                            type: movType,
                            reference_type: effectiveRefType,
                            notes: noteDesc,
                            created_at: timestampIso
                        };
                        return [newOptMov, ...prev];
                    }
                });
            }

            // Persistencia en Supabase
            const { data: whData } = await supabase.from('warehouses').select('id').order('id', { ascending: true }).limit(1).single();
            const warehouseId = whData?.id;

            if (Math.abs(effectiveNewVal) < 0.0001) {
                const { error: delErr } = await supabase
                    .from('inventory_movements')
                    .delete()
                    .eq('product_id', productId)
                    .eq('reference_type', effectiveRefType)
                    .gte('created_at', dayStartUtcIso)
                    .lte('created_at', dayEndUtcIso);

                if (delErr) throw delErr;
                (window as any).showToast?.(`Columna ${colKey} restablecida a 0,00`, 'info');
            } else {
                const { data: existingMovs } = await supabase
                    .from('inventory_movements')
                    .select('id')
                    .eq('product_id', productId)
                    .eq('reference_type', effectiveRefType)
                    .gte('created_at', dayStartUtcIso)
                    .lte('created_at', dayEndUtcIso);

                if (existingMovs && existingMovs.length > 0) {
                    const targetId = existingMovs[0].id;
                    const { data: updatedMov, error: updErr } = await supabase
                        .from('inventory_movements')
                        .update({
                            quantity: qty,
                            type: movType,
                            notes: effectiveNote,
                            ...(isNeutralKL ? { status_from: null, status_to: null } : {})
                        })
                        .eq('id', targetId)
                        .select()
                        .single();

                    if (updErr) throw updErr;

                    if (existingMovs.length > 1) {
                        const extraIds = existingMovs.slice(1).map(x => x.id);
                        await supabase.from('inventory_movements').delete().in('id', extraIds);
                    }

                    // Sincronizar estado local reemplazando el optimista con el registro oficial
                    setMovements(prev => {
                        const filtered = prev.filter(m => !existingMovs.slice(1).some(ex => ex.id === m.id) && m.id !== optimisticId);
                        const hasTarget = filtered.some(m => m.id === targetId);
                        if (hasTarget) {
                            return filtered.map(m => m.id === targetId ? (updatedMov as any) : m);
                        } else {
                            return [updatedMov as any, ...filtered];
                        }
                    });
                } else {
                    const { data: insertedMov, error: insErr } = await supabase
                        .from('inventory_movements')
                        .insert([{
                            product_id: productId,
                            warehouse_id: warehouseId,
                            quantity: qty,
                            type: movType,
                            reference_type: effectiveRefType,
                            ...(isNeutralKL ? { status_from: null, status_to: null } : {}),
                            notes: effectiveNote,
                            created_at: timestampIso
                        }])
                        .select()
                        .single();

                    if (insErr) throw insErr;

                    if (insertedMov) {
                        setMovements(prev => {
                            const withoutOpt = prev.filter(m => m.id !== optimisticId);
                            return [insertedMov as any, ...withoutOpt];
                        });
                    }
                }

                (window as any).showToast?.(`Columna ${colKey} actualizada a ${formatNumber(newVal, 2)}`, 'success');
            }
        } catch (err: any) {
            console.error('Error en edición de celda:', err);
            notify('Error al guardar cambio: ' + (err.message || 'Error desconocido'), 'error');
        }
    };

    // Navegación fluida y guardado de edición estilo Excel (Enter: abajo, Shift+Enter: arriba, Tab/Flechas: columnas + margen derecho)
    const handleCommitCellEditAndNavigate = (direction: 'down' | 'up' | 'next_col' | 'prev_col' | 'none' = 'none') => {
        if (!editingCell) return;
        const isViewOnlyNav = sheetMode === 'view' || !canEditSheet || Boolean(closingRecord?.is_locked);
        const navCols = isViewOnlyNav
            ? [...columnOrder, ...OVERSCROLL_BUFFER_COLS]
            : [...EDITABLE_COLUMNS, ...OVERSCROLL_BUFFER_COLS];

        const currentCell = { ...editingCell };

        // 1. Calcular de inmediato la celda destino para transición de 0ms
        let nextTarget: { rowKey: string; productId: string; colKey: string } | null = null;
        if (direction !== 'none') {
            const currRowIdx = flatVisibleRows.findIndex(r => r.rowKey === currentCell.rowKey);
            if (currRowIdx !== -1) {
                if (direction === 'down') {
                    if (currRowIdx + 1 < flatVisibleRows.length) {
                        const targetRow = flatVisibleRows[currRowIdx + 1];
                        nextTarget = { rowKey: targetRow.rowKey, productId: targetRow.productId, colKey: currentCell.colKey };
                    }
                } else if (direction === 'up') {
                    if (currRowIdx - 1 >= 0) {
                        const targetRow = flatVisibleRows[currRowIdx - 1];
                        nextTarget = { rowKey: targetRow.rowKey, productId: targetRow.productId, colKey: currentCell.colKey };
                    }
                } else if (direction === 'next_col') {
                    const colIdx = navCols.indexOf(currentCell.colKey as any);
                    if (colIdx !== -1 && colIdx + 1 < navCols.length) {
                        const targetRow = flatVisibleRows[currRowIdx];
                        nextTarget = { rowKey: targetRow.rowKey, productId: targetRow.productId, colKey: navCols[colIdx + 1] };
                    } else if (currRowIdx + 1 < flatVisibleRows.length) {
                        // Envolvente tipo Excel a la siguiente fila, primera columna
                        const targetRow = flatVisibleRows[currRowIdx + 1];
                        nextTarget = { rowKey: targetRow.rowKey, productId: targetRow.productId, colKey: navCols[0] };
                    }
                } else if (direction === 'prev_col') {
                    const colIdx = navCols.indexOf(currentCell.colKey as any);
                    if (colIdx > 0) {
                        const targetRow = flatVisibleRows[currRowIdx];
                        nextTarget = { rowKey: targetRow.rowKey, productId: targetRow.productId, colKey: navCols[colIdx - 1] };
                    } else if (currRowIdx - 1 >= 0) {
                        // Envolvente hacia fila anterior, última columna
                        const targetRow = flatVisibleRows[currRowIdx - 1];
                        nextTarget = { rowKey: targetRow.rowKey, productId: targetRow.productId, colKey: navCols[navCols.length - 1] };
                    }
                }
            }
        }

        // 2. Transición inmediata de celda activa
        if (nextTarget) {
            const nextRowItem = flatVisibleRows.find(r => r.rowKey === nextTarget!.rowKey);
            const nextVal = nextRowItem ? getRowColumnValue(nextRowItem.row, nextTarget.colKey) : 0;
            const decimals = getColumnDecimals(nextTarget.colKey);
            setEditingCell({
                rowKey: nextTarget.rowKey,
                productId: nextTarget.productId,
                colKey: nextTarget.colKey,
                initialValue: nextVal || 0,
                currentValue: (nextVal === null || nextVal === 0) ? '' : formatNumber(nextVal, decimals)
            });
        } else {
            setEditingCell(null);
        }

        // En Sábana Oficial (Solo Vista) o en columnas de margen (_B1.._B8) solo se navega, jamás se modifica ni persiste nada
        if (isViewOnlyNav || currentCell.colKey.startsWith('_B')) return;

        // 3. Evaluar si el valor numérico cambió para guardar en base de datos
        const newVal = evaluateExcelExpression(currentCell.currentValue);
        if (isNaN(newVal) || Math.abs(newVal - currentCell.initialValue) < 0.0001) {
            return;
        }

        // 4. Persistir asíncronamente en segundo plano
        persistCellChange(currentCell.productId, currentCell.colKey, newVal, currentCell.currentValue);
    };

    // Auto-scroll consciente de paneles congelados (Cols A-D a la izquierda, thead arriba, tfoot abajo)
    const scrollCellIntoVisiblePane = (el: HTMLElement | null) => {
        if (!el) return;
        const container = tableScrollRef.current;
        const tdEl = (el.closest('td') as HTMLElement) || el;
        if (!container) {
            tdEl.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' });
            return;
        }
        const contRect = container.getBoundingClientRect();
        const cellRect = tdEl.getBoundingClientRect();
        const stickyHeader = container.querySelector('[data-sticky-last="true"]');
        const stickyRect = stickyHeader?.getBoundingClientRect();
        const stickyLeftWidth = isPanesFrozen
            ? (stickyRect
                ? Math.round(stickyRect.right - contRect.left)
                : (isCompactIdentification ? 240 : (isCellCollapsed ? 529 : 615)))
            : 0;
        const stickyTopHeight = isPanesFrozen ? (isColumnFilterOpen ? 66 : 32) : 0;
        const stickyBottomHeight = isPanesFrozen ? 36 : 0;

        const SCROLL_TOLERANCE_PX = 2;
        const leftBound = contRect.left + stickyLeftWidth + 6;
        const rightBound = contRect.right - 16;
        if (leftBound - cellRect.left > SCROLL_TOLERANCE_PX) {
            container.scrollLeft -= (leftBound - cellRect.left);
        } else if (cellRect.right - rightBound > SCROLL_TOLERANCE_PX) {
            container.scrollLeft += (cellRect.right - rightBound);
        }

        const topBound = contRect.top + stickyTopHeight + 4;
        const bottomBound = contRect.bottom - stickyBottomHeight - 4;
        if (topBound - cellRect.top > SCROLL_TOLERANCE_PX) {
            container.scrollTop -= (topBound - cellRect.top);
        } else if (cellRect.bottom - bottomBound > SCROLL_TOLERANCE_PX) {
            container.scrollTop += (cellRect.bottom - bottomBound);
        }
    };

    useEffect(() => {
        if (!editingCell) return;
        const el = activeCellElRef.current;
        if (!el) return;
        if (el.tagName !== 'INPUT') {
            el.focus({ preventScroll: true });
        }
        scrollCellIntoVisiblePane(el);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [editingCell?.rowKey, editingCell?.colKey]);

    // Renderizado de celda editable o navegable estilo Excel con soporte de navegación fluida
    const renderEditableCell = (
        rowKey: string,
        productId: string,
        colKey: string,
        val: number | null,
        style: React.CSSProperties = {},
        decimals: number = 2,
        isReadonly: boolean = false,
        extraChildren?: React.ReactNode,
        customTitle?: string
    ) => {
        const isActiveCell = editingCell?.rowKey === rowKey && editingCell?.colKey === colKey;
        const isEditing = !isReadonly && canEditSheet && sheetMode === 'manual_edit' && !closingRecord?.is_locked && isActiveCell;
        const isViewCursor = isActiveCell && !isEditing;

        const handleCellKeyDown = (e: React.KeyboardEvent) => {
            if (e.key === 'Enter') {
                e.preventDefault();
                isNavigatingRef.current = true;
                handleCommitCellEditAndNavigate(e.shiftKey ? 'up' : 'down');
            } else if (e.key === 'Tab') {
                e.preventDefault();
                isNavigatingRef.current = true;
                handleCommitCellEditAndNavigate(e.shiftKey ? 'prev_col' : 'next_col');
            } else if (e.key === 'ArrowRight') {
                e.preventDefault();
                isNavigatingRef.current = true;
                handleCommitCellEditAndNavigate('next_col');
            } else if (e.key === 'ArrowLeft') {
                e.preventDefault();
                isNavigatingRef.current = true;
                handleCommitCellEditAndNavigate('prev_col');
            } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                isNavigatingRef.current = true;
                handleCommitCellEditAndNavigate('down');
            } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                isNavigatingRef.current = true;
                handleCommitCellEditAndNavigate('up');
            } else if (e.key === 'Escape') {
                e.preventDefault();
                e.stopPropagation();
                setEditingCell(null);
            }
        };

        if (isEditing) {
            return (
                <td key={`cell-${rowKey}-${colKey}`} style={{ ...style, padding: '2px 4px', textAlign: 'right' }}>
                    <input
                        ref={el => { activeCellElRef.current = el; }}
                        type="text"
                        autoFocus
                        value={editingCell.currentValue}
                        title="Navegación tipo Excel: Flechas (↑ ↓ ← →), Enter/Shift+Enter y Tab/Shift+Tab para desplazarse, Esc para cancelar. Soporta fórmulas (ej. =10+20)."
                        onFocus={e => e.target.select()}
                        onChange={e => setEditingCell(prev => prev ? { ...prev, currentValue: e.target.value } : null)}
                        onKeyDown={handleCellKeyDown}
                        onBlur={() => {
                            if (isNavigatingRef.current) {
                                isNavigatingRef.current = false;
                                return;
                            }
                            handleCommitCellEditAndNavigate('none');
                        }}
                        style={{
                            width: '100%',
                            minWidth: '65px',
                            maxWidth: '110px',
                            padding: '2px 4px',
                            borderRadius: '4px',
                            border: '1.5px solid #0D7A57',
                            textAlign: 'right',
                            fontSize: '0.76rem',
                            fontWeight: '700',
                            fontFamily: 'monospace, sans-serif',
                            backgroundColor: '#FFFFFF',
                            color: '#0F172A',
                            outline: 'none',
                            boxShadow: '0 0 0 2px rgba(13, 122, 87, 0.25)',
                            boxSizing: 'border-box'
                        }}
                    />
                </td>
            );
        }

        const effectiveReadonly = isReadonly || !canEditSheet || sheetMode === 'view';

        return (
            <td
                key={`cell-${rowKey}-${colKey}`}
                tabIndex={isViewCursor ? 0 : -1}
                ref={isViewCursor ? (el => { activeCellElRef.current = el; }) : undefined}
                onKeyDown={isViewCursor ? handleCellKeyDown : undefined}
                onBlur={isViewCursor ? () => {
                    if (isNavigatingRef.current) {
                        isNavigatingRef.current = false;
                        return;
                    }
                    setEditingCell(null);
                } : undefined}
                onClick={() => {
                    setEditingCell({
                        rowKey,
                        productId,
                        colKey,
                        initialValue: val || 0,
                        currentValue: (val === null || val === 0) ? '' : formatNumber(val, decimals)
                    });
                }}
                style={{
                    ...style,
                    cursor: 'pointer',
                    userSelect: 'none',
                    outline: 'none',
                    ...(isViewCursor ? {
                        boxShadow: 'inset 0 0 0 2px #0D7A57',
                        backgroundColor: 'rgba(13, 122, 87, 0.10)'
                    } : {})
                }}
                title={customTitle || (sheetMode === 'view' ? 'Navegación tipo Excel: Usa las flechas (↑ ↓ ← →), Enter o Tab para desplazarse (Solo Lectura)' : (effectiveReadonly ? 'Celda calculada de solo lectura • Usa las flechas para desplazarte' : 'Clic para editar este valor'))}
            >
                <div style={{ display: 'flex', flexDirection: extraChildren ? 'column' : 'row', alignItems: 'flex-end', justifyContent: 'flex-end', gap: '2px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '3px' }}>
                        {val !== null ? renderNumericCell(val, decimals) : <span style={{ color: '#94A3B8', fontWeight: '600' }}>-</span>}
                    </div>
                    {extraChildren}
                </div>
            </td>
        );
    };

    // Función unificada para renderizar cada fila de la sábana de 24 columnas
    const renderRow = (
        row: InventoryDailyRow,
        key: string,
        opts: {
            isChild?: boolean;
            isBaseChild?: boolean;
            isParent?: boolean;
            isCollapsed?: boolean;
            onToggle?: () => void;
            childCount?: number;
            isAlternate?: boolean;
            isConsolidatedSummary?: boolean;
        } = {}
    ) => {
        const { isChild = false, isBaseChild = false, isParent = false, isCollapsed = true, onToggle, childCount = 0, isAlternate = false } = opts;
        const cellInfo = cellByGroup.get((row.colC_inventoryGroup || '').toUpperCase());
        const rowBg = isParent 
            ? '#FEF9C3' // Amarillo cálido idéntico al Excel oficial (#FFFF00)
            : (isChild ? (isAlternate ? '#FBFDFF' : '#FFFFFF') : (isAlternate ? '#F8FAFC' : '#FFFFFF'));

        const cellBorderBottom = isParent ? '2px solid #FACC15' : (isChild ? '1px solid #F1F5F9' : '1px solid #E2E8F0');

        return (
            <tr
                key={key}
                style={{
                    backgroundColor: rowBg,
                    borderBottom: cellBorderBottom,
                    borderTop: isParent ? '2px solid #FACC15' : undefined,
                    borderLeft: isParent ? '4px solid #EAB308' : (isChild ? '4px solid #CBD5E1' : 'none'),
                    boxShadow: isParent && !isCollapsed ? '0 2px 6px -1px rgba(234, 179, 8, 0.25)' : undefined,
                    transition: 'background-color 0.15s'
                }}
            >
                {/* IDENTIFICACIÓN: MODO COMPACTO (1 TD 240px) O TRADICIONAL (4 TDS 475px) */}
                {isCompactIdentification ? (
                    <td 
                        key={`cell-${key}-compact-id`}
                        style={{ 
                        padding: '6px 8px', 
                        width: '240px',
                        minWidth: '240px',
                        maxWidth: '240px',
                        position: isPanesFrozen ? 'sticky' : 'static',
                        left: isPanesFrozen ? 0 : undefined,
                        zIndex: isPanesFrozen ? 10 : undefined,
                        backgroundColor: rowBg,
                        borderRight: '2px solid #CBD5E1',
                        borderBottom: cellBorderBottom,
                        boxShadow: isPanesFrozen ? '4px 0 10px -2px rgba(0,0,0,0.06)' : undefined
                    }}>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '3px', overflow: 'hidden' }}>
                            {/* Fila 1: Producto + Expandir/Indent + Unidad/Familia */}
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', overflow: 'hidden', minWidth: 0 }}>
                                    {isParent ? (
                                        <button
                                            type="button"
                                            onClick={onToggle}
                                            style={{
                                                background: isCollapsed ? '#FEF08A' : '#EAB308',
                                                border: isCollapsed ? '1px solid #FDE047' : '1px solid #CA8A04',
                                                cursor: 'pointer',
                                                padding: '1px 5px',
                                                borderRadius: '4px',
                                                color: isCollapsed ? '#854D0E' : '#FFFFFF',
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '2px',
                                                fontSize: '0.62rem',
                                                fontWeight: '800',
                                                flexShrink: 0
                                            }}
                                            title={isCollapsed ? `Expandir ${childCount} presentaciones` : "Colapsar familia"}
                                        >
                                            {isCollapsed ? <ChevronRight size={10} strokeWidth={2.5} /> : <ChevronDown size={10} strokeWidth={2.5} />}
                                            <span>{childCount}</span>
                                        </button>
                                    ) : isChild ? (
                                        <span style={{ color: '#94A3B8', fontWeight: '900', fontSize: '0.72rem', flexShrink: 0, paddingLeft: '8px' }}>↳</span>
                                    ) : null}

                                    <span 
                                        style={{ 
                                            fontWeight: isParent ? '900' : isChild ? '600' : '700', 
                                            color: isParent ? '#854D0E' : isChild ? '#334155' : '#0F172A',
                                            overflow: 'hidden',
                                            textOverflow: 'ellipsis',
                                            whiteSpace: 'nowrap',
                                            fontSize: '0.75rem'
                                        }}
                                        title={row.colD_productName}
                                    >
                                        {row.colD_productName}
                                    </span>
                                </div>

                                {isParent ? (
                                    <div style={{ display: 'inline-flex', gap: '3px', alignItems: 'center', flexShrink: 0 }}>
                                        <div style={{
                                            fontSize: '0.58rem',
                                            fontWeight: '700',
                                            padding: '1px 4px',
                                            borderRadius: '3px',
                                            backgroundColor: '#4F46E5',
                                            color: 'white',
                                            display: 'inline-flex',
                                            minWidth: '14px',
                                            justifyContent: 'center',
                                            lineHeight: '1.2'
                                        }} title="Producto Padre (Cabeza de Familia)">
                                            P
                                        </div>
                                        <span style={{ fontSize: '0.58rem', fontWeight: '800', color: '#854D0E', backgroundColor: '#FEF08A', border: '1px solid #FDE047', padding: '1px 5px', borderRadius: '4px' }}>
                                            FAMILIA
                                        </span>
                                    </div>
                                ) : isChild ? (
                                    <div style={{ display: 'inline-flex', gap: '3px', alignItems: 'center', flexShrink: 0 }}>
                                        <div style={{
                                            fontSize: '0.58rem',
                                            fontWeight: '700',
                                            padding: '1px 4px',
                                            borderRadius: '3px',
                                            backgroundColor: '#0D7A57',
                                            color: 'white',
                                            display: 'inline-flex',
                                            minWidth: '14px',
                                            justifyContent: 'center',
                                            lineHeight: '1.2'
                                        }} title={isBaseChild ? "Producto Hijo / SKU Base de la Familia" : "Producto Hijo / SKU Fraccionado"}>
                                            H
                                        </div>
                                        {row.unit_of_measure ? (
                                            <span style={{ fontSize: '0.6rem', fontWeight: '700', color: '#64748B', backgroundColor: '#F1F5F9', padding: '1px 4px', borderRadius: '3px' }}>
                                                {row.unit_of_measure}
                                            </span>
                                        ) : null}
                                    </div>
                                ) : (
                                    <div style={{ display: 'inline-flex', gap: '3px', alignItems: 'center', flexShrink: 0 }}>
                                        {row.isP && (
                                            <div style={{
                                                fontSize: '0.58rem',
                                                fontWeight: '700',
                                                padding: '1px 4px',
                                                borderRadius: '3px',
                                                backgroundColor: '#4F46E5',
                                                color: 'white',
                                                display: 'inline-flex',
                                                minWidth: '14px',
                                                justifyContent: 'center',
                                                lineHeight: '1.2'
                                            }} title="Producto Padre">
                                                P
                                            </div>
                                        )}
                                        {row.isH && (
                                            <div style={{
                                                fontSize: '0.58rem',
                                                fontWeight: '700',
                                                padding: '1px 4px',
                                                borderRadius: '3px',
                                                backgroundColor: '#0D7A57',
                                                color: 'white',
                                                display: 'inline-flex',
                                                minWidth: '14px',
                                                justifyContent: 'center',
                                                lineHeight: '1.2'
                                            }} title="Producto Hijo">
                                                H
                                            </div>
                                        )}
                                        {row.unit_of_measure ? (
                                            <span style={{ fontSize: '0.6rem', fontWeight: '700', color: '#64748B', backgroundColor: '#F1F5F9', padding: '1px 4px', borderRadius: '3px' }}>
                                                {row.unit_of_measure}
                                            </span>
                                        ) : null}
                                    </div>
                                )}
                            </div>

                            {/* Fila 2: ID + Célula con icono Lucide */}
                            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', fontSize: '0.66rem' }}>
                                <span style={{ 
                                    backgroundColor: isParent ? '#FEF08A' : (isChild ? 'rgba(0,0,0,0.03)' : 'rgba(0,0,0,0.06)'), 
                                    color: isParent ? '#854D0E' : (isChild ? '#64748B' : '#0F172A'),
                                    border: isParent ? '1px solid #FDE047' : undefined,
                                    padding: '1px 4px', 
                                    borderRadius: '3px',
                                    fontWeight: '800',
                                    fontSize: '0.64rem',
                                    flexShrink: 0
                                }}>
                                    #{row.colB_idProducto}
                                </span>

                                {cellInfo ? (
                                    <span style={{
                                        backgroundColor: cellInfo.badge_bg || '#FEF3C7',
                                        color: cellInfo.badge_text || '#92400E',
                                        padding: '1px 5px',
                                        borderRadius: '4px',
                                        fontSize: '0.63rem',
                                        fontWeight: '700',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '3px',
                                        overflow: 'hidden',
                                        textOverflow: 'ellipsis',
                                        whiteSpace: 'nowrap'
                                    }}>
                                        {renderCellLucideIcon(cellInfo, 10)}
                                        <span title={cellInfo.name} style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {getCompactCellLabel(cellInfo.name, cellInfo.short_name)}
                                        </span>
                                    </span>
                                ) : (
                                    <span style={{ color: '#64748B', fontSize: '0.64rem' }}>
                                        {row.colC_inventoryGroup}
                                    </span>
                                )}
                            </div>
                        </div>
                    </td>
                ) : (
                    <React.Fragment key={`cell-${key}-traditional-id`}>
                        {/* A: Fecha (Sticky) */}
                        <td 
                            key={`cell-${key}-A`}
                            style={{ 
                            padding: '6px 8px', 
                            width: '85px',
                            minWidth: '85px',
                            maxWidth: '85px',
                            boxSizing: 'border-box',
                            overflow: 'hidden',
                            color: isParent ? '#854D0E' : (isChild ? '#94A3B8' : '#64748B'), 
                            fontSize: '0.72rem',
                            fontWeight: isParent ? '800' : 'normal',
                            position: isPanesFrozen ? 'sticky' : 'static',
                            left: isPanesFrozen ? 0 : undefined,
                            zIndex: isPanesFrozen ? 10 : undefined,
                            backgroundColor: rowBg,
                            borderBottom: cellBorderBottom
                        }}>
                            {row.colA_date}
                        </td>

                        {/* B: ID Prod (Sticky) */}
                        <td 
                            key={`cell-${key}-B`}
                            style={{ 
                            padding: '6px 8px', 
                            width: '70px',
                            minWidth: '70px',
                            maxWidth: '70px',
                            boxSizing: 'border-box',
                            overflow: 'hidden',
                            textAlign: 'center', 
                            fontWeight: '800', 
                            color: isParent ? '#854D0E' : '#1E293B',
                            position: isPanesFrozen ? 'sticky' : 'static',
                            left: isPanesFrozen ? '85px' : undefined,
                            zIndex: isPanesFrozen ? 10 : undefined,
                            backgroundColor: rowBg,
                            borderBottom: cellBorderBottom
                        }}>
                            <span style={{ 
                                backgroundColor: isParent ? '#FEF08A' : (isChild ? 'rgba(0,0,0,0.03)' : 'rgba(0,0,0,0.06)'), 
                                color: isParent ? '#854D0E' : (isChild ? '#64748B' : '#0F172A'),
                                border: isParent ? '1px solid #FDE047' : undefined,
                                padding: '2px 5px', 
                                borderRadius: '4px', 
                                fontSize: '0.7rem'
                            }}>
                                #{row.colB_idProducto}
                            </span>
                        </td>

                        {/* C: Célula / Lista (Sticky - Colapsable a Icono + Inicial) */}
                        <td 
                            key={`cell-${key}-C`}
                            title={cellInfo ? `Célula: ${cellInfo.name || cellInfo.short_name}` : `Célula: ${row.colC_inventoryGroup}`}
                            style={{ 
                                padding: isCellCollapsed ? '6px 4px' : '6px 8px', 
                                textAlign: isCellCollapsed ? 'center' : 'left', 
                                position: isPanesFrozen ? 'sticky' : 'static', 
                                left: isPanesFrozen ? '155px' : undefined, 
                                zIndex: isPanesFrozen ? 10 : undefined, 
                                backgroundColor: rowBg, 
                                borderBottom: cellBorderBottom,
                                width: isCellCollapsed ? '44px' : '130px', 
                                minWidth: isCellCollapsed ? '44px' : '130px', 
                                maxWidth: isCellCollapsed ? '44px' : '130px', 
                                boxSizing: 'border-box',
                                overflow: 'hidden',
                                transition: 'width 0.2s ease, min-width 0.2s ease, padding 0.2s ease'
                            }}
                        >
                            {cellInfo ? (
                                <span style={{
                                    backgroundColor: cellInfo.badge_bg || '#FEF3C7',
                                    color: cellInfo.badge_text || '#92400E',
                                    padding: isCellCollapsed ? '2px 4px' : '2px 6px',
                                    borderRadius: '5px',
                                    fontSize: '0.67rem',
                                    fontWeight: '800',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    gap: isCellCollapsed ? '3px' : '4px',
                                    maxWidth: '100%',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap',
                                    boxShadow: isCellCollapsed ? '0 1px 2px rgba(0,0,0,0.04)' : undefined
                                }}>
                                    {renderCellLucideIcon(cellInfo, 11)}
                                    {isCellCollapsed ? (
                                        <span style={{ fontSize: '0.66rem', fontWeight: '900' }}>
                                            {getCompactCellLabel(cellInfo.name, cellInfo.short_name).charAt(0).toUpperCase()}
                                        </span>
                                    ) : (
                                        <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                            {getCompactCellLabel(cellInfo.name, cellInfo.short_name)}
                                        </span>
                                    )}
                                </span>
                            ) : (
                                <span style={{ 
                                    color: '#64748B', 
                                    fontSize: isCellCollapsed ? '0.66rem' : '0.7rem',
                                    fontWeight: isCellCollapsed ? '800' : 'normal',
                                    backgroundColor: isCellCollapsed ? 'rgba(0,0,0,0.04)' : undefined,
                                    padding: isCellCollapsed ? '2px 4px' : undefined,
                                    borderRadius: isCellCollapsed ? '4px' : undefined,
                                    display: 'inline-block',
                                    maxWidth: '100%',
                                    overflow: 'hidden',
                                    textOverflow: 'ellipsis',
                                    whiteSpace: 'nowrap'
                                }}>
                                    {isCellCollapsed 
                                        ? getCompactCellLabel(row.colC_inventoryGroup || 'G').charAt(0).toUpperCase()
                                        : getCompactCellLabel(row.colC_inventoryGroup || 'General')
                                    }
                                </span>
                            )}
                        </td>

                        {/* D: Producto (Sticky) */}
                        <td 
                            key={`cell-${key}-D`}
                            title={row.colD_productName}
                            style={{ 
                            padding: '6px 12px', 
                            width: '330px',
                            minWidth: '330px',
                            maxWidth: '330px',
                            boxSizing: 'border-box',
                            overflow: 'hidden',
                            fontWeight: isParent ? '800' : '700', 
                            color: isParent ? '#854D0E' : '#0F172A', 
                            borderRight: isPanesFrozen ? '3px solid #94A3B8' : '1px solid #CBD5E1',
                            borderBottom: cellBorderBottom,
                            position: isPanesFrozen ? 'sticky' : 'static', 
                            left: isPanesFrozen ? (isCellCollapsed ? '199px' : '285px') : undefined, 
                            zIndex: isPanesFrozen ? 11 : undefined, 
                            backgroundColor: rowBg, 
                            boxShadow: isPanesFrozen ? '5px 0 14px -3px rgba(15, 23, 42, 0.16)' : undefined, 
                            transition: 'left 0.2s ease'
                        }}>
                            {isParent ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '6px', overflow: 'hidden', width: '100%' }}>
                                    <button
                                        type="button"
                                        onClick={onToggle}
                                        style={{
                                            background: isCollapsed ? '#FEF08A' : '#EAB308',
                                            border: isCollapsed ? '1px solid #FDE047' : '1px solid #CA8A04',
                                            cursor: 'pointer',
                                            padding: '2px 6px',
                                            borderRadius: '5px',
                                            color: isCollapsed ? '#854D0E' : '#FFFFFF',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '3px',
                                            fontSize: '0.66rem',
                                            fontWeight: '800',
                                            flexShrink: 0,
                                            transition: 'all 0.15s ease'
                                        }}
                                        title={isCollapsed ? `Expandir ${childCount} presentaciones` : "Colapsar familia"}
                                    >
                                        {isCollapsed ? <ChevronRight size={11} strokeWidth={2.5} /> : <ChevronDown size={11} strokeWidth={2.5} />}
                                        <span>{childCount} pres.</span>
                                    </button>
                                    <span style={{ fontWeight: '900', color: '#854D0E', fontSize: '0.8rem', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>{row.colD_productName}</span>
                                    
                                    <div style={{ display: 'inline-flex', gap: '3px', alignItems: 'center', flexShrink: 0 }}>
                                        <div style={{
                                            fontSize: '0.6rem',
                                            fontWeight: '700',
                                            padding: '1px 5px',
                                            borderRadius: '3px',
                                            backgroundColor: '#4F46E5',
                                            color: 'white',
                                            display: 'inline-flex',
                                            minWidth: '15px',
                                            justifyContent: 'center',
                                            lineHeight: '1.2'
                                        }} title="Producto Padre (Cabeza de Familia)">
                                            P
                                        </div>
                                        <span style={{ 
                                            fontSize: '0.6rem', 
                                            fontWeight: '800', 
                                            color: '#854D0E', 
                                            backgroundColor: '#FEF08A', 
                                            border: '1px solid #FDE047', 
                                            padding: '1px 5px', 
                                            borderRadius: '4px', 
                                            letterSpacing: '0.04em' 
                                        }}>
                                            FAMILIA
                                        </span>
                                    </div>
                                </div>
                            ) : isChild ? (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '5px', paddingLeft: '18px', overflow: 'hidden', width: '100%' }}>
                                    <span style={{ color: '#94A3B8', fontWeight: '900', fontSize: '0.75rem', flexShrink: 0 }}>↳</span>
                                    <span style={{ fontWeight: '600', color: '#334155', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0, flex: 1 }}>{row.colD_productName}</span>
                                    <div style={{
                                        fontSize: '0.6rem',
                                        fontWeight: '700',
                                        padding: '1px 5px',
                                        borderRadius: '3px',
                                        backgroundColor: '#0D7A57',
                                        color: 'white',
                                        display: 'inline-flex',
                                        minWidth: '15px',
                                        justifyContent: 'center',
                                        lineHeight: '1.2',
                                        flexShrink: 0
                                    }} title={isBaseChild ? "Producto Hijo / SKU Base de la Familia" : "Producto Hijo / SKU Fraccionado"}>
                                        H
                                    </div>
                                    <span style={{ fontSize: '0.62rem', fontWeight: '700', color: '#64748B', backgroundColor: '#E2E8F0', padding: '1px 5px', borderRadius: '4px', flexShrink: 0 }}>
                                        {row.unit_of_measure}
                                    </span>
                                </div>
                            ) : (
                                <div style={{ display: 'flex', alignItems: 'center', gap: '5px', overflow: 'hidden', width: '100%' }}>
                                    <span style={{ fontWeight: '800', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', minWidth: 0 }}>{row.colD_productName}</span>
                                    {row.isP && (
                                        <div style={{
                                            fontSize: '0.6rem',
                                            fontWeight: '700',
                                            padding: '1px 5px',
                                            borderRadius: '3px',
                                            backgroundColor: '#4F46E5',
                                            color: 'white',
                                            display: 'inline-flex',
                                            minWidth: '15px',
                                            justifyContent: 'center',
                                            lineHeight: '1.2'
                                        }} title="Producto Padre">
                                            P
                                        </div>
                                    )}
                                    {row.isH && (
                                        <div style={{
                                            fontSize: '0.6rem',
                                            fontWeight: '700',
                                            padding: '1px 5px',
                                            borderRadius: '3px',
                                            backgroundColor: '#0D7A57',
                                            color: 'white',
                                            display: 'inline-flex',
                                            minWidth: '15px',
                                            justifyContent: 'center',
                                            lineHeight: '1.2'
                                        }} title="Producto Hijo">
                                            H
                                        </div>
                                    )}
                                    <span style={{ fontSize: '0.62rem', fontWeight: '700', color: '#64748B', backgroundColor: '#E2E8F0', padding: '1px 5px', borderRadius: '4px' }}>
                                        {row.unit_of_measure}
                                    </span>
                                </div>
                            )}
                        </td>
                    </React.Fragment>
                )}

                {/* Columnas Numéricas Dinámicas según columnOrder (SPEC.md §8.8.10) */}
                {(() => {
                    const getPianoCellBg = (colIdx: number) => {
                        const isPianoDark = colIdx % 2 === 1;
                        if (isParent) return isPianoDark ? '#FEF08A' : '#FEF9C3';
                        return isPianoDark ? '#F1F5F9' : '#FFFFFF';
                    };

                    const getColStyle = (colKey: string, colIdx: number) => {
                        const w = `${getColWidth(colKey)}px`;
                        return {
                            width: w,
                            minWidth: w,
                            maxWidth: w,
                            backgroundColor: getPianoCellBg(colIdx)
                        };
                    };

                    const numericalCellRenderers: Record<string, (colIdx: number) => React.ReactNode> = {
                        E: (colIdx) => renderEditableCell(key, row.productId, 'E', row.colE_initialStock, {
                            ...getColStyle('E', colIdx),
                            padding: '4px 6px', textAlign: 'right',
                            fontWeight: isParent ? '800' : '700',
                            color: row.colE_initialStock > 0 ? (isParent ? '#065F46' : '#0D7A57') : '#94A3B8',
                            borderBottom: cellBorderBottom
                        }, 2, true),
                        F: (colIdx) => renderEditableCell(key, row.productId, 'F', row.colF_corrections, {
                            ...getColStyle('F', colIdx),
                            padding: '4px 6px',
                            textAlign: 'right',
                            fontWeight: isParent ? '800' : (row.colF_corrections !== 0 ? '700' : '400'),
                            color: row.colF_corrections > 0 ? '#059669' : row.colF_corrections < 0 ? '#DC2626' : '#94A3B8',
                            borderBottom: cellBorderBottom
                        }, 2),
                        G: (colIdx) => renderEditableCell(key, row.productId, 'G', row.colG_purchases, { ...getColStyle('G', colIdx), padding: '6px 8px', textAlign: 'right', fontWeight: isParent ? '800' : '700', color: row.colG_purchases > 0 ? '#0F172A' : '#94A3B8', borderBottom: cellBorderBottom }, 2),
                        G2: (colIdx) => renderEditableCell(key, row.productId, 'G2', row.colG2_purchaseReturns, { ...getColStyle('G2', colIdx), padding: '6px 8px', textAlign: 'right', fontWeight: isParent ? '800' : (row.colG2_purchaseReturns > 0 ? '700' : '400'), color: row.colG2_purchaseReturns > 0 ? '#DC2626' : '#94A3B8', borderBottom: cellBorderBottom }, 2),
                        GR: (colIdx) => renderEditableCell(key, row.productId, 'GR', row.colGR_realPurchases, { ...getColStyle('GR', colIdx), padding: '6px 8px', textAlign: 'right', fontWeight: '800', color: row.colGR_realPurchases > 0 ? '#059669' : '#94A3B8', borderRight: '2px solid #E2E8F0', borderBottom: cellBorderBottom }, 2, true),
                        H: (colIdx) => renderEditableCell(
                            key, 
                            row.productId, 
                            'H', 
                            row.colH_salesKg, 
                            { 
                                ...getColStyle('H', colIdx), 
                                padding: '6px 8px', 
                                textAlign: 'right', 
                                color: row.colH_salesKg > 0 ? '#1E40AF' : '#94A3B8', 
                                fontWeight: isParent ? '800' : '700', 
                                borderBottom: cellBorderBottom 
                            }, 
                            2, 
                            true,
                            row.colH_salesNotes && row.colH_salesNotes.length > 0 ? (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px', justifyContent: 'flex-end', marginTop: '2px' }}>
                                    {row.colH_salesNotes.map((note, idx) => (
                                        <span 
                                            key={idx} 
                                            style={{ 
                                                fontSize: '0.62rem', 
                                                lineHeight: '1.1', 
                                                padding: '1.5px 5px', 
                                                borderRadius: '3px', 
                                                backgroundColor: '#FEF08A', 
                                                color: '#854D0E', 
                                                fontWeight: '700',
                                                border: '1px solid #FDE047',
                                                whiteSpace: 'nowrap'
                                            }}
                                            title={`Nota de peso: ${note}`}
                                        >
                                            {note}
                                        </span>
                                    ))}
                                </div>
                            ) : null
                        ),
                        I: (colIdx) => renderEditableCell(
                            key, 
                            row.productId, 
                            'I', 
                            row.colJ_weightSalesUnits > 0 ? row.colJ_weightSalesUnits : (row.colI_salesUnits > 0 ? row.colI_salesUnits : 0), 
                            { 
                                ...getColStyle('I', colIdx), 
                                padding: '6px 8px', 
                                textAlign: 'right', 
                                color: (row.colJ_weightSalesUnits > 0 || row.colI_salesUnits > 0) ? '#1E40AF' : '#94A3B8', 
                                fontWeight: isParent ? '800' : '700', 
                                borderRight: '2px solid #334155',
                                borderBottom: cellBorderBottom 
                            }, 
                            2, 
                            true,
                            row.colI_salesNotes && row.colI_salesNotes.length > 0 ? (
                                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '2px', justifyContent: 'flex-end', marginTop: '2px' }}>
                                    {row.colI_salesNotes.map((note, idx) => (
                                        <span 
                                            key={idx} 
                                            style={{ 
                                                fontSize: '0.62rem', 
                                                lineHeight: '1.1', 
                                                padding: '1.5px 5px', 
                                                borderRadius: '3px', 
                                                backgroundColor: '#FEF08A', 
                                                color: '#854D0E', 
                                                fontWeight: '700',
                                                border: '1px solid #FDE047',
                                                whiteSpace: 'nowrap'
                                            }}
                                            title={`Desglose de unidades: ${note}`}
                                        >
                                            {note}
                                        </span>
                                    ))}
                                </div>
                            ) : null
                        ),
                        J: (colIdx) => renderEditableCell(key, row.productId, 'J', row.colJ_weightSalesUnits, { ...getColStyle('J', colIdx), padding: '6px 8px', textAlign: 'right', color: row.colJ_weightSalesUnits > 0 ? '#1E40AF' : '#94A3B8', fontWeight: isParent ? '800' : '700', borderRight: '2px solid #E2E8F0', borderBottom: cellBorderBottom }, 2, true),
                        K: (colIdx) => renderEditableCell(key, row.productId, 'K', row.colK_shortage, { ...getColStyle('K', colIdx), padding: '6px 8px', textAlign: 'right', color: row.colK_shortage > 0 ? '#DC2626' : '#94A3B8', fontWeight: isParent ? '800' : (row.colK_shortage > 0 ? '700' : '400'), borderBottom: cellBorderBottom }, 2),
                        L: (colIdx) => renderEditableCell(key, row.productId, 'L', row.colL_unshipped, { ...getColStyle('L', colIdx), padding: '6px 8px', textAlign: 'right', color: row.colL_unshipped > 0 ? '#059669' : '#94A3B8', fontWeight: isParent ? '800' : '400', borderBottom: cellBorderBottom }, 2),
                        M: (colIdx) => renderEditableCell(
                            key,
                            row.productId,
                            'M',
                            row.colM_additionalSales,
                            { ...getColStyle('M', colIdx), padding: '6px 8px', textAlign: 'right', color: row.colM_additionalSales > 0 ? '#7E22CE' : '#94A3B8', fontWeight: isParent ? '800' : (row.colM_additionalSales > 0 ? '700' : '400'), borderBottom: cellBorderBottom },
                            2,
                            true,
                            row.colM_additionalSales > 0 ? (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        openOverweightModal(row, 'additional_detail');
                                    }}
                                    title="Ver detalle de pedidos adicionales (solo lectura)"
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        width: '17px',
                                        height: '17px',
                                        borderRadius: '4px',
                                        border: '1px solid #C084FC',
                                        backgroundColor: '#FAF5FF',
                                        color: '#7E22CE',
                                        cursor: 'pointer',
                                        padding: 0,
                                        marginTop: '2px'
                                    }}
                                >
                                    <Eye size={11} strokeWidth={2.4} />
                                </button>
                            ) : undefined,
                            row.colM_additionalTooltip
                        ),
                        SP: (colIdx) => renderEditableCell(
                            key,
                            row.productId,
                            'SP',
                            row.colSP_overweightSales,
                            { ...getColStyle('SP', colIdx), padding: '6px 8px', textAlign: 'right', color: row.colSP_overweightSales > 0 ? '#A21CAF' : '#94A3B8', fontWeight: isParent ? '800' : (row.colSP_overweightSales > 0 ? '700' : '400'), borderBottom: cellBorderBottom },
                            2,
                            true,
                            (canEditSheet && sheetMode === 'manual_edit' && !closingRecord?.is_locked) ? (
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '3px', marginTop: '2px' }}>
                                    <button
                                        type="button"
                                        onClick={(e) => {
                                            e.stopPropagation();
                                            openOverweightModal(row, 'overweight');
                                        }}
                                        title="Registrar o ver Peso Adicional en Envío (remisión física)"
                                        style={{
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            justifyContent: 'center',
                                            width: '17px',
                                            height: '17px',
                                            borderRadius: '4px',
                                            border: '1px solid #E879F9',
                                            backgroundColor: '#FDF4FF',
                                            color: '#A21CAF',
                                            cursor: 'pointer',
                                            padding: 0
                                        }}
                                    >
                                        <Plus size={11} strokeWidth={2.6} />
                                    </button>
                                    {row.hasManualAdditionalSale && (
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                handleClearManualAdditionalSale(row.productId, row.colD_productName);
                                            }}
                                            title="Limpiar ajuste manual de Peso Adic. Envío"
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                justifyContent: 'center',
                                                width: '17px',
                                                height: '17px',
                                                borderRadius: '4px',
                                                border: '1px solid #FCA5A5',
                                                backgroundColor: '#FEF2F2',
                                                color: '#DC2626',
                                                cursor: 'pointer',
                                                padding: 0
                                            }}
                                        >
                                            <X size={11} strokeWidth={2.6} />
                                        </button>
                                    )}
                                </div>
                            ) : (row.colSP_overweightSales > 0 ? (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        openOverweightModal(row, 'overweight');
                                    }}
                                    title="Ver detalle de Peso Adicional en Envío"
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        width: '17px',
                                        height: '17px',
                                        borderRadius: '4px',
                                        border: '1px solid #E879F9',
                                        backgroundColor: '#FDF4FF',
                                        color: '#A21CAF',
                                        cursor: 'pointer',
                                        padding: 0,
                                        marginTop: '2px'
                                    }}
                                >
                                    <Eye size={11} strokeWidth={2.4} />
                                </button>
                            ) : undefined),
                            row.colSP_overweightTooltip
                        ),
                        M2: (colIdx) => renderEditableCell(key, row.productId, 'M2', row.colM2_unremissionedSales, { ...getColStyle('M2', colIdx), padding: '6px 8px', textAlign: 'right', color: row.colM2_unremissionedSales > 0 ? '#9333EA' : '#94A3B8', fontWeight: isParent ? '800' : (row.colM2_unremissionedSales > 0 ? '700' : '400'), borderBottom: cellBorderBottom }, 2),
                        N: (colIdx) => renderEditableCell(
                            key,
                            row.productId,
                            'N',
                            row.colN_employeeSales,
                            {
                                ...getColStyle('N', colIdx),
                                padding: '6px 8px',
                                textAlign: 'right',
                                color: row.colN_employeeSales > 0 ? '#2563EB' : '#94A3B8',
                                fontWeight: isParent ? '800' : (row.colN_employeeSales > 0 ? '700' : '400'),
                                borderBottom: cellBorderBottom
                            },
                            2,
                            false,
                            canEditSheet && sheetMode === 'manual_edit' && !closingRecord?.is_locked ? (
                                <button
                                    type="button"
                                    onClick={(e) => {
                                        e.stopPropagation();
                                        openQuickPayrollModal(row);
                                    }}
                                    title="Agregar pedido adicional nómina (con nombre de empleado)"
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        width: '17px',
                                        height: '17px',
                                        borderRadius: '4px',
                                        border: '1px solid #93C5FD',
                                        backgroundColor: '#EFF6FF',
                                        color: '#1D4ED8',
                                        cursor: 'pointer',
                                        padding: 0
                                    }}
                                >
                                    <Plus size={11} strokeWidth={2.6} />
                                </button>
                            ) : undefined,
                            row.colN_employeeTooltip
                        ),
                        VT: (colIdx) => renderEditableCell(
                            key,
                            row.productId,
                            'VT',
                            row.colVT_totalSales,
                            {
                                ...getColStyle('VT', colIdx),
                                padding: '6px 8px',
                                textAlign: 'right',
                                color: row.colVT_totalSales > 0 ? '#0369A1' : '#94A3B8',
                                fontWeight: '800',
                                borderRight: '2px solid #E2E8F0',
                                borderBottom: cellBorderBottom
                            },
                            2,
                            true
                        ),
                        O: (colIdx) => renderEditableCell(key, row.productId, 'O', row.colO_returns, {
                            ...getColStyle('O', colIdx),
                            padding: '6px 8px',
                            textAlign: 'right',
                            color: row.colO_returns > 0 ? '#D97706' : '#94A3B8',
                            fontWeight: isParent ? '800' : (row.colO_returns > 0 ? '700' : '400'),
                            borderBottom: cellBorderBottom
                        }, 2, false),
                        O2: (colIdx) => renderEditableCell(key, row.productId, 'O2', row.colO2_returnShortage, { ...getColStyle('O2', colIdx), padding: '6px 8px', textAlign: 'right', color: row.colO2_returnShortage > 0 ? '#DC2626' : '#94A3B8', fontWeight: isParent ? '800' : (row.colO2_returnShortage > 0 ? '700' : '400'), borderBottom: cellBorderBottom }, 2),
                        P: (colIdx) => renderEditableCell(key, row.productId, 'P', row.colP_weighingWaste, { ...getColStyle('P', colIdx), padding: '6px 8px', textAlign: 'right', color: row.colP_weighingWaste > 0 ? '#D97706' : '#94A3B8', fontWeight: isParent ? '800' : (row.colP_weighingWaste > 0 ? '700' : '400'), borderBottom: cellBorderBottom }, 2),
                        Q: (colIdx) => renderEditableCell(key, row.productId, 'Q', row.colQ_damageWaste, { ...getColStyle('Q', colIdx), padding: '6px 8px', textAlign: 'right', color: row.colQ_damageWaste > 0 ? '#DC2626' : '#94A3B8', fontWeight: isParent ? '800' : (row.colQ_damageWaste > 0 ? '700' : '400'), borderBottom: cellBorderBottom }, 2, false,
                            row.evidencePhotosQ?.length > 0 ? (
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); setPreviewImageUrl(row.evidencePhotosQ[0]); }}
                                    title="Ver evidencia fotográfica"
                                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, color: '#DC2626' }}
                                >
                                    <Camera size={12} />
                                </button>
                            ) : null
                        ),
                        R: (colIdx) => renderEditableCell(key, row.productId, 'R', row.colR_cleaningWaste, { ...getColStyle('R', colIdx), padding: '6px 8px', textAlign: 'right', color: row.colR_cleaningWaste > 0 ? '#B45309' : '#94A3B8', fontWeight: isParent ? '800' : (row.colR_cleaningWaste > 0 ? '700' : '400'), borderRight: '2px solid #E2E8F0', borderBottom: cellBorderBottom }, 2, false,
                            row.evidencePhotosR?.length > 0 ? (
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); setPreviewImageUrl(row.evidencePhotosR[0]); }}
                                    title="Ver evidencia de limpieza"
                                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, color: '#B45309' }}
                                >
                                    <Camera size={12} />
                                </button>
                            ) : null
                        ),
                        S: (colIdx) => renderEditableCell(key, row.productId, 'S', row.colS_calculated, {
                            ...getColStyle('S', colIdx),
                            padding: '6px 8px', 
                            textAlign: 'right', 
                            fontWeight: isParent ? '800' : '700', 
                            color: isParent ? '#064E3B' : '#0F172A', 
                            borderRight: '1px solid #E2E8F0',
                            borderBottom: cellBorderBottom,
                            fontFamily: 'monospace, sans-serif'
                        }, 2, true),
                        T: (colIdx) => renderEditableCell(key, row.productId, 'T', row.colT_physicalCount, { ...getColStyle('T', colIdx), padding: '6px 8px', textAlign: 'right', fontWeight: '800', color: row.hasPhysicalCount ? '#0D7A57' : '#94A3B8', borderBottom: cellBorderBottom }, 2),
                        U: (colIdx) => renderEditableCell(key, row.productId, 'U', row.colU_bodegaPost10am, { ...getColStyle('U', colIdx), padding: '6px 8px', textAlign: 'right', fontWeight: '800', color: isParent ? '#1E1B4B' : '#0F172A', borderRight: '2px solid #CBD5E1', borderBottom: cellBorderBottom }, 2, true),
                        V: (colIdx) => renderEditableCell(key, row.productId, 'V', (!isChild && row.colV_missing > 0) ? row.colV_missing : null, { ...getColStyle('V', colIdx), padding: '6px 8px', textAlign: 'right', fontWeight: '800', color: (!isChild && row.colV_missing > 0) ? '#DC2626' : '#94A3B8', borderBottom: cellBorderBottom }, 2, true),
                        W: (colIdx) => renderEditableCell(key, row.productId, 'W', (!isChild && row.colW_surplus > 0) ? row.colW_surplus : null, { ...getColStyle('W', colIdx), padding: '6px 8px', textAlign: 'right', fontWeight: '800', color: (!isChild && row.colW_surplus > 0) ? '#059669' : '#94A3B8', borderRight: '2px solid #CBD5E1', borderBottom: cellBorderBottom }, 2, true),
                        X: (colIdx) => renderEditableCell(key, row.productId, 'X', row.colX_foodBank, { ...getColStyle('X', colIdx), padding: '6px 8px', textAlign: 'right', color: row.colX_foodBank > 0 ? '#EC4899' : '#94A3B8', fontWeight: isParent ? '800' : (row.colX_foodBank > 0 ? '700' : '400'), borderBottom: cellBorderBottom }, 2, false,
                            row.evidencePhotosX?.length > 0 ? (
                                <button
                                    type="button"
                                    onClick={(e) => { e.stopPropagation(); setPreviewImageUrl(row.evidencePhotosX[0]); }}
                                    title="Ver evidencia banco alimentos"
                                    style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: 0, color: '#EC4899' }}
                                >
                                    <Camera size={12} />
                                </button>
                            ) : null
                        )
                    };

                    return (
                        <>
                            {columnOrder.map((colKey, colIdx) => numericalCellRenderers[colKey]?.(colIdx) ?? null)}
                            {OVERSCROLL_BUFFER_COLS.map((bCol, bIdx) =>
                                renderEditableCell(
                                    key,
                                    row.productId,
                                    bCol,
                                    null,
                                    {
                                        width: `${OVERSCROLL_COL_WIDTH}px`,
                                        minWidth: `${OVERSCROLL_COL_WIDTH}px`,
                                        maxWidth: `${OVERSCROLL_COL_WIDTH}px`,
                                        padding: '4px 6px',
                                        textAlign: 'center',
                                        backgroundColor: isParent
                                            ? (bIdx % 2 === 1 ? '#FEF9C3' : '#FEFCE8')
                                            : (bIdx % 2 === 1 ? '#F8FAFC' : '#FFFFFF'),
                                        borderBottom: cellBorderBottom,
                                        borderRight: '1px dashed #E2E8F0',
                                        color: '#CBD5E1',
                                        opacity: 0.75
                                    },
                                    2,
                                    true
                                )
                            )}
                        </>
                    );
                })()}
            </tr>
        );
    };

    // Recargar datos automáticamente al conmutar entre Oficial y Sandbox (SPEC.md §8.8.13)
    useEffect(() => {
        loadDailyData();
    }, [isSandbox]);

    // MANEJADOR DE PURGA SEGURA DE SANDBOX (SPEC.md §8.8.13)
    const handlePurgeSandbox = async () => {
        try {
            setIsPurging(true);
            // 1. Eliminar movimientos de sandbox
            const { error: movErr } = await supabase
                .from('inventory_movements')
                .delete()
                .like('reference_type', 'sandbox_%');
            if (movErr) console.warn('Aviso purga movimientos sandbox:', movErr);

            // 2. Eliminar cierres y configuraciones de sandbox en app_settings
            const { error: settErr } = await supabase
                .from('app_settings')
                .delete()
                .like('key', 'sandbox_daily_%');
            if (settErr) console.warn('Aviso purga settings sandbox:', settErr);

            notify('Entorno Sandbox limpiado exitosamente. Todos los datos de prueba han sido purgados.', 'success');
            setIsPurgeModalOpen(false);
            setPurgeConfirmText('');
            loadDailyData();
        } catch (err: any) {
            console.error('Error al purgar sandbox:', err);
            notify('Error al limpiar el entorno sandbox: ' + (err.message || err), 'error');
        } finally {
            setIsPurging(false);
        }
    };

    return (
        <div style={isFullscreen ? {
            position: 'fixed',
            inset: 0,
            width: '100vw',
            height: '100vh',
            zIndex: 9999,
            backgroundColor: '#0F172A',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            boxSizing: 'border-box',
            padding: '0.5rem 0.75rem',
            gap: '0.4rem',
            fontFamily: 'var(--font-outfit), sans-serif',
            border: isSandbox ? '3.5px solid #D97706' : 'none',
            boxShadow: isSandbox ? 'inset 0 0 25px rgba(217, 119, 6, 0.4), 0 0 20px rgba(217, 119, 6, 0.3)' : 'none'
        } : {
            display: 'flex',
            flexDirection: 'column',
            gap: '0.65rem',
            fontFamily: 'var(--font-outfit), sans-serif',
            border: isSandbox ? '3.5px solid #D97706' : '1px solid #E2E8F0',
            borderRadius: '16px',
            padding: isSandbox ? '0.65rem' : '0',
            boxShadow: isSandbox ? '0 0 25px rgba(217, 119, 6, 0.25)' : 'none',
            transition: 'border 0.2s ease, box-shadow 0.2s ease'
        }}>
            <style>{`
                .daily-balance-table tr:hover td {
                    background-color: #F1F5F9 !important;
                }
                .col-resizer-handle {
                    opacity: 0;
                    transition: opacity 0.15s ease, background-color 0.15s ease;
                }
                th:hover .col-resizer-handle {
                    opacity: 0.6;
                }
                .col-resizer-handle:hover {
                    opacity: 1 !important;
                    background-color: #38BDF8 !important;
                }
            `}</style>

            {/* BANNER STICKY POKA-YOKE DE MODO SANDBOX (SPEC.md §8.8.13) */}
            {isSandbox && (
                <div style={{
                    backgroundColor: '#FEF3C7',
                    border: '1.5px solid #F59E0B',
                    borderRadius: '10px',
                    padding: '0.45rem 1rem',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '8px',
                    boxShadow: '0 2px 8px rgba(217, 119, 6, 0.2)',
                    zIndex: 80
                }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#92400E', fontSize: '0.78rem', fontWeight: '800' }}>
                        <AlertTriangle size={17} strokeWidth={2.6} color="#D97706" />
                        <span>MODO SANDBOX ACTIVO — SIMULACIÓN AISLADA CON PERSISTENCIA DE PRUEBAS (NO AFECTA PRODUCCIÓN)</span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                        <span style={{ fontSize: '0.70rem', color: '#B45309', fontWeight: '600' }}>
                            Los conteos, mermas y cierres se guardan exclusivamente en el casillero de pruebas
                        </span>
                        <button
                            type="button"
                            onClick={() => setIsPurgeModalOpen(true)}
                            style={{
                                backgroundColor: '#FEE2E2',
                                color: '#991B1B',
                                border: '1px solid #FCA5A5',
                                borderRadius: '6px',
                                padding: '3px 10px',
                                fontSize: '0.72rem',
                                fontWeight: '800',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                transition: 'all 0.15s'
                            }}
                            onMouseEnter={e => e.currentTarget.style.backgroundColor = '#FECACA'}
                            onMouseLeave={e => e.currentTarget.style.backgroundColor = '#FEE2E2'}
                            title="Eliminar todos los registros de simulación sandbox y reiniciar a cero"
                        >
                            <Trash2 size={12} strokeWidth={2.4} />
                            <span>Limpiar Sandbox</span>
                        </button>
                    </div>
                </div>
            )}

            {/* Notificación Toast Corporativa Accesible */}
            {toast && (
                <div style={{
                    position: 'fixed',
                    bottom: '24px',
                    right: '24px',
                    zIndex: 9999,
                    backgroundColor: toast.type === 'error' ? '#FEF2F2' : toast.type === 'warning' ? '#FFFBEB' : '#F0FDF4',
                    border: `1.5px solid ${toast.type === 'error' ? '#EF4444' : toast.type === 'warning' ? '#F59E0B' : '#10B981'}`,
                    color: toast.type === 'error' ? '#991B1B' : toast.type === 'warning' ? '#92400E' : '#065F46',
                    padding: '0.75rem 1.25rem',
                    borderRadius: '12px',
                    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.12), 0 4px 6px -2px rgba(0, 0, 0, 0.05)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    fontWeight: '700',
                    fontSize: '0.85rem'
                }}>
                    {toast.type === 'error' ? <AlertTriangle size={18} color="#EF4444" /> : toast.type === 'warning' ? <AlertTriangle size={18} color="#F59E0B" /> : <CheckCircle2 size={18} color="#10B981" />}
                    <span>{toast.message}</span>
                    <button
                        type="button"
                        onClick={() => setToast(null)}
                        style={{ border: 'none', background: 'transparent', cursor: 'pointer', padding: '2px', color: 'inherit', marginLeft: '6px' }}
                    >
                        <X size={14} />
                    </button>
                </div>
            )}

            {/* 1. TARJETAS DE KPIS NANO-BENTO (COLAPSABLES BAJO DEMANDA) */}
            {showKpis && (
                <div style={{
                    display: 'grid',
                    gridTemplateColumns: 'repeat(5, 1fr)',
                    gap: '0.55rem',
                    marginBottom: '0.15rem'
                }}>
                {/* 1. Balance Masa */}
                <div 
                    style={{
                        backgroundColor: '#FFFFFF',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '12px',
                        border: '1px solid #E2E8F0',
                        boxShadow: '0 1px 4px rgba(0,0,0,0.02)',
                        transition: 'all 0.15s ease'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 4px 10px rgba(0,0,0,0.04)'; }}
                    onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 1px 4px rgba(0,0,0,0.02)'; }}
                >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.64rem', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#64748B' }}>
                            Balance Masa
                        </span>
                        <div style={{ width: '22px', height: '22px', borderRadius: '6px', backgroundColor: '#EAEFEA', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <Scale size={12} color="#0D7A57" />
                        </div>
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: '900', color: '#1A231E', marginTop: '2px', letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                        {formatNumber(kpis.totalEntradas, 1)} <span style={{ fontSize: '0.68rem', fontWeight: '700', color: '#64748B' }}>kg in</span>
                    </div>
                    <div style={{ fontSize: '0.68rem', color: '#64748B', marginTop: '1px' }}>
                        Salidas: <b style={{ color: '#1A231E' }}>{formatNumber(kpis.totalSalidas, 1)} kg</b>
                    </div>
                </div>

                {/* 2. % Merma Lean */}
                <div 
                    style={{
                        backgroundColor: '#FFFFFF',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '12px',
                        border: '1px solid #E2E8F0',
                        boxShadow: '0 1px 4px rgba(0,0,0,0.02)',
                        transition: 'all 0.15s ease'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 4px 10px rgba(0,0,0,0.04)'; }}
                    onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 1px 4px rgba(0,0,0,0.02)'; }}
                >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.64rem', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#D97706' }}>
                            % Merma Lean
                        </span>
                        <div style={{ width: '22px', height: '22px', borderRadius: '6px', backgroundColor: '#FEF3C7', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <Trash2 size={12} color="#D97706" />
                        </div>
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: '900', color: '#D97706', marginTop: '2px', letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                        {formatNumber(kpis.wastePercent, 2)}%
                    </div>
                    <div style={{ fontSize: '0.68rem', color: '#64748B', marginTop: '1px' }}>
                        Total: <b style={{ color: '#1A231E' }}>{formatNumber(kpis.totalWasteKg, 1)} kg</b>
                    </div>
                </div>

                {/* 3. Faltantes */}
                <div 
                    style={{
                        backgroundColor: '#FFFFFF',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '12px',
                        border: '1px solid #E2E8F0',
                        boxShadow: '0 1px 4px rgba(0,0,0,0.02)',
                        transition: 'all 0.15s ease'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 4px 10px rgba(0,0,0,0.04)'; }}
                    onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 1px 4px rgba(0,0,0,0.02)'; }}
                >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.64rem', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#64748B' }}>
                            Faltantes (Col V)
                        </span>
                        <div style={{ width: '22px', height: '22px', borderRadius: '6px', backgroundColor: '#F1F5F9', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <TrendingDown size={12} color="#475569" />
                        </div>
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: '900', color: '#0F172A', marginTop: '2px', letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                        -{formatNumber(kpis.totalMissingKg, 1)} <span style={{ fontSize: '0.68rem', fontWeight: '700', color: '#64748B' }}>kg</span>
                    </div>
                    <div style={{ fontSize: '0.68rem', color: '#475569', marginTop: '1px', fontWeight: '800' }}>
                        ${formatNumber(Math.round(kpis.totalMissingVal), 0)}
                    </div>
                </div>

                {/* 4. Sobrantes */}
                <div 
                    style={{
                        backgroundColor: '#FFFFFF',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '12px',
                        border: '1px solid #E2E8F0',
                        boxShadow: '0 1px 4px rgba(0,0,0,0.02)',
                        transition: 'all 0.15s ease'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 4px 10px rgba(0,0,0,0.04)'; }}
                    onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 1px 4px rgba(0,0,0,0.02)'; }}
                >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.64rem', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#059669' }}>
                            Sobrantes (Col W)
                        </span>
                        <div style={{ width: '22px', height: '22px', borderRadius: '6px', backgroundColor: '#D1FAE5', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <TrendingUp size={12} color="#059669" />
                        </div>
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: '900', color: '#059669', marginTop: '2px', letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                        +{formatNumber(kpis.totalSurplusKg, 1)} <span style={{ fontSize: '0.68rem', fontWeight: '700' }}>kg</span>
                    </div>
                    <div style={{ fontSize: '0.68rem', color: '#059669', marginTop: '1px', fontWeight: '800' }}>
                        ${formatNumber(Math.round(kpis.totalSurplusVal), 0)}
                    </div>
                </div>

                {/* 5. Ventas Nómina */}
                <div 
                    style={{
                        backgroundColor: '#FFFFFF',
                        padding: '0.55rem 0.85rem',
                        borderRadius: '12px',
                        border: '1px solid #E2E8F0',
                        boxShadow: '0 1px 4px rgba(0,0,0,0.02)',
                        transition: 'all 0.15s ease'
                    }}
                    onMouseEnter={e => { e.currentTarget.style.transform = 'translateY(-1px)'; e.currentTarget.style.boxShadow = '0 4px 10px rgba(0,0,0,0.04)'; }}
                    onMouseLeave={e => { e.currentTarget.style.transform = 'translateY(0)'; e.currentTarget.style.boxShadow = '0 1px 4px rgba(0,0,0,0.02)'; }}
                >
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                        <span style={{ fontSize: '0.64rem', fontWeight: '800', textTransform: 'uppercase', letterSpacing: '0.04em', color: '#2563EB' }}>
                            Ventas Nómina
                        </span>
                        <div style={{ width: '22px', height: '22px', borderRadius: '6px', backgroundColor: '#EFF6FF', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <User size={12} color="#2563EB" />
                        </div>
                    </div>
                    <div style={{ fontSize: '1.2rem', fontWeight: '900', color: '#2563EB', marginTop: '2px', letterSpacing: '-0.02em', fontVariantNumeric: 'tabular-nums' }}>
                        ${formatNumber(Math.round(kpis.totalEmployeeSalesVal), 0)}
                    </div>
                    <div style={{ fontSize: '0.68rem', color: '#64748B', marginTop: '1px' }}>
                        Volumen: <b style={{ color: '#1A231E' }}>{formatNumber(kpis.totalEmployeeSalesKg, 1)} kg</b>
                    </div>
                </div>
            </div>
            )}

            {/* 2. MASTER COMMAND CONSOLE: TOOLBAR ENTERPRISE UNIFICADA DE 2 NIVELES */}
            <div 
                style={{
                    position: isFullscreen ? 'relative' : 'sticky',
                    top: isFullscreen ? 0 : '80px',
                    zIndex: 70,
                    backgroundColor: '#FFFFFF',
                    borderRadius: isFullscreen ? '10px' : '14px',
                    border: '1px solid #E2E8F0',
                    padding: '0.50rem 0.85rem',
                    boxShadow: '0 10px 25px -5px rgba(0, 0, 0, 0.05), 0 2px 6px -1px rgba(0, 0, 0, 0.03)',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: '0.45rem',
                    marginBottom: '0.55rem',
                    flexShrink: 0
                }}
            >
                {/* LÍNEA 1: CONTEXTO TEMPORAL, MODO DE HOJA, BÚSQUEDA, FILTRO Y ACCIONES */}
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    rowGap: '0.45rem',
                    columnGap: '0.5rem',
                    flexWrap: 'wrap'
                }}>
                    {/* IZQUIERDA: Selector Temporal + Segmented Mode Switch (Sábana Oficial vs Hoja Manual) */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', maxWidth: '100%' }}>
                        {/* Selector de Fecha */}
                        <div style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            backgroundColor: '#F8FAFC',
                            border: '1px solid #CBD5E1',
                            borderRadius: '8px',
                            padding: '2px 4px 2px 7px',
                            gap: '5px',
                            height: '32px',
                            boxSizing: 'border-box',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.02)'
                        }}>
                            <Calendar size={13} color="#0D7A57" strokeWidth={2.2} />
                            <input
                                type="date"
                                className="hide-native-date-picker-indicator"
                                value={balanceDate}
                                onChange={e => handleDateChange(e.target.value)}
                                onClick={(e) => {
                                    try {
                                        (e.target as any).showPicker?.();
                                    } catch (_) {}
                                }}
                                style={{
                                    padding: '0.15rem 0.2rem',
                                    borderRadius: '4px',
                                    border: 'none',
                                    fontSize: '0.78rem',
                                    fontWeight: '700',
                                    color: '#0F172A',
                                    outline: 'none',
                                    backgroundColor: 'transparent',
                                    cursor: 'pointer'
                                }}
                            />
                            <button
                                type="button"
                                onClick={() => handleDateChange(getBogotaDateString())}
                                style={{
                                    padding: '0.2rem 0.45rem',
                                    borderRadius: '5px',
                                    border: 'none',
                                    backgroundColor: balanceDate === todayStr ? '#0D7A57' : '#FFFFFF',
                                    color: balanceDate === todayStr ? '#FFFFFF' : '#64748B',
                                    fontSize: '0.7rem',
                                    fontWeight: '800',
                                    cursor: 'pointer',
                                    boxShadow: balanceDate === todayStr ? '0 1px 2px rgba(13, 122, 87, 0.3)' : '0 1px 2px rgba(0,0,0,0.05)',
                                    transition: 'all 0.15s ease'
                                }}
                            >
                                Hoy
                            </button>
                        </div>

                        {/* SELECTOR DE ENTORNO: Oficial (Producción) vs Sandbox (Simulación Aislada - SPEC.md §8.8.13) */}
                        <div style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            backgroundColor: isSandbox ? '#FEF3C7' : '#F1F5F9',
                            borderRadius: '8px',
                            padding: '2px',
                            border: `1.5px solid ${isSandbox ? '#D97706' : '#CBD5E1'}`,
                            boxShadow: isSandbox ? '0 0 10px rgba(217, 119, 6, 0.35)' : '0 1px 2px rgba(0,0,0,0.02)',
                            height: '32px',
                            boxSizing: 'border-box'
                        }}>
                            <button
                                type="button"
                                onClick={() => setIsSandbox(false)}
                                style={{
                                    padding: '0 0.55rem',
                                    height: '100%',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: !isSandbox ? '#0D7A57' : 'transparent',
                                    color: !isSandbox ? '#FFFFFF' : '#64748B',
                                    fontSize: '0.73rem',
                                    fontWeight: '800',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    transition: 'all 0.15s ease'
                                }}
                                title="Entorno Oficial: Datos reales de inventario y balance contable de producción"
                            >
                                <ShieldCheck size={13} strokeWidth={2.4} />
                                <span>Oficial</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setIsSandbox(true)}
                                style={{
                                    padding: '0 0.55rem',
                                    height: '100%',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: isSandbox ? '#D97706' : 'transparent',
                                    color: isSandbox ? '#FFFFFF' : '#64748B',
                                    fontSize: '0.73rem',
                                    fontWeight: '800',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    transition: 'all 0.15s ease'
                                }}
                                title="Entorno Sandbox: Simulación aislada con persistencia histórica (no afecta producción)"
                            >
                                <Sparkles size={13} strokeWidth={2.4} color={isSandbox ? '#FEF3C7' : 'currentColor'} />
                                <span>Sandbox</span>
                            </button>
                        </div>

                        {/* SWITCH DE MODO: Sábana Oficial (Vista) vs Hoja Manual (Edición / Contingencia) */}
                        <div style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            backgroundColor: '#F1F5F9',
                            borderRadius: '8px',
                            padding: '2px',
                            border: '1px solid #CBD5E1',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                            height: '32px',
                            boxSizing: 'border-box'
                        }}>
                            <button
                                type="button"
                                onClick={() => setSheetMode('view')}
                                style={{
                                    padding: '0 0.65rem',
                                    height: '100%',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: sheetMode === 'view' ? '#0F172A' : 'transparent',
                                    color: sheetMode === 'view' ? '#FFFFFF' : '#64748B',
                                    fontSize: '0.73rem',
                                    fontWeight: '800',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    transition: 'all 0.15s ease',
                                    boxShadow: sheetMode === 'view' ? '0 1px 3px rgba(15, 23, 42, 0.25)' : 'none'
                                }}
                                title="Sábana Oficial: Balance consolidado inmutable para consulta, gerencia y auditoría"
                            >
                                <Eye size={13} strokeWidth={2.2} />
                                <span>Sábana Oficial</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => handleSwitchMode('manual_edit')}
                                style={{
                                    padding: '0 0.65rem',
                                    height: '100%',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: sheetMode === 'manual_edit' ? '#D97706' : 'transparent',
                                    color: sheetMode === 'manual_edit' ? '#FFFFFF' : '#64748B',
                                    fontSize: '0.73rem',
                                    fontWeight: '800',
                                    cursor: canEditSheet ? 'pointer' : 'not-allowed',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    transition: 'all 0.15s ease',
                                    boxShadow: sheetMode === 'manual_edit' ? '0 0 0 2px rgba(217, 119, 6, 0.28), 0 1px 3px rgba(217, 119, 6, 0.35)' : 'none'
                                }}
                                title={canEditSheet ? "Modo Edición: Ajuste de celdas, contingencias y registros de inventario" : "Acceso restringido a Jefatura de Inventarios"}
                            >
                                <PenTool size={13} strokeWidth={2.4} color={sheetMode === 'manual_edit' ? '#FEF3C7' : 'currentColor'} />
                                <span>Modo Edición</span>
                                {sheetMode === 'manual_edit' && (
                                    <span style={{
                                        width: '6px',
                                        height: '6px',
                                        borderRadius: '50%',
                                        backgroundColor: '#FEF08A',
                                        display: 'inline-block',
                                        marginLeft: '1px',
                                        boxShadow: '0 0 4px #FDE047'
                                    }} />
                                )}
                            </button>
                        </div>
                    </div>

                    {/* CENTRO: Buscador Omnibox Prominente (Protagonista de Navegación) */}
                    <div style={{
                        position: 'relative',
                        flex: '1 1 170px',
                        minWidth: '170px',
                        maxWidth: '680px'
                    }}>
                        <div style={{
                            position: 'absolute',
                            left: '0.75rem',
                            top: '50%',
                            transform: 'translateY(-50%)',
                            color: '#0D7A57',
                            display: 'flex',
                            alignItems: 'center',
                            pointerEvents: 'none'
                        }}>
                            <Search size={15} strokeWidth={2.2} />
                        </div>
                        <input
                            type="text"
                            placeholder="Buscar producto por nombre, #código, @categoría o célula..."
                            value={searchQuery}
                            onChange={e => setSearchQuery(e.target.value)}
                            style={{
                                width: '100%',
                                padding: '0.35rem 3.8rem 0.35rem 2.25rem',
                                borderRadius: '8px',
                                border: '1px solid #CBD5E1',
                                fontSize: '0.79rem',
                                fontWeight: '500',
                                backgroundColor: '#FFFFFF',
                                color: '#0F172A',
                                outline: 'none',
                                height: '32px',
                                boxSizing: 'border-box',
                                boxShadow: '0 1px 2px rgba(0,0,0,0.03)',
                                transition: 'all 0.2s'
                            }}
                            onFocus={(e) => {
                                e.currentTarget.style.borderColor = '#0D7A57';
                                e.currentTarget.style.boxShadow = '0 0 0 3px rgba(13, 122, 87, 0.15)';
                            }}
                            onBlur={(e) => {
                                e.currentTarget.style.borderColor = '#CBD5E1';
                                e.currentTarget.style.boxShadow = '0 1px 2px rgba(0,0,0,0.03)';
                            }}
                        />
                        {searchQuery ? (
                            <button
                                type="button"
                                onClick={() => setSearchQuery('')}
                                style={{
                                    position: 'absolute',
                                    right: '0.55rem',
                                    top: '50%',
                                    transform: 'translateY(-50%)',
                                    background: 'none',
                                    border: 'none',
                                    cursor: 'pointer',
                                    color: '#64748B',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    padding: '2px',
                                    borderRadius: '50%',
                                    backgroundColor: '#EAEFEA'
                                }}
                                title="Limpiar búsqueda"
                            >
                                <X size={12} strokeWidth={2.2} />
                            </button>
                        ) : (
                            <span style={{
                                position: 'absolute',
                                right: '0.55rem',
                                top: '50%',
                                transform: 'translateY(-50%)',
                                fontSize: '0.62rem',
                                fontWeight: '700',
                                color: '#94A3B8',
                                backgroundColor: '#F1F5F9',
                                padding: '2px 5px',
                                borderRadius: '4px',
                                pointerEvents: 'none',
                                userSelect: 'none'
                            }}>
                                #ID @tag
                            </span>
                        )}
                    </div>

                    {/* DERECHA: Filtro Con Movimiento + Acciones dependientes del modo */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap', maxWidth: '100%' }}>
                        {/* Segmented Control Con Movimiento / Todos */}
                        <div style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            backgroundColor: '#F1F5F9',
                            borderRadius: '8px',
                            padding: '2px',
                            border: '1px solid #CBD5E1',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                            height: '32px',
                            boxSizing: 'border-box'
                        }}>
                            <button
                                type="button"
                                onClick={() => setOnlyWithMovement(true)}
                                style={{
                                    padding: '0 0.55rem',
                                    height: '100%',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: onlyWithMovement ? '#0D7A57' : 'transparent',
                                    color: onlyWithMovement ? '#FFFFFF' : '#475569',
                                    fontSize: '0.72rem',
                                    fontWeight: '800',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    transition: 'all 0.15s ease',
                                    boxShadow: onlyWithMovement ? '0 1px 3px rgba(13, 122, 87, 0.3)' : 'none'
                                }}
                                title="Mostrar familias con movimiento hoy"
                            >
                                <Zap size={11} color={onlyWithMovement ? '#FCD34D' : '#0D7A57'} strokeWidth={2.5} />
                                <span>Con Mov.</span>
                                <span style={{
                                    backgroundColor: onlyWithMovement ? 'rgba(255,255,255,0.22)' : '#E2E8F0',
                                    color: onlyWithMovement ? '#FFFFFF' : '#0F172A',
                                    padding: '1px 4px',
                                    borderRadius: '4px',
                                    fontSize: '0.62rem',
                                    fontWeight: '900'
                                }}>
                                    {countFamiliesWithMovement}
                                </span>
                            </button>

                            <button
                                type="button"
                                onClick={() => setOnlyWithMovement(false)}
                                style={{
                                    padding: '0 0.55rem',
                                    height: '100%',
                                    borderRadius: '6px',
                                    border: 'none',
                                    backgroundColor: !onlyWithMovement ? '#FFFFFF' : 'transparent',
                                    color: !onlyWithMovement ? '#0F172A' : '#64748B',
                                    fontSize: '0.72rem',
                                    fontWeight: '800',
                                    cursor: 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    transition: 'all 0.15s ease',
                                    boxShadow: !onlyWithMovement ? '0 1px 3px rgba(0,0,0,0.08)' : 'none'
                                }}
                                title="Mostrar todo el catálogo de familias"
                            >
                                <span>Todos</span>
                                <span style={{
                                    backgroundColor: !onlyWithMovement ? '#F1F5F9' : '#E2E8F0',
                                    color: !onlyWithMovement ? '#0F172A' : '#64748B',
                                    padding: '1px 4px',
                                    borderRadius: '4px',
                                    fontSize: '0.62rem',
                                    fontWeight: '800'
                                }}>
                                    {dailyFamilies.length}
                                </span>
                            </button>
                        </div>

                        {/* Separador vertical sutil */}
                        <div style={{ width: '1px', height: '18px', backgroundColor: '#E2E8F0', margin: '0 2px' }} />

                        {/* Botón Conmutador de Filtros por Columna (SPEC.md §8.8.9) */}
                        <button
                            type="button"
                            onClick={() => setIsColumnFilterOpen(prev => !prev)}
                            style={{
                                padding: '0 0.65rem',
                                height: '32px',
                                borderRadius: '8px',
                                border: isColumnFilterOpen ? '1.5px solid #10B981' : '1px solid #CBD5E1',
                                backgroundColor: isColumnFilterOpen ? '#ECFDF5' : '#FFFFFF',
                                color: isColumnFilterOpen ? '#047857' : '#475569',
                                fontSize: '0.73rem',
                                fontWeight: '800',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                cursor: 'pointer',
                                boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                                transition: 'all 0.15s ease'
                            }}
                            title="Alternar Fila de Filtros en Cabecera (Atajo: Ctrl+Shift+L)"
                        >
                            <Search size={13} strokeWidth={2.2} />
                            <span>Filtros Columna</span>
                            {activeFilterCount > 0 && (
                                <span style={{
                                    backgroundColor: '#10B981',
                                    color: '#FFFFFF',
                                    fontSize: '0.62rem',
                                    fontWeight: '900',
                                    padding: '1px 5px',
                                    borderRadius: '999px',
                                    lineHeight: 1.2
                                }}>
                                    {activeFilterCount}
                                </span>
                            )}
                        </button>

                        {/* Botón Limpiar Filtros de Columna si hay activos */}
                        {activeFilterCount > 0 && (
                            <button
                                type="button"
                                onClick={clearAllColumnFilters}
                                style={{
                                    padding: '0 0.5rem',
                                    height: '32px',
                                    borderRadius: '8px',
                                    border: '1px solid #FECACA',
                                    backgroundColor: '#FEF2F2',
                                    color: '#DC2626',
                                    fontSize: '0.70rem',
                                    fontWeight: '700',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '3px',
                                    cursor: 'pointer',
                                    transition: 'all 0.15s ease'
                                }}
                                title="Limpiar todos los filtros por columna"
                            >
                                <X size={12} strokeWidth={2.5} />
                                <span>Limpiar</span>
                            </button>
                        )}

                        {/* Botón Restablecer Orden de Columnas si fue reorganizado (SPEC.md §8.8.10) */}
                        {isColumnOrderCustom && (
                            <button
                                type="button"
                                onClick={resetColumnOrder}
                                style={{
                                    padding: '0 0.55rem',
                                    height: '32px',
                                    borderRadius: '8px',
                                    border: '1.5px solid #F59E0B',
                                    backgroundColor: '#FFFBEB',
                                    color: '#B45309',
                                    fontSize: '0.70rem',
                                    fontWeight: '800',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '4px',
                                    cursor: 'pointer',
                                    boxShadow: '0 1px 2px rgba(245, 158, 11, 0.15)',
                                    transition: 'all 0.15s ease'
                                }}
                                title="Restablecer columnas al orden canónico E - X"
                            >
                                <RotateCcw size={12} strokeWidth={2.5} />
                                <span>Restablecer Orden</span>
                            </button>
                        )}

                        {/* Separador vertical sutil */}
                        <div style={{ width: '1px', height: '18px', backgroundColor: '#E2E8F0', margin: '0 2px' }} />

                        {/* Estado de Cierre y Botón de Cierre */}
                        {closingRecord?.is_locked ? (
                            <div style={{
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                backgroundColor: '#DCFCE7',
                                border: '1px solid #16A34A',
                                color: '#15803D',
                                padding: '0 0.65rem',
                                height: '32px',
                                borderRadius: '8px',
                                fontSize: '0.73rem',
                                fontWeight: '800',
                                boxShadow: '0 1px 2px rgba(22, 163, 74, 0.15)'
                            }} title={`Cerrado oficialmente el ${new Date(closingRecord.closed_at).toLocaleString('es-CO', { timeZone: 'America/Bogota' })} por ${closingRecord.closed_by_name || 'Supervisor'}`}>
                                <Lock size={12} strokeWidth={2.5} />
                                <span>Cerrado</span>
                                {canEditSheet && sheetMode === 'manual_edit' && (
                                    <button
                                        type="button"
                                        onClick={handleReopenClosing}
                                        style={{
                                            marginLeft: '3px',
                                            background: 'none',
                                            border: 'none',
                                            color: '#15803D',
                                            cursor: 'pointer',
                                            fontSize: '0.66rem',
                                            textDecoration: 'underline',
                                            padding: 0
                                        }}
                                    >
                                        (Reabrir)
                                    </button>
                                )}
                            </div>
                        ) : isPartialClosing ? (
                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                                <div
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px',
                                        backgroundColor: '#FEF3C7',
                                        border: '1px solid #D97706',
                                        color: '#92400E',
                                        padding: '0 0.65rem',
                                        height: '32px',
                                        borderRadius: '8px',
                                        fontSize: '0.73rem',
                                        fontWeight: '800',
                                        boxShadow: '0 1px 2px rgba(217, 119, 6, 0.15)'
                                    }}
                                    title={`Cierre parcial guardado el ${closingRecord?.closed_at ? new Date(closingRecord.closed_at).toLocaleString('es-CO', { timeZone: 'America/Bogota' }) : ''} por ${closingRecord?.closed_by_name || 'Supervisor'}. Conteo Físico avalado para lanzar operación; pendiente completar cierre contable definitivo.`}
                                >
                                    <AlertTriangle size={12} strokeWidth={2.5} />
                                    <span>Cierre Parcial</span>
                                </div>
                                {canEditSheet && sheetMode === 'manual_edit' && (
                                    <button
                                        type="button"
                                        disabled={isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded}
                                        onClick={() => setIsClosingModalOpen(true)}
                                        style={{
                                            padding: '0 0.65rem',
                                            height: '32px',
                                            borderRadius: '8px',
                                            border: 'none',
                                            backgroundColor: (isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? '#94A3B8' : '#16A34A',
                                            color: '#FFFFFF',
                                            fontSize: '0.73rem',
                                            fontWeight: '800',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '5px',
                                            cursor: (isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? 'not-allowed' : 'pointer',
                                            opacity: (isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? 0.7 : 1,
                                            boxShadow: (isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? 'none' : '0 1px 3px rgba(22, 163, 74, 0.3)',
                                            transition: 'all 0.15s ease'
                                        }}
                                        title="Completar Cierre Definitivo: Sellar contabilidad e inmovilizar la jornada."
                                    >
                                        <Lock size={12} strokeWidth={2.2} />
                                        <span>Completar Cierre Definitivo</span>
                                    </button>
                                )}
                            </div>
                        ) : (
                            canEditSheet && sheetMode === 'manual_edit' && (
                                <button
                                    type="button"
                                    disabled={isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded}
                                    onClick={() => {
                                        if (!canEditSheet) {
                                            notify('Solo la jefatura de inventarios o administradores pueden congelar el cierre oficial del día.', 'warning');
                                            return;
                                        }
                                        if (balanceDate > getBogotaDateString()) {
                                            notify('No se puede cerrar una jornada futura (posterior a hoy en hora Colombia).', 'warning');
                                            return;
                                        }
                                        if (isZeroPhysicalBlocked) {
                                            notify('No se puede cerrar la jornada oficial con Conteo Físico en 0. Carga primero la Columna T (Conteo Físico).', 'warning');
                                            return;
                                        }
                                        setIsClosingModalOpen(true);
                                    }}
                                    style={{
                                        padding: '0 0.65rem',
                                        height: '32px',
                                        borderRadius: '8px',
                                        border: 'none',
                                        backgroundColor: (isFutureBalanceDate || isZeroPhysicalBlocked) ? '#94A3B8' : '#16A34A',
                                        color: '#FFFFFF',
                                        fontSize: '0.73rem',
                                        fontWeight: '800',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '5px',
                                        cursor: (isFutureBalanceDate || isZeroPhysicalBlocked) ? 'not-allowed' : 'pointer',
                                        opacity: (isFutureBalanceDate || isZeroPhysicalBlocked) ? 0.7 : 1,
                                        boxShadow: (isFutureBalanceDate || isZeroPhysicalBlocked) ? 'none' : '0 1px 3px rgba(22, 163, 74, 0.3)',
                                        transition: 'all 0.15s ease'
                                    }}
                                    title={isFutureBalanceDate
                                        ? 'Bloqueado: no es posible cerrar una jornada futura.'
                                        : isZeroPhysicalBlocked
                                            ? 'Bloqueado: carga primero el Conteo Físico (Columna T > 0) antes de cerrar la jornada.'
                                            : 'Cerrar Día: Conciliar saldos, congelar jornada contable y trasladar Conteo Físico a Saldo Inicial siguiente.'}
                                >
                                    <Lock size={12} strokeWidth={2.2} />
                                    <span>Cerrar Día</span>
                                </button>
                            )
                        )}

                        {/* Botón Acta / Informe Ejecutivo de Cierre IA (Escenario 634) */}
                        <button
                            type="button"
                            disabled={loading || dailyRows.length === 0}
                            onClick={() => setIsClosingReportModalOpen(true)}
                            title="Abrir Acta de Cierre, Auditoría de Cambios Post-Cierre e Informe Ejecutivo Descargable (IA)"
                            style={{
                                padding: '0 0.65rem',
                                height: '32px',
                                borderRadius: '8px',
                                border: '1px solid #C4B5FD',
                                backgroundColor: '#F5F3FF',
                                color: '#6D28D9',
                                fontSize: '0.73rem',
                                fontWeight: '800',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                cursor: (loading || dailyRows.length === 0) ? 'not-allowed' : 'pointer',
                                opacity: (loading || dailyRows.length === 0) ? 0.6 : 1,
                            }}
                        >
                            <Sparkles size={13} />
                            <span>Informe Cierre (IA)</span>
                        </button>

                        {/* Botón de actualización */}
                        <button
                            type="button"
                            onClick={() => loadDailyData(true)}
                            title="Actualizar datos oficiales"
                            style={{
                                width: '32px',
                                height: '32px',
                                borderRadius: '8px',
                                border: '1px solid #CBD5E1',
                                backgroundColor: '#FFFFFF',
                                color: '#64748B',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                                transition: 'all 0.15s ease'
                            }}
                            onMouseEnter={e => { e.currentTarget.style.backgroundColor = '#F8FAFC'; e.currentTarget.style.color = '#0F172A'; }}
                            onMouseLeave={e => { e.currentTarget.style.backgroundColor = '#FFFFFF'; e.currentTarget.style.color = '#64748B'; }}
                        >
                            <RefreshCw size={13} strokeWidth={2} className={refreshing ? 'animate-spin' : ''} />
                        </button>

                        {/* Separador vertical sutil */}
                        <div style={{ width: '1px', height: '18px', backgroundColor: '#E2E8F0', margin: '0 2px' }} />

                        {/* Botón Modo Focus / Salir Focus (SPEC.md §8.8.7) */}
                        {isFullscreen ? (
                            <button
                                type="button"
                                onClick={handleExitFullscreen}
                                title="Salir del Modo Focus y volver a la vista ejecutiva normal (Esc)"
                                style={{
                                    padding: '0 0.75rem',
                                    height: '32px',
                                    borderRadius: '8px',
                                    border: '1.5px solid #EF4444',
                                    backgroundColor: '#FEF2F2',
                                    color: '#DC2626',
                                    fontSize: '0.73rem',
                                    fontWeight: '800',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    cursor: 'pointer',
                                    boxShadow: '0 1px 3px rgba(239, 68, 68, 0.2)',
                                    transition: 'all 0.15s ease'
                                }}
                            >
                                <X size={14} strokeWidth={2.5} />
                                <span>Salir Focus</span>
                                <span style={{ fontSize: '0.60rem', opacity: 0.8, backgroundColor: '#FEE2E2', padding: '1px 5px', borderRadius: '3px' }}>Esc</span>
                            </button>
                        ) : (
                            <button
                                type="button"
                                onClick={() => setIsFullscreen(true)}
                                title="Modo Consola Focus: Ocupa toda la pantalla (100vw × 100vh) para operar la matriz completa sin distracciones"
                                style={{
                                    padding: '0 0.65rem',
                                    height: '32px',
                                    borderRadius: '8px',
                                    border: '1.5px solid #0F172A',
                                    backgroundColor: '#0F172A',
                                    color: '#FFFFFF',
                                    fontSize: '0.73rem',
                                    fontWeight: '800',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '5px',
                                    cursor: 'pointer',
                                    boxShadow: '0 2px 4px rgba(15, 23, 42, 0.25)',
                                    transition: 'all 0.15s ease'
                                }}
                            >
                                <Maximize2 size={13} strokeWidth={2.2} />
                                <span>Modo Focus</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* LÍNEA 2: CÉLULAS DE TRABAJO (ÚNICA FUENTE) + DENSIDAD + SALTO A BLOQUE */}
                <div style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    rowGap: '0.4rem',
                    columnGap: '0.6rem',
                    flexWrap: 'wrap',
                    paddingTop: '3px',
                    borderTop: '1px solid #F1F5F9'
                }}>
                    {/* IZQUIERDA: Chips de Células de Trabajo (Compactos con 100% visibilidad) */}
                    <div style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        overflowX: 'auto',
                        scrollbarWidth: 'none',
                        flex: '1 1 320px',
                        minWidth: 0
                    }}>
                        <div style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            fontSize: '0.70rem',
                            fontWeight: '700',
                            color: '#64748B',
                            marginRight: '3px',
                            flexShrink: 0
                        }}>
                            <Layers size={12} color="#0D7A57" strokeWidth={2.2} />
                            <span>Categorías:</span>
                        </div>
                        {cellOptions.map(opt => {
                            const isSelected = selectedCell === opt.value;
                            const count = opt.value === 'ALL'
                                ? dailyFamilies.length
                                : dailyFamilies.filter(f => (f.consolidated.colC_inventoryGroup || '').toUpperCase().includes(opt.value.toUpperCase())).length;

                            return (
                                <button
                                    key={opt.value}
                                    type="button"
                                    onClick={() => setSelectedCell(opt.value)}
                                    title={opt.fullLabel ? `${opt.fullLabel} (${count} SKUs)` : `${opt.label} (${count} SKUs)`}
                                    style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        padding: '2px 7px',
                                        borderRadius: '16px',
                                        border: isSelected ? '1.5px solid #0D7A57' : '1px solid #CBD5E1',
                                        backgroundColor: isSelected ? '#0D7A57' : '#FFFFFF',
                                        color: isSelected ? '#FFFFFF' : '#334155',
                                        fontSize: '0.71rem',
                                        fontWeight: isSelected ? '800' : '600',
                                        cursor: 'pointer',
                                        whiteSpace: 'nowrap',
                                        boxShadow: isSelected ? '0 1px 3px rgba(13, 122, 87, 0.2)' : 'none',
                                        transition: 'all 0.15s ease'
                                    }}
                                >
                                    <span>{opt.label}</span>
                                    <span style={{
                                        padding: '1px 5px',
                                        borderRadius: '8px',
                                        fontSize: '0.61rem',
                                        backgroundColor: isSelected ? 'rgba(255,255,255,0.25)' : '#F1F5F9',
                                        color: isSelected ? '#FFFFFF' : '#64748B',
                                        fontWeight: '800'
                                    }}>
                                        {count}
                                    </span>
                                </button>
                            );
                        })}
                    </div>

                    {/* DERECHA: Herramientas de Archivo Excel (Modo Edición), Telemetría & Vista */}
                    <div style={{ display: 'flex', alignItems: 'center', gap: '0.45rem', flexWrap: 'wrap', maxWidth: '100%' }}>
                        {/* Botones de Operación Excel (Solo en Modo Edición) */}
                        {sheetMode === 'manual_edit' && (
                            <>
                                <div style={{
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    flexWrap: 'wrap',
                                    backgroundColor: '#FFFFFF',
                                    borderRadius: '6px',
                                    border: '1px solid #CBD5E1',
                                    padding: '2px',
                                    gap: '2px',
                                    boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                                    minHeight: '28px',
                                    boxSizing: 'border-box'
                                }}>
                                    <button
                                        type="button"
                                        disabled={Boolean(salesLoadError) || loading || !salesLoaded}
                                        onClick={handleExportOfficialExcel}
                                        style={{
                                            padding: '0 0.55rem',
                                            height: '100%',
                                            borderRadius: '4px',
                                            border: 'none',
                                            backgroundColor: (Boolean(salesLoadError) || loading || !salesLoaded) ? '#E2E8F0' : '#ECFDF5',
                                            color: (Boolean(salesLoadError) || loading || !salesLoaded) ? '#64748B' : '#0D7A57',
                                            fontSize: '0.70rem',
                                            fontWeight: '800',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            cursor: (Boolean(salesLoadError) || loading || !salesLoaded) ? 'not-allowed' : 'pointer',
                                            opacity: (Boolean(salesLoadError) || loading || !salesLoaded) ? 0.7 : 1,
                                            transition: 'all 0.15s ease'
                                        }}
                                        onMouseEnter={e => (e.currentTarget.style.backgroundColor = '#D1FAE5')}
                                        onMouseLeave={e => (e.currentTarget.style.backgroundColor = '#ECFDF5')}
                                        title={
                                            salesLoadError
                                                ? `Bloqueado: ${salesLoadError}`
                                                : (loading || !salesLoaded)
                                                    ? 'Cargando ventas de pedidos...'
                                                    : 'Descargar Balance Oficial en Excel (24 Columnas)'
                                        }
                                    >
                                        <FileSpreadsheet size={12} color="#0D7A57" strokeWidth={2.2} />
                                        <span>{(loading || !salesLoaded) ? 'Cargando ventas...' : 'Descargar Excel'}</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setIsExcelImportModalOpen(true)}
                                        style={{
                                            padding: '0 0.55rem',
                                            height: '100%',
                                            borderRadius: '4px',
                                            border: 'none',
                                            backgroundColor: '#EFF6FF',
                                            color: '#1D4ED8',
                                            fontSize: '0.70rem',
                                            fontWeight: '800',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            cursor: 'pointer',
                                            transition: 'all 0.15s ease'
                                        }}
                                        title="Cargar / Simular Operación Diaria desde Excel (.xlsx)"
                                    >
                                        <Upload size={12} color="#1D4ED8" strokeWidth={2.2} />
                                        <span>Cargar Excel</span>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => setIsPhysicalSheetModalOpen(true)}
                                        style={{
                                            padding: '0 0.65rem',
                                            height: '100%',
                                            borderRadius: '4px',
                                            border: 'none',
                                            background: 'linear-gradient(135deg, #FEF3C7 0%, #FDE68A 100%)',
                                            color: '#92400E',
                                            fontSize: '0.70rem',
                                            fontWeight: '800',
                                            display: 'inline-flex',
                                            alignItems: 'center',
                                            gap: '4px',
                                            cursor: 'pointer',
                                            transition: 'all 0.15s ease'
                                        }}
                                        title="Cargar Planillas Físicas de Bodega (Entrada, Conteo Físico, Desperdicio) con IA y Arbitraje OPS"
                                    >
                                        <Sparkles size={12} color="#B45309" strokeWidth={2.4} />
                                        <span>Cargar Planillas Físicas (IA)</span>
                                    </button>
                                </div>

                                <div style={{ width: '1px', height: '16px', backgroundColor: '#CBD5E1', margin: '0 1px' }} />
                            </>
                        )}

                        {/* Indicador de telemetría de SKUs y Familias */}
                        <div style={{
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: '4px',
                            padding: '0 0.55rem',
                            height: '28px',
                            backgroundColor: '#F8FAFC',
                            border: '1px solid #E2E8F0',
                            borderRadius: '6px',
                            fontSize: '0.70rem',
                            color: '#64748B',
                            boxShadow: '0 1px 2px rgba(0,0,0,0.02)'
                        }}>
                            <span>Mostrando:</span>
                            <strong style={{ color: '#0F172A', fontWeight: '800' }}>{filteredFamilies.length}</strong>
                            <span style={{ color: '#94A3B8' }}>familias</span>
                            <span style={{ color: '#CBD5E1' }}>•</span>
                            <strong style={{ color: '#0D7A57', fontWeight: '800' }}>{totalActiveSkusCount}</strong>
                            <span style={{ color: '#94A3B8' }}>SKUs</span>
                        </div>

                        <div style={{ width: '1px', height: '16px', backgroundColor: '#CBD5E1', margin: '0 1px' }} />

                        {/* Toggle expandir / colapsar familias */}
                        <button
                            type="button"
                            onClick={toggleAllFamilies}
                            style={{
                                padding: '0 0.55rem',
                                height: '28px',
                                borderRadius: '6px',
                                border: '1px solid #CBD5E1',
                                backgroundColor: '#FFFFFF',
                                color: '#334155',
                                fontSize: '0.71rem',
                                fontWeight: '700',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                                transition: 'all 0.15s ease'
                            }}
                            title={allCollapsed ? "Expandir todas las presentaciones hijas" : "Colapsar todas las familias a vista compacta"}
                        >
                            {allCollapsed ? <FolderPlus size={12} color="#0D7A57" strokeWidth={2.2} /> : <FolderMinus size={12} color="#D97706" strokeWidth={2.2} />}
                            <span>{allCollapsed ? "Expandir" : "Colapsar"}</span>
                        </button>

                        {/* Toggle Columnas A-D Compacto */}
                        <button
                            type="button"
                            onClick={() => setIsCompactIdentification(!isCompactIdentification)}
                            title={isCompactIdentification ? "Cambiar a vista de 4 columnas separadas (A: Fecha, B: ID, C: Célula, D: Producto)" : "Modo Compacto: Fusiona A-D en una sola columna de 220px (Ahorra hasta 170px)"}
                            style={{
                                padding: '0 0.55rem',
                                height: '28px',
                                borderRadius: '6px',
                                border: isCompactIdentification ? '1px solid #A7F3D0' : '1px solid #CBD5E1',
                                backgroundColor: isCompactIdentification ? '#ECFDF5' : '#FFFFFF',
                                color: isCompactIdentification ? '#0D7A57' : '#64748B',
                                fontSize: '0.71rem',
                                fontWeight: '700',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                cursor: 'pointer',
                                transition: 'all 0.15s ease'
                            }}
                        >
                            <Columns size={12} color={isCompactIdentification ? '#0D7A57' : '#64748B'} strokeWidth={2.2} />
                            <span>{isCompactIdentification ? 'A-D Compacto' : 'Cols A-D'}</span>
                        </button>

                        {/* Toggle Inmovilizar / Movilizar Filas (Estilo Paneles de Excel) */}
                        <button
                            type="button"
                            onClick={togglePanesFrozen}
                            style={{
                                padding: '0 0.55rem',
                                height: '28px',
                                borderRadius: '6px',
                                border: isPanesFrozen ? '1px solid #A7F3D0' : '1px solid #CBD5E1',
                                backgroundColor: isPanesFrozen ? '#ECFDF5' : '#FFFFFF',
                                color: isPanesFrozen ? '#0D7A57' : '#64748B',
                                fontSize: '0.71rem',
                                fontWeight: '700',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '4px',
                                cursor: 'pointer',
                                boxShadow: '0 1px 2px rgba(0,0,0,0.02)',
                                transition: 'all 0.15s ease'
                            }}
                            title={isPanesFrozen ? "Paneles Inmovilizados: Encabezados y columnas fijos al desplazarte. Clic para 'Movilizar Filas' como en Excel." : "Paneles Movilizados: Desplazamiento libre continuo de todas las filas y encabezados. Clic para 'Inmovilizar Filas'."}
                        >
                            {isPanesFrozen ? <Pin size={12} color="#0D7A57" strokeWidth={2.2} /> : <PinOff size={12} color="#64748B" strokeWidth={2.2} />}
                            <span>{isPanesFrozen ? 'Inmovilizado' : 'Movilizar Filas'}</span>
                        </button>
                    </div>
                </div>
            </div>

            {/* BARRA CHECKLIST DE 5 PASOS RETIRADA POR ESCENARIO 485 (recupera altura vertical limpia) */}

            {/* TABLA DE 24 COLUMNAS LEAN ENTERPRISE */}
            <div style={{
                backgroundColor: '#FFFFFF',
                borderRadius: isFullscreen ? '10px' : '14px',
                border: '1px solid #E2E8F0',
                boxShadow: '0 4px 20px -4px rgba(0, 0, 0, 0.08), 0 0 1px 1px rgba(0, 0, 0, 0.04)',
                overflow: 'hidden',
                position: 'relative',
                flex: isFullscreen ? 1 : undefined,
                display: isFullscreen ? 'flex' : undefined,
                flexDirection: isFullscreen ? 'column' : undefined,
                minHeight: 0
            }}>
                {salesLoadError && (
                    <div style={{
                        backgroundColor: '#FEF2F2',
                        borderBottom: '2px solid #DC2626',
                        padding: '0.65rem 1rem',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'space-between',
                        gap: '1rem',
                        color: '#991B1B',
                        fontSize: '0.78rem',
                        fontWeight: 700
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                            <AlertTriangle size={18} color="#DC2626" style={{ flexShrink: 0 }} />
                            <span>
                                ERROR CRÍTICO CARGANDO VENTAS DE PEDIDOS ({balanceDate}): {salesLoadError}. Excel y Cierre de Día bloqueados para evitar faltantes falsos.
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={() => loadDailyData(true)}
                            style={{
                                padding: '0.4rem 0.85rem',
                                borderRadius: '6px',
                                border: 'none',
                                backgroundColor: '#DC2626',
                                color: '#FFFFFF',
                                fontWeight: 800,
                                fontSize: '0.74rem',
                                cursor: 'pointer',
                                display: 'inline-flex',
                                alignItems: 'center',
                                gap: '5px',
                                flexShrink: 0
                            }}
                        >
                            <RefreshCw size={13} />
                            <span>Reintentar carga de ventas</span>
                        </button>
                    </div>
                )}
                <div 
                    ref={tableScrollRef}
                    onScroll={handleTableScroll}
                    style={{ 
                        maxHeight: isFullscreen ? 'none' : 'calc(100vh - 210px)',
                        flex: isFullscreen ? 1 : undefined,
                        overflowX: 'auto', 
                        overflowY: 'auto',
                        position: 'relative',
                        WebkitOverflowScrolling: 'touch'
                    }}
                >
                    <table className="daily-balance-table" style={{ width: '100%', borderCollapse: 'separate', borderSpacing: 0, fontSize: '0.78rem', whiteSpace: 'nowrap' }}>
                        {/* Cabecera Aplanada a 1 Solo Nivel (32px) + Fila Conmutable de Filtros (SPEC.md §8.8.8, §8.8.9, §8.8.10) */}
                        <thead style={{ 
                            position: 'sticky', 
                            top: 0, 
                            zIndex: 40, 
                            backgroundColor: '#0F172A', 
                            color: '#F8FAFC',
                            boxShadow: isPanesFrozen ? '0 4px 10px -2px rgba(0, 0, 0, 0.25)' : 'none'
                        }}>
                            {/* Fila Canónica de Nombres de Columnas (32px de altura) con Drag & Drop y Tooltips Informativos */}
                            <tr style={{ height: '32px', fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.03em', borderBottom: isColumnFilterOpen ? '1px solid #1E293B' : '2px solid #334155' }}>
                                {/* Sticky A, B, C, D (Compacto o Tradicional) */}
                                {isCompactIdentification ? (
                                    <th 
                                        key="header-compact-id"
                                        data-sticky-last="true"
                                        style={{
                                            height: '32px',
                                            boxSizing: 'border-box',
                                            padding: '6px 8px',
                                            textAlign: 'left',
                                            width: '240px',
                                            minWidth: '240px',
                                            maxWidth: '240px',
                                            borderRight: '2px solid #334155',
                                            position: 'sticky',
                                            top: 0,
                                            left: isPanesFrozen ? 0 : undefined,
                                            zIndex: isPanesFrozen ? 55 : 45,
                                            backgroundColor: '#0F172A',
                                            boxShadow: isPanesFrozen ? '4px 0 10px -2px rgba(0,0,0,0.3)' : undefined,
                                            fontSize: '0.7rem',
                                            color: '#E2E8F0'
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                            <span>PRODUCTO & SKU</span>
                                            <span style={{ fontSize: '0.62rem', color: '#94A3B8', fontWeight: '500', textTransform: 'none' }}>Célula / Fecha</span>
                                        </div>
                                    </th>
                                ) : (
                                    <React.Fragment key="header-traditional-id">
                                        <th key="header-A" style={{ height: '32px', boxSizing: 'border-box', padding: '6px 8px', textAlign: 'center', width: '85px', minWidth: '85px', maxWidth: '85px', position: 'sticky', top: 0, left: isPanesFrozen ? 0 : undefined, zIndex: isPanesFrozen ? 55 : 45, backgroundColor: '#0F172A' }}>Fecha</th>
                                        <th 
                                            key="header-B" 
                                            onClick={() => setColumnSort(prev => prev?.colKey === 'id' ? (prev.direction === 'asc' ? { colKey: 'id', direction: 'desc' } : null) : { colKey: 'id', direction: 'asc' })}
                                            title="Clic para ordenar por ID Contable (1→999 / 999→1)"
                                            style={{ height: '32px', boxSizing: 'border-box', padding: '6px 6px', textAlign: 'center', width: '70px', minWidth: '70px', maxWidth: '70px', position: 'sticky', top: 0, left: isPanesFrozen ? '85px' : undefined, zIndex: isPanesFrozen ? 55 : 45, backgroundColor: '#0F172A', cursor: 'pointer', userSelect: 'none' }}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '3px' }}>
                                                <span style={{ color: columnSort?.colKey === 'id' ? '#34D399' : '#F8FAFC' }}>ID Prod</span>
                                                {columnSort?.colKey === 'id' && (
                                                    <span style={{ fontSize: '0.65rem', color: '#34D399', fontWeight: '900' }}>
                                                        {columnSort.direction === 'asc' ? '↑' : '↓'}
                                                    </span>
                                                )}
                                            </div>
                                        </th>
                                        <th 
                                            key="header-C"
                                            onClick={() => setCellColumnMode(prev => prev === 'collapsed' ? 'expanded' : 'collapsed')}
                                            title={isCellCollapsed ? "C: Célula colapsada (Clic para expandir nombre completo)" : "C: Célula (Clic para colapsar y maximizar espacio de datos)"}
                                            style={{ 
                                                height: '32px',
                                                boxSizing: 'border-box',
                                                padding: isCellCollapsed ? '6px 4px' : '6px 8px', 
                                                textAlign: isCellCollapsed ? 'center' : 'left', 
                                                width: isCellCollapsed ? '44px' : '130px', 
                                                minWidth: isCellCollapsed ? '44px' : '130px', 
                                                maxWidth: isCellCollapsed ? '44px' : '130px', 
                                                position: 'sticky', 
                                                top: 0, 
                                                left: isPanesFrozen ? '155px' : undefined, 
                                                zIndex: isPanesFrozen ? 55 : 45, 
                                                backgroundColor: '#0F172A', 
                                                cursor: 'pointer',
                                                userSelect: 'none',
                                                transition: 'all 0.2s ease'
                                            }}
                                        >
                                            {isCellCollapsed ? (
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '2px' }}>
                                                    <span style={{ fontSize: '0.68rem', fontWeight: '800', color: columnSort?.colKey === 'cell' || selectedCellsFilter.length > 0 ? '#34D399' : '#94A3B8' }}>C</span>
                                                    <span style={{ fontSize: '0.55rem', color: '#64748B' }}>▶</span>
                                                </div>
                                            ) : (
                                                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                                                    <span style={{ color: columnSort?.colKey === 'cell' || selectedCellsFilter.length > 0 ? '#34D399' : '#F8FAFC' }}>
                                                        Célula {columnSort?.colKey === 'cell' ? (columnSort.direction === 'asc' ? '↑' : '↓') : ''}
                                                    </span>
                                                    <span style={{ fontSize: '0.58rem', color: '#64748B' }} title="Colapsar célula">◀</span>
                                                </div>
                                            )}
                                        </th>
                                        <th 
                                            key="header-D"
                                            data-sticky-last="true"
                                            onClick={cycleProductSort}
                                            title="Clic 1: Ordenar A→Z • Clic 2: Ordenar Z→A • Clic 3: Padres (P) arriba A→Z y SKUs sueltos abajo"
                                            style={{ 
                                                height: '32px',
                                                boxSizing: 'border-box',
                                                padding: '6px 10px', 
                                                textAlign: 'left', 
                                                width: '330px', 
                                                minWidth: '330px', 
                                                maxWidth: '330px', 
                                                borderRight: '3px solid #64748B', 
                                                position: 'sticky', 
                                                top: 0, 
                                                left: isPanesFrozen ? (isCellCollapsed ? '199px' : '285px') : undefined, 
                                                zIndex: isPanesFrozen ? 55 : 45, 
                                                backgroundColor: '#0F172A', 
                                                boxShadow: isPanesFrozen ? '5px 0 14px -3px rgba(0,0,0,0.45)' : undefined,
                                                cursor: 'pointer',
                                                userSelect: 'none',
                                                transition: 'left 0.2s ease, width 0.2s ease'
                                            }}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '4px' }}>
                                                <span style={{ color: columnSort?.colKey === 'product' ? '#34D399' : '#F8FAFC' }}>Producto</span>
                                                <span style={{
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '2px',
                                                    fontSize: '0.60rem',
                                                    fontWeight: '800',
                                                    padding: '1px 5px',
                                                    borderRadius: '4px',
                                                    backgroundColor: columnSort?.colKey === 'product'
                                                        ? (columnSort.direction === 'parents_first' ? '#4F46E5' : 'rgba(16, 185, 129, 0.25)')
                                                        : 'rgba(255,255,255,0.08)',
                                                    color: columnSort?.colKey === 'product'
                                                        ? (columnSort.direction === 'parents_first' ? '#FFFFFF' : '#34D399')
                                                        : '#94A3B8',
                                                    textTransform: 'none'
                                                }}>
                                                    {columnSort?.colKey === 'product'
                                                        ? (columnSort.direction === 'asc' ? 'A→Z ↑' : columnSort.direction === 'desc' ? 'Z→A ↓' : 'P↑ A→Z')
                                                        : 'A↕Z'}
                                                </span>
                                            </div>
                                        </th>
                                    </React.Fragment>
                                )}

                                {/* Columnas E - X Reordenables por Drag & Drop con Tooltips Enriquecidos */}
                                {columnOrder.map((colKey, colIdx) => {
                                    const meta = COLUMN_METADATA[colKey];
                                    const isDragging = draggedCol === colKey;
                                    const isDragOver = dragOverCol === colKey;
                                    const isPianoDark = colIdx % 2 === 1;
                                    const hasRightBorder = colKey === 'G' || colKey === 'I' || colKey === 'J' || colKey === 'N' || colKey === 'R' || colKey === 'U' || colKey === 'W';
                                    const colWidth = getColWidth(colKey);

                                    return (
                                        <th
                                            key={`header-${colKey}`}
                                            draggable
                                            onDragStart={(e) => {
                                                closeInventoryHeaderTooltips();
                                                handleDragStart(e, colKey);
                                            }}
                                            onDragOver={(e) => handleDragOver(e, colKey)}
                                            onDrop={(e) => handleDrop(e, colKey)}
                                            onDragEnd={handleDragEnd}
                                            aria-label={meta ? `${meta.title} ${meta.sign}` : 'Columna de Balance Diario'}
                                            style={{
                                                height: '32px',
                                                boxSizing: 'border-box',
                                                position: 'sticky',
                                                top: 0,
                                                zIndex: 40,
                                                backgroundColor: isPianoDark ? '#1E293B' : '#0F172A',
                                                padding: colKey === 'U' ? '4px 4px' : '4px 8px',
                                                textAlign: 'right',
                                                color: meta?.color || '#F8FAFC',
                                                width: `${colWidth}px`,
                                                minWidth: `${colWidth}px`,
                                                maxWidth: `${colWidth}px`,
                                                borderRight: hasRightBorder ? '2px solid #334155' : '1px solid #1E293B',
                                                borderBottom: '1px solid #334155',
                                                cursor: 'grab',
                                                userSelect: 'none',
                                                opacity: isDragging ? 0.35 : 1,
                                                borderLeft: isDragOver ? '3px solid #10B981' : undefined
                                            }}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '3px' }}>
                                                <GripVertical size={10} color="#64748B" style={{ opacity: 0.6, flexShrink: 0 }} />
                                                {sheetMode === 'manual_edit' && canEditSheet && !closingRecord?.is_locked && isClearableBalanceColumn(colKey) && (
                                                    <button
                                                        type="button"
                                                        draggable={false}
                                                        onMouseDown={(e) => e.stopPropagation()}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            setPendingBatchKey(null);
                                                            setClearAllConfirmText('');
                                                            setColumnClearModal(colKey);
                                                        }}
                                                        title={`Limpiar o deshacer lotes de ${meta?.shortName || colKey} (${balanceDate})`}
                                                        style={{
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            padding: '2px 4px',
                                                            borderRadius: '4px',
                                                            border: '1px solid rgba(248, 113, 113, 0.45)',
                                                            backgroundColor: 'rgba(220, 38, 38, 0.18)',
                                                            color: '#FCA5A5',
                                                            cursor: 'pointer',
                                                            flexShrink: 0,
                                                        }}
                                                    >
                                                        <Trash2 size={10} strokeWidth={2.4} />
                                                    </button>
                                                )}
                                                {meta ? (
                                                    <InventoryHeaderTooltip meta={meta}>
                                                        <span style={{ fontSize: '0.69rem', fontWeight: '800', letterSpacing: '0.02em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                            {meta.shortName || meta.title || colKey}
                                                        </span>
                                                    </InventoryHeaderTooltip>
                                                ) : (
                                                    <span style={{ fontSize: '0.69rem', fontWeight: '800', letterSpacing: '0.02em', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                        {colKey}
                                                    </span>
                                                )}
                                                {(physicalDocsByCol[colKey]?.length || 0) > 0 && (() => {
                                                    const colDocs = physicalDocsByCol[colKey];
                                                    const tooltipDocs = colDocs
                                                        .map((d) => `${d.file_name} (${d.uploaded_by})`)
                                                        .join('\n');
                                                    return (
                                                        <button
                                                            type="button"
                                                            draggable={false}
                                                            onMouseDown={(e) => e.stopPropagation()}
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setSheetDocsModalCol(colKey);
                                                                setActiveSheetDocId(colDocs[0]?.id || null);
                                                            }}
                                                            title={`Planilla(s) escaneada(s) en ${meta?.shortName || colKey} (${balanceDate}):\n${tooltipDocs}\n\nHaz clic para ver o descargar`}
                                                            style={{
                                                                display: 'inline-flex',
                                                                alignItems: 'center',
                                                                gap: '2px',
                                                                padding: '1px 5px',
                                                                borderRadius: '4px',
                                                                border: '1px solid rgba(52, 211, 153, 0.5)',
                                                                backgroundColor: 'rgba(16, 185, 129, 0.2)',
                                                                color: '#6EE7B7',
                                                                fontSize: '0.6rem',
                                                                fontWeight: '800',
                                                                cursor: 'pointer',
                                                                flexShrink: 0,
                                                            }}
                                                        >
                                                            <FileText size={10} strokeWidth={2.4} />
                                                            {colDocs.length > 1 && <span>{colDocs.length}</span>}
                                                        </button>
                                                    );
                                                })()}
                                                {columnSort?.colKey === colKey && (
                                                    <span style={{ fontSize: '0.66rem', color: '#34D399', fontWeight: '900', flexShrink: 0 }}>
                                                        {columnSort.direction === 'asc' ? '↑' : '↓'}
                                                    </span>
                                                )}
                                            </div>

                                            {/* Tirador Interactivo de Redimensión por Arrastre (Opción 1 - Excel Col-Resize) */}
                                            <div
                                                className="col-resizer-handle"
                                                onMouseDown={(e) => handleResizeStart(e, colKey)}
                                                onClick={(e) => e.stopPropagation()}
                                                onDoubleClick={(e) => {
                                                    e.stopPropagation();
                                                    handleResetColWidth(colKey);
                                                }}
                                                title={`Arrastra para cambiar ancho (${colWidth}px) • Doble clic para reiniciar (95px)`}
                                                style={{
                                                    position: 'absolute',
                                                    top: 0,
                                                    right: 0,
                                                    bottom: 0,
                                                    width: '6px',
                                                    cursor: 'col-resize',
                                                    zIndex: 50,
                                                    userSelect: 'none'
                                                }}
                                            />
                                        </th>
                                    );
                                })}

                                {/* Columnas de Margen de Desplazamiento Derecho (Overscroll Buffer Columns _B1.._B8) */}
                                {OVERSCROLL_BUFFER_COLS.map((bCol, bIdx) => (
                                    <th
                                        key={`header-buffer-${bCol}`}
                                        title="Columna de margen de desplazamiento: Sigue desplazándote a la derecha (→ o barra horizontal) para acercar las últimas columnas junto al nombre del SKU"
                                        style={{
                                            height: '32px',
                                            boxSizing: 'border-box',
                                            position: 'sticky',
                                            top: 0,
                                            zIndex: 40,
                                            backgroundColor: bIdx % 2 === 1 ? '#1E293B' : '#0F172A',
                                            padding: '4px 8px',
                                            textAlign: 'center',
                                            color: '#475569',
                                            width: `${OVERSCROLL_COL_WIDTH}px`,
                                            minWidth: `${OVERSCROLL_COL_WIDTH}px`,
                                            maxWidth: `${OVERSCROLL_COL_WIDTH}px`,
                                            borderRight: '1px dashed #334155',
                                            borderBottom: '1px solid #334155',
                                            fontSize: '0.65rem',
                                            fontWeight: '700',
                                            userSelect: 'none'
                                        }}
                                    >
                                        ·
                                    </th>
                                ))}
                            </tr>

                            {/* FILA DE FILTROS Y ORDENAMIENTO DE ALTO CONTRASTE WCAG AAA (34px) (SPEC.md §8.8.9) */}
                            {isColumnFilterOpen && (
                                <tr style={{ height: '34px', backgroundColor: '#E2E8F0', borderBottom: '2px solid #94A3B8' }}>
                                    {/* Identificación A-D Filtros */}
                                    {isCompactIdentification ? (
                                        <th
                                            key="filter-compact-id"
                                            style={{
                                                height: '34px',
                                                padding: '3px 6px',
                                                position: 'sticky',
                                                top: '32px',
                                                left: isPanesFrozen ? 0 : undefined,
                                                zIndex: isPanesFrozen ? 55 : 45,
                                                backgroundColor: '#E2E8F0',
                                                borderRight: '2px solid #94A3B8'
                                            }}
                                        >
                                            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', width: '100%', height: '26px' }}>
                                                <div style={{ position: 'relative', flex: 1, height: '26px', display: 'flex', alignItems: 'center' }}>
                                                    <input
                                                        type="text"
                                                        placeholder="Buscar prod / #ID..."
                                                        value={columnFilters['product'] || ''}
                                                        onChange={e => setColumnFilters(prev => ({ ...prev, product: e.target.value }))}
                                                        style={{
                                                            width: '100%',
                                                            height: '26px',
                                                            backgroundColor: columnFilters['product'] ? '#ECFDF5' : '#FFFFFF',
                                                            border: columnFilters['product'] ? '1.5px solid #059669' : '1.5px solid #94A3B8',
                                                            borderRadius: '6px',
                                                            padding: '2px 22px 2px 7px',
                                                            fontSize: '0.72rem',
                                                            fontWeight: '700',
                                                            color: '#0F172A',
                                                            outline: 'none',
                                                            boxSizing: 'border-box'
                                                        }}
                                                    />
                                                    {columnFilters['product'] && (
                                                        <button
                                                            type="button"
                                                            onClick={() => setColumnFilters(prev => ({ ...prev, product: '' }))}
                                                            style={{ position: 'absolute', right: '4px', background: 'none', border: 'none', color: '#475569', cursor: 'pointer', padding: 0, display: 'flex' }}
                                                        >
                                                            <X size={12} strokeWidth={2.5} />
                                                        </button>
                                                    )}
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        const rect = (e.currentTarget.parentElement as HTMLElement)?.getBoundingClientRect() || e.currentTarget.getBoundingClientRect();
                                                        setActiveFilterPopover(prev => (prev?.colKey === 'product' ? null : { colKey: 'product', anchorRect: rect }));
                                                    }}
                                                    title="Ordenar Padres A→Z / Filtrar Padres (P) o Hijos (H)"
                                                    style={{
                                                        height: '26px',
                                                        padding: '0 6px',
                                                        borderRadius: '6px',
                                                        border: (hierarchyFilter !== 'ALL' || selectedUnitFilter !== 'ALL' || columnSort?.colKey === 'product') ? '1.5px solid #059669' : '1.5px solid #94A3B8',
                                                        backgroundColor: (hierarchyFilter !== 'ALL' || selectedUnitFilter !== 'ALL' || columnSort?.colKey === 'product') ? '#059669' : '#FFFFFF',
                                                        color: (hierarchyFilter !== 'ALL' || selectedUnitFilter !== 'ALL' || columnSort?.colKey === 'product') ? '#FFFFFF' : '#0F172A',
                                                        fontSize: '0.66rem',
                                                        fontWeight: '800',
                                                        cursor: 'pointer',
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '2px',
                                                        flexShrink: 0
                                                    }}
                                                >
                                                    <span>{hierarchyFilter === 'PARENTS_ONLY' ? 'P' : hierarchyFilter === 'CHILDREN_ONLY' ? 'H' : 'A-Z'}</span>
                                                    <ChevronDown size={11} strokeWidth={2.5} />
                                                </button>
                                            </div>
                                        </th>
                                    ) : (
                                        <React.Fragment key="filter-traditional-id">
                                            {/* A: Botón Maestro Limpiar Todo / Contador */}
                                            <th key="filter-A" style={{ height: '34px', width: '85px', minWidth: '85px', maxWidth: '85px', boxSizing: 'border-box', padding: '3px 4px', position: 'sticky', top: '32px', left: isPanesFrozen ? 0 : undefined, zIndex: isPanesFrozen ? 55 : 45, backgroundColor: '#E2E8F0' }}>
                                                {activeFilterCount > 0 ? (
                                                    <button
                                                        type="button"
                                                        onClick={clearAllColumnFilters}
                                                        title="Quitar todos los filtros y ordenamientos activos"
                                                        style={{
                                                            width: '100%',
                                                            height: '26px',
                                                            backgroundColor: '#DC2626',
                                                            border: '1.5px solid #B91C1C',
                                                            borderRadius: '6px',
                                                            color: '#FFFFFF',
                                                            fontSize: '0.67rem',
                                                            fontWeight: '800',
                                                            cursor: 'pointer',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            gap: '3px',
                                                            boxShadow: '0 1px 2px rgba(220, 38, 38, 0.25)'
                                                        }}
                                                    >
                                                        <X size={11} strokeWidth={2.8} />
                                                        <span>Limpiar ({activeFilterCount})</span>
                                                    </button>
                                                ) : (
                                                    <div
                                                        title="Total de familias visibles"
                                                        style={{
                                                            width: '100%',
                                                            height: '26px',
                                                            backgroundColor: '#F8FAFC',
                                                            border: '1px solid #CBD5E1',
                                                            borderRadius: '6px',
                                                            color: '#334155',
                                                            fontSize: '0.67rem',
                                                            fontWeight: '800',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center'
                                                        }}
                                                    >
                                                        {displayedFamilies.length} fam.
                                                    </div>
                                                )}
                                            </th>

                                            {/* B: ID Producto (Input Alto Contraste + Popover Orden/Rango) */}
                                            <th key="filter-B" style={{ height: '34px', width: '70px', minWidth: '70px', maxWidth: '70px', boxSizing: 'border-box', padding: '3px 4px', position: 'sticky', top: '32px', left: isPanesFrozen ? '85px' : undefined, zIndex: isPanesFrozen ? 55 : 45, backgroundColor: '#E2E8F0' }}>
                                                <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '100%', height: '26px' }}>
                                                    <input
                                                        type="text"
                                                        placeholder="#ID"
                                                        value={columnFilters['id'] || ''}
                                                        onChange={e => setColumnFilters(prev => ({ ...prev, id: e.target.value }))}
                                                        title="Filtrar por #ID exacto (ej: 15), varios (1, 5) o rango (1..50). Pulsa ▾ para ordenar 1→999 o 999→1."
                                                        style={{
                                                            width: '100%',
                                                            height: '26px',
                                                            backgroundColor: (columnFilters['id'] || columnSort?.colKey === 'id') ? '#ECFDF5' : '#FFFFFF',
                                                            border: (columnFilters['id'] || columnSort?.colKey === 'id') ? '1.5px solid #059669' : '1.5px solid #94A3B8',
                                                            borderRadius: '6px',
                                                            padding: '2px 16px 2px 5px',
                                                            fontSize: '0.71rem',
                                                            fontWeight: '800',
                                                            color: '#0F172A',
                                                            outline: 'none',
                                                            textAlign: 'center',
                                                            boxSizing: 'border-box'
                                                        }}
                                                    />
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            const rect = (e.currentTarget.parentElement as HTMLElement)?.getBoundingClientRect() || e.currentTarget.getBoundingClientRect();
                                                            setActiveFilterPopover(prev => (prev?.colKey === 'id' ? null : { colKey: 'id', anchorRect: rect }));
                                                        }}
                                                        title="Ordenar por ID (1→999 / 999→1) o elegir rango"
                                                        style={{
                                                            position: 'absolute',
                                                            right: '2px',
                                                            width: '14px',
                                                            height: '22px',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            background: 'transparent',
                                                            border: 'none',
                                                            color: (columnFilters['id'] || columnSort?.colKey === 'id') ? '#047857' : '#334155',
                                                            cursor: 'pointer',
                                                            padding: 0
                                                        }}
                                                    >
                                                        <ChevronDown size={11} strokeWidth={2.5} />
                                                    </button>
                                                </div>
                                            </th>

                                            {/* C: Célula (Selector Visual 1-Clic sin Digitar + Orden por Célula) */}
                                            <th key="filter-C" style={{ height: '34px', width: isCellCollapsed ? '44px' : '130px', minWidth: isCellCollapsed ? '44px' : '130px', maxWidth: isCellCollapsed ? '44px' : '130px', boxSizing: 'border-box', padding: '3px 4px', position: 'sticky', top: '32px', left: isPanesFrozen ? '155px' : undefined, zIndex: isPanesFrozen ? 55 : 45, backgroundColor: '#E2E8F0' }}>
                                                <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '100%', height: '26px' }}>
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            const rect = e.currentTarget.getBoundingClientRect();
                                                            setActiveFilterPopover(prev => (prev?.colKey === 'cell' ? null : { colKey: 'cell', anchorRect: rect }));
                                                        }}
                                                        title="Clic para elegir Célula(s) sin digitar u ordenar por Célula (A→Z)"
                                                        style={{
                                                            width: '100%',
                                                            height: '26px',
                                                            backgroundColor: (selectedCellsFilter.length > 0 || columnSort?.colKey === 'cell') ? '#ECFDF5' : '#FFFFFF',
                                                            border: (selectedCellsFilter.length > 0 || columnSort?.colKey === 'cell') ? '1.5px solid #059669' : '1.5px solid #94A3B8',
                                                            borderRadius: '6px',
                                                            padding: isCellCollapsed ? '0 2px' : '0 6px',
                                                            fontSize: '0.71rem',
                                                            fontWeight: '800',
                                                            color: (selectedCellsFilter.length > 0 || columnSort?.colKey === 'cell') ? '#065F46' : '#0F172A',
                                                            cursor: 'pointer',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: isCellCollapsed ? 'center' : 'space-between',
                                                            gap: '3px',
                                                            boxSizing: 'border-box',
                                                            overflow: 'hidden'
                                                        }}
                                                    >
                                                        {isCellCollapsed ? (
                                                            <span>{selectedCellsFilter.length > 0 ? selectedCellsFilter.length : '▾'}</span>
                                                        ) : (
                                                            <>
                                                                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                                                                    {selectedCellsFilter.length === 0
                                                                        ? (columnSort?.colKey === 'cell' ? `Célula (${columnSort.direction === 'asc' ? 'A→Z' : 'Z→A'})` : 'Todas las células')
                                                                        : selectedCellsFilter.length === 1
                                                                            ? (cellOptionsWithCounts.find(c => c.value === selectedCellsFilter[0])?.label || selectedCellsFilter[0])
                                                                            : `${selectedCellsFilter.length} células`}
                                                                </span>
                                                                <ChevronDown size={12} strokeWidth={2.5} style={{ flexShrink: 0 }} />
                                                            </>
                                                        )}
                                                    </button>
                                                    {selectedCellsFilter.length > 0 && !isCellCollapsed && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setSelectedCellsFilter([]);
                                                            }}
                                                            title="Mostrar todas las células"
                                                            style={{
                                                                position: 'absolute',
                                                                right: '18px',
                                                                background: 'none',
                                                                border: 'none',
                                                                color: '#047857',
                                                                cursor: 'pointer',
                                                                padding: 0,
                                                                display: 'flex'
                                                            }}
                                                        >
                                                            <X size={11} strokeWidth={2.5} />
                                                        </button>
                                                    )}
                                                </div>
                                            </th>

                                            {/* D: Producto (Buscador Alto Contraste + Botón Orden A-Z + Popover Jerarquía P/H y Unidad) */}
                                            <th key="filter-D" style={{ height: '34px', width: '330px', minWidth: '330px', maxWidth: '330px', boxSizing: 'border-box', padding: '3px 8px', position: 'sticky', top: '32px', left: isPanesFrozen ? (isCellCollapsed ? '199px' : '285px') : undefined, zIndex: isPanesFrozen ? 55 : 45, backgroundColor: '#E2E8F0', borderRight: '3px solid #94A3B8', boxShadow: isPanesFrozen ? '5px 0 14px -3px rgba(15, 23, 42, 0.16)' : undefined }}>
                                                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', width: '100%', height: '26px' }}>
                                                    <div style={{ position: 'relative', flex: 1, height: '26px', display: 'flex', alignItems: 'center' }}>
                                                        <input
                                                            type="text"
                                                            placeholder="Buscar producto..."
                                                            value={columnFilters['product'] || ''}
                                                            onChange={e => setColumnFilters(prev => ({ ...prev, product: e.target.value }))}
                                                            style={{
                                                                width: '100%',
                                                                height: '26px',
                                                                backgroundColor: columnFilters['product'] ? '#ECFDF5' : '#FFFFFF',
                                                                border: columnFilters['product'] ? '1.5px solid #059669' : '1.5px solid #94A3B8',
                                                                borderRadius: '6px',
                                                                padding: '2px 20px 2px 7px',
                                                                fontSize: '0.72rem',
                                                                fontWeight: '700',
                                                                color: '#0F172A',
                                                                outline: 'none',
                                                                boxSizing: 'border-box'
                                                            }}
                                                        />
                                                        {columnFilters['product'] && (
                                                            <button
                                                                type="button"
                                                                onClick={() => setColumnFilters(prev => ({ ...prev, product: '' }))}
                                                                title="Limpiar texto de producto"
                                                                style={{ position: 'absolute', right: '4px', background: 'none', border: 'none', color: '#475569', cursor: 'pointer', padding: 0, display: 'flex' }}
                                                            >
                                                                <X size={12} strokeWidth={2.5} />
                                                            </button>
                                                        )}
                                                    </div>

                                                    {/* Botón 3-Clics Orden Alfabético: 1) A→Z, 2) Z→A, 3) Padres [P] arriba A→Z + Sueltos abajo */}
                                                    <button
                                                        type="button"
                                                        onClick={cycleProductSort}
                                                        title="Clic 1: Ordenar A→Z • Clic 2: Ordenar Z→A • Clic 3: Padres (P) arriba A→Z (sin expandir) y SKUs sueltos abajo"
                                                        style={{
                                                            height: '26px',
                                                            padding: '0 6px',
                                                            borderRadius: '6px',
                                                            border: columnSort?.colKey === 'product'
                                                                ? (columnSort.direction === 'parents_first' ? '1.5px solid #4F46E5' : '1.5px solid #059669')
                                                                : '1.5px solid #94A3B8',
                                                            backgroundColor: columnSort?.colKey === 'product'
                                                                ? (columnSort.direction === 'parents_first' ? '#4F46E5' : '#059669')
                                                                : '#FFFFFF',
                                                            color: columnSort?.colKey === 'product' ? '#FFFFFF' : '#0F172A',
                                                            fontSize: '0.66rem',
                                                            fontWeight: '800',
                                                            cursor: 'pointer',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            gap: '2px',
                                                            flexShrink: 0
                                                        }}
                                                    >
                                                        {columnSort?.colKey === 'product' && columnSort.direction === 'parents_first' ? (
                                                            <span style={{ fontSize: '0.64rem', fontWeight: '900', letterSpacing: '0.01em' }}>P↑</span>
                                                        ) : columnSort?.colKey === 'product' && columnSort.direction === 'desc' ? (
                                                            <ArrowDownZA size={13} strokeWidth={2.4} />
                                                        ) : (
                                                            <ArrowUpAZ size={13} strokeWidth={2.4} />
                                                        )}
                                                    </button>

                                                    {/* Botón Popover Jerarquía (Padres P / Hijos H / Independientes / Unidad) */}
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            const rect = (e.currentTarget.parentElement as HTMLElement)?.getBoundingClientRect() || e.currentTarget.getBoundingClientRect();
                                                            setActiveFilterPopover(prev => (prev?.colKey === 'product' ? null : { colKey: 'product', anchorRect: rect }));
                                                        }}
                                                        title="Filtrar por Jerarquía (Solo Padres P, Con Hijos H, Independientes) o por Unidad de Medida"
                                                        style={{
                                                            height: '26px',
                                                            padding: '0 5px',
                                                            borderRadius: '6px',
                                                            border: (hierarchyFilter !== 'ALL' || selectedUnitFilter !== 'ALL') ? '1.5px solid #059669' : '1.5px solid #94A3B8',
                                                            backgroundColor: (hierarchyFilter !== 'ALL' || selectedUnitFilter !== 'ALL') ? '#ECFDF5' : '#FFFFFF',
                                                            color: (hierarchyFilter !== 'ALL' || selectedUnitFilter !== 'ALL') ? '#065F46' : '#0F172A',
                                                            fontSize: '0.66rem',
                                                            fontWeight: '800',
                                                            cursor: 'pointer',
                                                            display: 'inline-flex',
                                                            alignItems: 'center',
                                                            gap: '2px',
                                                            flexShrink: 0
                                                        }}
                                                    >
                                                        {hierarchyFilter === 'PARENTS_ONLY' && <span style={{ backgroundColor: '#4F46E5', color: '#FFF', padding: '0 3px', borderRadius: '3px', fontSize: '0.60rem' }}>P</span>}
                                                        {hierarchyFilter === 'CHILDREN_ONLY' && <span style={{ backgroundColor: '#0D7A57', color: '#FFF', padding: '0 3px', borderRadius: '3px', fontSize: '0.60rem' }}>H</span>}
                                                        {hierarchyFilter === 'INDEPENDENTS_ONLY' && <span style={{ backgroundColor: '#475569', color: '#FFF', padding: '0 3px', borderRadius: '3px', fontSize: '0.60rem' }}>1:1</span>}
                                                        {selectedUnitFilter !== 'ALL' && <span style={{ fontSize: '0.62rem' }}>{selectedUnitFilter}</span>}
                                                        <ChevronDown size={11} strokeWidth={2.5} />
                                                    </button>
                                                </div>
                                            </th>
                                        </React.Fragment>
                                    )}

                                    {/* Filtros numéricos E..X de Alto Contraste WCAG AAA con Ordenamiento Mayor/Menor y Presets 1-Clic */}
                                    {columnOrder.map((colKey, colIdx) => {
                                        const filterVal = columnFilters[colKey] || '';
                                        const isActive = filterVal.trim().length > 0;
                                        const isSorted = columnSort?.colKey === colKey;
                                        const isPianoDark = colIdx % 2 === 1;
                                        const hasRightBorder = colKey === 'G' || colKey === 'I' || colKey === 'J' || colKey === 'N' || colKey === 'R' || colKey === 'U' || colKey === 'W';
                                        const isMenuOpen = activeFilterPopover?.colKey === colKey;
                                        const colWidth = getColWidth(colKey);

                                        return (
                                            <th
                                                key={`filter-${colKey}`}
                                                style={{
                                                    height: '34px',
                                                    width: `${colWidth}px`,
                                                    minWidth: `${colWidth}px`,
                                                    maxWidth: `${colWidth}px`,
                                                    padding: '3px 4px',
                                                    position: 'sticky',
                                                    top: '32px',
                                                    zIndex: 40,
                                                    backgroundColor: isPianoDark ? '#CBD5E1' : '#E2E8F0',
                                                    borderRight: hasRightBorder ? '2px solid #64748B' : '1px solid #CBD5E1'
                                                }}
                                            >
                                                <div style={{ position: 'relative', display: 'flex', alignItems: 'center', width: '100%', height: '26px' }}>
                                                    {isSorted && (
                                                        <span
                                                            title={`Ordenado ${columnSort?.direction === 'asc' ? 'Menor a Mayor (↑)' : 'Mayor a Menor (↓)'}`}
                                                            style={{
                                                                position: 'absolute',
                                                                left: '4px',
                                                                fontSize: '0.66rem',
                                                                fontWeight: '900',
                                                                color: '#047857',
                                                                pointerEvents: 'none'
                                                            }}
                                                        >
                                                            {columnSort?.direction === 'asc' ? '↑' : '↓'}
                                                        </span>
                                                    )}
                                                    <input
                                                        type="text"
                                                        placeholder="Filtrar..."
                                                        value={filterVal}
                                                        onChange={e => setColumnFilters(prev => ({ ...prev, [colKey]: e.target.value }))}
                                                        title={`Columna ${colKey}: Escribe (>0, =0, 10..50) o pulsa ▾ para Ordenar de Mayor a Menor / Menor a Mayor y elegir filtros en 1 clic`}
                                                        style={{
                                                            width: '100%',
                                                            height: '26px',
                                                            backgroundColor: (isActive || isSorted) ? '#ECFDF5' : '#FFFFFF',
                                                            border: (isActive || isSorted) ? '1.5px solid #059669' : (isMenuOpen ? '1.5px solid #0284C7' : '1.5px solid #94A3B8'),
                                                            borderRadius: '6px',
                                                            padding: isActive ? '2px 28px 2px 6px' : '2px 18px 2px 6px',
                                                            fontSize: '0.70rem',
                                                            fontWeight: (isActive || isSorted) ? '800' : '700',
                                                            color: (isActive || isSorted) ? '#065F46' : '#0F172A',
                                                            outline: 'none',
                                                            textAlign: 'right',
                                                            fontVariantNumeric: 'tabular-nums',
                                                            boxSizing: 'border-box'
                                                        }}
                                                    />

                                                    {/* Botón rápido para limpiar filtro activo */}
                                                    {isActive && (
                                                        <button
                                                            type="button"
                                                            onClick={(e) => {
                                                                e.stopPropagation();
                                                                setColumnFilters(prev => {
                                                                    const next = { ...prev };
                                                                    delete next[colKey];
                                                                    return next;
                                                                });
                                                            }}
                                                            title="Limpiar filtro"
                                                            style={{
                                                                position: 'absolute',
                                                                right: '16px',
                                                                width: '13px',
                                                                height: '13px',
                                                                display: 'flex',
                                                                alignItems: 'center',
                                                                justifyContent: 'center',
                                                                background: 'transparent',
                                                                border: 'none',
                                                                color: '#047857',
                                                                cursor: 'pointer',
                                                                padding: 0
                                                            }}
                                                        >
                                                            <X size={11} strokeWidth={2.5} />
                                                        </button>
                                                    )}

                                                    {/* Botón desplegable para abrir popover con Ordenamiento y Opciones */}
                                                    <button
                                                        type="button"
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            const rect = (e.currentTarget.parentElement as HTMLElement)?.getBoundingClientRect() || e.currentTarget.getBoundingClientRect();
                                                            setActiveFilterPopover(prev => (prev?.colKey === colKey ? null : { colKey, anchorRect: rect }));
                                                        }}
                                                        title={`Opciones de ordenamiento y filtro para Columna ${colKey}`}
                                                        style={{
                                                            position: 'absolute',
                                                            right: '2px',
                                                            width: '15px',
                                                            height: '22px',
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'center',
                                                            background: isMenuOpen ? '#E0F2FE' : 'transparent',
                                                            border: 'none',
                                                            color: (isActive || isSorted) ? '#047857' : (isMenuOpen ? '#0284C7' : '#334155'),
                                                            cursor: 'pointer',
                                                            padding: 0,
                                                            borderRadius: '4px'
                                                        }}
                                                    >
                                                        <ChevronDown size={12} strokeWidth={2.5} />
                                                    </button>
                                                </div>
                                            </th>
                                        );
                                    })}

                                    {/* Columnas de Margen de Desplazamiento Derecho en Fila de Filtros */}
                                    {OVERSCROLL_BUFFER_COLS.map((bCol, bIdx) => (
                                        <th
                                            key={`filter-buffer-${bCol}`}
                                            style={{
                                                height: '34px',
                                                width: `${OVERSCROLL_COL_WIDTH}px`,
                                                minWidth: `${OVERSCROLL_COL_WIDTH}px`,
                                                maxWidth: `${OVERSCROLL_COL_WIDTH}px`,
                                                padding: '3px 4px',
                                                position: 'sticky',
                                                top: '32px',
                                                zIndex: 40,
                                                backgroundColor: bIdx % 2 === 1 ? '#CBD5E1' : '#E2E8F0',
                                                borderRight: '1px dashed #94A3B8'
                                            }}
                                        />
                                    ))}
                                </tr>
                            )}
                        </thead>

                        {/* Cuerpo de Datos con Jerarquía Padre - Hijo */}
                        <tbody>
                            {loading ? (
                                <tr>
                                    <td colSpan={(isCompactIdentification ? 21 : 24) + OVERSCROLL_BUFFER_COLS.length} style={{ textAlign: 'center', padding: '3.5rem', color: '#64748B' }}>
                                        <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '0.75rem' }}>
                                            <AntigravityDotsSpinner size="md" color="primary" label="Consolidando sábanas operativas" />
                                            <span style={{ fontWeight: '700', fontSize: '0.88rem' }}>Consolidando sábanas operativas de turno...</span>
                                        </div>
                                    </td>
                                </tr>
                            ) : displayedFamilies.length === 0 ? (
                                <tr>
                                    <td colSpan={(isCompactIdentification ? 21 : 24) + OVERSCROLL_BUFFER_COLS.length} style={{ textAlign: 'center', padding: '3.5rem', color: '#94A3B8' }}>
                                        <Package size={32} strokeWidth={1.5} style={{ margin: '0 auto 0.5rem', opacity: 0.6 }} />
                                        <div style={{ fontWeight: '700', color: '#475569', fontSize: '0.9rem' }}>No se encontraron productos activos con los filtros seleccionados</div>
                                        <p style={{ fontSize: '0.75rem', marginTop: '0.2rem' }}>Verifica el término de búsqueda o selecciona otra célula de trabajo.</p>
                                    </td>
                                </tr>
                            ) : (
                                displayedFamilies.map((family, idx) => {
                                    const isAlternate = idx % 2 === 1;
                                    const isCollapsed = isSearchActive
                                        ? (collapsedFamilies[family.id] === true)
                                        : (collapsedFamilies[family.id] !== false);

                                    if (family.isParent) {
                                        return (
                                            <React.Fragment key={`family-${family.id}`}>
                                                {/* Fila Padre Resaltada (Consolidado Maestro de Familia) */}
                                                {renderRow(family.consolidated, `parent-${family.id}`, {
                                                    isParent: true,
                                                    isCollapsed,
                                                    onToggle: () => toggleFamily(family.id),
                                                    childCount: family.children.length + 1,
                                                    isAlternate
                                                })}

                                                {/* Filas Hijas (si está expandido) */}
                                                {!isCollapsed && (
                                                    <>
                                                        {/* Desglose de presentación base fija (siempre visible y editable como en fila 106 de Excel) */}
                                                        {renderRow({
                                                            ...family.parent,
                                                            colD_productName: `${family.parent.colD_productName} (Base / Estándar)`
                                                        }, `child-base-${family.parent.productId}`, {
                                                            isChild: true,
                                                            isBaseChild: true,
                                                            isAlternate: false
                                                        })}
                                                        {family.children.map((child, chIdx) => 
                                                            renderRow(child, `child-${child.productId}`, {
                                                                isChild: true,
                                                                isBaseChild: false,
                                                                isAlternate: chIdx % 2 === 1
                                                            })
                                                        )}
                                                    </>
                                                )}
                                            </React.Fragment>
                                        );
                                    }

                                    // Producto independiente sin hijos
                                    return renderRow(family.parent, `standalone-${family.id}`, {
                                        isAlternate
                                    });
                                })
                            )}
                        </tbody>

                        {/* Fila Fija de Totales Consolidada (∑ 24 Columnas Lean) */}
                        <tfoot style={{
                            position: 'sticky',
                            bottom: 0,
                            zIndex: 30,
                            backgroundColor: '#0F172A',
                            color: '#F8FAFC',
                            boxShadow: isPanesFrozen ? '0 -4px 10px -2px rgba(0, 0, 0, 0.25)' : undefined
                        }}>
                            <tr style={{ fontWeight: '900', fontSize: '0.78rem' }}>
                                {/* Sticky Cols A-D */}
                                <td
                                    key="total-id"
                                    colSpan={isCompactIdentification ? 1 : 4}
                                    style={{
                                        padding: '7px 10px',
                                        textAlign: 'left',
                                        backgroundColor: '#0F172A',
                                        color: '#F8FAFC',
                                        borderRight: '3px solid #64748B',
                                        borderTop: '2px solid #334155',
                                        position: 'sticky',
                                        left: isPanesFrozen ? 0 : undefined,
                                        bottom: 0,
                                        zIndex: isPanesFrozen ? 35 : 25,
                                        boxShadow: isPanesFrozen ? '5px 0 14px -3px rgba(0,0,0,0.45)' : undefined,
                                        width: isCompactIdentification ? '240px' : (isCellCollapsed ? '529px' : '615px'),
                                        minWidth: isCompactIdentification ? '240px' : (isCellCollapsed ? '529px' : '615px'),
                                        maxWidth: isCompactIdentification ? '240px' : (isCellCollapsed ? '529px' : '615px'),
                                        boxSizing: 'border-box',
                                    }}
                                >
                                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                                        <span style={{ letterSpacing: '0.04em', textTransform: 'uppercase', fontSize: '0.72rem', color: '#E2E8F0' }}>
                                            TOTAL ({displayedFamilies.length} FAMILIAS)
                                        </span>
                                        <span style={{ fontSize: '0.62rem', color: '#94A3B8', fontWeight: '700' }}>
                                            {totalActiveSkusCount} SKUs
                                        </span>
                                    </div>
                                </td>

                                {/* Totales Numéricos Dinámicos Mapeados según columnOrder (SPEC.md §8.8.10) */}
                                {columnOrder.map((colKey, colIdx) => {
                                    const meta = COLUMN_METADATA[colKey];
                                    const isPianoDark = colIdx % 2 === 1;
                                    const hasRightBorder = colKey === 'G' || colKey === 'I' || colKey === 'J' || colKey === 'N' || colKey === 'R' || colKey === 'U' || colKey === 'W';
                                    const decimals = 2;
                                    const colWidth = getColWidth(colKey);

                                    // Totales S unificados con el resto de columnas

                                    const totalVal = (columnTotals as Record<string, number>)[`total${colKey}`] ?? 0;

                                    return (
                                        <td
                                            key={`total-${colKey}`}
                                            style={{
                                                position: 'sticky',
                                                bottom: 0,
                                                zIndex: 30,
                                                backgroundColor: isPianoDark ? '#1E293B' : '#0F172A',
                                                padding: colKey === 'U' ? '6px 4px' : '6px 8px',
                                                textAlign: 'right',
                                                color: meta?.color || '#F8FAFC',
                                                width: `${colWidth}px`,
                                                minWidth: `${colWidth}px`,
                                                maxWidth: `${colWidth}px`,
                                                borderTop: '2px solid #334155',
                                                borderRight: hasRightBorder ? '2px solid #334155' : undefined
                                            }}
                                        >
                                            {renderNumericCell(totalVal, decimals)}
                                        </td>
                                    );
                                })}

                                {/* Columnas de Margen de Desplazamiento Derecho en Pie de Totales */}
                                {OVERSCROLL_BUFFER_COLS.map((bCol, bIdx) => (
                                    <td
                                        key={`total-buffer-${bCol}`}
                                        style={{
                                            position: 'sticky',
                                            bottom: 0,
                                            zIndex: 30,
                                            backgroundColor: bIdx % 2 === 1 ? '#1E293B' : '#0F172A',
                                            padding: '6px 8px',
                                            textAlign: 'center',
                                            color: '#475569',
                                            width: `${OVERSCROLL_COL_WIDTH}px`,
                                            minWidth: `${OVERSCROLL_COL_WIDTH}px`,
                                            maxWidth: `${OVERSCROLL_COL_WIDTH}px`,
                                            borderTop: '2px solid #334155',
                                            borderRight: '1px dashed #334155'
                                        }}
                                    >
                                        <span style={{ color: '#475569', fontSize: '0.68rem' }}>·</span>
                                    </td>
                                ))}
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </div>

            {/* BARRA DE ESTADO INFORMATIVA CONTINUA */}
            <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                padding: '0.6rem 1rem',
                backgroundColor: '#FFFFFF',
                borderRadius: '10px',
                border: '1px solid #E2E8F0',
                boxShadow: '0 1px 3px rgba(0,0,0,0.04)',
                flexWrap: 'wrap',
                gap: '0.75rem',
                fontSize: '0.78rem',
                color: '#64748B'
            }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '0.85rem' }}>
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                        <span style={{ width: '8px', height: '8px', borderRadius: '50%', backgroundColor: '#10B981', display: 'inline-block' }} />
                        <span>Modo: <strong style={{ color: '#0F172A' }}>Vista Continua (100% en Pantalla)</strong></span>
                    </span>
                    <div style={{ height: '14px', width: '1px', backgroundColor: '#CBD5E1' }} />
                    <span>
                        Mostrando <strong style={{ color: '#0F172A' }}>{displayedFamilies.length}</strong> familias ({totalActiveSkusCount} SKUs activos) {onlyWithMovement ? 'con movimiento hoy' : 'del catálogo activo'}
                    </span>
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: '0.75rem', fontSize: '0.74rem', color: '#94A3B8' }}>
                    <span>Tip: Usa <strong style={{ color: '#64748B' }}>Ctrl + F</strong> para búsqueda rápida en toda la sábana</span>
                </div>
            </div>

            {/* MODAL VISOR DE PLANILLAS ESCANEADAS POR COLUMNA (ESCENARIO 589) */}
            {sheetDocsModalCol && (() => {
                const colDocs = physicalDocsByCol[sheetDocsModalCol] || [];
                const activeDoc = colDocs.find((d) => d.id === activeSheetDocId) || colDocs[0] || null;
                const colMeta = COLUMN_METADATA[sheetDocsModalCol];
                const isPdf = Boolean(
                    activeDoc &&
                        (activeDoc.mime_type?.includes('pdf') ||
                            activeDoc.file_name.toLowerCase().endsWith('.pdf'))
                );
                const isImg = Boolean(
                    activeDoc &&
                        (activeDoc.mime_type?.startsWith('image/') ||
                            /\.(png|jpe?g|webp|gif)$/i.test(activeDoc.file_name))
                );
                return (
                    <div
                        onClick={() => setSheetDocsModalCol(null)}
                        style={{
                            position: 'fixed',
                            inset: 0,
                            zIndex: 10000,
                            backgroundColor: 'rgba(15, 23, 42, 0.78)',
                            backdropFilter: 'blur(3px)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '1.25rem',
                        }}
                    >
                        <div
                            onClick={(e) => e.stopPropagation()}
                            style={{
                                width: '100%',
                                maxWidth: '920px',
                                maxHeight: '90vh',
                                backgroundColor: '#FFFFFF',
                                borderRadius: '14px',
                                border: '1px solid #CBD5E1',
                                boxShadow: '0 25px 50px rgba(15, 23, 42, 0.35)',
                                display: 'flex',
                                flexDirection: 'column',
                                overflow: 'hidden',
                            }}
                        >
                            <div style={{
                                padding: '0.85rem 1.25rem',
                                backgroundColor: '#0F172A',
                                color: '#F8FAFC',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '12px',
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <FileText size={18} style={{ color: '#34D399' }} />
                                    <div>
                                        <div style={{ fontSize: '0.9rem', fontWeight: '800' }}>
                                            Planillas Escaneadas · Columna {sheetDocsModalCol} ({colMeta?.shortName || colMeta?.title || sheetDocsModalCol})
                                        </div>
                                        <div style={{ fontSize: '0.72rem', color: '#94A3B8' }}>
                                            Fecha contable: {balanceDate} · {colDocs.length} documento(s) archivado(s)
                                        </div>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    onClick={() => setSheetDocsModalCol(null)}
                                    style={{
                                        border: 'none',
                                        backgroundColor: 'rgba(255,255,255,0.12)',
                                        color: '#F8FAFC',
                                        borderRadius: '8px',
                                        width: '32px',
                                        height: '32px',
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        cursor: 'pointer',
                                    }}
                                >
                                    <X size={16} />
                                </button>
                            </div>

                            {colDocs.length > 1 && (
                                <div style={{
                                    padding: '0.6rem 1.25rem',
                                    backgroundColor: '#F8FAFC',
                                    borderBottom: '1px solid #E2E8F0',
                                    display: 'flex',
                                    gap: '6px',
                                    flexWrap: 'wrap',
                                }}>
                                    {colDocs.map((doc) => {
                                        const isSel = activeDoc?.id === doc.id;
                                        return (
                                            <button
                                                key={doc.id}
                                                type="button"
                                                onClick={() => setActiveSheetDocId(doc.id)}
                                                style={{
                                                    padding: '4px 10px',
                                                    borderRadius: '8px',
                                                    border: isSel ? '1.5px solid #059669' : '1px solid #CBD5E1',
                                                    backgroundColor: isSel ? '#ECFDF5' : '#FFFFFF',
                                                    color: isSel ? '#065F46' : '#334155',
                                                    fontSize: '0.74rem',
                                                    fontWeight: '700',
                                                    cursor: 'pointer',
                                                }}
                                            >
                                                {doc.file_name}
                                            </button>
                                        );
                                    })}
                                </div>
                            )}

                            {activeDoc ? (
                                <div style={{ padding: '1rem 1.25rem', display: 'flex', flexDirection: 'column', gap: '0.75rem', overflowY: 'auto' }}>
                                    <div style={{
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'space-between',
                                        gap: '10px',
                                        flexWrap: 'wrap',
                                        padding: '0.55rem 0.85rem',
                                        backgroundColor: '#F1F5F9',
                                        borderRadius: '8px',
                                        fontSize: '0.76rem',
                                        color: '#334155',
                                    }}>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: '12px', flexWrap: 'wrap' }}>
                                            <span style={{ fontWeight: '800', color: '#0F172A' }}>{activeDoc.file_name}</span>
                                            <span>Cargado por: <strong>{activeDoc.uploaded_by}</strong></span>
                                            <span>
                                                Hora Bogotá:{' '}
                                                <strong>
                                                    {formatBogotaDate(activeDoc.created_at, { hour: '2-digit', minute: '2-digit' }, activeDoc.created_at)}
                                                </strong>
                                            </span>
                                        </div>
                                        <a
                                            href={activeDoc.public_url}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            style={{
                                                display: 'inline-flex',
                                                alignItems: 'center',
                                                gap: '5px',
                                                padding: '5px 10px',
                                                borderRadius: '7px',
                                                backgroundColor: '#059669',
                                                color: '#FFFFFF',
                                                fontWeight: '800',
                                                fontSize: '0.74rem',
                                                textDecoration: 'none',
                                            }}
                                        >
                                            <ExternalLink size={13} />
                                            <span>Abrir / Descargar</span>
                                        </a>
                                    </div>

                                    {isImg ? (
                                        <div style={{ display: 'flex', justifyContent: 'center', backgroundColor: '#0F172A', borderRadius: '10px', padding: '0.75rem' }}>
                                            <img
                                                src={activeDoc.public_url}
                                                alt={activeDoc.file_name}
                                                style={{ maxWidth: '100%', maxHeight: '62vh', objectFit: 'contain', borderRadius: '6px' }}
                                            />
                                        </div>
                                    ) : isPdf ? (
                                        <iframe
                                            src={activeDoc.public_url}
                                            title={activeDoc.file_name}
                                            style={{ width: '100%', height: '62vh', border: '1px solid #CBD5E1', borderRadius: '10px', backgroundColor: '#F8FAFC' }}
                                        />
                                    ) : (
                                        <div style={{ padding: '2rem', textAlign: 'center', backgroundColor: '#F8FAFC', borderRadius: '10px', border: '1px dashed #CBD5E1', color: '#475569', fontSize: '0.84rem' }}>
                                            Vista previa no disponible para este formato. Usa el botón <strong>Abrir / Descargar</strong> para consultar el archivo original.
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div style={{ padding: '2rem', textAlign: 'center', color: '#64748B', fontSize: '0.85rem' }}>
                                    No hay planillas archivadas para esta columna en {balanceDate}.
                                </div>
                            )}
                        </div>
                    </div>
                );
            })()}

            {/* MODAL LIGHTBOX PARA VISUALIZAR FOTO DE EVIDENCIA */}
            {previewImageUrl && (
                <div
                    onClick={() => setPreviewImageUrl(null)}
                    style={{
                        position: 'fixed',
                        inset: 0,
                        zIndex: 10000,
                        backgroundColor: 'rgba(0, 0, 0, 0.85)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        padding: '1.5rem'
                    }}
                >
                    <div
                        onClick={e => e.stopPropagation()}
                        style={{
                            position: 'relative',
                            maxWidth: '720px',
                            maxHeight: '90vh',
                            backgroundColor: '#1E293B',
                            borderRadius: '12px',
                            padding: '1rem',
                            display: 'flex',
                            flexDirection: 'column',
                            alignItems: 'center'
                        }}
                    >
                        <button
                            onClick={() => setPreviewImageUrl(null)}
                            style={{
                                position: 'absolute',
                                top: '10px',
                                right: '10px',
                                backgroundColor: '#EF4444',
                                color: '#FFFFFF',
                                border: 'none',
                                borderRadius: '50%',
                                width: '32px',
                                height: '32px',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                cursor: 'pointer'
                            }}
                        >
                            <X size={18} />
                        </button>
                        <div style={{ color: '#F8FAFC', fontSize: '0.9rem', fontWeight: '700', marginBottom: '0.75rem', display: 'flex', alignItems: 'center', gap: '6px' }}>
                            <Camera size={16} />
                            <span>Evidencia Fotográfica en Báscula</span>
                        </div>
                        <img
                            src={previewImageUrl}
                            alt="Evidencia báscula"
                            style={{ maxWidth: '100%', maxHeight: '75vh', borderRadius: '8px', objectFit: 'contain' }}
                        />
                    </div>
                </div>
            )}

            {/* MODALES EXTERNOS */}
            <InventoryWasteModal
                isOpen={isWasteModalOpen}
                onClose={() => setIsWasteModalOpen(false)}
                onSuccess={() => loadDailyData(true)}
                products={products}
            />

            <InventoryPayrollModal
                isOpen={isPayrollModalOpen}
                onClose={() => setIsPayrollModalOpen(false)}
            />

            <InventoryAdditionalSalesModal
                isOpen={isAdditionalSalesModalOpen}
                onClose={() => setIsAdditionalSalesModalOpen(false)}
            />

            <DailyBalanceExcelImportModal
                isOpen={isExcelImportModalOpen}
                onClose={() => setIsExcelImportModalOpen(false)}
                onSuccess={() => loadDailyData(true)}
                currentDate={balanceDate}
                products={products}
            />

            <FastPlazaPurchasesModal
                isOpen={isFastPlazaModalOpen}
                onClose={() => setIsFastPlazaModalOpen(false)}
                onSuccess={() => loadDailyData(true)}
                currentDate={balanceDate}
                products={products}
                currentPurchasesMap={currentPurchasesMap}
                workCells={workCells}
            />

            {/* MINI-MODAL PEDIDO ADICIONAL NÓMINA (COL N - CON NOMBRE DE EMPLEADO) */}
            {quickPayrollModal && (
                <div style={{
                    position: 'fixed',
                    inset: 0,
                    backgroundColor: 'rgba(15, 23, 42, 0.72)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 99999,
                    padding: '1rem',
                    backdropFilter: 'blur(3px)'
                }}>
                    <form
                        onSubmit={handleSaveQuickPayrollSale}
                        style={{
                            backgroundColor: '#FFFFFF',
                            borderRadius: '14px',
                            padding: '1.25rem',
                            width: '100%',
                            maxWidth: '420px',
                            boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                            border: '1px solid #BFDBFE'
                        }}
                    >
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.85rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                <UserCheck size={18} color="#1D4ED8" />
                                <h3 style={{ margin: 0, fontSize: '0.95rem', fontWeight: 800, color: '#0F172A' }}>
                                    Pedido Adicional Nómina (Col N)
                                </h3>
                            </div>
                            <button
                                type="button"
                                onClick={() => setQuickPayrollModal(null)}
                                style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748B', padding: '2px' }}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        <div style={{ backgroundColor: '#EFF6FF', border: '1px solid #BFDBFE', borderRadius: '8px', padding: '0.55rem 0.75rem', marginBottom: '0.85rem', fontSize: '0.8rem', color: '#1E3A8A', fontWeight: 700 }}>
                            #{quickPayrollModal.accountingId} · {quickPayrollModal.productName} ({quickPayrollModal.unitOfMeasure}) · {balanceDate}
                        </div>

                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.7rem' }}>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                    Nombre del Empleado *
                                </label>
                                <input
                                    type="text"
                                    required
                                    autoFocus
                                    value={quickPayrollEmployee}
                                    onChange={(e) => setQuickPayrollEmployee(e.target.value)}
                                    placeholder="Ej. María Gómez"
                                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.86rem' }}
                                />
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                    Cantidad ({quickPayrollModal.unitOfMeasure}) *
                                </label>
                                <input
                                    type="number"
                                    step="any"
                                    min="0.01"
                                    required
                                    value={quickPayrollQty}
                                    onChange={(e) => setQuickPayrollQty(e.target.value)}
                                    placeholder="Ej. 2.5"
                                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.86rem' }}
                                />
                            </div>
                            <div>
                                <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: 700, color: '#334155', marginBottom: '4px' }}>
                                    Observación (opcional)
                                </label>
                                <input
                                    type="text"
                                    value={quickPayrollNotes}
                                    onChange={(e) => setQuickPayrollNotes(e.target.value)}
                                    placeholder="Sin remisión de empleados"
                                    style={{ width: '100%', padding: '8px 10px', borderRadius: '8px', border: '1px solid #CBD5E1', fontSize: '0.84rem' }}
                                />
                            </div>
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '1rem' }}>
                            <button
                                type="button"
                                onClick={() => setQuickPayrollModal(null)}
                                style={{ padding: '7px 14px', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#334155', fontSize: '0.82rem', fontWeight: 700, cursor: 'pointer' }}
                            >
                                Cancelar
                            </button>
                            <button
                                type="submit"
                                disabled={savingQuickPayroll}
                                style={{ padding: '7px 16px', borderRadius: '8px', border: 'none', backgroundColor: '#1D4ED8', color: '#FFFFFF', fontSize: '0.82rem', fontWeight: 700, cursor: savingQuickPayroll ? 'wait' : 'pointer' }}
                            >
                                {savingQuickPayroll ? 'Guardando...' : 'Agregar a Nómina'}
                            </button>
                        </div>
                    </form>
                </div>
            )}

            {/* MODAL DE CIERRE DIARIO OFICIAL & CONGELACIÓN (SPEC.md v1.5.0 / ACUERDO 2 GRILL-ME) */}
            {isClosingModalOpen && (
                <div style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: 'rgba(15, 23, 42, 0.75)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 99999,
                    padding: '1rem',
                    backdropFilter: 'blur(3px)'
                }}>
                    <div style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: '16px',
                        padding: '1.75rem',
                        width: '100%',
                        maxWidth: '520px',
                        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                        border: '1px solid #CBD5E1'
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '1.2rem' }}>
                            <div style={{
                                width: '40px',
                                height: '40px',
                                borderRadius: '10px',
                                backgroundColor: '#DCFCE7',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#16A34A'
                            }}>
                                <Lock size={22} strokeWidth={2.5} />
                            </div>
                            <div>
                                <h3 style={{ margin: 0, fontSize: '1.2rem', fontWeight: '800', color: '#0F172A' }}>
                                    Cierre Diario Oficial de Inventario
                                </h3>
                                <p style={{ margin: 0, fontSize: '0.8rem', color: '#64748B', fontWeight: '600' }}>
                                    Jornada: <strong>{balanceDate}</strong> • Bodega Central FruFresco
                                </p>
                            </div>
                        </div>

                        <p style={{ fontSize: '0.84rem', color: '#475569', lineHeight: '1.45', marginBottom: '1.2rem' }}>
                            Al ejecutar el cierre oficial, el balance de masa de esta fecha quedará <strong>congelado e inmutable</strong> para efectos contables y fiscales. El Saldo Físico Final (Col T) se trasladará automáticamente como <strong>Saldo Inicial (Col E)</strong> de la jornada siguiente.
                        </p>

                        {/* Grid de Resumen de Balance de Masa */}
                        <div style={{
                            display: 'grid',
                            gridTemplateColumns: '1fr 1fr',
                            gap: '0.75rem',
                            marginBottom: '0.9rem',
                            backgroundColor: '#F8FAFC',
                            padding: '0.85rem 1rem',
                            borderRadius: '12px',
                            border: '1px solid #E2E8F0'
                        }}>
                            <div>
                                <span style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: 'bold' }}>INVENTARIO CALCULADO (S)</span>
                                <div style={{ fontSize: '1.1rem', fontWeight: '800', color: '#0F172A' }}>
                                    {formatNumber(columnTotals.totalS)} <span style={{ fontSize: '0.75rem', color: '#64748B' }}>Kg</span>
                                </div>
                            </div>

                            <div>
                                <span style={{ fontSize: '0.7rem', color: '#64748B', fontWeight: 'bold' }}>CONTEO FÍSICO BODEGA (T)</span>
                                <div style={{ fontSize: '1.1rem', fontWeight: '800', color: '#16A34A' }}>
                                    {formatNumber(columnTotals.totalT)} <span style={{ fontSize: '0.75rem', color: '#64748B' }}>Kg</span>
                                </div>
                            </div>

                            <div>
                                <span style={{ fontSize: '0.7rem', color: '#EF4444', fontWeight: 'bold' }}>FALTANTES (COL V)</span>
                                <div style={{ fontSize: '1rem', fontWeight: '800', color: '#EF4444' }}>
                                    {formatNumber(columnTotals.totalV)} <span style={{ fontSize: '0.75rem' }}>Kg</span>
                                </div>
                            </div>

                            <div>
                                <span style={{ fontSize: '0.7rem', color: '#2563EB', fontWeight: 'bold' }}>SOBRANTES (COL W)</span>
                                <div style={{ fontSize: '1rem', fontWeight: '800', color: '#2563EB' }}>
                                    {formatNumber(columnTotals.totalW)} <span style={{ fontSize: '0.75rem' }}>Kg</span>
                                </div>
                            </div>
                        </div>

                        {/* Trazabilidad Base Col E (Reubicada por Escenario 485) */}
                        {initialResolutionMeta && (
                            <div style={{
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                flexWrap: 'wrap',
                                gap: '0.5rem',
                                padding: '0.55rem 0.85rem',
                                marginBottom: '0.85rem',
                                borderRadius: '10px',
                                backgroundColor: initialResolutionMeta.hasConflicts ? '#FFFBEB' : '#F8FAFC',
                                border: `1px solid ${initialResolutionMeta.hasConflicts ? '#FDE68A' : '#E2E8F0'}`,
                                fontSize: '0.75rem',
                                color: '#334155'
                            }}>
                                <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', fontWeight: '700' }}>
                                    <Database size={14} color="#0D7A57" />
                                    <span>Base Col E:</span>
                                    <span style={{ color: '#0F172A' }}>
                                        {initialResolutionMeta.sourceKind === 'official_closing' ? 'Cierre Oficial'
                                            : initialResolutionMeta.sourceKind === 'partial_closing' ? 'Cierre Parcial'
                                                : initialResolutionMeta.sourceKind === 'reopened_closing' ? 'Cierre Reabierto'
                                                    : initialResolutionMeta.sourceKind === 'unclosed_counts' ? 'Conteo Físico sin Cierre'
                                                        : initialResolutionMeta.sourceKind === 'excel_baseline' ? 'Línea Base Excel'
                                                            : 'Sin cierre previo (0,00 kg)'}
                                    </span>
                                    {initialResolutionMeta.sourceDate && (
                                        <span style={{ color: '#64748B', fontWeight: '600' }}>({initialResolutionMeta.sourceDate})</span>
                                    )}
                                </div>
                                {initialResolutionMeta.hasConflicts && (
                                    <span style={{
                                        display: 'inline-flex',
                                        alignItems: 'center',
                                        gap: '4px',
                                        fontSize: '0.7rem',
                                        fontWeight: '700',
                                        color: '#B45309',
                                        backgroundColor: '#FEF3C7',
                                        padding: '2px 7px',
                                        borderRadius: '6px'
                                    }}>
                                        <AlertTriangle size={12} />
                                        {initialResolutionMeta.conflictCount} conflicto(s) Col T
                                    </span>
                                )}
                            </div>
                        )}

                        {/* Checklist Compacto de Cierre + "Sin novedad hoy (0)" (Reubicado por Escenario 485) */}
                        <div style={{
                            marginBottom: '0.95rem',
                            padding: '0.7rem 0.85rem',
                            borderRadius: '10px',
                            backgroundColor: '#F8FAFC',
                            border: '1px solid #E2E8F0'
                        }}>
                            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '0.5rem' }}>
                                <span style={{ fontSize: '0.74rem', fontWeight: '800', color: '#0F172A', textTransform: 'uppercase', letterSpacing: '0.02em' }}>
                                    Checklist de Cierre ({checklistStatus?.completedCount ?? 0}/{checklistStatus?.totalSteps ?? 5})
                                </span>
                                <span style={{ fontSize: '0.7rem', fontWeight: '600', color: '#64748B' }}>
                                    Conteo Col T: {(checklistStatus?.counts?.T ?? 0) > 0 ? 'Registrado' : 'Pendiente'}
                                </span>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '0.4rem' }}>
                                {([
                                    { key: 'G' as NovedadColumnKey, label: 'Entradas (Col G)', count: checklistStatus?.counts?.G ?? 0 },
                                    { key: 'QR' as NovedadColumnKey, label: 'Desperdicio / Basura (Col Q-R)', count: checklistStatus?.counts?.QR ?? 0 },
                                    { key: 'X' as NovedadColumnKey, label: 'Donaciones (Col X)', count: checklistStatus?.counts?.X ?? 0 },
                                ]).map(item => {
                                    const isMarkedZero = Boolean(checklistStatus?.novedades?.[item.key]?.marked);
                                    const isDone = item.count > 0 || isMarkedZero;
                                    const isSaving = savingNovedadCol === item.key;
                                    return (
                                        <div key={item.key} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '0.5rem', fontSize: '0.76rem' }}>
                                            <div style={{ display: 'inline-flex', alignItems: 'center', gap: '6px', color: isDone ? '#0F172A' : '#64748B', fontWeight: isDone ? '700' : '600' }}>
                                                {isDone
                                                    ? <CheckCircle2 size={14} color="#16A34A" strokeWidth={2.4} />
                                                    : <Circle size={14} color="#94A3B8" strokeWidth={2} />}
                                                <span>{item.label}</span>
                                            </div>
                                            {item.count > 0 ? (
                                                <span style={{ fontSize: '0.7rem', fontWeight: '700', color: '#0D7A57', backgroundColor: '#ECFDF5', padding: '2px 7px', borderRadius: '6px' }}>
                                                    {item.count} mov(s)
                                                </span>
                                            ) : (
                                                <button
                                                    type="button"
                                                    disabled={!canEditSheet || isSaving}
                                                    onClick={() => handleToggleNovedadZero(item.key)}
                                                    style={{
                                                        display: 'inline-flex',
                                                        alignItems: 'center',
                                                        gap: '4px',
                                                        padding: '2px 8px',
                                                        borderRadius: '6px',
                                                        border: isMarkedZero ? '1px solid #86EFAC' : '1px solid #CBD5E1',
                                                        backgroundColor: isMarkedZero ? '#DCFCE7' : '#FFFFFF',
                                                        color: isMarkedZero ? '#166534' : '#475569',
                                                        fontSize: '0.7rem',
                                                        fontWeight: '700',
                                                        cursor: (!canEditSheet || isSaving) ? 'not-allowed' : 'pointer'
                                                    }}
                                                >
                                                    {isMarkedZero && <Check size={11} strokeWidth={2.6} />}
                                                    <span>{isSaving ? 'Guardando...' : (isMarkedZero ? 'Sin novedad (0)' : 'Sin novedad hoy (0)')}</span>
                                                </button>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        </div>

                        {/* Campo de Observaciones */}
                        <div style={{ marginBottom: '1.5rem' }}>
                            <label style={{ display: 'block', fontSize: '0.78rem', fontWeight: '700', color: '#334155', marginBottom: '0.35rem' }}>
                                OBSERVACIONES O NOVEDADES DEL CIERRE
                            </label>
                            <textarea
                                value={closingNotes}
                                onChange={e => setClosingNotes(e.target.value)}
                                placeholder="Ej: Conteo ciego verificado al 100%, novedades de ruta cuadradas..."
                                rows={3}
                                style={{
                                    width: '100%',
                                    padding: '0.75rem',
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    fontSize: '0.82rem',
                                    color: '#0F172A',
                                    outline: 'none',
                                    boxSizing: 'border-box',
                                    fontFamily: 'inherit'
                                }}
                            />
                        </div>

                        {/* Botones de Acción */}
                        <div style={{ display: 'flex', gap: '0.75rem', justifyContent: 'flex-end' }}>
                            <button
                                type="button"
                                onClick={() => setIsClosingModalOpen(false)}
                                disabled={isSubmittingClosing}
                                style={{
                                    padding: '0.7rem 1.1rem',
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#FFFFFF',
                                    color: '#475569',
                                    fontSize: '0.82rem',
                                    fontWeight: '700',
                                    cursor: 'pointer'
                                }}
                            >
                                Cancelar
                            </button>

                            <button
                                type="button"
                                onClick={() => handleOfficialClosing('partial')}
                                disabled={isSubmittingClosing || isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded}
                                style={{
                                    padding: '0.7rem 1.15rem',
                                    borderRadius: '8px',
                                    border: '1px solid #D97706',
                                    backgroundColor: (isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? '#CBD5E1' : '#FEF3C7',
                                    color: (isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? '#64748B' : '#92400E',
                                    fontSize: '0.8rem',
                                    fontWeight: '800',
                                    cursor: (isSubmittingClosing || isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? 'not-allowed' : 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    opacity: (isSubmittingClosing || isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? 0.7 : 1
                                }}
                                title="Avalar el Conteo Físico (Col T) para lanzar la operación sin bloquear la edición posterior de G, Q-R y X."
                            >
                                <AlertTriangle size={14} strokeWidth={2.4} />
                                <span>{isSubmittingClosing ? 'Guardando...' : 'Guardar Cierre Parcial (Solo Conteo)'}</span>
                            </button>

                            <button
                                type="button"
                                onClick={() => handleOfficialClosing('definitive')}
                                disabled={isSubmittingClosing || isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded}
                                style={{
                                    padding: '0.7rem 1.4rem',
                                    borderRadius: '8px',
                                    border: 'none',
                                    backgroundColor: (isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? '#94A3B8' : '#16A34A',
                                    color: '#FFFFFF',
                                    fontSize: '0.82rem',
                                    fontWeight: '800',
                                    cursor: (isSubmittingClosing || isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? 'not-allowed' : 'pointer',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px',
                                    boxShadow: (isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? 'none' : '0 4px 6px -1px rgba(22, 163, 74, 0.3)',
                                    opacity: (isSubmittingClosing || isFutureBalanceDate || isZeroPhysicalBlocked || Boolean(salesLoadError) || loading || !salesLoaded) ? 0.7 : 1
                                }}
                            >
                                <Lock size={15} strokeWidth={2.5} />
                                <span>{isSubmittingClosing ? 'Congelando...' : 'Confirmar Cierre Definitivo'}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}
        
            {/* Modal de Acta de Cierre e Informe Ejecutivo IA Descargable (SDD Escenario 634) */}
            <ClosingAuditReportModal
                isOpen={isClosingReportModalOpen}
                onClose={() => setIsClosingReportModalOpen(false)}
                payload={
                    isClosingReportModalOpen
                        ? buildClosingAuditPayload({
                              balanceDate,
                              isSandbox,
                              closingStatus: closingRecord?.is_locked
                                  ? 'locked'
                                  : closingRecord && isPartialClosingNote(closingRecord.notes)
                                  ? 'partial'
                                  : 'open',
                              closedAtLabel: closingRecord?.closed_at
                                  ? formatBogotaDate(closingRecord.closed_at, {
                                        year: 'numeric',
                                        month: '2-digit',
                                        day: '2-digit',
                                        hour: '2-digit',
                                        minute: '2-digit',
                                    })
                                  : null,
                              closedByName: closingRecord?.closed_by_name || null,
                              closingNotes: closingRecord?.notes || null,
                              rows: dailyRows.map((r) => ({
                                  productId: r.productId,
                                  accountingId: String(r.colB_idProducto || 'S/N'),
                                  productName: r.colD_productName,
                                  unitOfMeasure: r.unit_of_measure,
                                  initialStock: r.colE_initialStock,
                                  purchases: r.colG_purchases,
                                  purchaseReturns: r.colG2_purchaseReturns,
                                  realPurchases: r.colGR_realPurchases,
                                  salesKg: r.colH_salesKg,
                                  weightSalesUnits: r.colJ_weightSalesUnits,
                                  additionalSales: r.colM_additionalSales,
                                  additionalTooltip: r.colM_additionalTooltip,
                                  overweightSales: r.colSP_overweightSales,
                                  overweightTooltip: r.colSP_overweightTooltip,
                                  unremissionedSales: r.colM2_unremissionedSales,
                                  employeeSales: r.colN_employeeSales,
                                  totalSales: r.colVT_totalSales,
                                  returns: r.colO_returns,
                                  weighingWaste: r.colP_weighingWaste,
                                  damageWaste: r.colQ_damageWaste,
                                  cleaningWaste: r.colR_cleaningWaste,
                                  foodBank: r.colX_foodBank,
                                  calculatedStock: r.colS_calculated,
                                  physicalCount: r.colT_physicalCount,
                                  missing: r.colV_missing,
                                  surplus: r.colW_surplus,
                              })),
                              snapshotItems: Array.isArray(closingRecord?.snapshot_items)
                                  ? closingRecord.snapshot_items
                                  : null,
                          })
                        : null
                }
            />

            {/* Modal de Ingesta Multimodal de Planillas Físicas de Bodega con Arbitraje OPS (SDD Escenario 391) */}
            <PhysicalSheetIngestModal
                isOpen={isPhysicalSheetModalOpen}
                onClose={() => setIsPhysicalSheetModalOpen(false)}
                balanceDate={balanceDate}
                catalog={catalogForPhysicalModal}
                opsCurrentByProductAndCol={opsCurrentByProductAndCol}
                supervisorName={profile?.contact_name || user?.email || 'Supervisor Inventarios'}
                onSuccess={() => {
                    loadDailyData(true);
                    notify('Planilla física procesada y aplicada a la sábana con éxito.', 'success');
                }}
            />

            {/* Escenario 488 §3: Mini-modal guiado de 3 pasos para cargar sobrepesos de remisiones físicas desde Col M */}
            {overweightModalProduct && (
                <div style={{
                    position: 'fixed',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: 'rgba(15, 23, 42, 0.72)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    zIndex: 99999,
                    padding: '1rem',
                    backdropFilter: 'blur(3px)'
                }}>
                    <div style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: '16px',
                        padding: '1.4rem',
                        width: '100%',
                        maxWidth: '520px',
                        maxHeight: '90vh',
                        overflowY: 'auto',
                        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                        border: '1px solid #CBD5E1'
                    }}>
                        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: '0.75rem', marginBottom: '1rem' }}>
                            <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                                <div style={{
                                    width: '36px',
                                    height: '36px',
                                    borderRadius: '10px',
                                    backgroundColor: '#FAF5FF',
                                    border: '1px solid #E9D5FF',
                                    display: 'flex',
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    color: '#7E22CE'
                                }}>
                                    <Scale size={18} strokeWidth={2.4} />
                                </div>
                                <div>
                                    <h3 style={{ margin: 0, fontSize: '1.05rem', fontWeight: '800', color: '#0F172A' }}>
                                        {overweightModalProduct.mode === 'additional_detail'
                                            ? 'Detalle de Venta Adicional (Post-Corte)'
                                            : (overweightModalProduct.readOnly
                                                ? 'Detalle de Peso Adicional en Envío'
                                                : 'Peso Adicional en Envío (Remisión Física)')}
                                    </h3>
                                    <p style={{ margin: 0, fontSize: '0.76rem', color: '#64748B', fontWeight: '600' }}>
                                        #{overweightModalProduct.accountingId} · {overweightModalProduct.productName} · {balanceDate}
                                    </p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => !overweightSubmitting && setOverweightModalProduct(null)}
                                style={{ border: 'none', background: 'transparent', cursor: 'pointer', color: '#64748B', padding: '4px' }}
                            >
                                <X size={18} />
                            </button>
                        </div>

                        {/* Desglose Actual (Vta. Adicional o Peso Adic. Envío) con fila TOTAL explícita */}
                        <div style={{
                            padding: '0.75rem 0.9rem',
                            borderRadius: '10px',
                            backgroundColor: '#FAF5FF',
                            border: '1px solid #E9D5FF',
                            marginBottom: overweightModalProduct.readOnly ? '0.25rem' : '1rem'
                        }}>
                            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '0.45rem' }}>
                                <span style={{ fontSize: '0.75rem', fontWeight: '800', color: '#6B21A8', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                                    {overweightModalProduct.mode === 'additional_detail'
                                        ? 'Pedidos Adicionales Incluidos'
                                        : 'Registros Actuales en Peso Adic. Envío'}
                                </span>
                                <span style={{ fontSize: '0.88rem', fontWeight: '900', color: '#7E22CE' }}>
                                    {formatNumber(overweightModalProduct.currentColMTotal, 2)} {overweightModalProduct.unitOfMeasure}
                                </span>
                            </div>
                            {overweightModalProduct.currentColMDetails.length === 0 ? (
                                <div style={{ fontSize: '0.75rem', color: '#64748B' }}>
                                    {overweightModalProduct.mode === 'additional_detail'
                                        ? 'Sin pedidos adicionales registrados para esta fecha.'
                                        : 'Sin registros de peso adicional en envío para esta fecha.'}
                                </div>
                            ) : (
                                <div style={{ display: 'flex', flexDirection: 'column', gap: '4px', maxHeight: '160px', overflowY: 'auto' }}>
                                    {overweightModalProduct.currentColMDetails.map((line, idx) => (
                                        <div key={idx} style={{ fontSize: '0.75rem', color: '#1E293B', backgroundColor: '#FFFFFF', padding: '4px 8px', borderRadius: '6px', border: '1px solid #F3E8FF', fontWeight: '600' }}>
                                            {line}
                                        </div>
                                    ))}
                                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: '0.78rem', color: '#581C87', backgroundColor: '#F3E8FF', padding: '5px 8px', borderRadius: '6px', fontWeight: '800', marginTop: '2px' }}>
                                        <span>TOTAL</span>
                                        <span>{formatNumber(overweightModalProduct.currentColMTotal, 2)} {overweightModalProduct.unitOfMeasure}</span>
                                    </div>
                                </div>
                            )}
                        </div>

                        {!overweightModalProduct.readOnly && (
                        <>
                        <div style={{ fontSize: '0.75rem', fontWeight: '800', color: '#334155', textTransform: 'uppercase', letterSpacing: '0.03em', marginBottom: '0.5rem' }}>
                            Registrar Nuevo Peso Adicional en Envío (Remisión Física)
                        </div>
                        {/* Indicador de pasos 1 -> 2 -> 3 */}
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px', marginBottom: '0.85rem', fontSize: '0.72rem', fontWeight: '700' }}>
                            {[
                                { step: 1, label: '1. Pedido normal' },
                                { step: 2, label: '2. Peso real (kg)' },
                                { step: 3, label: '3. Cobrar o Merma' },
                            ].map(s => (
                                <span
                                    key={s.step}
                                    style={{
                                        padding: '3px 9px',
                                        borderRadius: '999px',
                                        backgroundColor: overweightStep === s.step ? '#7E22CE' : (overweightStep > s.step ? '#DCFCE7' : '#F1F5F9'),
                                        color: overweightStep === s.step ? '#FFFFFF' : (overweightStep > s.step ? '#166534' : '#64748B')
                                    }}
                                >
                                    {s.label}
                                </span>
                            ))}
                        </div>

                        {/* PASO 1: Seleccionar pedido lanzado del balanceDate */}
                        {overweightStep === 1 && (
                            <div>
                                <p style={{ fontSize: '0.78rem', color: '#475569', marginTop: 0, marginBottom: '0.5rem' }}>
                                    Selecciona el pedido lanzado de <strong>{balanceDate}</strong> al que corresponde el sobrepeso de la remisión física:
                                </p>
                                {overweightOrderItems.length > 0 && (
                                    <input
                                        type="text"
                                        value={overweightSearch}
                                        onChange={(e) => setOverweightSearch(e.target.value)}
                                        placeholder="Filtrar por cliente o #pedido..."
                                        style={{
                                            width: '100%',
                                            padding: '0.45rem 0.7rem',
                                            borderRadius: '8px',
                                            border: '1px solid #CBD5E1',
                                            fontSize: '0.78rem',
                                            marginBottom: '0.6rem',
                                            outline: 'none'
                                        }}
                                    />
                                )}
                                {overweightLoadingOrders ? (
                                    <div style={{ padding: '1.5rem', textAlign: 'center', color: '#64748B', fontSize: '0.8rem' }}>
                                        Buscando pedidos lanzados...
                                    </div>
                                ) : overweightOrderItems.length === 0 ? (
                                    <div style={{ padding: '1.25rem', textAlign: 'center', backgroundColor: '#F8FAFC', borderRadius: '10px', border: '1px solid #E2E8F0', color: '#64748B', fontSize: '0.8rem' }}>
                                        No hay pedidos lanzados con este producto para {balanceDate}.
                                    </div>
                                ) : (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxHeight: '260px', overflowY: 'auto' }}>
                                        {overweightOrderItems
                                            .filter(item => {
                                                if (!overweightSearch.trim()) return true;
                                                const q = overweightSearch.trim().toLowerCase();
                                                return item.clientName.toLowerCase().includes(q) || String(item.sequenceId ?? '').includes(q);
                                            })
                                            .map(item => (
                                            <button
                                                key={item.orderItemId}
                                                type="button"
                                                onClick={() => {
                                                    setSelectedOverweightItem(item);
                                                    setOverweightPickedInput(String(item.pickedQuantity ?? item.quantity));
                                                    setOverweightStep(2);
                                                }}
                                                style={{
                                                    display: 'flex',
                                                    alignItems: 'center',
                                                    justifyContent: 'space-between',
                                                    gap: '0.75rem',
                                                    padding: '0.65rem 0.85rem',
                                                    borderRadius: '10px',
                                                    border: '1px solid #E2E8F0',
                                                    backgroundColor: '#F8FAFC',
                                                    cursor: 'pointer',
                                                    textAlign: 'left'
                                                }}
                                            >
                                                <div>
                                                    <div style={{ fontSize: '0.82rem', fontWeight: '800', color: '#0F172A' }}>
                                                        Pedido #{item.sequenceId ?? '?'} · {item.clientName}
                                                    </div>
                                                    <div style={{ fontSize: '0.73rem', color: '#64748B', marginTop: '2px' }}>
                                                        Pedido: <strong>{formatNumber(item.quantity, 2)} {item.unit}</strong> · Tarifa: <strong>{item.unitPrice > 0 ? `${formatMoney(item.unitPrice)} COP` : '$0 (Sin tarifa)'}</strong>
                                                    </div>
                                                </div>
                                                <ChevronRight size={16} color="#7E22CE" />
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* PASO 2: Digitar peso real enviado (kg) */}
                        {overweightStep === 2 && selectedOverweightItem && (() => {
                            const parsedPicked = parseFloat(overweightPickedInput.replace(',', '.'));
                            const isValid = Number.isFinite(parsedPicked) && parsedPicked > 0;
                            const deltaKg = isValid ? Number((parsedPicked - selectedOverweightItem.quantity).toFixed(3)) : 0;
                            const deltaCop = isValid && deltaKg > 0 ? Math.round(deltaKg * selectedOverweightItem.unitPrice) : 0;
                            const isAutoColP = isValid && deltaKg > 0 && selectedOverweightItem.unitPrice > 0 && deltaCop < overweightThresholdCop;

                            return (
                                <div>
                                    <div style={{ padding: '0.75rem', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', marginBottom: '0.9rem', fontSize: '0.78rem' }}>
                                        <div style={{ fontWeight: '800', color: '#0F172A' }}>
                                            Pedido #{selectedOverweightItem.sequenceId ?? '?'} · {selectedOverweightItem.clientName}
                                        </div>
                                        <div style={{ color: '#64748B', marginTop: '3px' }}>
                                            Cantidad pedida: <strong>{formatNumber(selectedOverweightItem.quantity, 2)} {selectedOverweightItem.unit}</strong> · Precio unitario: <strong>{selectedOverweightItem.unitPrice > 0 ? `${formatMoney(selectedOverweightItem.unitPrice)} COP` : '$0 COP'}</strong>
                                        </div>
                                    </div>

                                    <label style={{ display: 'block', fontSize: '0.76rem', fontWeight: '700', color: '#334155', marginBottom: '0.35rem' }}>
                                        Peso real enviado (kg)
                                    </label>
                                    <input
                                        type="text"
                                        inputMode="decimal"
                                        autoFocus
                                        value={overweightPickedInput}
                                        onChange={e => setOverweightPickedInput(e.target.value)}
                                        placeholder="Ej: 20.6"
                                        style={{
                                            width: '100%',
                                            padding: '0.65rem 0.75rem',
                                            borderRadius: '8px',
                                            border: '1.5px solid #7E22CE',
                                            fontSize: '0.95rem',
                                            fontWeight: '700',
                                            color: '#0F172A',
                                            outline: 'none',
                                            boxSizing: 'border-box',
                                            marginBottom: '0.75rem'
                                        }}
                                    />

                                    {isValid && (
                                        <div style={{
                                            padding: '0.65rem 0.8rem',
                                            borderRadius: '8px',
                                            backgroundColor: isAutoColP ? '#FFFBEB' : '#FAF5FF',
                                            border: `1px solid ${isAutoColP ? '#FDE68A' : '#E9D5FF'}`,
                                            fontSize: '0.75rem',
                                            color: '#334155',
                                            marginBottom: '1rem'
                                        }}>
                                            <div>
                                                Diferencia: <strong>{deltaKg >= 0 ? '+' : ''}{formatNumber(deltaKg, 2)} kg</strong>
                                                {deltaKg > 0 && selectedOverweightItem.unitPrice > 0 && (
                                                    <> · Valorización: <strong>{formatMoney(deltaCop)} COP</strong> (Umbral: {formatMoney(overweightThresholdCop)})</>
                                                )}
                                            </div>
                                            {isAutoColP && (
                                                <div style={{ marginTop: '4px', color: '#92400E', fontWeight: '700' }}>
                                                    El delta económico es menor al umbral ({formatMoney(overweightThresholdCop)} COP): se auto-registrará directamente en Pesada (Merma).
                                                </div>
                                            )}
                                            {deltaKg > 0 && selectedOverweightItem.unitPrice <= 0 && (
                                                <div style={{ marginTop: '4px', color: '#7E22CE', fontWeight: '700' }}>
                                                    Ítem con tarifa $0: podrás elegir en el Paso 3 si se cobra al cliente (Peso Adic. Envío) o se asume en merma (Pesada).
                                                </div>
                                            )}
                                        </div>
                                    )}

                                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: '0.6rem' }}>
                                        <button
                                            type="button"
                                            disabled={overweightSubmitting}
                                            onClick={() => setOverweightStep(1)}
                                            style={{ padding: '0.6rem 1rem', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#475569', fontSize: '0.8rem', fontWeight: '700', cursor: 'pointer' }}
                                        >
                                            Atrás
                                        </button>
                                        <button
                                            type="button"
                                            disabled={!isValid || overweightSubmitting}
                                            onClick={() => {
                                                if (!isValid) return;
                                                if (deltaKg <= 0.0001 || isAutoColP) {
                                                    handleSubmitOverweight('P');
                                                } else {
                                                    setOverweightStep(3);
                                                }
                                            }}
                                            style={{
                                                padding: '0.6rem 1.15rem',
                                                borderRadius: '8px',
                                                border: 'none',
                                                backgroundColor: !isValid ? '#CBD5E1' : (isAutoColP ? '#D97706' : '#7E22CE'),
                                                color: '#FFFFFF',
                                                fontSize: '0.8rem',
                                                fontWeight: '800',
                                                cursor: (!isValid || overweightSubmitting) ? 'not-allowed' : 'pointer'
                                            }}
                                        >
                                            {overweightSubmitting
                                                ? 'Guardando...'
                                                : (deltaKg <= 0.0001 ? 'Guardar peso real' : (isAutoColP ? 'Auto-registrar en Pesada (Merma)' : 'Continuar al Paso 3'))}
                                        </button>
                                    </div>
                                </div>
                            );
                        })()}

                        {/* PASO 3: Decidir Col M (Cobrar) vs Col P (Merma) */}
                        {overweightStep === 3 && selectedOverweightItem && (() => {
                            const parsedPicked = parseFloat(overweightPickedInput.replace(',', '.')) || 0;
                            const deltaKg = Number((parsedPicked - selectedOverweightItem.quantity).toFixed(3));
                            const deltaCop = Math.round(deltaKg * selectedOverweightItem.unitPrice);
                            return (
                                <div>
                                    <div style={{ padding: '0.8rem', borderRadius: '10px', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', marginBottom: '1rem', fontSize: '0.78rem' }}>
                                        <div style={{ fontWeight: '800', color: '#0F172A', marginBottom: '4px' }}>
                                            Pedido #{selectedOverweightItem.sequenceId ?? '?'} · {selectedOverweightItem.clientName}
                                        </div>
                                        <div style={{ color: '#475569' }}>
                                            Excedente: <strong>+{formatNumber(deltaKg, 2)} kg</strong> · Valorización: <strong>{selectedOverweightItem.unitPrice > 0 ? `${formatMoney(deltaCop)} COP` : '$0 (Sin tarifa)'}</strong>
                                        </div>
                                    </div>

                                    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginBottom: '1rem' }}>
                                        <button
                                            type="button"
                                            disabled={overweightSubmitting}
                                            onClick={() => handleSubmitOverweight('M')}
                                            style={{
                                                padding: '0.85rem',
                                                borderRadius: '10px',
                                                border: '1.5px solid #7E22CE',
                                                backgroundColor: '#FAF5FF',
                                                color: '#6B21A8',
                                                fontSize: '0.8rem',
                                                fontWeight: '800',
                                                cursor: overweightSubmitting ? 'not-allowed' : 'pointer',
                                                textAlign: 'left'
                                            }}
                                        >
                                            <div>Cobrar al cliente</div>
                                            <div style={{ fontSize: '0.7rem', fontWeight: '600', color: '#7E22CE', marginTop: '3px' }}>
                                                Registra en Peso Adic. Envío
                                            </div>
                                        </button>

                                        <button
                                            type="button"
                                            disabled={overweightSubmitting}
                                            onClick={() => handleSubmitOverweight('P')}
                                            style={{
                                                padding: '0.85rem',
                                                borderRadius: '10px',
                                                border: '1.5px solid #D97706',
                                                backgroundColor: '#FFFBEB',
                                                color: '#92400E',
                                                fontSize: '0.8rem',
                                                fontWeight: '800',
                                                cursor: overweightSubmitting ? 'not-allowed' : 'pointer',
                                                textAlign: 'left'
                                            }}
                                        >
                                            <div>Asumir en merma</div>
                                            <div style={{ fontSize: '0.7rem', fontWeight: '600', color: '#B45309', marginTop: '3px' }}>
                                                Registra en Pesada (Merma)
                                            </div>
                                        </button>
                                    </div>

                                    <div style={{ display: 'flex', justifyContent: 'flex-start' }}>
                                        <button
                                            type="button"
                                            disabled={overweightSubmitting}
                                            onClick={() => setOverweightStep(2)}
                                            style={{ padding: '0.55rem 1rem', borderRadius: '8px', border: '1px solid #CBD5E1', backgroundColor: '#FFFFFF', color: '#475569', fontSize: '0.78rem', fontWeight: '700', cursor: 'pointer' }}
                                        >
                                            Atrás
                                        </button>
                                    </div>
                                </div>
                            );
                        })()}
                        </>
                        )}
                    </div>
                </div>
            )}

            {/* Popover Desplegable Universal de Filtro y Ordenamiento por Columna (Alto Contraste WCAG AAA) */}
            {activeFilterPopover && (
                <InventoryColumnFilterPopover
                    colKey={activeFilterPopover.colKey}
                    colTitle={
                        activeFilterPopover.colKey === 'id' ? 'ID Producto' :
                        activeFilterPopover.colKey === 'cell' ? 'Célula de Trabajo' :
                        activeFilterPopover.colKey === 'product' ? 'Producto & Jerarquía' :
                        (COLUMN_METADATA[activeFilterPopover.colKey]?.title || `Columna ${activeFilterPopover.colKey}`)
                    }
                    colSign={COLUMN_METADATA[activeFilterPopover.colKey]?.sign}
                    currentValue={columnFilters[activeFilterPopover.colKey] || ''}
                    anchorRect={activeFilterPopover.anchorRect}
                    isOpen={Boolean(activeFilterPopover)}
                    onClose={() => setActiveFilterPopover(null)}
                    onApplyFilter={(val) => {
                        setColumnFilters(prev => ({ ...prev, [activeFilterPopover.colKey]: val }));
                    }}
                    onClearFilter={() => {
                        setColumnFilters(prev => {
                            const next = { ...prev };
                            delete next[activeFilterPopover.colKey];
                            return next;
                        });
                    }}
                    sortDirection={columnSort?.colKey === activeFilterPopover.colKey ? columnSort.direction : null}
                    onApplySort={(dir) => {
                        if (!dir) {
                            setColumnSort(prev => (prev?.colKey === activeFilterPopover.colKey ? null : prev));
                        } else {
                            if (dir === 'parents_first') {
                                setCollapsedFamilies({});
                            }
                            setColumnSort({ colKey: activeFilterPopover.colKey, direction: dir });
                        }
                    }}
                    cellOptions={cellOptionsWithCounts}
                    selectedCells={selectedCellsFilter}
                    onChangeSelectedCells={setSelectedCellsFilter}
                    hierarchyFilter={hierarchyFilter}
                    onChangeHierarchyFilter={setHierarchyFilter}
                    hierarchyCounts={hierarchyCounts}
                    unitOptions={unitOptionsWithCounts}
                    selectedUnit={selectedUnitFilter}
                    onChangeSelectedUnit={setSelectedUnitFilter}
                />
            )}
            {/* MODAL DE PURGA SEGURA DE SANDBOX (SPEC.md §8.8.13) */}
            {isPurgeModalOpen && (
                <div style={{
                    position: 'fixed',
                    inset: 0,
                    zIndex: 10000,
                    backgroundColor: 'rgba(15, 23, 42, 0.75)',
                    backdropFilter: 'blur(8px)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    padding: '1rem'
                }}>
                    <div style={{
                        backgroundColor: '#FFFFFF',
                        borderRadius: '16px',
                        border: '2px solid #F87171',
                        maxWidth: '480px',
                        width: '100%',
                        padding: '1.5rem',
                        boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.25)',
                        display: 'flex',
                        flexDirection: 'column',
                        gap: '1rem'
                    }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '10px' }}>
                            <div style={{
                                width: '36px',
                                height: '36px',
                                borderRadius: '10px',
                                backgroundColor: '#FEE2E2',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'center',
                                color: '#DC2626'
                            }}>
                                <Trash2 size={20} strokeWidth={2.5} />
                            </div>
                            <div>
                                <h3 style={{ margin: 0, fontSize: '1.1rem', fontWeight: '800', color: '#0F172A' }}>
                                    Limpiar Entorno Sandbox
                                </h3>
                                <p style={{ margin: '2px 0 0 0', fontSize: '0.75rem', color: '#64748B' }}>
                                    Purga segura exclusiva de datos simulados
                                </p>
                            </div>
                        </div>

                        <div style={{
                            backgroundColor: '#FEF2F2',
                            border: '1px solid #FECACA',
                            borderRadius: '10px',
                            padding: '0.75rem',
                            fontSize: '0.78rem',
                            color: '#991B1B',
                            lineHeight: 1.4
                        }}>
                            <strong>Aviso de Seguridad:</strong> Se eliminarán todos los conteos físicos, mermas, ajustes y cierres registrados en <strong>Modo Sandbox</strong>. La operación real de producción no se verá afectada.
                        </div>

                        <div>
                            <label style={{ display: 'block', fontSize: '0.74rem', fontWeight: '700', color: '#334155', marginBottom: '4px' }}>
                                Para confirmar, escribe <strong>BORRAR</strong> a continuación:
                            </label>
                            <input
                                type="text"
                                value={purgeConfirmText}
                                onChange={e => setPurgeConfirmText(e.target.value.toUpperCase())}
                                placeholder="BORRAR"
                                style={{
                                    width: '100%',
                                    padding: '0.5rem 0.75rem',
                                    borderRadius: '8px',
                                    border: '1.5px solid #CBD5E1',
                                    fontSize: '0.85rem',
                                    fontWeight: '700',
                                    outline: 'none',
                                    boxSizing: 'border-box'
                                }}
                            />
                        </div>

                        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px', marginTop: '0.5rem' }}>
                            <button
                                type="button"
                                onClick={() => {
                                    setIsPurgeModalOpen(false);
                                    setPurgeConfirmText('');
                                }}
                                style={{
                                    padding: '0.5rem 1rem',
                                    borderRadius: '8px',
                                    border: '1px solid #CBD5E1',
                                    backgroundColor: '#F8FAFC',
                                    color: '#475569',
                                    fontSize: '0.78rem',
                                    fontWeight: '700',
                                    cursor: 'pointer'
                                }}
                            >
                                Cancelar
                            </button>
                            <button
                                type="button"
                                onClick={handlePurgeSandbox}
                                disabled={purgeConfirmText !== 'BORRAR' || isPurging}
                                style={{
                                    padding: '0.5rem 1.1rem',
                                    borderRadius: '8px',
                                    border: 'none',
                                    backgroundColor: purgeConfirmText === 'BORRAR' ? '#DC2626' : '#FCA5A5',
                                    color: '#FFFFFF',
                                    fontSize: '0.78rem',
                                    fontWeight: '800',
                                    cursor: purgeConfirmText === 'BORRAR' && !isPurging ? 'pointer' : 'not-allowed',
                                    display: 'inline-flex',
                                    alignItems: 'center',
                                    gap: '6px'
                                }}
                            >
                                <Trash2 size={13} />
                                <span>{isPurging ? 'Purgando...' : 'Confirmar Purga'}</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* MODAL DE LIMPIEZA / REVERSIÓN POR LOTE O COLUMNA COMPLETA (ESCENARIO 568) */}
            {columnClearModal && (() => {
                const colMeta = CLEARABLE_COLUMN_META[columnClearModal];
                const dayMovs = movements.filter((m) =>
                    isMovementInOperationalDay(m, balanceDate, purchaseTaskDeliveryMap, isSandbox)
                );
                const batches = groupMovementsByClearableBatch(dayMovs, columnClearModal, isSandbox);
                const totalRecords = batches.reduce((acc, b) => acc + b.count, 0);
                const totalQty = batches.reduce((acc, b) => acc + b.totalQuantity, 0);
                const isConfirmAllReady = clearAllConfirmText.trim().toUpperCase() === 'LIMPIAR';

                const executeClear = async (scope: 'batch' | 'all', batchKey?: string) => {
                    if (isClearingColumn || !canEditSheet || closingRecord?.is_locked) return;
                    setIsClearingColumn(true);
                    try {
                        let { data: sessionData } = await supabase.auth.getSession();
                        let token = sessionData?.session?.access_token;
                        if (!token) {
                            const { data: refreshed } = await supabase.auth.refreshSession();
                            token = refreshed?.session?.access_token;
                        }
                        if (!token) {
                            throw new Error('Sesión expirada. Recarga la página e intenta de nuevo.');
                        }

                        const callApi = (bearer: string) =>
                            fetch('/api/inventory/clear-column', {
                                method: 'POST',
                                headers: {
                                    'Content-Type': 'application/json',
                                    Authorization: `Bearer ${bearer}`,
                                },
                                body: JSON.stringify({
                                    balanceDate,
                                    columnKey: columnClearModal,
                                    isSandbox,
                                    scope,
                                    batchKey,
                                }),
                            });

                        let res = await callApi(token);
                        if (res.status === 401) {
                            const { data: refreshed } = await supabase.auth.refreshSession();
                            const newToken = refreshed?.session?.access_token;
                            if (newToken) res = await callApi(newToken);
                        }
                        const json = await res.json().catch(() => null);
                        if (!res.ok || !json?.success) {
                            throw new Error(json?.error || `Error HTTP ${res.status} al limpiar columna.`);
                        }

                        notify(
                            `Limpieza completada en ${colMeta.shortLabel} (${balanceDate}): ${json.deletedCount} registro(s) eliminado(s) [${json.batchLabel}].`,
                            'success'
                        );
                        setColumnClearModal(null);
                        setPendingBatchKey(null);
                        setClearAllConfirmText('');
                        await loadDailyData(true);
                    } catch (err: any) {
                        console.error('Error limpiando columna:', err);
                        notify(err?.message || 'Error limpiando columna', 'error');
                    } finally {
                        setIsClearingColumn(false);
                    }
                };

                return (
                    <div
                        style={{
                            position: 'fixed',
                            inset: 0,
                            backgroundColor: 'rgba(15, 23, 42, 0.72)',
                            backdropFilter: 'blur(4px)',
                            zIndex: 10020,
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            padding: '1rem',
                        }}
                        onClick={() => {
                            if (!isClearingColumn) setColumnClearModal(null);
                        }}
                    >
                        <div
                            onClick={(e) => e.stopPropagation()}
                            style={{
                                backgroundColor: '#FFFFFF',
                                borderRadius: '14px',
                                border: '1px solid #E2E8F0',
                                boxShadow: '0 25px 50px -12px rgba(0, 0, 0, 0.35)',
                                width: '100%',
                                maxWidth: '580px',
                                maxHeight: '88vh',
                                display: 'flex',
                                flexDirection: 'column',
                                overflow: 'hidden',
                            }}
                        >
                            <div style={{
                                padding: '0.95rem 1.2rem',
                                backgroundColor: '#0F172A',
                                color: '#F8FAFC',
                                display: 'flex',
                                alignItems: 'center',
                                justifyContent: 'space-between',
                                gap: '10px',
                            }}>
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                    <Trash2 size={18} color="#FCA5A5" />
                                    <div>
                                        <div style={{ fontSize: '0.9rem', fontWeight: 800 }}>
                                            Limpiar / Deshacer · {colMeta.label}
                                        </div>
                                        <div style={{ fontSize: '0.72rem', color: '#94A3B8' }}>
                                            Fecha: {balanceDate} · Entorno: {isSandbox ? 'Sandbox (Pruebas)' : 'Oficial (Producción)'}
                                        </div>
                                    </div>
                                </div>
                                <button
                                    type="button"
                                    disabled={isClearingColumn}
                                    onClick={() => setColumnClearModal(null)}
                                    style={{
                                        background: 'transparent',
                                        border: 'none',
                                        color: '#94A3B8',
                                        cursor: isClearingColumn ? 'not-allowed' : 'pointer',
                                        padding: '4px',
                                    }}
                                >
                                    <X size={18} />
                                </button>
                            </div>

                            <div style={{ padding: '1rem 1.2rem', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '0.9rem' }}>
                                <div style={{ fontSize: '0.76rem', color: '#475569', backgroundColor: '#F8FAFC', border: '1px solid #E2E8F0', borderRadius: '8px', padding: '0.6rem 0.8rem' }}>
                                    {colMeta.description} Total activo hoy: <strong>{totalRecords}</strong> registro(s) · <strong>{formatNumber(totalQty, 2)} kg</strong>.
                                </div>

                                <div>
                                    <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#0F172A', marginBottom: '0.45rem', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                                        1. Opción Recomendada · Deshacer por Archivo / Lote
                                    </div>
                                    {batches.length === 0 ? (
                                        <div style={{ fontSize: '0.78rem', color: '#64748B', padding: '0.75rem', border: '1px dashed #CBD5E1', borderRadius: '8px', textAlign: 'center' }}>
                                            No hay registros en esta columna para {balanceDate}.
                                        </div>
                                    ) : (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: '0.45rem' }}>
                                            {batches.map((b) => {
                                                const isConfirming = pendingBatchKey === b.batchKey;
                                                return (
                                                    <div
                                                        key={b.batchKey}
                                                        style={{
                                                            display: 'flex',
                                                            alignItems: 'center',
                                                            justifyContent: 'space-between',
                                                            gap: '8px',
                                                            padding: '0.55rem 0.75rem',
                                                            borderRadius: '8px',
                                                            border: isConfirming ? '1.5px solid #DC2626' : '1px solid #CBD5E1',
                                                            backgroundColor: isConfirming ? '#FEF2F2' : '#FFFFFF',
                                                        }}
                                                    >
                                                        <div style={{ minWidth: 0, flex: 1 }}>
                                                            <div style={{ fontSize: '0.8rem', fontWeight: 700, color: '#0F172A', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={b.batchLabel}>
                                                                {b.batchLabel}
                                                            </div>
                                                            <div style={{ fontSize: '0.71rem', color: '#64748B' }}>
                                                                <strong>{b.count}</strong> registro(s) · <strong>{formatNumber(b.totalQuantity, 2)} kg</strong>
                                                            </div>
                                                        </div>
                                                        {isConfirming ? (
                                                            <div style={{ display: 'flex', alignItems: 'center', gap: '5px', flexShrink: 0 }}>
                                                                <button
                                                                    type="button"
                                                                    disabled={isClearingColumn}
                                                                    onClick={() => setPendingBatchKey(null)}
                                                                    style={{
                                                                        padding: '0.32rem 0.6rem',
                                                                        borderRadius: '6px',
                                                                        border: '1px solid #CBD5E1',
                                                                        backgroundColor: '#FFFFFF',
                                                                        color: '#475569',
                                                                        fontSize: '0.72rem',
                                                                        fontWeight: 700,
                                                                        cursor: 'pointer',
                                                                    }}
                                                                >
                                                                    Cancelar
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    disabled={isClearingColumn}
                                                                    onClick={() => executeClear('batch', b.batchKey)}
                                                                    style={{
                                                                        padding: '0.32rem 0.7rem',
                                                                        borderRadius: '6px',
                                                                        border: 'none',
                                                                        backgroundColor: '#DC2626',
                                                                        color: '#FFFFFF',
                                                                        fontSize: '0.72rem',
                                                                        fontWeight: 800,
                                                                        cursor: isClearingColumn ? 'wait' : 'pointer',
                                                                    }}
                                                                >
                                                                    {isClearingColumn ? 'Borrando...' : 'Confirmar borrado'}
                                                                </button>
                                                            </div>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                disabled={isClearingColumn}
                                                                onClick={() => setPendingBatchKey(b.batchKey)}
                                                                style={{
                                                                    padding: '0.35rem 0.7rem',
                                                                    borderRadius: '6px',
                                                                    border: '1px solid #FCA5A5',
                                                                    backgroundColor: '#FEF2F2',
                                                                    color: '#B91C1C',
                                                                    fontSize: '0.72rem',
                                                                    fontWeight: 700,
                                                                    cursor: isClearingColumn ? 'not-allowed' : 'pointer',
                                                                    flexShrink: 0,
                                                                }}
                                                            >
                                                                Eliminar este lote
                                                            </button>
                                                        )}
                                                    </div>
                                                );
                                            })}
                                        </div>
                                    )}
                                </div>

                                {totalRecords > 0 && (
                                    <div style={{
                                        borderTop: '1px solid #E2E8F0',
                                        paddingTop: '0.85rem',
                                        display: 'flex',
                                        flexDirection: 'column',
                                        gap: '0.5rem',
                                    }}>
                                        <div style={{ fontSize: '0.75rem', fontWeight: 800, color: '#991B1B', textTransform: 'uppercase', letterSpacing: '0.03em' }}>
                                            2. Limpiar Columna Completa (Doble Comprobación)
                                        </div>
                                        <div style={{ fontSize: '0.73rem', color: '#7F1D1D', backgroundColor: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '0.55rem 0.75rem' }}>
                                            Se eliminarán los <strong>{totalRecords}</strong> registros (<strong>{formatNumber(totalQty, 2)} kg</strong>) de <strong>{colMeta.shortLabel}</strong> del <strong>{balanceDate}</strong>. Para habilitar el botón, escribe <strong>LIMPIAR</strong>:
                                        </div>
                                        <div style={{ display: 'flex', gap: '8px', alignItems: 'center' }}>
                                            <input
                                                type="text"
                                                value={clearAllConfirmText}
                                                onChange={(e) => setClearAllConfirmText(e.target.value.toUpperCase())}
                                                placeholder="Escribe LIMPIAR"
                                                disabled={isClearingColumn}
                                                style={{
                                                    flex: 1,
                                                    padding: '0.45rem 0.7rem',
                                                    borderRadius: '8px',
                                                    border: '1.5px solid #CBD5E1',
                                                    fontSize: '0.8rem',
                                                    fontWeight: 700,
                                                    outline: 'none',
                                                }}
                                            />
                                            <button
                                                type="button"
                                                disabled={!isConfirmAllReady || isClearingColumn}
                                                onClick={() => executeClear('all')}
                                                style={{
                                                    padding: '0.48rem 0.95rem',
                                                    borderRadius: '8px',
                                                    border: 'none',
                                                    backgroundColor: isConfirmAllReady ? '#DC2626' : '#FCA5A5',
                                                    color: '#FFFFFF',
                                                    fontSize: '0.76rem',
                                                    fontWeight: 800,
                                                    cursor: isConfirmAllReady && !isClearingColumn ? 'pointer' : 'not-allowed',
                                                    display: 'inline-flex',
                                                    alignItems: 'center',
                                                    gap: '5px',
                                                }}
                                            >
                                                <Trash2 size={13} />
                                                <span>{isClearingColumn ? 'Limpiando...' : 'Limpiar toda la columna'}</span>
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                );
            })()}
        </div>
    );
}