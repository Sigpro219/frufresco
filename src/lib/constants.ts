
export const GOOGLE_MAPS_MAP_ID = (process.env.NEXT_PUBLIC_GOOGLE_MAPS_MAP_ID || 'bf725916f72f2fd').trim();

export const CATEGORY_MAP: Record<string, string> = {
    'FR': 'Frutas',
    'VE': 'Verduras',
    'TU': 'Tubérculos',
    'HO': 'Hortalizas',
    'LA': 'Lácteos',
    'DE': 'Despensa',
    'CO': 'Congelados',
    'PR': 'Procesados',
    'CP': 'Carnes y Proteínas'
};

// Business Logic Cutoff Rules (Valores por defecto / Fallback si no existen en app_settings)
// Fuente de verdad canónica en caliente: app_settings ('cutoff_hour_admin' y 'cutoff_hour_public')
export const DEFAULT_CUTOFF_HOUR = 17; // 5:00 PM - Fallback tienda web pública para entrega mañana
export const ADMIN_EDIT_CUTOFF_HOUR = 20; // 8:00 PM - Fallback toma manual Admin / B2B para entrega mañana

// Estados operativos canónicos de orders.status (Escenario 571)
export const PICKING_PIPELINE_STATUSES = [
    'para_compra',
    'picking',
    'in_preparation',
] as const;

export const ACTIVE_PIPELINE_STATUSES = [
    'para_compra',
    'picking',
    'in_preparation',
    'shipped',
] as const;

export const LAUNCHED_OPERATIONAL_STATUSES = [
    'para_compra',
    'picking',
    'in_preparation',
    'shipped',
    'delivered',
] as const;

// Incluye 'pending_approval' exclusivamente para proyecciones comerciales en Monitor Diario
export const OPERATIONAL_STATUSES = [
    'pending_approval',
    ...LAUNCHED_OPERATIONAL_STATUSES,
] as const;


export const REVERSE_CATEGORY_MAP: Record<string, string> = {
    'Frutas': 'FR',
    'Vegetales': 'VE',  // legacy alias
    'Verduras': 'VE',
    'Tubérculos': 'TU',
    'Hortalizas': 'HO',
    'Lácteos': 'LA',
    'Despensa': 'DE',
    'Congelados': 'CO',
    'Procesados': 'PR',
    'Carnes y Proteínas': 'CP',
    'Carnes y proteinas': 'CP',
    'Proteínas': 'CP'
};

// --- SUBTIPOS DE MOVIMIENTOS & MERMAS LEAN (Auditoría 24 Columnas) ---
export const INVENTORY_MOVEMENT_SUBTYPES = {
    WASTE_DAMAGE: 'waste_damage',           // Desperdicio
    WASTE_CLEANING: 'waste_cleaning',       // Basura / Descapote
    WASTE_WEIGHING: 'waste_weighing',       // Pesada
    FOOD_BANK: 'food_bank',                 // Banco de alimentos
    EMPLOYEE_SALE: 'employee_sale',         // Venta a empleado
    ORDER_SHORTAGE: 'order_shortage',       // Producto escaso
    ORDER_UNSHIPPED: 'order_unshipped',     // Producto sin enviar
    ADDITIONAL_SALE: 'additional_sale',     // Venta adicional cliente
    ADDITIONAL_UNREMISSIONED_SALE: 'additional_unremissioned_sale', // Venta adicional no remisionada
    PURCHASE_RETURN_DISCOUNT: 'purchase_return_discount',       // Devolución a proveedor con descuento en factura
    RETURN_SHORTAGE: 'return_shortage',     // Faltante de devoluciones (camión vs ruta)
    BLIND_COUNT: 'blind_count_shift_close', // Conteo físico bodega
    CORRECTION: 'correction'                // Corrección de inventario
} as const;

export const INVENTORY_SUBTYPE_LABELS: Record<string, { label: string; icon: string; requiresPhoto: boolean; operation: 'add' | 'subtract' | 'adjust' }> = {
    waste_damage: { label: 'Desperdicio / Avería', icon: 'Trash2', requiresPhoto: true, operation: 'subtract' },
    waste_cleaning: { label: 'Basura / Descapote', icon: 'Brush', requiresPhoto: true, operation: 'subtract' },
    waste_weighing: { label: 'Pesada (Ajuste ≤ 2kg)', icon: 'Scale', requiresPhoto: false, operation: 'subtract' },
    food_bank: { label: 'Banco de Alimentos', icon: 'HeartHandshake', requiresPhoto: true, operation: 'subtract' },
    employee_sale: { label: 'Venta a Empleado (Nómina)', icon: 'UserCheck', requiresPhoto: false, operation: 'subtract' },
    order_shortage: { label: 'Producto Escaso en Plaza', icon: 'AlertTriangle', requiresPhoto: false, operation: 'add' },
    order_unshipped: { label: 'Producto Sin Enviar (Cancelación)', icon: 'Undo2', requiresPhoto: false, operation: 'add' },
    additional_sale: { label: 'Venta Adicional Cliente', icon: 'ShoppingCart', requiresPhoto: false, operation: 'subtract' },
    additional_unremissioned_sale: { label: 'Venta Adic. No Remisionada', icon: 'FilePlus2', requiresPhoto: false, operation: 'subtract' },
    purchase_return_discount: { label: 'Devolución Compra (Desc. Factura)', icon: 'Undo2', requiresPhoto: false, operation: 'subtract' },
    return_shortage: { label: 'Faltante de Devoluciones (Ruta)', icon: 'AlertTriangle', requiresPhoto: false, operation: 'subtract' },
    correction: { label: 'Corrección de Inventario', icon: 'Edit3', requiresPhoto: false, operation: 'adjust' },
    blind_count_shift_close: { label: 'Conteo Físico Fin de Turno', icon: 'Lock', requiresPhoto: false, operation: 'adjust' }
};


export const B2B_SUPPORT_PHONE_RAW = '3015421761';
export const B2B_SUPPORT_PHONE_DISPLAY = '301 542 1761';
export const B2B_SUPPORT_WHATSAPP_E164 = '573015421761';
export const FRUFRESCO_SUPPORT_EMAIL = 'pedidos@frufresco.com';
export const FRUFRESCO_PORTAL_HOST = 'frufresco.co';
export const FRUFRESCO_LEGAL_NAME = 'Investments Cortes S.A.S.';
