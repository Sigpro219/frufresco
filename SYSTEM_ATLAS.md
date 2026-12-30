# 🗺️ Atlas Integral del Sistema & Matriz de Estrellas Rojas (Lean VSM)
## Plataforma: onFRU / FruFresco — SCOS (Supply Chain Operating System)
## Marco Contractual: Auditado contra SPEC.md (Contrato Normativo Canónico) & TECHNICAL_DEBT.md
## Fecha de Emisión: 2026-11-10T10:25:00-05:00 | Re-auditoría /cartografo + /goldfish: 2026-12-27 (Cobertura OPS 19/19 rutas · 18/18 APIs OPS · 15/15 APIs Transporte · 89 páginas · 128 `/api/**` + `/auth/callback` · hasta Escenario 675)

> **Vínculo Constitucional con el SDD:**  
> Este Atlas no redefine el alcance ni prescribe nuevas reglas de negocio. Su función es levantar la radiografía física del 100% de los bytes en disco y auditar el código vivo contra los escenarios estipulados en el [`SPEC.md`](./SPEC.md). Toda discrepancia donde el código no cumpla el contrato o presente cables pelados se etiqueta como **Estrella Roja (Red Tag)** hasta su erradicación.

---

### 1. 📊 Macro-Diagrama de Valor E2E del Mega-Módulo de Pedidos (VSM Gemba)

```mermaid
flowchart TD
    subgraph INGESTA["Canales de Ingesta"]
        WA["WhatsApp / OCR / Email"] --> EDM["EmailDraftsModule.tsx (16.3k L)"]
        DOC["PDF / Excel / Manual"] --> COP["orders/create/page.tsx (14.094 L)"]
    end

    subgraph DESCONEXION_PRECIOS["🚨 Divergencia Crítica de Motores de Precio (RED-05)"]
        COP -->|fetch| API_PRICING["/api/orders/resolve-agreement-pricing"]
        EDM -->|Client Memory| LOCAL_RESOLVER["resolveActiveAgreementForClient()"]
        LOAD["orders/loading/page.tsx (8.8k L)"] -->|Client Direct Query| DB_AGREEMENT["commercial_agreements / pricing_models"]
    end

    subgraph MUTACION_FRONTEND["🚨 Mutación Multi-Tabla sin Backend (RED-02 & RED-10)"]
        COP -->|Direct Anon Insert| T1["orders"]
        COP -->|Direct Anon Insert| T2["order_items"]
        COP -->|Direct Anon Insert| T3["inventory_movements (Nómina)"]
        COP -->|Direct Anon Insert| T4["admin_tasks (Fuera Acuerdo)"]
        COP -->|Direct Anon Insert| T5["document_learning_memory"]
        COP -.->|Pseudo-Rollback en Error| ROLLBACK["supabase.delete().eq('id', order.id)"]
    end

    subgraph TORRE_CONTROL["Torre de Control & Edición"]
        T1 --> LOAD
        LOAD --> DET["orders/[id]/page.tsx (1.8k L)"]
        DET -->|POST| API_UPDATE["/api/orders/update (Transaccional)"]
    end

    classDef redTag fill:#fee2e2,stroke:#ef4444,stroke-width:2px;
    classDef okTag fill:#dcfce7,stroke:#22c55e,stroke-width:2px;
    class INGESTA,DESCONEXION_PRECIOS,MUTACION_FRONTEND redTag;
    class TORRE_CONTROL okTag;
```

---

### 2. 🧭 Anatomía y Desglose Modular de `src/app/admin/orders/create/page.tsx` (14.094 L)

El análisis forense identifica 5 clusters masivos que hoy conviven en un solo archivo:

| Componente Oculto / Dominio | Rango de Líneas | Peso Físico | Descripción & Acoplamiento |
| :--- | :---: | :---: | :--- |
| **Utilidades y Formateadores Puros** | L1 – L271 | 271 L (2.0%) | Matemáticas puras (`evaluateMathExpression`, `getParsedWeight`, `normalizeDocUnit`). |
| **Estado Global Monolítico (125 `useState`)** | L272 – L1.268 | 997 L (7.5%) | 11 clusters de estado (pricing, clientes, logística, staging, multi-entrega). |
| **Lógica Transaccional & 75 Handlers** | L1.269 – L5.738 | 4.470 L (33.7%) | Handlers directos de mutación de base de datos, geolocalización e ingesta IA. |
| **Mesa de Trabajo JSX Principal** | L5.739 – L10.689 | 4.951 L (37.3%) | Layout, buscador de clientes B2B/B2C, canasta y tabla de totales. |
| **6 Submodales Embebidos en Línea** | L10.690 – L13.251 | 2.562 L (19.3%) | Modales de variantes, conversiones, mapa Google, PIP visor y multi-orden. |

---

### 3. 🚨 Tablero de Control de Estrellas Rojas (Lean Red Tag Board)

| Tag ID | Dominio | Pipeline | Archivo & Línea | Tipo | Evidencia en Código Vivo | Impacto Gemba / Planta | Nivel Prioridad | Estado |
| :---: | :---: | :---: | :--- | :---: | :--- | :--- | :---: | :---: |
| **RED-01** | D04 (Pedidos) | P2 | `orders/create/page.tsx` (14.094 L) | Tipo E | Ausencia total de `useAuth()` | Cualquier sesión accede a 16 tablas sin RBAC | 🔴 P1 - Bloqueante | Pendiente |
| **RED-02** | D04 (Pedidos) | P2 | `orders/create/page.tsx:5547,5675` | Tipo D | `if (itemsError) await supabase.from('orders').delete()` | Pedidos huérfanos con $0 si falla la conexión en muelle | 🔴 P1 - Bloqueante | Pendiente |
| **RED-03** | D04 (Pedidos) | P2 | `orders/create/page.tsx:5723-5755` | Tipo D | `handleSubmit` encola en `public.mail` y dispara `/api/mail/process` | Notificación oficial al cliente activa | 🟢 Resuelta | ✅ Cerrada (create:5723-5755) |
| **RED-04** | D04 (Pedidos) | P2 | `orders/create/page.tsx:4890` | Tipo D | Falla atómica en multi-entrega (`handleCreateMultiOrders`) | Si la orden 2 falla, la orden 1 se duplica al reintentar | 🔴 P1 - Bloqueante | Pendiente |
| **RED-05** | D03 (Pricing) | P1 | `create:1431` vs `drafts:3798` vs `loading:1818` | Tipo B | 3 algoritmos de precios distintos | Discrepancia de precios entre cotización, correo y alistamiento | 🔴 P1 - Bloqueante | Pendiente |
| **RED-06** | D04 (Pedidos) | P2 | `orders/create/page.tsx:4024..8486` | Tipo A | 6 llamados a `window.confirm()` | Congela el hilo UI y bloquea PWA táctiles en bodega | 🟡 P3 - Higiene | Pendiente |
| **RED-07** | D04 (Pedidos) | P2 | `orders/create/page.tsx:3357` | Tipo A | Token hunting manual en `localStorage` | Inestabilidad en la extracción IA de pedidos | 🟡 P3 - Higiene | Pendiente |
| **RED-08** | D04 (Pedidos) | P2 | `orders/create/page.tsx:4310,5299` | Tipo A | Declaración doble de `formatT` | Código redundante producto de copy-paste masivo | 🟡 P3 - Higiene | Pendiente |
| **RED-09** | D06 (Logística) | P4 | `create:22,4225` vs `drafts:44,6317` | Tipo C | Ambos unificados sobre `computeLineWeightKg` + `extractPackWeightKgFromText` | Paridad de peso total de despacho y flete | 🟢 Resuelta | ✅ Cerrada (computeLineWeightKg) |
| **RED-10** | D04 (Pedidos) | P2 | `orders/create/page.tsx:5587` | Tipo E | Browser escribe en `inventory_movements` | Vulnerabilidad de manipulación de inventarios desde el cliente | 🔴 P1 - Bloqueante | Pendiente |

---

### 4. 🎯 Plan Táctico de Erradicación & Lista de Chequeo No Destructiva (Burndown Checklist)

```mermaid
flowchart LR
    O1["OLA 1: Riesgo Cero\n(Poda de Grasa & Formateadores)\nDiff: ~400 L"] --> O2["OLA 2: Riesgo Bajo\n(Extracción de 6 Submodales)\nDiff: ~2.400 L"]
    O2 --> O3["OLA 3: Riesgo Medio\n(Hooks Headless Compartidos)\nDiff: ~3.000 L"]
    O3 --> O4["OLA 4: Thin UI Final\n(Endpoint Atómico & UI <800 L)\nDiff: ~7.400 L"]
```

#### 🟢 OLA 1: Riesgo Cero (Poda de Grasa & Formateadores Puros)
- [ ] **Paso 1.1:** Extraer constantes (`THEME`, estilos inline, IDs canónicos) a `src/lib/orders/orderConstants.ts`.
- [ ] **Paso 1.2:** Extraer funciones utilitarias puras (`normalizeDocUnit`, `getAccountingIdDisplay`, `formatWeightKg`, `evaluateMathExpression`) a `src/lib/orders/orderFormatters.ts`.
- [ ] **Paso 1.3:** Erradicar la doble declaración de `formatT` (L4079 y L4984).
- [ ] **Paso 1.4:** Reemplazar los 6 `window.confirm()` por diálogos no bloqueantes (`ConfirmModal`).
*Criterio de Aprobación:* `npx.cmd tsc --noEmit` arroja 0 errores; paridad en `localhost:3001`.

#### 🟡 OLA 2: Riesgo Bajo (Extracción de Submodales Autónomos)
- [ ] **Paso 2.1:** Extraer Submodal 5 (Visor Flotante) a `src/components/admin/orders/FloatingDocumentViewerModal.tsx` (~195 L).
- [ ] **Paso 2.2:** Extraer Submodal 2 (Conversiones y Empaques Alt+E) a `src/components/admin/orders/PackagingConversionsModal.tsx` (~240 L).
- [ ] **Paso 2.3:** Extraer Submodal 3 (Variantes Alt+V) a `src/components/admin/orders/ProductVariantsConfigModal.tsx` (~28 L).
- [ ] **Paso 2.4:** Extraer Submodal 4 (Google Maps & Polígono) a `src/components/admin/orders/GoogleMapsPickerModal.tsx` (~660 L).
- [ ] **Paso 2.5:** Extraer Submodal 6 (División Multi-Entrega) a `src/components/admin/orders/MultiOrderSplitModal.tsx` (~293 L).
- [ ] **Paso 2.6:** Extraer Submodal 1 (Configuración de Producto) a `src/components/admin/orders/ProductConfigModal.tsx` (~1.005 L).
*Criterio de Aprobación:* `create/page.tsx` reduce ~2.400 líneas; atajos de teclado intactos.

#### 🟠 OLA 3: Riesgo Medio (Extracción de Hooks Headless Compartidos)
- [ ] **Paso 3.1:** Crear `src/hooks/orders/useOrderPricingResolver.ts`: Unifica `resolveContract`, matrices de acuerdos, campañas y permisos fuera de convenio (elimina RED-05).
- [ ] **Paso 3.2:** Crear `src/hooks/orders/useDeliverySchedule.ts`: Encapsula festivos, reglas de corte, horarios manuales y restricciones de día.
- [ ] **Paso 3.3:** Crear `src/hooks/orders/useGeolocationGeofence.ts`: Encapsula geocodificación, lat/lng y validación de cobertura.
- [ ] **Paso 3.4:** Crear `src/hooks/orders/useOrderCart.ts`: Encapsula gestión del carrito, descuentos de colaboradores, totales y deduplicación.
- [ ] **Paso 3.5:** Crear `src/hooks/orders/useStagedOrderAudit.ts`: Encapsula la mesa de auditoría de documentos, ingesta por IA y asignación rápida.
*Criterio de Aprobación:* 125 useStates consolidados en 5 hooks canónicos estructurados.

#### 🔴 OLA 4: Cierre Hermético Thin UI & Endpoint Transaccional Atómico
- [ ] **Paso 4.1:** Inyectar `useAuth()` y validación RBAC en el montaje de la página (elimina RED-01).
- [ ] **Paso 4.2:** Construir endpoint backend atómico `POST /api/orders/create` (o función RPC transaccional en PostgreSQL) con transacción real `BEGIN ... COMMIT` (elimina RED-02, RED-03, RED-04 y RED-10).
- [ ] **Paso 4.3:** Reducir `src/app/admin/orders/create/page.tsx` a un orquestador Thin UI limpio de **< 800 líneas**.
*Criterio de Aprobación:* Cero escrituras directas en Supabase desde el cliente; 0 errores de compilación TypeScript.

---

### 4.1 Matriz de Recursos Candidatos a Unificación Transversal (Eliminación de 4.600 Líneas Duplicadas)

La radiografía forense E2E revela que el mega-módulo de pedidos (`orders/create`) comparte 6 componentes y motores de cálculo idénticos con `EmailDraftsModule`, `orders/loading` y `orders/[id]`. La unificación de estos 6 recursos eliminará más de 4.600 líneas de código redundante:

| Recurso Candidato | Propósito Operativo | Módulos Donde Existe Hoy | Ubicación Actual en Código | Destino Canónico Canónico | Potencial de Reducción |
| :--- | :--- | :--- | :--- | :--- | :---: |
| **`ProductVariantCustomizerModal`** | Selección de opciones, tríada de preferencias cliente y mín. venta. | `create`, `drafts`, `loading`, `[id]` | `create:10689-11693`<br>`drafts:12000-12919`<br>`loading:6786-7315`<br>`[id]:1742-1825` | `src/components/admin/orders/ProductVariantCustomizerModal.tsx` | **~2.200 LOC** |
| **`ProductConversionsModal`** | CRUD en caliente de factores de conversión y empaques (Alt+E). | `create`, `drafts`, `loading` | `create:11694-11961`<br>`drafts:12920-13180`<br>`loading:6688-6720` | `src/components/admin/orders/ProductConversionsModal.tsx` | **~550 LOC** |
| **`evaluateMathExpression`** | Parsing aritmético seguro (`"3+2"`, comas/puntos) sin eval. | `create`, `drafts`, `staging` | `create:281`<br>`drafts:271`<br>`PhysicalSheet:55` | `src/lib/orders/orderFormatters.ts` | **~90 LOC** |
| **`useDeliveryScheduleRules`** | Festivos, restricciones cliente, hora de corte y multi-entrega. | `create`, `drafts`, `loading` | `create:2939, 10159`<br>`drafts:370, 1200`<br>`loading:1150` | `src/hooks/orders/useDeliveryScheduleRules.ts` | **~580 LOC** |
| **`useOrderPricingResolver`** | Motor único de precios B2B/B2C/Campañas (Erradica `RED-05`). | `create`, `drafts`, `loading` | `create:1361, 2000`<br>`drafts:3465, 4130`<br>`loading:1348` | `src/hooks/orders/useOrderPricingResolver.ts` | **~750 LOC** |
| **`FloatingDocumentViewerModal`** | Visor flotante PIP de PDF/Imágenes con barra de resumen sticky. | `create`, `drafts`, `loading` | `create:12674-12869`<br>`drafts:5800-5980`<br>`loading:8100` | `src/components/admin/orders/FloatingDocumentViewerModal.tsx` | **~450 LOC** |
| **TOTAL CONSOLIDADO** | **6 Refacciones Unificadas Transversales** | **4 Módulos Core** | **Coexistencia de 5.223 Líneas** | **Arsenal Modular Canónico** | **~4.620 LOC Netas** |

#### Checklist Secuencial No Destructivo para la Ventana de Mantenimiento Posterior:
- [ ] **Paso U1 (Utilidades Matemáticas Puras):** Extraer `evaluateMathExpression` a `src/lib/orders/orderFormatters.ts` y sustituir las 14 instancias locales en `orders/create`, `EmailDraftsModule` y `PhysicalSheetStagingTable`.
- [ ] **Paso U2 (Modal de Conversiones Alt+E):** Extraer `ProductConversionsModal.tsx` a `src/components/admin/orders/`, consumiéndolo desde `orders/create` y `EmailDraftsModule`.
- [ ] **Paso U3 (Visor PIP de Documentos):** Extraer `FloatingDocumentViewerModal.tsx` desacoplando `PdfCanvasViewer` y la barra de resumen inferior sticky.
- [ ] **Paso U4 (Hook de Reglas de Entrega):** Construir `useDeliveryScheduleRules.ts` unificando el cálculo de festivos y multi-entregas entre creación manual y borradores.
- [ ] **Paso U5 (Hook de Resolución de Precios):** Consolidar `useOrderPricingResolver.ts`, erradicando definitivamente la Estrella Roja `RED-05`.
- [ ] **Paso U6 (Modal Personalizador de Variantes):** Extraer `ProductVariantCustomizerModal.tsx`, reemplazando los 4 modales anónimos embebidos en `create`, `drafts`, `loading` y `[id]`.
- [ ] **Paso U7 (Auditoría Forense Final):** Ejecución de `npx.cmd tsc --noEmit` y prueba de regresión visual en `localhost:3001` sin errores.

---

---

### 5. 🏁 Veredicto de Certificación para Producción
- **Índice de Madurez E2E del Módulo:** **28% (Alerta Roja Arquitectónica)**
- **Total Estrellas Rojas Bloque A (Pedidos):** **8 Pendientes** (Bloqueantes P1: **5**, Higiene P3: **3**) · **2 Cerradas** (`RED-03`, `RED-09`) *(Re-auditoría `/cartografo` 2026-12-08)*.
- **Veredicto Operativo:** **APROBADO PARA SALIDA EN VIVO HOY EN MODO CODE-FREEZE.** La aplicación funciona gracias a los parches acumulados, pero requiere ejecutar el Burndown Plan de la Ola 1 a la Ola 4 en la próxima ventana de mantenimiento para garantizar estabilidad y mantenibilidad futura.

---

### 6. 🛡️ Resolución de Estrella Roja Transversal `RED-11`: Cadena Inventario -> Compras -> Alistamiento (`Escenario 457` / `SDD v1.9.412`)

- **Estado:** ✅ **RESUELTA Y UNIFICADA**
- **Problema Detectado:** Desconexión de fuentes de inventario inicial entre `InventoryDailyBalanceTab` (`Escenario 376`), `alistamiento-print`, `purchases-print`, `ManualDispatchWizardModal`, y `/ops/compras` (uso de `.lte` en lugar de `.lt`, fallback indebido a `calculatedStock` / `inventory_stocks`, zonas horarias UTC en lugar de `America/Bogota`, duplicación Col T entre `blind_count` y `blind_count_shift_close`, y ausencia de semáforo Andon previo al lanzamiento en `/admin/orders/loading`).
- **Remediación Canónica:**
  1. Motor único [`resolveInitialInventory.ts`](file:///c:/Projects/frufresco/src/lib/inventory/resolveInitialInventory.ts) (`resolveInitialInventory`, `resolveInitialInventoryFromData`, `reduceBlindCountMovements`, `findLastOperatedDate`, `getDailyManualChecklistStatus`, `evaluateInventoryGateStatus`, `replaceBlindCountMovementsForDate`, `recordInventoryGateOverride`).
  2. Todos los consumidores (`alistamiento-print`, `purchases-print`, `ManualDispatchWizardModal`, `/ops/compras`, `InventoryDailyBalanceTab`) consumen el mismo resolver con precedencia `bodegaPost10am ?? physicalCount ?? 0`, `blind_count_shift_close > blind_count`, salto automático de domingos/festivos sin operación y `0` estricto para SKUs no conteados.
  3. Antiduplicado Col T en `ops/inventory`, `PhysicalSheetIngestModal` y `DailyBalanceExcelImportModal`.
  4. Checklist de 5 pasos con `"Sin novedad hoy (0)"` y semáforo Andon + Modal de Fricción Consciente con override auditado (`public.inventory_gate_overrides`) en `/admin/orders/loading` y `ManualDispatchWizardModal`.

---

### 7. 🛡️ Resolución de Estrella Roja Transversal `RED-12`: Circuito Lanzamiento (`D+0`/`D+1`) -> Espacios Anticolisión -> Impresión Exclusiva -> Facturación 2 Cortes (`Escenario 461` / `SDD v1.9.416`)

- **Estado:** ✅ **RESUELTA Y CERTIFICADA (`auditor-tirano-sdd` Ronda 3: 96%)**
- **Problema Detectado:**
  1. Bloqueo de lanzamiento a `para_compra` para pedidos programados para `HOY` (`D+0`), bypass indebido de `isSuperAdmin` por permiso `admin.orders`, ausencia de asignación automática de `warehouse_spaces` en lanzamiento habitual e invisibilidad de espacios en `/admin/orders/loading`.
  2. Colisión de `Espacio 1` en base de datos al imprimir pedidos individuales (`ensureUniversalStagingSpaces` evaluaba solo el array parcial y silenciaba errores `{ error }` de Supabase PostgREST).
  3. Consulta SQL rota en `exportRelacionDocumentosExcel.ts` (`invoice_number` y `delivery_address` inexistentes en `public.orders`) y fallback indebido `FV ${o.sequence_id}`.
  4. Impresión duplicada de remisiones para clientes `FAC-IMP` en `contingency-print?mode=remissions` (omitiendo exclusión del Escenario 432), pantalla en blanco si toda la jornada era `FAC-IMP`, emojis Unicode y etiquetas `SKU`.
  5. Desfase de consecutivos `FV-XXXXX` entre la tabla (`sequence_id DESC` / `projectedInvoiceMap` sensible a filtros UI / `pendingFacImpOrdersCount` sin herencia de matriz), el modal de corte (`route -> stop -> sequence_id ASC`), `Excel Rápido WO`, fuga de Hogar con `document_type_override`, rechazo indebido de `is_batch_accumulated === false` (Escenario 451) e IVA/SKU hardcodeados en `/admin/commercial/billing/print/[id]`.
- **Remediación Canónica:**
  1. [`loading/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/orders/loading/page.tsx): habilitación de lanzamiento para `HOY` (`D+0`) y `MAÑANA` (`D+1`), `isSuperAdmin` restringido a roles administrativos reales, asignación automática de espacios en lanzamiento habitual con alerta explícita ante error, badge `Espacio #X` visible en tabla/`OrderCard`, fecha ISO saneada hacia el wizard y acceso directo `[Remisiones]`.
  2. [`stagingSpaceAllocator.ts`](file:///c:/Projects/frufresco/src/lib/stagingSpaceAllocator.ts) y [`ManualDispatchWizardModal.tsx`](file:///c:/Projects/frufresco/src/components/ManualDispatchWizardModal.tsx): consulta previa de `warehouse_spaces` ocupados por `delivery_date` ISO en Supabase con propagación estricta de `{ error }` en `SELECT`/`UPDATE`, clustering segmentado por fecha y erradicación de etiquetas `SKU`.
  3. [`printDocRules.ts`](file:///c:/Projects/frufresco/src/lib/orders/printDocRules.ts) y [`contingency-print/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/orders/contingency-print/page.tsx): fuente única `isOrderInvoiceRequiredForPrint` (normalizando arrays PostgREST y precedencia Hogar/Reposición/Obsequio/$0), exclusión por defecto de pedidos `FAC-IMP` en lote de remisiones con estado vacío informativo + toggle `[FAC-IMP omitidos (N)]`, cero emojis (`<FileText />`) y cero etiquetas `SKU`.
  4. [`exportRelacionDocumentosExcel.ts`](file:///c:/Projects/frufresco/src/lib/exportRelacionDocumentosExcel.ts): preservación de `options.orders` explícito, corrección SQL a `shipping_address`, `tax`, `billing_invoices!billing_invoices_order_id_fkey(invoice_number)` y `profiles(phone, contact_phone)`, soporte de prefijos DIAN dinámicos, rango compacto con `formatSpaceLabel` y erradicación del fallback `FV ${sequence_id}`.
  5. [`billingOrderUtils.ts`](file:///c:/Projects/frufresco/src/lib/commercial/billingOrderUtils.ts), [`billing/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/commercial/billing/page.tsx) y [`billing/print/[id]/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/commercial/billing/print/%5Bid%5D/page.tsx): unificación del orden canónico (`prioridad documental -> sequence_id ASC`), precedencia absoluta de Hogar `!isB2B -> 'remission'`, respeto a `is_batch_accumulated === false`, `projectedInvoiceMap` invariante sobre `pendingOrders`, `pendingFacImpOrdersCount` y `handleOpenCutPreview` unificados (9 estados + herencia matriz), e impresión de `FV-XXXXX`, `#accounting_id` e IVA dinámico en `/billing/print/[id]`.

### 🔴 RED-13: Contradicción Comercial `$0` Fuera de Acuerdo vs *General Institucional* y Desacople WMS `10A` / `10B` — ✅ Cerrado (Escenario 466)
- **Problema Detectado:** `resolve-agreement-pricing` inyectaba *General Institucional* sobre clientes con acuerdo y `allowOff = true` (Escenario 429 §3), mientras `orders/create` mantenía badges de `Remisión $0` y operaba en *Cero Split*, y `stagingSpaceAllocator` asignaba bahías separadas a órdenes padre/hijo en lugar de compartir una misma bahía física (`10A` / `10B`).
- **Remediación Canónica:** Restauración de `$0 COP` estricto fuera de acuerdo en `/api/orders/resolve-agreement-pricing` y `EmailDraftsModule`, partición atómica A/B (`is_off_agreement_split` + `parent_order_id`) en captura de pedidos, y unificación de bahía compartida `10A` / `10B` en `stagingSpaceAllocator.ts`, `ManualDispatchWizardModal.tsx`, `StagingSpacesManagement.tsx`, `alistamiento-print` y `contingency-print`.

---

### 8. 🧭 Cartografía Forense Pre-Despliegue Simultáneo: Transporte (`/admin/transport`) & Operaciones Gemba (`/ops/*`) (`2026-11-17`)

#### 8.1 Principio Rector de Diseño (Corte de Concepto + Goldfish Pre-Vuelo)
- **Fuente Única de Verdad (Modo Manual → Pantallas 1:1, Innegociable):** Las 5 operaciones activas funcionan hoy en Modo Manual sobre planillas estandarizadas (`purchases-print`, `receiving-print`, `alistamiento-print`, `contingency-print`) y 2 Cortes de Facturación (`Corte Tarde PM` para `FAC-IMP` y `Corte Mañana AM` para Remisiones → `.xls` BIFF8 44 cols). Toda pantalla digital en piso (`/ops/*`) y consola TMS (`/admin/transport`) debe replicar **con paridad matemática exacta 1:1 y conservación de masa** esas mismas cantidades, pesos (ej. `20 kg` en `purchases-print` = `20 kg` exactos en `/ops/compras`), células, unidades normalizadas, `#accounting_id`, bahías `1–150` (`10A/10B`) y reglas contables. Cualquier desviación frente a las planillas impresas es un bloqueo `P0` del Modo Digital.
- **Pieza Diferenciada Única:** [`/ops/picking/dashboard`](file:///c:/Projects/frufresco/src/app/ops/picking/dashboard/page.tsx) ("Tablero de Juegos") para coordinar en vivo el avance de las células de alistamiento y habilitar el paso a Rectificación de Muelle al alcanzar el `100%`.
- **Coreografía Operativa Fabián → Camilo (Modelo A — Espacios Inmutables por Peso Descendente):** **Fabián** lanza primero en Opción A Digital (`/admin/orders/loading`) —con la misma regla en Manual y Digital—, congelando las bahías `1–120+` (nominal `120` con crecimiento elástico `121+`, del pedido combinado Padre+Hijo más pesado en `Espacio 1` al más liviano, Tanda 2 inmutable) en `orders.warehouse_spaces` e imprimiendo Remisiones/Rótulos; luego **Camilo** asigna camiones y conductores en `/admin/transport` con `preserveExistingSpaces = true` (`Escenario 477 §1.4`), sin alterar ni recalcular jamás las bahías ya impresas.

#### 8.2 Inventario Vivo en Producción vs Sandbox (`Supabase` — Corte `2026-11-20`)
- **Migración `20261117_unified_transport_ops_deploy.sql`:** Aplicada en producción (`operational_shifts` con `0` filas activas -> `/api/ops/shifts` opera por defecto en `manual_mirror`; `asset_movements` con sus 7 columnas nuevas; `route_stops.estimated_arrival`, `billing_returns` y `customer_service_pqrs` actualizadas). *(Resuelto por `20261120_ops_digital_hardening.sql` / `RED-21` y `RED-22`: `routes.total_crates` y `provider_novelties.notes` ya existen en esquema).*
- **Estado de Pedidos (`orders`, últimos 7 días en Producción al `2026-11-20`):** `359` en `para_compra` y `41` en `pending_approval` (`0` en `picking`, `ready_for_dispatch`, `in_transit` o `delivered`). Aislamiento físico montado en `FruFrescoSandbox` (`xqhjlfhjnnrmwvklppsh.supabase.co`) con `45` pedidos del día `2026-11-20` (`42` `para_compra`, `3` `pending_approval`).
- **Flota (`fleet_vehicles`):** `7` furgones propios (`NHP287`, `WNM153`, `WFH273`, `WFW369`, `WLS083`, `PMW071`, `WCW333`). Solo **3** (`NHP287`, `WNM153`, `WFH273`) tienen IMEI satelital Apps-360 activo; **4 furgones propios están sin telemetría M2M (`gps_imei = null`)**.
- **Rutas (`routes` / `route_stops`):** `3` rutas históricas (`2026-10-19`, `driver_id: null`) y **`0` paradas** en `route_stops`.
- **Personal Operativo & Seguridad (`collaborators` vs `profiles`):** `53` registros en `collaborators` (`51` activos, `20` roles; incluidos conductores, líderes de lista, auxiliares de bodega, auxiliares de ruta y comprador), `0` cuentas operativas de conductor/picker/comprador en `profiles` (en Sandbox existen 3 cuentas dedicadas de prueba). **Falla crítica de seguridad detectada en BD viva:** las `544` cuentas `b2b_client` y `84` cuentas `b2c_client` (`628` clientes externos) tienen `profile_type = 'employee'`, burlando el filtro `isStaff` de `OpsLayout` y `/api/ops/shifts`.
- **Canastillas (`asset_movements`):** Tabla saneada con 7 columnas por `20261117`; `/ops/devoluciones` y `ops/driver/delivery/[id]` ya registran en `asset_movements` (`RED-22`), quedando pendiente completar `profile_id`/`route_id`/`balance_after` y actualización de `profiles.crate_balance` desde `/ops/devoluciones` en el `Escenario 586`.

#### 8.3 Censo de Estrellas Rojas Activas del Acople `Transporte + Despachos + /ops/*` *(Re-auditoría `/cartografo` 2026-12-08)*
| ID | Severidad | Archivo(s) & Línea(s) | Falla Forense / Contradicción con Modo Manual | Estado |
| :--- | :---: | :--- | :--- | :---: |
| **`RED-14`** | 🔴 **P1** | [`ops/layout.tsx:76-149,350-352`](file:///c:/Projects/frufresco/src/app/ops/layout.tsx#L76-L149), [`api/ops/shifts:113`](file:///c:/Projects/frufresco/src/app/api/ops/shifts/route.ts#L113), [`confirm/route.ts:211-216`](file:///c:/Projects/frufresco/src/app/api/transport/confirm/route.ts#L211-L216), [`supervisor/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recepcion/supervisor/page.tsx) | **Brecha de Identidad, Bypass `isStaff` & RBAC:** Bypass `isStaff` y `resolvedDriverName` cerrados en Escenario 477; cable muerto `collaborators.allowed_modules` podado y guardia `canAccessRecepcionSupervisor` unificado en Escenario 579. | ✅ Cerrada (Escenarios 477 & 579) |
| **`RED-15`** | 🔴 **P1** | [`InventoryDailyBalanceTab.tsx:1625`](file:///c:/Projects/frufresco/src/components/InventoryDailyBalanceTab.tsx#L1625), trigger SQL `trigger_deduct_picking` | **Doble Descuento `2x Venta` (`Col H` / `Col S`):** Mitigado contra error de carga en Escenario 530; mantiene `committedSalesMap.size === 0` global sin granularidad por SKU/orden bajo **Candado `READ-ONLY` Modo Manual**. | 🔴 Abierta (Deuda latente bajo Candado Manual) |
| **`RED-16`** | 🔴 **P1** | [`constants.ts:22-46`](file:///c:/Projects/frufresco/src/lib/constants.ts#L22-L46), [`alistamiento-print:444`](file:///c:/Projects/frufresco/src/app/admin/orders/alistamiento-print/page.tsx#L444), [`contingency-print:715`](file:///c:/Projects/frufresco/src/app/admin/orders/contingency-print/page.tsx#L715) | **Agujero Negro de `OPERATIONAL_STATUSES` & Contagio al Modo Manual:** Listas canónicas unificadas en Escenario 571 y contagio neutralizado (`rectificacion`/`driver` no escriben estados bloqueados); quedan listas locales en `*-print` congeladas bajo Candado Manual. | 🟡 Parcial (Contagio neutralizado) |
| **`RED-17`** | 🔴 **P1** | [`confirm/route.ts:255-271`](file:///c:/Projects/frufresco/src/app/api/transport/confirm/route.ts#L255-L271), [`manifest/excel/route.ts:32-39`](file:///c:/Projects/frufresco/src/app/api/transport/manifest/excel/route.ts#L32-L39), [`orders/route.ts:29`](file:///c:/Projects/frufresco/src/app/api/transport/orders/route.ts#L29), [`RoutePlanner.tsx:250-255,835`](file:///c:/Projects/frufresco/src/components/RoutePlanner.tsx#L250-L255) | **Colisiones de Bahías `1–150`, `10A/10B` y Manifiesto sin Auth:** Corregido en Escenarios 477 y 571 (`assigned_route_id IS NULL`, `getOperationalTargetDate(20)`, `resolvedDriverName`, auth `401` y `getOrderSpaceDisplayLabel` en manifiesto). | ✅ Cerrada (Escenarios 477 & 571) |
| **`RED-18`** | 🔴 **P1** | [`rectificacion/[routeId]/page.tsx:439-550`](file:///c:/Projects/frufresco/src/app/ops/rectificacion/%5BrouteId%5D/page.tsx#L439-L550), [`driver/route/[id]/page.tsx:63-131,453`](file:///c:/Projects/frufresco/src/app/ops/driver/route/%5Bid%5D/page.tsx#L63-L131), [`driver/page.tsx:403`](file:///c:/Projects/frufresco/src/app/ops/driver/page.tsx#L403) | **Paradoja `FAC-IMP`, Pérdida de IVA (`tax`) & Deadlock `rectified`:** Guarda `manual_mirror`, preservación de `tax`, soporte `rectified` y restricción del bypass a `isSandboxEnv && isAdmin` implementados en Escenario 477. | ✅ Cerrada (Escenario 477) |
| **`RED-19`** | 🔴 **P1** | [`driver/delivery/[id]/page.tsx:81,349,412`](file:///c:/Projects/frufresco/src/app/ops/driver/delivery/%5Bid%5D/page.tsx#L81), [`devoluciones/page.tsx:164-274`](file:///c:/Projects/frufresco/src/app/ops/devoluciones/page.tsx#L164-L274), [`api/ops/shifts:224-286`](file:///c:/Projects/frufresco/src/app/api/ops/shifts/route.ts#L224-L286), [`ops/page.tsx:78`](file:///c:/Projects/frufresco/src/app/ops/page.tsx#L78) | **Triple Descuadre en Entregas (`Col O`, `billing_returns`, `close_day`):** Corregido `profile_id` + `dedup_key`, ventana Bogotá `-05:00`, guarda `manual_mirror`, `closed_orders_count`/`closed_routes_count` y cierre seguro en Escenario 477. | ✅ Cerrada (Escenario 477) |
| **`RED-20`** | 🔴 **P1** | [`picking/page.tsx:128-388`](file:///c:/Projects/frufresco/src/app/ops/picking/page.tsx#L128-L388), [`picking/terminal/page.tsx:58-127`](file:///c:/Projects/frufresco/src/app/ops/picking/terminal/page.tsx#L58-L127), [`loading/page.tsx:4344,6156`](file:///c:/Projects/frufresco/src/app/admin/orders/loading/page.tsx#L4344) | **Ceguera Nocturna & Desalineación de Células:** Unificado con `PICKING_PIPELINE_STATUSES`, `warehouse_spaces`, `normalizeOperationalCell`, activación `/api/ops/shifts` y enlace a Tablero en Escenarios 477 & 571. | ✅ Cerrada (Escenarios 477 & 571) |
| **`RED-21`** | 🟠 **P2** | [`compras/page.tsx:5887`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx#L5887), [`recepcion/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recepcion/page.tsx), [`20261120_ops_digital_hardening.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261120_ops_digital_hardening.sql) | **Fugas en Abastecimiento (`Col G`, `Col K`, Esquema PQRS):** Cero columnas fantasma PQRS, cero `alert`/`prompt` bloqueantes y migración `provider_novelties.notes` aplicada (Escenarios 477, 569 & 575). | ✅ Cerrada (Escenarios 477, 569 & 575) |
| **`RED-22`** | 🟠 **P2** | [`20261120_ops_digital_hardening.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261120_ops_digital_hardening.sql), [`transport/page.tsx:195,1876`](file:///c:/Projects/frufresco/src/app/admin/transport/page.tsx#L195), [`delivery/[id]/page.tsx:466-518`](file:///c:/Projects/frufresco/src/app/ops/driver/delivery/%5Bid%5D/page.tsx#L466-L518), [`devoluciones/page.tsx:341-343`](file:///c:/Projects/frufresco/src/app/ops/devoluciones/page.tsx#L341-L343) | **Kardex de Canastillas Roto & `total_crates`:** Columna `routes.total_crates`, registro en `asset_movements`, `profile_id` y `STOREFRONT_CRATE_PRODUCT_ID` resueltos en Escenario 477. | ✅ Cerrada (Escenario 477) |
| **`RED-23`** | 🟡 **P3** | [`route-map/[id]/page.tsx:34-61`](file:///c:/Projects/frufresco/src/app/ops/driver/route-map/%5Bid%5D/page.tsx#L34-L61), [`driver/delivery/[id]`](file:///c:/Projects/frufresco/src/app/ops/driver/delivery/%5Bid%5D/page.tsx#L49), [`ActivityLog.tsx`](file:///c:/Projects/frufresco/src/components/ActivityLog.tsx), [`admin/transport/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/transport/page.tsx) | **Telemetría, Mocks y Reglas de Oro:** `useMobileGpsTracker` activo en furgones sin IMEI, filtro por fecha en `driver`, cero `mock`/emojis en `ActivityLog` y estándar `5B` en `transport` (Escenario 477). | ✅ Cerrada (Escenario 477) |
| **`RED-24`** | 🔴 **P1** | [`sandboxGuard.ts`](file:///c:/Projects/frufresco/src/lib/sandboxGuard.ts), [`hostingerImapSync.ts:16,637`](file:///c:/Projects/frufresco/src/lib/orders/hostingerImapSync.ts#L16), [`package.json:49`](file:///c:/Projects/frufresco/package.json#L49), [`SandboxModeBadge.tsx:18`](file:///c:/Projects/frufresco/src/components/SandboxModeBadge.tsx#L18) | **Blindaje Sandbox Permanente Vercel (`frufresco-sandbox`):** `isSandboxMode()` aplicado en IMAP, watchdog, `sync-prices` y `apps360`, `"zod": "^4.3.5"` en `package.json` y `no-print` en `SandboxModeBadge` (Escenario 477). | ✅ Cerrada (Escenario 477) |
| **`RED-25`** | 🔴 **P1** | [`api/transport/telemetry/route.ts:51-190`](file:///c:/Projects/frufresco/src/app/api/transport/telemetry/route.ts#L51-L190), [`api/transport/manifest/excel/route.ts:32-35`](file:///c:/Projects/frufresco/src/app/api/transport/manifest/excel/route.ts#L32-L35), [`20261120_ops_digital_hardening.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261120_ops_digital_hardening.sql) | **Seguridad Endpoints, Migración & Gobernanza Git:** Auth `401`, prioridad `hardware_gps`, rechazo de placas no registradas y migración `20261120` aplicada (Escenario 477). | ✅ Cerrada (Escenario 477) |
| **`RED-26`** | 🟡 **P3** | [`driver/route/[id]/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/driver/route/%5Bid%5D/page.tsx), [`ActivityLog.tsx`](file:///c:/Projects/frufresco/src/components/ActivityLog.tsx) | **Higiene UI Residual:** `confirm()`/`alert()` erradicados con modales/banners inline y llamada legada `window.showToast(...)` eliminada en `ActivityLog.tsx` y rutas driver. | ✅ Cerrada (Escenario 585) |
| **`RED-PICK-01`** | 🟠 **P2** | [`usePickingBoardData.ts`](file:///c:/Projects/frufresco/src/hooks/usePickingBoardData.ts), [`pickingBoardEngine.ts`](file:///c:/Projects/frufresco/src/lib/ops/pickingBoardEngine.ts), [`PickingFidsView.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/dashboard/components/PickingFidsView.tsx) | **Tablero TV con `ESCASO EN PLAZA` (`isPlazaShortage`):** Conectado `fetchActiveShortagesByDate` (separado de `isShortage` de bodega) en TV1/TV2. | ✅ Cerrada (Escenario 582-C) |
| **`RED-PICK-02`** | 🟡 **P3** | [`picking/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/page.tsx), [`picking/terminal/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/terminal/page.tsx) | **Homologación OPS Día/Noche & Diálogos:** Cockpit unificado en tokens `--ops-*` reales, cero `alert()`/`window.confirm()`, cero emojis, `/terminal` redirige. | ✅ Cerrada (Escenario 582-A) |
| **`RED-PICK-03`** | 🟠 **P2** | `picking/cliente/[id]/page.tsx` (eliminado) | **Ruta Huérfana Eliminada con Portabilidad:** Portada transición `approved → in_preparation` y PQR válida (`category: 'producto'`, dedup `limit(1)`) a `usePickingCockpitData.ts` y eliminada la ruta huérfana. | ✅ Cerrada (Escenario 582-A) |
| **`RED-PICK-04`** | 🟠 **P2** | [`usePickingBoardData.ts`](file:///c:/Projects/frufresco/src/hooks/usePickingBoardData.ts), [`pickingBoardEngine.ts`](file:///c:/Projects/frufresco/src/lib/ops/pickingBoardEngine.ts) | **Cobertura Unidades & Familia en TV:** Cobertura normalizada vía `unitConversionEngine` + regla `familyStockResolver` sin consolidar `parent_id`, sobre una sola fecha operativa en Cockpit. | ✅ Cerrada (Escenario 582-C) |
| **`RED-PICK-05`** | 🟠 **P2** | [`usePickingCockpitData.ts`](file:///c:/Projects/frufresco/src/hooks/usePickingCockpitData.ts), [`usePickingBoardData.ts`](file:///c:/Projects/frufresco/src/hooks/usePickingBoardData.ts) | **Realtime Único `'picking-dual-board-realtime'`:** Retirado `'picking-realtime'`; `item-picked` aplica parche optimista en TV (`lastBroadcastLatencyMs`) + `postgres_changes` con debounce. | ✅ Cerrada (Escenario 582-A/C) |
| **`RED-PICK-06`** | 🔴 **P1** | [`usePickingCockpitData.ts`](file:///c:/Projects/frufresco/src/hooks/usePickingCockpitData.ts), [`SPEC.md`](file:///c:/Projects/frufresco/SPEC.md) | **Aislamiento Sandbox, `DT-17` y Verdad Kardex:** `isSandboxMode()`, borrado idempotente de 6 `reference_type`, `parseBogotaDate`, `{ error }` estricto, `DT-17` con `[SIN_STOCK_BODEGA]` y trigger `trigger_deduct_picking` versionado en `Escenario 612` (`20261211140000`). | ✅ Cerrada (Escenarios 582 & 612) |

#### 8.4 Dictamen Goldfish en Frío & Cierre Contractual (`Escenario 477` — `SDD v1.9.432`)
El Dictamen Goldfish en Frío (`2026-11-20`) emitió `🔴 VETO PREVENTIVO` sobre `C1..C6` y sobre el despliegue Sandbox en Vercel. Todas las compuertas y remediaciones exigidas quedan formalizadas y tipadas en **`Escenario 477` (`SPEC.md §1..§6`)** bajo los siguientes tres pilares innegociables:
1. **Candado `READ-ONLY` del Modo Manual (`Escenario 477 §1`):** Prohibición absoluta de editar `ManualDispatchWizardModal.tsx`, `stagingSpaceAllocator.ts`, `InventoryDailyBalanceTab.tsx`, `orders/create`, `EmailDraftsModule`, `*-print`, `billing/*` u Opción B en `orders/loading`; y prohibición de escribir `'ready_for_dispatch'`/`'in_transit'` en `orders.status` para preservar la compatibilidad 1:1 con las planillas manuales (`RED-16`).
2. **Aislamiento Real Sandbox + Gobernanza `main` vs `liard` (`Escenario 477 §2–§3`):** Contrato `src/lib/sandboxGuard.ts` (`isSandboxMode()`), kill-switches en crons/emails/GPS/GCP, inclusión explícita de `zod` en `package.json`, `print:hidden` en `SandboxModeBadge.tsx`, limpieza de `app_settings`/webhooks/crons en `FruFrescoSandbox` (`xqhjlfhjnnrmwvklppsh`), prohibición temporal de `npm run publish` (`main:liard`) y **Compuerta Obligatoria de Apagado Permanente `DG-1..DG-5`** (`Escenario 477 §6`).
3. **Cierre Forense Digital → Transporte → OPS (`Escenario 477 §4–§5`):** Corrección de `isOperationalStaffProfile` (cerrando el bypass de `628` clientes), migración SQL `20261120_ops_digital_hardening.sql`, reparación del deadlock `rectified` + preservación de `tax` en `rectificacion`, cierre de endpoints sin auth (`manifest/excel`, `telemetry`), ajuste `ops/page` ↔ `shifts` y cierre completo de `RED-14` a `RED-25` sin tocar el Modo Manual.

---

### 9. 🚀 Hito de Lanzamiento en Vivo (`https://www.frufresco.co`) & Consolidación de Push Recientes (`2026-11-23` – `2026-11-25`)

> **ESTADO OPERATIVO ACTUAL:** **🟢 AL AIRE EN VIVO EN `https://www.frufresco.co`** (desplegado desde `origin/liard`, con espejo QA aislado en `https://frufresco-sandbox.vercel.app` desde `origin/main` + `FruFrescoSandbox`).

| Vertical / Módulo | Escenarios & Commits Clave | Capacidad Consolidada en Producción / Sandbox |
| :--- | :--- | :--- |
| **Lanzamiento `www.frufresco.co` & Seguridad Zero-Trust** | `Escenario 487` (`a8e74cc8`), `Escenario 490` Launch (`b2decffe`) | Eliminación de rutas debug SQL; SEO/OpenGraph/`robots.ts`/`sitemap.ts` sobre `frufresco.co`; páginas legales Colombia (`/privacidad` Ley 1581/2012, `/terminos` Ley 1480/2011); correos oficiales `pedidos@frufresco.co` y `contacto@frufresco.co`; JWT Bearer obligatorio (`verifyStaffBearer`) y `created_by` en endpoints de pedidos y auditoría. |
| **Transporte, Ruteo Óptimo Google & Mapa Espagueti** | `Escenario 477` (`50fff93b`, `1e8375ae`, `3edf204d`), `Escenario 493` (`a99830e2`, `2c2ca753`) | `POST /api/transport/optimize` conectado a Google `optimizeTours` v1 Zero-Mock con costos reales (`costPerKilometer: 2.0`, `costPerHour: 40.0`, `costPerTraveledHour: 20.0`), `searchMode: 'CONSUME_ALL_AVAILABLE_TIME'`, techo descarga `180` min, tráfico predictivo en múltiplos de 7 días (`weekday_projected` / `live_predictive`), ventanas persistentes en `logistic_parameters` (**Institucional `06:00–10:00`**, **Hogar `10:00–14:00`**), higiene GPS (`src/lib/transport/gpsHygiene.ts`), `RouteSpaghettiMapModal.tsx` a pantalla completa y enlaces a Google Maps con *chunking* `<= 10` paradas. |
| **Inventarios, Sobrepeso, Compras & Familias** | `Escenarios 483–486`, `488` (`fbe1df3c`, `cc763f79`), `489` (`d4740cd7`), `495` (`4c8fec15`), `496` (`2c2ca753`) | Zona horaria Bogotá (`UTC-5`), cierre parcial vs definitivo (`Inv. Hoy`), umbral gobernable de sobrepeso (`overweight_billing_threshold_cop = $2.000 COP`), captura híbrida digital + manual (`Col M`), árbitro automático en Facturación, Pareto `Fuga Total \| Sobrepeso Pesada (M vs P)` en Dashboard, paridad 1:1 Excel 24 cols en familias (`Base / Estándar`), conciliación `Faltantes`/`Sobrantes` exclusiva en padre consolidado, jerarquía padre–hijos en planilla de compras (`purchases-print`), y visibilidad no-invasiva de stock familiar en Alistamiento impreso (`alistamiento-print`) y OPS digital (`/ops/picking` y `/ops/picking/terminal`) mediante `familyStockResolver.ts`. |
| **Facturación, Carril `billing_only`, PQRS & Captura** | `Escenarios 479–481`, `490` (`02af3dc4`), `491` (`c90b6a81`), `492` (`07b12bb6`), `494` (`6d23d86a`) | Carril aislado `status = 'billing_only'` con acceso Zero-Trust exclusivo para Angied y Julissa (`/api/commercial/billing/historical-order` + `HistoricalBillingOrderModal.tsx`) y cierre de 6 fugas operativas; botón directo de reversión atómica de cortes con doble confirmación y candados DIAN/World Office/NC; bloqueo de cambio comercial en rectificación PQRS, reapertura controlada e idempotencia reposición D+1; y resaltado sincronizado lado a lado en captura de pedidos. |
| **Tooling Sandbox (`scripts/sync-sandbox-today.mjs`)** | Commit actual | Saneamiento automático de `invoice_id` inexistente al importar pedidos diarios desde Producción (solo-lectura) hacia Sandbox. |

---

## 🗺️ Anexo Cartográfico 2026-12-01 — Pipeline Tarifario de 3 Caminos (Escenario 521) & Censo F1–F14

> **Línea Base de Producción (01/12/2026):** `256` perfiles B2B activos · `185` en Camino 2 (`119` limpios + `37` en colisión con Camino 3 + herencia) · `24` acuerdos individuales activos en Camino 3 · `55` sin acuerdo · `9` punteros muertos (`active_master_agreement_id`) · `128` SKUs sin costo en `commercial_cost_matrix`.

```mermaid
flowchart TD
    subgraph C1["CAMINO 1: Matriz de Costos -> Modelos (Hogar, Obsequios & Leads)"]
        M1["commercial_cost_matrix (553 SKUs)"] --> M3["Costo Base"]
        M2["🟢 F1: Filtro compras 2025/sin unidad + Doble Seguro + Andon 2 Bandas"] --> M3
        M3 --> M4["pricing_model_prices: Clientes Hogar | Corporativo | Cotizaciones Leads"]
    end

    subgraph C2["CAMINO 2: Acuerdos Especiales — Nivel 1 (4) + Nivel 2 (15+ editables) (~95% B2B)"]
        S1["SpecialAgreementsModule (Nivel 1 + Nivel 2 Lista 1..15)"] --> S2["special_agreement_models + master_quote_id + quote_items"]
        S2 --> S3["🟢 F2: Membresía unificada en samc + 13 punteros limpiados + Paridad CRM"]
        S2 --> S4["🟢 F3: Corte 1:00 p. m. COT (alerta no restrictiva + audit_logs)"]
    end

    subgraph C3["CAMINO 3: Acuerdos Institucionales 1 a 1 (~5% Excepciones B2B)"]
        I1["CommercialAgreementsModule"] --> I2["quotes (status='agreement') + quote_items"]
        I2 --> I3["🟢 F4: Exclusividad C2 XOR C3 por client_id + Modal + Triggers SQL + Sede C3 > Sede C2 > Matriz"]
        I2 --> I4["🟢 F11: updated_by_name en quote_items + audit_logs sin silencios"]
    end

    subgraph ENG["MOTOR ÚNICO (/api/orders/resolve-agreement-pricing)"]
        E1["Jerarquía 2 Pasadas: 1. Sede (C3) > 2. Matriz (C3) > 3. Lista Maestra (C2)"]
        E1 -->|"🟢 F5: !hasAssignedAgreement"| E_NO["Remisión $0 Interna (Asignar Precio $0) + Bloqueo solo pedido en Portal B2B"]
        E1 -->|"Vigente / Gracia <= 30d"| E_OK["Precio Acuerdo (o $0 / Bloqueo si fuera de convenio)"]
        E1 -->|"Vencido > 30d"| E_EXP["Remisión $0 COP"]
    end

    subgraph CH["CANALES DE CAPTURA, EDICIÓN & REASIGNACIÓN"]
        D1["orders/create (🟢 F6: 5x base_price erradicados)"] --> DB["order_items.unit_price"]
        D2["EmailDraftsModule + approve (🟢 F7: fail-closed $0)"] --> DB
        D3["orders/[id] (🟢 F8: usa resolve-agreement-pricing)"] --> DB
        D4["orders/loading reasignar (🟢 F9: $0 si destino sin tarifa)"] --> DB
        D5["b2b/dashboard, orders/public, ProductGrid (🟢 F12-F14)"] --> DB
    end

    subgraph CALIDAD["CONTROL DE CALIDAD & NOVEDADES PQRS (novedades + pqrAdjustmentEngine)"]
        Q1["customer_service_pqrs + billing_returns"] --> Q2{"Estado PQRS / Return"}
        Q2 -->|"pending / in_progress / pending_review"| Q_HOLD["Retenido por Calidad (isReadyForCut = false)"]
        Q2 -->|"approved: pqr_ajuste_factura_net / driver_app"| Q_FV["Descuenta neto en Factura Venta (FV)"]
        Q2 -->|"approved: pqr_nota_credito (is_credit_note)"| Q_NC["Genera Nota Crédito (NC) aparte"]
        Q2 -->|"approved: Reposición física / Sin costo"| Q_NONE["Sin impacto financiero en FV ni NC"]
    end

    Q_CTRL["🟢 F15: Aprobación Comercial NC (pending_review -> Tareas Pendientes + OPS Adapter + Rebote Urgente PQRS)"]

    subgraph FAC["CORTE DE FACTURACIÓN -> WORLD OFFICE (billing/page.tsx)"]
        W1["🟢 F10: Semáforo Pre-Corte vs acuerdo vigente + Canal Bidireccional Facturación ↔ Comercial"]
        W2["Exportación Excel World Office: FV Neta + NC Separadas"]
        W1 --> W2
    end

    M4 --> ENG
    S2 --> ENG
    I2 --> ENG
    ENG --> CH
    DB --> Q1
    DB -->|"Sin novedades abiertas"| W1
    Q_FV --> Q_CTRL
    Q_NC --> Q_CTRL
    Q_NONE --> Q_CTRL
    Q_CTRL --> W1
```

### Censo de Estrellas Rojas Tarifarias (`F1`–`F15` — Escenario 521)

| Tag | Dominio | Archivo & Líneas | Defecto en Código / BD | Estado |
| :---: | :--- | :--- | :--- | :---: |
| **F1** | Camino 1 | `src/lib/pricingUtils.ts`, `costFreshnessGuard.ts`, `data.ts`, `CommercialCostAndonBanner.tsx` | Blindado contra compras 2025/sin unidad + Doble Seguro Storefront/Cotizaciones (`>15d`/`$0`) + Andon 2 Bandas | Completado (Local) |
| **F2** | Camino 2 | `SpecialAgreementsModule.tsx`, `ClientsModule.tsx` | Seed `Lista 1..15`, Rejilla Colapsable Nivel 2 (Opción 2A) editable, 13 punteros muertos limpiados y paridad CRM | Completado (Local) |
| **F3** | Camino 2/3 | `agreementEffectiveGuard.ts`, `SpecialAgreements`, `CommercialAgreements` | Corte operativo `1:00 p. m. COT`: futuro (`00:01`) y `<13:00` libres; `>=13:00` alerta no restrictiva + conteo pedidos abiertos + `audit_logs` | Completado (Local) |
| **F4** | Camino 2↔3 | `agreementConflictGuard.ts`, `AgreementPathSwitchModal.tsx`, `SpecialAgreements`, `CommercialAgreements`, `resolve-agreement-pricing` | `5` Casas Matrices saneadas a C3; `LAO KAO S.A.` en C2 con sedes `#195`/`#228` intactas en C3; modal compartido, precedencia `Sede C3 > Sede C2 > Matriz C3 > Matriz C2` y migración triggers `20261210100000` | Completado (Local) |
| **F5** | Motor & Canales | `giftRemissionGuard.ts`, `resolve-agreement-pricing/route.ts`, `billingOrderUtils.ts`, `assign-off-agreement-prices`, `orders/create`, `email-drafts/approve`, `EmailDraftsModule`, `b2b/dashboard` | Cero fallback a `General Institucional` o `pricing_model_id` residual en B2B sin acuerdo; Remisión `$0` estampada en canales internos; defensa en profundidad Facturación (`isOrderUnpricedOffAgreement` + limpieza `[SIN ACUERDO]`); bloqueo solo de confirmación en Portal B2B preservando históricos/facturas/acuerdos | Completado (Local) |
| **F6** | Pedidos | `src/app/admin/orders/create/page.tsx` | Erradicados `5` fallbacks a `products.base_price` | Completado (Local) |
| **F7** | Correo | `EmailDraftsModule.tsx`, `email-drafts/approve/route.ts` | Erradicado `base_price` + fail-closed `$0` sin tarifa oficial | Completado (Local) |
| **F8** | Edición | `src/app/admin/orders/[id]/page.tsx:422` | `addProductToEditList` migrado a `/api/orders/resolve-agreement-pricing` | Completado (Local) |
| **F9** | Despacho | `src/app/admin/orders/loading/page.tsx:1288-1325` | Reasignación de sede pone `$0` si destino no tiene tarifa en acuerdo | Completado (Local) |
| **F10** | Facturación | `preCutPriceAudit.ts`, `preCutPriceAuditServer.ts`, `audit-pre-cut-prices`, `resolve-price-audit`, `billing/page.tsx`, `CommercialUnifiedDashboard.tsx` | Semáforo Pre-Corte batch (Rojo bloqueo / Amarillo lista posterior / Verde validado), cierre 3 exports World Office sin saltos FV, y canal bidireccional Facturación ↔ Comercial (`logistics_data.pre_cut_price_audit` + `pqrAdjustmentEngine`) | Completado (Local) |
| **F11** | Camino 3 | `CommercialAgreementsModule.tsx:1872-2075` | `updated_by*` en `quote_items` + `collaborator_id` y `{ error }` en `audit_logs` | Completado (Local) |
| **F12** | Portal B2B | `src/app/b2b/dashboard/page.tsx:1176` | Estandarizado `type: 'b2b'` | Completado (Local) |
| **F13** | Público | `api/orders/public/route.ts`, `ProductGridContainer.tsx` | Migrados a `special_agreement_model_clients` sin `base_price` | Completado (Local) |
| **F14** | Gobernanza | `giftRemissionGuard.ts` + `.agents/AGENTS.md §6` | Helper `isGiftRemissionProfile` centralizado y `AGENTS.md §6` alineado | Completado (Local) |
| **F15** | Calidad → Facturación | `20261210110000_f15_billing_returns_pqr_id.sql`, `physicalReturnAdapter.ts`, `credit-notes/review`, `CommercialCostAndonBanner.tsx`, `FinancialAdjustmentModal.tsx`, `pqrAdjustmentEngine.ts`, `billing/page.tsx`, `customer-service/page.tsx` | Compuerta NC (`pending_review`), barra unificada `Tareas Pendientes`, cable pelado OPS Devoluciones, RBAC anti auto-aprobación, cierre fuga Excel/ADJ y reapertura urgente PQRS | Completado (Local) |

---

## Anexo Cartográfico — Escenario 527 (Fila Viva de Espacios `pending_approval` + Candado de Impresión)

- **Motor Puro:** [`src/lib/stagingSpaceAllocator.ts`](file:///c:/Projects/frufresco/src/lib/stagingSpaceAllocator.ts) (`isOrderSpaceLocked`, `computeRebalancedStagingSpaces`, `triggerStagingSpaceRebalance`).
- **Serialización & Endpoint:** [`src/lib/server/rebalanceStagingSpacesServer.ts`](file:///c:/Projects/frufresco/src/lib/server/rebalanceStagingSpacesServer.ts) + [`src/app/api/orders/rebalance-staging-spaces/route.ts`](file:///c:/Projects/frufresco/src/app/api/orders/rebalance-staging-spaces/route.ts).
- **Candados de Impresión:** `ManualDispatchWizardModal.tsx`, `contingency-print/page.tsx`, `alistamiento-print/page.tsx`.
- **Disparadores Server/Client:** `api/orders/{update,delete,public,email-drafts/approve}`, `api/payments/wompi/webhook`, `orders/create`, `EmailDraftsModule`, `b2b/dashboard`, `quotes/[id]`.


---

## Anexo Cartográfico — Dominio D4: Tesorería, Caja Partida Doble & Escenario 526

- **Motor Puro Partida Doble & Antifraude:** [`src/lib/procurement/doubleEntryCashEngine.ts`](file:///c:/Projects/frufresco/src/lib/procurement/doubleEntryCashEngine.ts) (`evaluateCashBalance`, `validateRolloverRequest`, `detectPurchaseAnomalies`, `isActiveCashBudgetStatus`, `filterLivePurchases`).
- **Migración SQL & Seguridad:** [`supabase/migrations/20261201_double_entry_cash_and_signature.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261201_double_entry_cash_and_signature.sql) (`cash_budgets` con identidad `buyer_id -> profiles.id`, trigger `BEFORE UPDATE` `guard_cash_budget_buyer_update`, RLS `COMPRADOR`/`TESORERO`; `purchases.vendor_signature_data`, `voided_at`, `void_reason`).
- **Gestión de Tesorería (`1600px` Sticky):** [`src/app/admin/procurement/treasury/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/procurement/treasury/page.tsx) (asignación por colaborador en `pending_acceptance`, arrastre desde último `closed_verified`, verificación física `closed_verified`, bandeja CoQ `[TREASURY_SETTLED]` sobre `customer_service_pqrs`, y acceso directo en `Navbar.tsx`).
- **Caja Menor:** [`src/app/admin/procurement/cash/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/procurement/cash/page.tsx) (presupuesto activo dual `['authorized', 'accepted']`).
- **Tab CEO `Compras & Caja`:** [`src/components/transport/CeoProcurementCashTab.tsx`](file:///c:/Projects/frufresco/src/components/transport/CeoProcurementCashTab.tsx) en [`src/app/admin/transport/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/transport/page.tsx) (asignación persistente de sublistas y política editable de arrastre en `app_settings`, partida doble en vivo y alertas con cruce `inventory_movements` `purchase_reception`).
- **Terminal Comprador:** [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx) + [`src/components/ops/VendorSignaturePad.tsx`](file:///c:/Projects/frufresco/src/components/ops/VendorSignaturePad.tsx) (compuerta `pending_acceptance`, cierre de caja con arrastre, ubicación inline y firma táctil opcional).


---

## Anexo Cartográfico — Dominio D06: Recogida en Plaza (Digiturno Capacitado) & Escenario 528

- **Motor Puro & Calibración GPS:** [`src/lib/ops/recogidaWaveEngine.ts`](file:///c:/Projects/frufresco/src/lib/ops/recogidaWaveEngine.ts) (`buildPickupWaves`, `findNearbyStepInPurchases`, `sortPurchasesByPhysicalRoute`, `estimatePurchaseWeightKg`, `resolveBodegaAndPuesto`, `captureBodegaGpsSampleSilent`).
- **Migración SQL & RPC GPS Atómico:** [`supabase/migrations/20261202_recogida_trips_and_bodega_gps.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261202_recogida_trips_and_bodega_gps.sql) (`purchases.pickup_trip_id`, `pickup_claimed_by`, `pickup_claimed_at`, `pickup_loaded_at`, semilla `app_settings.recogida_config` y RPC `merge_recogida_bodega_gps`).
- **Componentes Modulares OPS Unificados:** [`OpsStickyProgressBar.tsx`](file:///c:/Projects/frufresco/src/components/ops/OpsStickyProgressBar.tsx), [`PickupWaveCard.tsx`](file:///c:/Projects/frufresco/src/components/ops/PickupWaveCard.tsx), [`PickupValidationSheet.tsx`](file:///c:/Projects/frufresco/src/components/ops/PickupValidationSheet.tsx), [`RecogidaSettingsModal.tsx`](file:///c:/Projects/frufresco/src/components/ops/RecogidaSettingsModal.tsx).
- **Terminal Recogida (`/ops/recogida`):** [`src/app/ops/recogida/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recogida/page.tsx) (Digiturno de 2 pestañas `Cola de Viajes` / `Mi Viaje`, entrega atómica por viaje hacia conteo a ciegas en `/ops/recepcion`, filtro de turno vivo `America/Bogota` y `.is('voided_at', null)`).
- **Blindajes en Estaciones Hermanas:** [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx) (modal `/spacex` "Niño de 12 años", `VendorSignaturePad.tsx` y `handleConfirmQuickPurchase` con `pickup_location` + `estimated_pickup_time`), [`src/app/ops/recepcion/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recepcion/page.tsx) (`.is('voided_at', null)`), y [`docs/FRUFRESCO_DOMINIOS_Y_PIPELINES.md`](file:///c:/Projects/frufresco/docs/FRUFRESCO_DOMINIOS_Y_PIPELINES.md) (D06 y Pipeline 3).

---

## Anexo Cartográfico — Escenario 530 (Blindaje Server-Side Ventas Balance Diario)

- **Agregador Puro JSON:** [`src/lib/inventory/dailySalesAggregator.ts`](file:///c:/Projects/frufresco/src/lib/inventory/dailySalesAggregator.ts) (`aggregateDailyOrderSales`, `DailySalesApiPayload`).
- **Endpoint Server-Side:** [`src/app/api/inventory/daily-sales/route.ts`](file:///c:/Projects/frufresco/src/app/api/inventory/daily-sales/route.ts) (`GET /api/inventory/daily-sales?date=YYYY-MM-DD`, `verifyStaffBearer` + `createAdminClient()` + `fetchAllRows` + `Cache-Control: no-store`).
- **Cliente Anticarrera & Fail-Loud:** [`src/components/InventoryDailyBalanceTab.tsx`](file:///c:/Projects/frufresco/src/components/InventoryDailyBalanceTab.tsx) (`authLoading`, `loadRequestIdRef`, `salesLoadError`, `salesLoaded`, banner rojo Andon y bloqueo de Excel/Cierre de Día).


---

## Anexo Cartográfico — Estándar Táctico "Corabastos 3 AM" & Caso Pimentón (Escenario 529)

- **HUD Móvil `<= 52px` & Menú Hamburguesa:** [`OpsMobileHudBar.tsx`](file:///c:/Projects/frufresco/src/components/ops/OpsMobileHudBar.tsx), [`OpsMenuSheet.tsx`](file:///c:/Projects/frufresco/src/components/ops/OpsMenuSheet.tsx), y [`src/app/ops/layout.tsx`](file:///c:/Projects/frufresco/src/app/ops/layout.tsx) (`.ops-field-hide-mobile-header` en `< 768px`, `#ops-main-footer` `zIndex: 100`, modales/sheets `zIndex: 1100`, contraste WCAG AAA `#031810` sobre `#10B981`).
- **Protocolo "Caso Pimentón" (100% desde `/ops/compras`):** [`TodayPurchasesSheet.tsx`](file:///c:/Projects/frufresco/src/components/ops/TodayPurchasesSheet.tsx) + [`CancelPurchaseSheet.tsx`](file:///c:/Projects/frufresco/src/components/ops/CancelPurchaseSheet.tsx) en [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx) (crédito anulado, efectivo devuelto `voided_at`, efectivo no devuelto `[COQ_ESCALADO]` + `provider_novelties`), conectado con [`src/app/admin/procurement/treasury/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/procurement/treasury/page.tsx) y cierre `.is('voided_at', null)` en [`src/app/ops/control-caja/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/control-caja/page.tsx).
- **Blindaje Interfaz Compras ↔ Recogida:** Separador `\u00b7` (`·`) en `resolveBodegaAndPuesto` ([`recogidaWaveEngine.ts`](file:///c:/Projects/frufresco/src/lib/ops/recogidaWaveEngine.ts)), `'sys_admin'` en `canEditSettings` ([`src/app/ops/recogida/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recogida/page.tsx)), y lock síncrono `submitLockRef` anti-doble clic en `/ops/compras`.

---

## Anexo Cartográfico — Escenarios 533–536 (Transporte Elástico, VIP, Aceleración `/ops/compras` & Caja Cero-Arrastre)

- **Escenario 533 (Transporte sin Frío Prematuro + Pool Elástico):** [`src/lib/transport/supportFleetAdvisor.ts`](file:///c:/Projects/frufresco/src/lib/transport/supportFleetAdvisor.ts), [`src/app/api/transport/optimize/route.ts`](file:///c:/Projects/frufresco/src/app/api/transport/optimize/route.ts) y [`src/components/RoutePlanner.tsx`](file:///c:/Projects/frufresco/src/components/RoutePlanner.tsx) (`buildElasticSupportPool`, `enable_cold_chain_routing`, poda de virtuales con 0 paradas, jerarquía económica `[100k, 239.999k]`).
- **Escenario 534 (Clientes VIP por Defecto, Claridad Visual & Poda Cargue):** [`src/components/RoutePlanner.tsx`](file:///c:/Projects/frufresco/src/components/RoutePlanner.tsx), [`src/app/api/transport/routes/route.ts`](file:///c:/Projects/frufresco/src/app/api/transport/routes/route.ts), [`src/app/admin/orders/loading/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/orders/loading/page.tsx), [`src/components/ManualDispatchWizardModal.tsx`](file:///c:/Projects/frufresco/src/components/ManualDispatchWizardModal.tsx) (`logistic_parameters.default_priority_profile_ids`, `ETA → salida`, auto-colapso post-sellado).
- **Escenario 535 (Aceleración `/ops/compras` `< 3s`, Trazabilidad Color & Poda `⚡`):** [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx) (`initLoad` paralelo, `runConsolidation` acotado `>= todayBogota` con `consolidationInFlightRef` + refresco `silent`, `Piden #BAE6FD` / `Bodega #34D399` y eliminación SpaceX de `Compra Rápida`).
- **Escenario 536 *(Enmienda a D4/526 — Contrato Pre-Código)*:** Centralización de carga y verificación de caja diaria en [`CeoProcurementCashTab.tsx`](file:///c:/Projects/frufresco/src/components/transport/CeoProcurementCashTab.tsx) únicamente para compradores con `>= 1` sublista asignada y `profiles.id` válido (`status = 'pending_acceptance'`), eliminación total de arrastre (`max_consecutive_days = 0`, `max_rollover_amount = 0`), mediana 7 días por `(product_id, purchase_unit)` en [`doubleEntryCashEngine.ts`](file:///c:/Projects/frufresco/src/lib/procurement/doubleEntryCashEngine.ts) con alerta visual no bloqueante en `/ops/compras`, migración trigger `20261203_allow_ops_verify_cash_budget.sql`, y [`treasury/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/procurement/treasury/page.tsx) solo lectura en `Presupuestos de Plaza`.

---

## Anexo Cartográfico — Escenarios 542, 543, 545, 546 & 547 (Snapshot Inmutable, Balance Diario Oficial & Candado Prepagado)

- **Escenario 542 (Snapshot Inmutable de Despacho & Enrutamiento Post-Lanzamiento a `Col M`):** [`src/lib/orders/dispatchSnapshot.ts`](file:///c:/Projects/frufresco/src/lib/orders/dispatchSnapshot.ts), [`src/app/api/orders/launch-freeze/route.ts`](file:///c:/Projects/frufresco/src/app/api/orders/launch-freeze/route.ts), [`src/app/api/orders/update/route.ts`](file:///c:/Projects/frufresco/src/app/api/orders/update/route.ts) (`profile_id`/`purchase_order_number` sin columnas zombi `42703`), [`src/app/admin/orders/loading/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/orders/loading/page.tsx), [`src/app/admin/orders/contingency-print/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/orders/contingency-print/page.tsx), [`src/lib/inventory/dailySalesAggregator.ts`](file:///c:/Projects/frufresco/src/lib/inventory/dailySalesAggregator.ts), [`src/app/api/inventory/daily-sales/route.ts`](file:///c:/Projects/frufresco/src/app/api/inventory/daily-sales/route.ts), [`src/components/InventoryDailyBalanceTab.tsx`](file:///c:/Projects/frufresco/src/components/InventoryDailyBalanceTab.tsx) y pruebas [`tests/orders/dispatchSnapshot.test.ts`](file:///c:/Projects/frufresco/tests/orders/dispatchSnapshot.test.ts).
- **Escenario 543 (Exportación Excel Oficial de Inventarios `Col V = 0` & Orden Español `A → Z`):** [`src/lib/inventory/officialExcelExport.ts`](file:///c:/Projects/frufresco/src/lib/inventory/officialExcelExport.ts), [`src/components/InventoryDailyBalanceTab.tsx`](file:///c:/Projects/frufresco/src/components/InventoryDailyBalanceTab.tsx) (`handleExportOfficialExcel` consumiendo `displayedFamilies`) y [`tests/inventory/officialExcelExport.test.ts`](file:///c:/Projects/frufresco/tests/inventory/officialExcelExport.test.ts).
- **Escenario 545 (Ediciones Operativas en Balance Diario `Col O` / `Col N` & Resguardo Excel):** [`src/components/InventoryDailyBalanceTab.tsx`](file:///c:/Projects/frufresco/src/components/InventoryDailyBalanceTab.tsx) (`Col O` editable en Oficial/Sandbox, botón `[+]` aditivo de `Col N` Vta. Nómina con trazabilidad por colaborador y guarda contra `ChunkLoadError` / descarga antes de cargar ventas).
- **Escenario 546 (Coherencia Dimensional 1:1 en Unidades Discretas `#663` Huevos / Unidades / Litros):** [`src/lib/inventory/dailySalesAggregator.ts`](file:///c:/Projects/frufresco/src/lib/inventory/dailySalesAggregator.ts) (`isBaseDiscreteInventoryUnit`, protección anti-inflación `30×` en `_original_qty`, strip `|1000`), [`src/lib/orders/dispatchSnapshot.ts`](file:///c:/Projects/frufresco/src/lib/orders/dispatchSnapshot.ts) (`computeDedupedPostCutoffKg(..., isBaseDiscreteUnit)`) y [`src/components/InventoryDailyBalanceTab.tsx`](file:///c:/Projects/frufresco/src/components/InventoryDailyBalanceTab.tsx).
- **Escenario 547 (Candado Monetario de Pedidos Prepagados `payment_status = Pagado`):**
  - **Motor Puro:** [`src/lib/orders/prepaidLock.ts`](file:///c:/Projects/frufresco/src/lib/orders/prepaidLock.ts) (`LOCKED_PAYMENT_STATUSES`, `isOrderMonetarilyLocked`, `validatePrepaidOrderUpdate` bloqueando ítems, totales, `cancelled`, reasignación de cliente y flags de reposición/regalo; excluye `Pendiente`, `Rechazado`, `payroll_authorized`, `Exonerado`).
  - **Endpoints Protegidos (`HTTP 409 Conflict`):** [`src/app/api/orders/update/route.ts`](file:///c:/Projects/frufresco/src/app/api/orders/update/route.ts) (precedencia sobre Escenario 542 + `payment_status` en `prevOrderSelectFull`/`Fallback`) y [`src/app/api/orders/delete/route.ts`](file:///c:/Projects/frufresco/src/app/api/orders/delete/route.ts) (`verifyStaffBearer`, `PREPAID_DELETE_LOCKED`, `insertAuditLogSafe`).
  - **UI Blindada (`<Lock />`):** [`src/app/admin/orders/loading/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/orders/loading/page.tsx) y [`src/app/admin/orders/[id]/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/orders/%5Bid%5D/page.tsx).
  - **Pruebas Unitarias:** [`tests/orders/prepaidLock.test.ts`](file:///c:/Projects/frufresco/tests/orders/prepaidLock.test.ts) (`4/4` PASS).
  - **Parking Lot Registrado:** Escrituras directas cliente→Supabase en `FinancialAdjustmentModal.tsx` (PQR Opción 4), `PqrAuditModal.tsx` y `billing/page.tsx` (PQR Opción 3 Nota Crédito es 100% compatible).
- **Escenario 548 (Poka-Yoke Anti-Columna Equivocada en Planillas Físicas `PhysicalSheetIngestModal`):**
  - **Guardia Pura:** [`src/lib/inventory/physicalSheetCloneGuard.ts`](file:///c:/Projects/frufresco/src/lib/inventory/physicalSheetCloneGuard.ts) (`extractOppositeColumnQuantities`, `detectCrossColumnClone` leyendo `Col T` con `parseBlindCountQuantity`, `getSheetCommitButtonLabel`).
  - **Modal Blindado:** [`src/components/PhysicalSheetIngestModal.tsx`](file:///c:/Projects/frufresco/src/components/PhysicalSheetIngestModal.tsx) (`sheetType = null` obligatorio al abrir/cerrar, botón con destino explícito y alerta inline `pendingCloneAlert` `Col G ↔ Col T`).
  - **Pruebas Unitarias:** [`tests/inventory/physicalSheetCloneGuard.test.ts`](file:///c:/Projects/frufresco/tests/inventory/physicalSheetCloneGuard.test.ts) (`4/4` PASS).

---

## Anexo Cartográfico — Escenarios 550–553 (Planeación Nativa VRPTW & Poda `/spacex` en `Compras & Caja`)

- **Escenario 550–552 (Guía Interactiva de Planeación, Poda `FLOTA Y RUTAS` & Fijación Nativa Google `optimizeTours`):**
  - **Motor & Endpoint:** [`src/app/api/transport/optimize/route.ts`](file:///c:/Projects/frufresco/src/app/api/transport/optimize/route.ts) (`pinnedAssignments`, `pinnedVehicleId` en `RoutingUnit` y `ConsolidatedCluster`, `allowedVehicleIndices` nativo con `penaltyCost: 10000000`).
  - **Planeador & Modal Guía:** [`src/components/RoutePlanner.tsx`](file:///c:/Projects/frufresco/src/components/RoutePlanner.tsx) (`handleAutoOptimize` global con flota íntegra + re-inyección de huérfanos en `orphanedDirty`, `Re-optimizar camión` desde `>= 1` parada, preservación de estrellas VIP en `Limpiar`) y [`RoutePlannerGuideModal`](file:///c:/Projects/frufresco/src/components/RoutePlanner.tsx).
  - **Persistencia de Pines Manuales:** [`src/components/ClientsModule.tsx`](file:///c:/Projects/frufresco/src/components/ClientsModule.tsx) (protección `geocoding_status !== 'manual'` en `onBlur` de dirección principal).
- **Escenario 553 (Poda `/spacex`, Formato COP & `Guardar Umbral` en `Compras & Caja`):**
  - **Componente Único:** [`src/components/transport/CeoProcurementCashTab.tsx`](file:///c:/Projects/frufresco/src/components/transport/CeoProcurementCashTab.tsx) (eliminación del botón/modal redundante `+ Asignar Efectivo`, `formatCopInput` en vivo sobre `Asignar Efectivo Diario` para entregas iniciales o recargas incrementales en `cash_budgets`, y botón inline `Guardar Umbral` desacoplado de caja).
- **Escenario 554 (Acceso Directo `Devolver / Anular` en `Desglose de Compras` de `/ops/compras`):**
  - **Terminal Comprador:** [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx) (helper compartido `mapPurchaseToCancellable`, botón `Devolver / Anular` en tarjetas activas de `Desglose de Compras` conectado a `CancelPurchaseSheet` y cierre automático de `selectedTask` post-resolución).
- **Escenario 555 (Coherencia Contable `/ops/compras` + Refactor Día/Noche, Cruce Operativo y Poda `/spacex` en `/ops/control-caja`):**
  - **Saldo Real & Aceptación:** [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx) (`receivedCash` y `hudReceived` exclusivamente sobre presupuestos activos `isActiveCashBudgetStatus`, `hudPendingAcceptanceAmount` siempre visible en `Por aceptar: $X`, banner multi-entrega y aviso informativo de alcance en modo supervisor).
  - **Arqueo Día/Noche & Poda `/spacex`:** [`src/app/ops/control-caja/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/control-caja/page.tsx) (fecha inicial `getOperationalTargetDate()`, cruce condicional por `procurement_tasks.delivery_date` y `cash_budgets.target_date`, consolidación por comprador con `budgetIds: string[]`, variables CSS `--ops-*` Día/Noche + WCAG AAA, confirmación inline sin `window.confirm`/`alert`, y eliminación de asignación local enlazando a `/admin/transport?tab=procurement_cash`).
- **Escenario 556 (Poda `/spacex` Integral `-612` L & Ergonomía Móvil en `/ops/compras`):**
  - **Poda & Limpieza:** Eliminados `BuyerCashBar.tsx` (`524` L) y `OpsStickyProgressBar.tsx` (`88` L) tras exportar `BuyerSortMode` en [`buyerRouteLearning.ts`](file:///c:/Projects/frufresco/src/lib/procurement/buyerRouteLearning.ts); limpiados imports/estados/CSS muertos y código zombi de subida de vale en [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx), además de corregir `(window as any).showToast` → `showToast(...)`.
  - **HUD Móvil, Fecha Operativa, `Base/Gastado` & Cierre 100%:** [`OpsMobileHudBar.tsx`](file:///c:/Projects/frufresco/src/components/ops/OpsMobileHudBar.tsx) (`safe-area-inset` + truncado limpio), [`TodayPurchasesSheet.tsx`](file:///c:/Projects/frufresco/src/components/ops/TodayPurchasesSheet.tsx) (`Base · Gastado · Saldo · Créd`), pill táctil `Hoy`/`Mañana` en `.ops-compras-sticky-subbar` y banner **Cierre de Turno 100%** con CTA directo **`Cerrar mi Caja`**.
- **Escenario 557 (Saneamiento Integral Compras & Caja — Poda `treasury`, Estándar `5B`/WCAG AAA, Cierre `<= 800ms` & Recibos `control-caja`):**
  - **Tesorería Solo Lectura:** [`src/app/admin/procurement/treasury/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/procurement/treasury/page.tsx) (`-629` L: eliminados `showModal`, `MODAL: ASIGNAR PRESUPUESTO`, `handleCreateBudget`, `handleCloseBudget`, `handleVerifyCloseBudget` y referencias residuales a arrastre).
  - **Recibos `/ops/control-caja`:** [`src/app/ops/control-caja/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/control-caja/page.tsx) (eliminado recuadro `"Sin Foto"`, agregado `quantity × unit_price`, color celeste `#0EA5E9` para `CRÉDITO` y desglose `Aceptado − Efectivo = Vueltas` + `Crédito CxP`).
  - **Estándar `5B`, WCAG AAA, `voided_at` & Regla #4:** Cierre `600ms` (`<= 800ms`), `type="text" inputMode="decimal"` y `#031810` sobre `#10B981` en [`compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx); `type="text" inputMode="decimal"` en [`CeoProcurementCashTab.tsx`](file:///c:/Projects/frufresco/src/components/transport/CeoProcurementCashTab.tsx); y `.is('voided_at', null)` + `#accounting_id` en lugar de `SKU` en [`cash/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/procurement/cash/page.tsx).
- **Escenario 558 (Desbloqueo RBAC Comprador, Alineación Contable `CeoProcurementCashTab`, Guardia Sobregiro & Suite QA Repetible):**
  - **RBAC Compradores:** [`src/lib/authContext.tsx`](file:///c:/Projects/frufresco/src/lib/authContext.tsx) (`checkUserPermission`: acceso operativo por defecto a `ops.compras` para roles `COMPRADOR`, `COORDINADOR DE OPERACIONES`, `COMPRADOR ESPECIALISTA`, `LIDER DE LISTA`, respetando denegaciones `-ops.compras`).
  - **Cruce Nocturno, `Por aceptar` & Cero `HTTP 400`:** [`src/components/transport/CeoProcurementCashTab.tsx`](file:///c:/Projects/frufresco/src/components/transport/CeoProcurementCashTab.tsx) (cruce de `purchases` vía `procurement_tasks.delivery_date` + `budget_id`, exclusión de `pending_acceptance` de `delivered`/`Saldo en mano`, badge `Por aceptar: $X`, alerta de saldo agotado/sobregiro) y [`src/app/admin/transport/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/transport/page.tsx) (eliminación de `profiles.identification`).
  - **Sobregiro, UI & Negativos:** [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx) (aviso visual de excedente sobre saldo en efectivo), [`src/app/ops/control-caja/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/control-caja/page.tsx) (`paddingBottom` libre sobre `#ops-main-footer`) y [`src/lib/adminTheme.ts`](file:///c:/Projects/frufresco/src/lib/adminTheme.ts) (`formatMoney` / `formatSmartMoney` con signo `-$X`).
  - **Suite QA Repetible:** [`tests/procurement/doubleEntryCashEngine.test.ts`](file:///c:/Projects/frufresco/tests/procurement/doubleEntryCashEngine.test.ts) (`5/5` PASS) y [`tests/e2e/compras_caja_e2e_playbook.md`](file:///c:/Projects/frufresco/tests/e2e/compras_caja_e2e_playbook.md).
- **Escenario 559 (Blindaje RLS `providers`, Caja Negra Forense Supabase `gembaBlackBox` + `global-error`, NIT & Cero `400` `commercial_cost_matrix`):**
  - **Migración SQL:** [`supabase/migrations/20261207_harden_providers_rls_and_blackbox.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261207_harden_providers_rls_and_blackbox.sql) (`public.providers` restringida exclusivamente a `public.is_staff(auth.uid())` + creación de `public.system_telemetry_errors` con RLS).
  - **Caja Negra Forense (`$0`):** [`src/lib/telemetry/gembaBlackBox.ts`](file:///c:/Projects/frufresco/src/lib/telemetry/gembaBlackBox.ts) + [`src/app/global-error.tsx`](file:///c:/Projects/frufresco/src/app/global-error.tsx), instrumentando bloques `catch` críticos en [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx) y [`src/components/transport/CeoProcurementCashTab.tsx`](file:///c:/Projects/frufresco/src/components/transport/CeoProcurementCashTab.tsx).
  - **Pulido Post-Vuelo:** `nit` incluido en `profiles` de [`src/app/admin/transport/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/transport/page.tsx#L574) y eliminación de columnas fantasma (`effective_date`/`notes`) en `commercial_cost_matrix.upsert` dentro de [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx#L1859).
- **Escenario 562 (Recogidas en Riel Determinístico, Drag & Drop Supervisor, Buscador Bodega, Tablet Planta & SLA Punta a Punta):**
  - **Riel Único, SLA & RBAC Operador:** [`src/app/ops/recogida/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recogida/page.tsx) (bloqueo de `Cola` / `handleClaimWave` para `!canDispatch`, cierre SLA en rechazo total `cancelled` con `received_closed_at`, candado anti-parciales colgados en `handleDeliverTripToWarehouse`, filtro estricto de colaboradores de bodega), [`src/lib/authContext.tsx`](file:///c:/Projects/frufresco/src/lib/authContext.tsx) (acceso por defecto `ops.recogida` para `CONDUCTOR`/`AUX DE BODEGA`), [`src/lib/ops/recogidaPush.ts`](file:///c:/Projects/frufresco/src/lib/ops/recogidaPush.ts) (separación estricta `ops.recogida.dispatch`) y [`src/app/api/ops/recogida/reassign/route.ts`](file:///c:/Projects/frufresco/src/app/api/ops/recogida/reassign/route.ts) (reasignación en `'assigned'`/`'accepted'` preservando `assigned_at` y `pickup_loaded_at`).
  - **Tablero Drag & Drop + Buscadores:** [`src/components/ops/RecogidaDispatchPanel.tsx`](file:///c:/Projects/frufresco/src/components/ops/RecogidaDispatchPanel.tsx) (agrupación estilo carpetas + `Sugerir Grupos por Bodega`, buscador de compras pendientes, buscador exclusivo de colaboradores de bodega, cronómetro SLA en vivo y botón `Tablet Planta`).
  - **Tablet Informativa en Planta (Solo Lectura):** [`src/app/display/recogida/page.tsx`](file:///c:/Projects/frufresco/src/app/display/recogida/page.tsx) + [`src/app/api/ops/recogida/display/route.ts`](file:///c:/Projects/frufresco/src/app/api/ops/recogida/display/route.ts) (kiosco `recogida_display_token` o sesión operativa, 3 columnas sin precios ni PII).
  - **Anexo Operativo TH & Banco de Pruebas:** [`docs/OPERATIONAL_TALENT_PLAYBOOK.md`](file:///c:/Projects/frufresco/docs/OPERATIONAL_TALENT_PLAYBOOK.md) (Ficha `2.3` de Recogida + Sección `3` Multi-Rol `/admin/hr` ↔ Backup OPS en tiempo real), [`src/lib/ops/recogidaHelpers.ts`](file:///c:/Projects/frufresco/src/lib/ops/recogidaHelpers.ts) y [`tests/recogida/recogidaRailEngine.test.ts`](file:///c:/Projects/frufresco/tests/recogida/recogidaRailEngine.test.ts) (`8/8` PASS).
- **Escenario 567 (Sellado del Puente Bidireccional Compras ↔ Recogidas):**
  - **Sincronía en Anulación & Continuidad `17:00 COT`:** [`src/lib/ops/recogidaHelpers.ts`](file:///c:/Projects/frufresco/src/lib/ops/recogidaHelpers.ts) (`buildDispatchUpdateOnPurchaseVoid`, `buildPickupContinuityOrFilter`), [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx) (`handleCancelPurchase` sincroniza `pickup_dispatches` al anular compras parciales/totales), [`src/app/ops/recogida/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recogida/page.tsx) (continuidad `17:00 COT`, modal/alarma condicionados a `items.length > 0`, redondeo `.toFixed(2)` y normalización de unidades en `reopenTaskAndLogNovelty`) y [`src/app/api/ops/recogida/display/route.ts`](file:///c:/Projects/frufresco/src/app/api/ops/recogida/display/route.ts) (continuidad `17:00 COT`).
- **Escenario 569 (Saneamiento Forense de Recepción & Supervisor — Cierre `RED-REC-01`..`RED-REC-09`):**
  - **Terminal Conteo a Ciegas (`/ops/recepcion`):** [`src/app/ops/recepcion/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recepcion/page.tsx) (soberanía horaria `America/Bogota` vía `@/lib/dateUtils`, exclusión de `received_partial` al cerrar `pickup_dispatches`, reemplazo de `alert`/`prompt`/`window.showToast` por toast/input inline, `<X />` en modal Tutor y helper compartido [`src/lib/ops/recepcionMassHelper.ts`](file:///c:/Projects/frufresco/src/lib/ops/recepcionMassHelper.ts)).
  - **Supervisor Recepción & Donaciones (`/ops/recepcion/supervisor`):** [`src/app/ops/recepcion/supervisor/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recepcion/supervisor/page.tsx) y [`src/components/ops/SupervisorDonationsSubmodule.tsx`](file:///c:/Projects/frufresco/src/components/ops/SupervisorDonationsSubmodule.tsx) (`#accounting_id` prevalente sin `sku`, regla anti-doble-conversión en cuarentenas vs `weight_discrepancies` con `parent_id`/`parent_unit_of_measure`, `.is('voided_at', null)` + `voided_at` en `purchase:purchases`, suma acumulada en `movementsMap`, cero `alert()` y `<Check />` Lucide).
- **Escenario 570 (Universo Colaboradores Bodega en Recogidas + Blindaje Operador):**
  - **Endpoint & RBAC:** [`src/app/api/ops/recogida/operators/route.ts`](file:///c:/Projects/frufresco/src/app/api/ops/recogida/operators/route.ts) (`verifyRecogidaDispatcher` + `createAdminClient()` cruzando `collaborators` `specialty='BODEGA'` con `profiles` incl. `role IS NULL`), [`src/lib/ops/recogidaHelpers.ts`](file:///c:/Projects/frufresco/src/lib/ops/recogidaHelpers.ts) (`mergeWarehouseOperators` + `'AUX DE RUTA'`), [`src/lib/authContext.tsx`](file:///c:/Projects/frufresco/src/lib/authContext.tsx) (`'AUX DE RUTA'`), [`src/components/ops/RecogidaDispatchPanel.tsx`](file:///c:/Projects/frufresco/src/components/ops/RecogidaDispatchPanel.tsx) (bloqueo de opciones `collab:*` `disabled`), [`src/components/ops/PickupValidationSheet.tsx`](file:///c:/Projects/frufresco/src/components/ops/PickupValidationSheet.tsx) y [`src/app/ops/recogida/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recogida/page.tsx) (reemplazo directo en `EDITAR CARGA` y etiqueta `Activar Turno` visible en móvil). [`tests/recogida/recogidaRailEngine.test.ts`](file:///c:/Projects/frufresco/tests/recogida/recogidaRailEngine.test.ts) (`9/9` PASS).
- **Escenario 571 (Enmienda Canónica de `orders.status`, Exclusión de `pending_approval` en Compras y Poda de Estados Zombi):**
  - **Fuente Única Canónica:** [`src/lib/constants.ts`](file:///c:/Projects/frufresco/src/lib/constants.ts) (`PICKING_PIPELINE_STATUSES`, `ACTIVE_PIPELINE_STATUSES`, `LAUNCHED_OPERATIONAL_STATUSES`, `OPERATIONAL_STATUSES`).
  - **Aislamiento de Compras & Unificación OPS:** [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx#L1044) excluye `pending_approval` y zombis; unificado con [`src/app/ops/picking/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/page.tsx), [`src/app/ops/picking/terminal/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/terminal/page.tsx), [`src/hooks/usePickingBoardData.ts`](file:///c:/Projects/frufresco/src/hooks/usePickingBoardData.ts), [`src/app/api/transport/orders/route.ts`](file:///c:/Projects/frufresco/src/app/api/transport/orders/route.ts), [`src/app/api/ops/shifts/route.ts`](file:///c:/Projects/frufresco/src/app/api/ops/shifts/route.ts), [`src/lib/inventory/resolveInitialInventory.ts`](file:///c:/Projects/frufresco/src/lib/inventory/resolveInitialInventory.ts) y [`src/app/admin/orders/[id]/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/orders/%5Bid%5D/page.tsx) (sin opción `approved`).
  - **Blindaje `pending_payment`:** [`src/app/ops/inventory/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/inventory/page.tsx#L393), [`src/app/api/transport/confirm/route.ts`](file:///c:/Projects/frufresco/src/app/api/transport/confirm/route.ts#L195) y [`src/components/StagingSpacesManagement.tsx`](file:///c:/Projects/frufresco/src/components/StagingSpacesManagement.tsx#L114).
- **Escenario 575 (Escasez E2E Compras → PQRS Consolidada SAC → Alerta Visual Picking + Reapertura & UX Compras):**
  - **API Servidor:** [`src/app/api/ops/compras/shortage/route.ts`](file:///c:/Projects/frufresco/src/app/api/ops/compras/shortage/route.ts) (`declare` / `reopen`, 1 PQRS consolidada `category: 'producto'` con pedidos afectados y reversión limpia; Parche B: `resolveInitialInventory` + stock familiar + escaseces acumuladas + validación de errores en `reopen`).
  - **Compras & Tarjetas:** [`src/lib/procurement/buyerCardGroups.ts`](file:///c:/Projects/frufresco/src/lib/procurement/buyerCardGroups.ts), [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx) y [`src/components/ops/TodayPurchasesSheet.tsx`](file:///c:/Projects/frufresco/src/components/ops/TodayPurchasesSheet.tsx) (`ESCASO (NO LO HAY)`, `Reabrir (Lo conseguí)`, título dinámico `dateLabel`, foco comprador, resalte `En Efectivo`, padding `Continuar`, texto real sobrecompra; Parche A: sub-filas clickeables con `familyRemaining` sin romper `Reabrir (Lo conseguí)`).
  - **Alerta Picking:** [`src/app/ops/picking/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/page.tsx) y [`src/app/ops/picking/terminal/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/terminal/page.tsx) (badge `ESCASO EN PLAZA` sin borrar `order_items`; la ruta `src/app/ops/picking/cliente/[id]/page.tsx` fue eliminada en `Escenario 582-A`).
- **Escenario 576 (Blindaje Atómico Recogida, Cero Huérfanos `'accepted'`, `collaborators.contact_name` & Kiosco `/display/recogida`):**
  - **Operadores Bodega (`✅`):** [`src/app/api/ops/recogida/operators/route.ts`](file:///c:/Projects/frufresco/src/app/api/ops/recogida/operators/route.ts) (`collaborators.contact_name`) + [`src/lib/ops/recogidaHelpers.ts`](file:///c:/Projects/frufresco/src/lib/ops/recogidaHelpers.ts) (`contact_name || full_name`).
  - **Cierre Atómico & Kiosco (`🟢`):** [`src/app/ops/recogida/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recogida/page.tsx) (cierre verificado en `pickup_dispatches` para `partial_pickup` y conciliación `'accepted'`), [`src/lib/storefront/storefrontEngine.ts`](file:///c:/Projects/frufresco/src/lib/storefront/storefrontEngine.ts) (excluir `'/display'` en `FRIOGAN_EXCLUDED_PREFIXES`), [`src/components/ClientLayout.tsx`](file:///c:/Projects/frufresco/src/components/ClientLayout.tsx) (`isDisplayPage` limpio), [`src/app/display/recogida/page.tsx`](file:///c:/Projects/frufresco/src/app/display/recogida/page.tsx) (pausar polling en `401`/`403`) y [`src/components/Navbar.tsx`](file:///c:/Projects/frufresco/src/components/Navbar.tsx) (`OPERATIONAL SYSTEM`).
- **Escenario 578 (Puente de Efectivo en Rechazos de Calidad: Recogida → Compras → Control de Caja):**
  - [`src/app/ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx) (`Liquidar Rechazo` / `Devolver / Anular` para `status === 'rejected'` sin `'[COQ_ESCALADO]'` y guarda en `handleCancelPurchase` para no descontar doblemente `procurement_tasks.total_purchased` si `wasAlreadyRejected === true`) y [`src/app/ops/control-caja/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/control-caja/page.tsx) (consulta de `purchases` con `.is('voided_at', null)` alineada con Partida Doble estricta y `spentCash`).
- **Escenario 579 (Cierre Forense `RED-REC-01..10`, Kardex `p_status_from: ''` & Rediseño OPS Día/Noche en Recepción/Supervisor):**
  - **Terminal & Supervisor Recepción (`🟢`):** [`src/lib/ops/recepcionMassHelper.ts`](file:///c:/Projects/frufresco/src/lib/ops/recepcionMassHelper.ts) (`canAccessRecepcionSupervisor`, `sanitizeDecimalInput` `5B`, `computeTargetMass`), [`src/app/ops/layout.tsx`](file:///c:/Projects/frufresco/src/app/ops/layout.tsx), [`src/app/ops/recepcion/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recepcion/page.tsx) (`attemptCount` 2do intento, cero fallback a `expected` en `received_partial`, restauración de `previousItemStatus`, `warehouseData?.id` + `p_status_from: ''` en `'entry'`, `#accounting_id`, Semáforo 3AM y `OpsMobileHudBar`), [`src/app/ops/recepcion/supervisor/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recepcion/supervisor/page.tsx) (guardia RBAC, poda de `allowed_modules`/tab `Colaboradores`, anti-doble-liberación en cuarentena amarilla con `computeTargetMass`), [`src/components/ops/SupervisorDonationsSubmodule.tsx`](file:///c:/Projects/frufresco/src/components/ops/SupervisorDonationsSubmodule.tsx) (conversión padre/hijo y eliminación de Base64 exigiendo `vouchers`) y [`src/components/ops/OpsMenuSheet.tsx`](file:///c:/Projects/frufresco/src/components/ops/OpsMenuSheet.tsx) (tokens `--ops-*` Día/Noche WCAG AAA).
- **Escenario 580 (Saneamiento Pre-Digital 48h, Congelamiento UI Caja Roja & UX de Plaza Recogida):**
  - **Migración & Continuidad 48h:** [`supabase/migrations/20261208211000_recogida_postpone_and_cleanup.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261208211000_recogida_postpone_and_cleanup.sql) (`'received_ok'` terminal sin inundar `/ops/recepcion`), [`src/lib/ops/recogidaHelpers.ts`](file:///c:/Projects/frufresco/src/lib/ops/recogidaHelpers.ts) (`buildPickupContinuityOrFilter` acotado a 48h + `parsePostponedFromNotes`/`mergePostponedNotes`), [`src/app/api/ops/recogida/display/route.ts`](file:///c:/Projects/frufresco/src/app/api/ops/recogida/display/route.ts) y [`src/app/ops/recepcion/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recepcion/page.tsx) (`.not('is_pre_digital_entry', 'is', true)`).
  - **Congelamiento UI Caja Roja:** [`src/components/ops/RedBoxDrawerButton.tsx`](file:///c:/Projects/frufresco/src/components/ops/RedBoxDrawerButton.tsx) (`RED_BOX_UI_FROZEN = true` antes de hooks/Realtime).
  - **UX Plaza (`Posponer`, Viajes `REC-XXXX` Independientes, Sin Tope 3, Móvil `375px`):** [`src/app/ops/recogida/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recogida/page.tsx), [`src/components/ops/RecogidaDispatchPanel.tsx`](file:///c:/Projects/frufresco/src/components/ops/RecogidaDispatchPanel.tsx), [`src/app/api/ops/recogida/assign/route.ts`](file:///c:/Projects/frufresco/src/app/api/ops/recogida/assign/route.ts) y [`tests/recogida/recogidaRailEngine.test.ts`](file:///c:/Projects/frufresco/tests/recogida/recogidaRailEngine.test.ts).
- **Escenario 581 (Vista Tablet 2 Columnas en Despacho, Antigüedad/Comprador/Variante, Agrupación Táctil Multi-Grupo & Botón Flotante `Subir`):**
  - [`src/app/ops/recogida/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recogida/page.tsx) (`maxWidth: '1280px'` en tab `dispatch`, `showScrollTop` + botón flotante `Subir` idéntico a Compras, pase de `purchases` asignadas a `RecogidaDispatchPanel`) y [`src/components/ops/RecogidaDispatchPanel.tsx`](file:///c:/Projects/frufresco/src/components/ops/RecogidaDispatchPanel.tsx) (grid 2 columnas en tablet `>= 768px`, ordenamiento `Antigüedad` vs `Bodega / Puesto`, hora/antigüedad `created_at` + comprador + `variant_label`/`quality_notes`, agrupación táctil multi-grupo y detalle de ítems en `Despachos en curso`).
- **Escenario 582 (Cockpit Tablet "onFRU Picking Cockpit", Motor de Riesgo por Camión `truckRiskEngine` & Saneamiento TV `RED-PICK-01..06` — en 3 cortes `582-A / 582-B / 582-C`):**
  - **Estado:** `🟢 Implementado en local (582-A/B/C)` — Listo para `/goldfish` Post-Vuelo & Sandbox E2E.
  - **`582-A` (Núcleo Cockpit + Migración):** Migración aditiva `order_items.picked_at`; consolidación en [`src/app/ops/picking/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/page.tsx) (`<= 600` L + `usePickingCockpitData.ts` + `components/{PickingTrayList,PickingConfirmPanel,PickingAdjustDrawer}.tsx`), `terminal/page.tsx` → redirect, `cliente/[id]/page.tsx` eliminado tras portar `in_preparation` + PQR válida (`category: 'producto'`, dedup `limit(1)`, toast no bloqueante); paridad visual Sábana vía `pickingDisplayHelpers.ts` y `familyStockResolver` sobre stock vivo; migración anti-dedo (`+25%`) y limpieza Kardex de los 6 `reference_type`; orden compartido con TV (`buildOrderToTruckMap`).
  - **`582-B` (Motor de Riesgo por Camión — "Calculadora Casio"):** [`src/lib/ops/truckRiskEngine.ts`](file:///c:/Projects/frufresco/src/lib/ops/truckRiskEngine.ts) (puro, `$0`, `classifySupplyStage` en 5 etapas + ritmo/holgura por camión desde `picked_at` + responsable exacto), tira visual Andon en Cockpit y test congelado `tests/ops/pickingEngine.cockpit.test.ts`.
  - **`582-C` (Tableros TV `RED-PICK-01..06`):** `isPlazaShortage` en [`usePickingBoardData.ts`](file:///c:/Projects/frufresco/src/hooks/usePickingBoardData.ts) + [`pickingBoardEngine.ts`](file:///c:/Projects/frufresco/src/lib/ops/pickingBoardEngine.ts), cobertura con `unitConversionEngine`, parche optimista `'item-picked'` en `'picking-dual-board-realtime'` (`p95 < 1s`).
- **Escenario 583 (Torre de Control Andon Inter-Módulos & Web Push por Takt Time de Camión — Fase 2 del 80/20):**
  - **Estado:** `🟢 Implementado en disco (/api/ops/andon/{active,evaluate,manual,resolve} + /api/ops/push/subscribe)` (consume `truckRiskEngine.ts` de `582-B` sin reimplementarlo). Tabla `ops_andon_alerts`, `/api/ops/andon/evaluate`, `opsPush.ts` (Web Push en Compras, Recogida, Recepción y Picking) y `<OpsAndonStrip />` con umbrales `90m / 45m` y cooldown `10m`.
- **Escenario 584 (Corte 1 — Saneamiento Rectificación de Muelle & Poda de Precinto Numerado):**
  - **Estado:** `🟢 Implementado en local` — Listo para `/goldfish` Post-Vuelo. Poda de `seal_number` (`SPEC` + `driver/route/[id]`), eliminación de `routes.validated_orders`, query acotada a ventana operativa, cero `crates_count || 10`, protección `picked_quantity`, persistencia previa de faltantes (`total_weight_kg` vía `computeLineWeightKg` + `defect_category_l1/l2`, `imputed_responsible`) antes de reimprimir, [`src/app/api/ops/rectificacion/certify/route.ts`](file:///c:/Projects/frufresco/src/app/api/ops/rectificacion/certify/route.ts), [`src/lib/telemetry/serverBlackBox.ts`](file:///c:/Projects/frufresco/src/lib/telemetry/serverBlackBox.ts), cero `alert`/`confirm` y tokens `--ops-*`.
- **Escenario 585 (Corte 2 — Blindaje de Transporte, POD Real con `VendorSignaturePad` en `delivery-evidence` & Cierre `Escenario 574`):**
  - **Estado:** `🟢 Implementado en local` — Listo para `/goldfish` Post-Vuelo. Migración [`20261209003000_route_stops_pod_and_storage.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261209003000_route_stops_pod_and_storage.sql) (`route_stops.{pod_photo_url, pod_signature_url}` + bucket `delivery-evidence`), reutilización de [`VendorSignaturePad.tsx`](file:///c:/Projects/frufresco/src/components/ops/VendorSignaturePad.tsx) (`crossOrigin`, props texto, Blob PNG sin Base64) en [`driver/delivery/[id]/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/driver/delivery/%5Bid%5D/page.tsx), cierre Caja Negra (`RoutePlanner.tsx`, `optimize/route.ts`, `confirm/route.ts`), fix [`admin/transport/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/transport/page.tsx), `--ops-*` en 3 subrutas driver, `diffBogotaDays`, `5B` en [`FleetManagement.tsx`](file:///c:/Projects/frufresco/src/components/FleetManagement.tsx) y cero `alert`/`confirm`/`window.showToast` (`RED-26`).
- **Escenario 586 (Corte 3 — Saneamiento de Retorno `/ops/devoluciones`, Kardex `p_created_at`, Canastillas Completo & Arqueo de Recaudo `collected_amount`):**
  - **Estado:** `🟢 Implementado en local` — Listo para `/goldfish` Post-Vuelo. Migración [`20261209004500_retorno_kardex_and_cash_reconcile.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261209004500_retorno_kardex_and_cash_reconcile.sql) (`handle_inventory_movement(..., p_created_at)` + `route_stops.{cash_reconciled_at, cash_reconciled_by, cash_reconciled_notes}`), endpoint atómico [`src/app/api/ops/devoluciones/reconcile/route.ts`](file:///c:/Projects/frufresco/src/app/api/ops/devoluciones/reconcile/route.ts) (idempotencia `[CONCILIADO_D1_MUELLE]`, `computeTargetMass`/`parent_id`, `asset_movements` completo + `profiles.crate_balance`, regla `D+1` post-19:00 COT) y pestaña de arqueo de recaudo contraentrega en [`src/app/ops/devoluciones/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/devoluciones/page.tsx).
- **Escenario 591 (Waterfall E2E Sandbox `0 Bytes Perdidos` + Unificación `handle_inventory_movement` 10-args + Cirugía OPS P1):**
  - **Estado:** `🟢 Validado en Vivo (Fases 1–6) & Congelado en Playwright $0`
  - **Migración SQL (Sandbox & Producción):** [`supabase/migrations/20261210140500_drop_legacy_handle_inventory_movement_9args.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261210140500_drop_legacy_handle_inventory_movement_9args.sql) + [`src/lib/inventory_rpc.sql`](file:///c:/Projects/frufresco/src/lib/inventory_rpc.sql) (eliminación de firma legada 9-args `HTTP 300`; 100% de callers en `src/` alineados con `p_created_at`).
  - **Cirugía Ergonomía OPS:** [`src/app/ops/recepcion/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recepcion/page.tsx) (ventana 48h para `Historial` preservando `.not('is_pre_digital_entry', 'is', true)` y progreso acotado al turno), [`src/app/ops/picking/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/page.tsx) (eliminado `gridTemplateColumns` inline para restaurar 1 columna en `< 768px`), [`src/app/ops/devoluciones/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/devoluciones/page.tsx) (guard `balanceDate === ""` en `onChange` y `loadData`), [`src/app/ops/driver/route/[id]/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/driver/route/%5Bid%5D/page.tsx) (`flexShrink: 0` en check circular y `maxWidth` + `paddingBottom` en footer móvil), más ajustes de [`globals.css`](file:///c:/Projects/frufresco/src/app/globals.css), [`Navbar.tsx`](file:///c:/Projects/frufresco/src/components/Navbar.tsx), [`CeoProcurementCashTab.tsx`](file:///c:/Projects/frufresco/src/components/transport/CeoProcurementCashTab.tsx) y [`RouteSpaghettiMapModal.tsx`](file:///c:/Projects/frufresco/src/components/RouteSpaghettiMapModal.tsx).
  - **Suite Playwright `$0`:** [`tests/e2e/ops-full-chain.e2e.mjs`](file:///c:/Projects/frufresco/tests/e2e/ops-full-chain.e2e.mjs) con modo `--waterfall` (Fases 1–6 completas: `loading` $\rightarrow$ `transport` $\rightarrow$ `compras` $\rightarrow$ `recogida` $\rightarrow$ `recepcion` $\rightarrow$ `picking` $\rightarrow$ `rectificacion` $\rightarrow$ `driver` odómetro/LIFO/POD $\rightarrow$ `devoluciones` arqueo).
- **Escenario 594 (Portal B2B Zero-Trust, Membresías N:M, Autoridad de Precios Server-Side & Gestión Comercial):**
  - **Estado:** `🟢 Certificado en Producción`
  - **Persistencia & Motor de Auth/Tarifas:** [`supabase/migrations/20261210183000_b2b_client_memberships.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261210183000_b2b_client_memberships.sql) (`b2b_client_memberships` con roles `company_admin`, `branch_buyer`, `viewer`), [`src/lib/b2b/b2bAuthServer.ts`](file:///c:/Projects/frufresco/src/lib/b2b/b2bAuthServer.ts) (resolución Zero-Trust N:M y `canOrder = false` para Staff Inspector), [`src/lib/b2b/resolveAgreementPricingServer.ts`](file:///c:/Projects/frufresco/src/lib/b2b/resolveAgreementPricingServer.ts) (tarifas desde acuerdos/modelos dinámicos y split A/B) y [`src/lib/authContext.tsx`](file:///c:/Projects/frufresco/src/lib/authContext.tsx) (`b2bMemberships`).
  - **Rutas API Blindadas & Purga de Mocks:** [`src/app/api/b2b/orders/create/route.ts`](file:///c:/Projects/frufresco/src/app/api/b2b/orders/create/route.ts) (creación server-side con recálculo de precios y split A/B), [`src/app/api/b2b/orders/route.ts`](file:///c:/Projects/frufresco/src/app/api/b2b/orders/route.ts), [`src/app/api/b2b/agreements/route.ts`](file:///c:/Projects/frufresco/src/app/api/b2b/agreements/route.ts), [`src/app/api/b2b/invoices/route.ts`](file:///c:/Projects/frufresco/src/app/api/b2b/invoices/route.ts), [`src/app/api/b2b/consumption/route.ts`](file:///c:/Projects/frufresco/src/app/api/b2b/consumption/route.ts), [`src/app/api/b2b/crates/route.ts`](file:///c:/Projects/frufresco/src/app/api/b2b/crates/route.ts), [`src/app/api/b2b/memberships/route.ts`](file:///c:/Projects/frufresco/src/app/api/b2b/memberships/route.ts) y eliminación definitiva de `/api/b2b/pilot-profiles`.
  - **Gestión Comercial & Pruebas:** [`src/components/B2BAccessManagerTab.tsx`](file:///c:/Projects/frufresco/src/components/B2BAccessManagerTab.tsx) (5ta pestaña `Accesos Portal B2B` en [`src/app/admin/commercial/page.tsx`](file:///c:/Projects/frufresco/src/app/admin/commercial/page.tsx)) y [`tests/b2b/b2bAuthServer.test.ts`](file:///c:/Projects/frufresco/tests/b2b/b2bAuthServer.test.ts).
- **Escenario 595 (Desmantelamiento Modular de `b2b/dashboard/page.tsx` en Subcomponentes `<= 600` Líneas — Zero-Drift Refactor):**
  - **Estado:** `🟢 Certificado conforme al SPEC`
  - **Orquestador, Tipos & CSS:** [`src/app/b2b/dashboard/page.tsx`](file:///c:/Projects/frufresco/src/app/b2b/dashboard/page.tsx) (`577L`), [`src/app/b2b/dashboard/b2bDashboard.css`](file:///c:/Projects/frufresco/src/app/b2b/dashboard/b2bDashboard.css) (`208L`) y [`src/lib/b2b/b2bDashboardTypes.ts`](file:///c:/Projects/frufresco/src/lib/b2b/b2bDashboardTypes.ts) (`34L`).
  - **Hooks desacoplados:** [`src/hooks/useB2BDashboardData.ts`](file:///c:/Projects/frufresco/src/hooks/useB2BDashboardData.ts) (`535L`, incluye `onSubmitCratePickup`), [`src/hooks/useB2BCatalogSearch.ts`](file:///c:/Projects/frufresco/src/hooks/useB2BCatalogSearch.ts) (`270L`) y [`src/hooks/useB2BCartAndSearch.ts`](file:///c:/Projects/frufresco/src/hooks/useB2BCartAndSearch.ts) (`490L`).
  - **Pestañas & Modales (`src/components/b2b/`):** [`B2BCatalogSearchBar.tsx`](file:///c:/Projects/frufresco/src/components/b2b/B2BCatalogSearchBar.tsx) (`413L`), [`B2BOrderCatalogPanel.tsx`](file:///c:/Projects/frufresco/src/components/b2b/B2BOrderCatalogPanel.tsx) (`373L`), [`B2BOrderCartPanel.tsx`](file:///c:/Projects/frufresco/src/components/b2b/B2BOrderCartPanel.tsx) (`387L`), [`B2BInvoicesTab.tsx`](file:///c:/Projects/frufresco/src/components/b2b/B2BInvoicesTab.tsx) (`246L`), [`B2BConsumptionChart.tsx`](file:///c:/Projects/frufresco/src/components/b2b/B2BConsumptionChart.tsx) (`297L`), [`B2BConsumptionTab.tsx`](file:///c:/Projects/frufresco/src/components/b2b/B2BConsumptionTab.tsx) (`290L`), [`B2BAgreementsTab.tsx`](file:///c:/Projects/frufresco/src/components/b2b/B2BAgreementsTab.tsx) (`414L`), [`B2BCratesTab.tsx`](file:///c:/Projects/frufresco/src/components/b2b/B2BCratesTab.tsx) (`226L`), [`B2BProductModal.tsx`](file:///c:/Projects/frufresco/src/components/b2b/B2BProductModal.tsx) (`383L`), [`B2BOrderSummaryModal.tsx`](file:///c:/Projects/frufresco/src/components/b2b/B2BOrderSummaryModal.tsx) (`340L`) y [`B2BAuxModals.tsx`](file:///c:/Projects/frufresco/src/components/b2b/B2BAuxModals.tsx) (`326L`).
- **Escenario 610 (Storytelling Guiado del Cockpit Tablet `/ops/picking` — Barra de Equipos & Oleadas por Camión):**
  - **Estado:** `🟢 Certificado en Producción`
  - [`pickingBoardEngine.ts`](file:///c:/Projects/frufresco/src/lib/ops/pickingBoardEngine.ts) (`groupCockpitItemsByTruck`, paridad `quality_status === 'red'`), [`usePickingCockpitData.ts`](file:///c:/Projects/frufresco/src/hooks/usePickingCockpitData.ts) (`colorTeams`, `truckOrder`, `unassignedCells`, Realtime `app_settings`), [`ops/picking/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/page.tsx) (Barra de Equipos con `localStorage`), [`PickingTrayList.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/components/PickingTrayList.tsx) y [`TruckRiskStrip.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/components/TruckRiskStrip.tsx).
- **Escenario 612 (Motor Determinístico de Familia Padre-Hijo & Paridad Kardex Compras/Recepción/Picking/TV/Impresiones):**
  - **Estado:** `🟢 Certificado en Producción` (Fase 3 reparación histórica `#985 -20` / `#1504 -400` pendiente en migración separada)
  - Motor puro [`productFamilyHierarchy.ts`](file:///c:/Projects/frufresco/src/lib/inventory/productFamilyHierarchy.ts) (`resolveFamilyRoot` hasta 5 saltos, inmunidad `parent_id = id`, tabla cerrada `normalizeFamilyUom`, precedencia `weight_kg`), snapshot [`20261211_live_inventory_triggers_snapshot.sql`](file:///c:/Projects/frufresco/supabase/snapshots/20261211_live_inventory_triggers_snapshot.sql), migración [`20261211140000_escenario_612_family_root_picking_deduction.sql`](file:///c:/Projects/frufresco/supabase/migrations/20261211140000_escenario_612_family_root_picking_deduction.sql) (dueño único de `available` + matriz `quality_status × Δpicked`), y consumidores ([`familyStockResolver.ts`](file:///c:/Projects/frufresco/src/lib/inventory/familyStockResolver.ts), [`procurementNettingEngine.ts`](file:///c:/Projects/frufresco/src/lib/procurement/procurementNettingEngine.ts), [`recepcionMassHelper.ts`](file:///c:/Projects/frufresco/src/lib/ops/recepcionMassHelper.ts), [`pickingBoardEngine.ts`](file:///c:/Projects/frufresco/src/lib/ops/pickingBoardEngine.ts), [`usePickingCockpitData.ts`](file:///c:/Projects/frufresco/src/hooks/usePickingCockpitData.ts), [`usePickingBoardData.ts`](file:///c:/Projects/frufresco/src/hooks/usePickingBoardData.ts), [`ops/compras/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/compras/page.tsx), [`ops/recepcion/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/recepcion/page.tsx), [`productFamilyHierarchy.test.ts`](file:///c:/Projects/frufresco/tests/inventory/productFamilyHierarchy.test.ts)).
- **Escenario 613 (Sprint de Deuda Técnica UX & Operación en Vivo — Cockpit Tablet & Tablero TV):**
  - **Estado:** `🟢 Certificado`
  - **Cockpit (`P1-1`, `P1-2`):** Visibilidad parcial (`pickedQuantity/quantity` + `Faltan X`), toasts PQR diferenciados (creada vs previa vigente) y badges/toasts de estado (`SOBREPESO +X`, `OBSERVACIÓN`, `RECHAZO`) en [`usePickingCockpitData.ts`](file:///c:/Projects/frufresco/src/hooks/usePickingCockpitData.ts), [`PickingTrayList.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/components/PickingTrayList.tsx), [`PickingConfirmPanel.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/components/PickingConfirmPanel.tsx) y [`PickingAdjustDrawer.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/components/PickingAdjustDrawer.tsx).
  - **Tablero TV (`P2-4`, `P2-5`, `P2-6`):** Paginación táctil `>= 36px` + `Auto 14s / Pausar` + holgura `.sf-sandbox-badge` en [`PickingKpisView.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/dashboard/components/PickingKpisView.tsx), apilado limpio sin truncar en [`PickingFidsView.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/dashboard/components/PickingFidsView.tsx), reubicación de `andonAlert` en [`dashboard/page.tsx`](file:///c:/Projects/frufresco/src/app/ops/picking/dashboard/page.tsx) y exclusión de `<PQRFloatingWidget />` en [`ClientLayout.tsx`](file:///c:/Projects/frufresco/src/components/ClientLayout.tsx).

---

## Anexo Cartográfico — Radiografía Integral OPS & Transporte (Escenarios 614–641 · Re-auditoría 2026-12-16)

### 1. 📊 Macro-Diagrama E2E OPS & Transporte (VSM Gemba en Vivo)

```mermaid
flowchart TD
    PED["Pedidos / Lanzamiento"] -->|"Semáforo Esc. 640: /api/transport/release-status"| PLN["Planeador Rutas (/admin/transport)"]
    PLN -->|"Optimización VRPTW & Confirmación"| GPS["Telemetría GPS / Baliza (/api/transport/sync-gps, gps-kits, gps-webhook, beacon/token, beacon/verify)"]
    PED -->|"Demanda Operativa"| CMP["Compras Plaza (/ops/compras)"]
    CMP -->|"/api/ops/compras/shortage & settle-novelty"| CAJ["Control de Caja (/ops/control-caja)"]
    CMP -->|"Compras confirmadas"| REC["Recogida Plaza (/ops/recogida · /api/ops/recogida/assign, accept, reassign, operators, display)"]
    REC -->|"Entrega a Muelle"| RCP["Recepción Ciega (/ops/recepcion) & Supervisor (/ops/recepcion/supervisor)"]
    RCP -->|"Transformación / Cuarto Proceso"| PRC["Procesados (/ops/procesados)"]
    RCP -->|"Stock Disponible + Kardex Opción A"| PCK["Picking Cockpit (/ops/picking) & TV (/ops/picking/dashboard)"]
    PCK -->|"Alertas Takt Time"| AND["Torre Andon & Push (/api/ops/andon/active, evaluate, manual, resolve · /api/ops/push/subscribe)"]
    RCP -->|"Merma / Cuarentena"| RBX["Caja Roja Intramuros (/api/ops/red-box, metrics, [id]/transition)"]
    PCK -->|"Opción B / Rechazo"| RBX
    PCK -->|"Cargue Certificado"| RCT["Rectificación Muelle (/ops/rectificacion · /api/ops/rectificacion/certify)"]
    RCT -->|"Manifiesto & Odómetro (/api/transport/driver-odometer)"| DRV["Conductor (/ops/driver, route/[id], delivery/[id], route-map/[id])"]
    DRV -->|"POD / COD / Novedades"| DEV["Devoluciones & Arqueo (/ops/devoluciones · /api/ops/devoluciones/reconcile)"]
    DEV -->|"Donar / Cuarentena"| RBX
```

### 2. 📋 Censo Completo de Rutas y APIs Incorporadas (Cierre de Brecha `2026-12-16`)

| Capa | Ruta / Endpoint en Disco | Métodos | Guardia Auth Verificada | Tablas / Persistencia |
| :--- | :--- | :---: | :--- | :--- |
| **UI** | `src/app/ops/procesados/page.tsx` (`1.050 L`) | — | Auth OPS cliente | `warehouses`, `products`, `inventory_movements` |
| **API OPS** | `/api/ops/andon/active` | `GET` | `verifyOpsAndonAccess` | `ops_andon_alerts` |
| **API OPS** | `/api/ops/andon/manual` | `POST` | `verifyOpsAndonAccess` | `ops_andon_alerts`, `routes`, `products` |
| **API OPS** | `/api/ops/andon/resolve` | `POST` | `verifyOpsAndonAccess` | `ops_andon_alerts` |
| **API OPS** | `/api/ops/compras/settle-novelty` | `POST` | `verifyRedBoxStaff` | `provider_novelties` |
| **API OPS** | `/api/ops/push/subscribe` | `POST` | `verifySessionAndRole` | `push_subscriptions` |
| **API OPS** | `/api/ops/recogida/accept` | `POST` | `verifySessionAndRole` | `pickup_dispatches` |
| **API OPS** | `/api/ops/red-box` | `GET`, `POST` | `verifyRedBoxStaff` | `red_box_items`, `products`, `warehouses`, `red_box_transitions`, `inventory_movements` |
| **API OPS** | `/api/ops/red-box/metrics` | `GET` | `verifyRedBoxStaff` | `red_box_items`, `billing_returns`, `products`, `provider_novelties`, `weight_discrepancies` |
| **API OPS** | `/api/ops/red-box/[id]/transition` | `POST` | `verifyRedBoxStaff` | `red_box_items`, `red_box_transitions`, `inventory_movements`, `purchases`, `provider_novelties` |
| **API Transp.** | `/api/transport/driver-odometer` | `POST` | `verifySessionAndPermission` | `fleet_vehicles` |
| **API Transp.** | `/api/transport/release-status` | `GET` | `verifySessionAndPermission` | `orders`, `app_settings` |
| **API Transp.** | `/api/transport/sync-gps` | `GET`, `POST` | `verifySessionAndPermission` | `fleet_vehicles`, `vehicle_gps_logs` |
| **API Transp.** | `/api/transport/beacon/token` | `POST` | `verifySessionAndPermission` | `routes`, `fleet_vehicles` |
| **API Transp.** | `/api/transport/beacon/verify` | `GET` | Token / `x-gps` | `routes` |
| **API Transp.** | `/api/transport/gps-kits` | `GET`, `POST`, `PATCH`, `DELETE` | `verifySessionAndPermission` | `fleet_vehicles`, `portable_gps_kits` |
| **API Transp.** | `/api/transport/gps-webhook` | `POST` | `WEBHOOK_SECRET` / `x-gps` | `fleet_vehicles`, `vehicle_gps_logs` |
| **API Transp.** | `/api/transport/kpis` | `GET` | `verifySessionAndPermission` | `routes` |
| **API Transp.** | `/api/transport/vehicles` | `POST` | `verifySessionAndPermission` | `fleet_vehicles`, `maintenance_schedules`, `portable_gps_kits` |

### 3. 🧭 Bitácora Topológica Escenarios `614`–`641`

- **Caja Roja & Calidad (`Escenarios 614, 618, 619, 620`):** Motor intramuros Kardex Opción A (`red_box_items`, `red_box_transitions`), descongelamiento UI (`RED_BOX_UI_FROZEN = false`), endpoints `/api/ops/red-box`, `/api/ops/red-box/metrics`, `/api/ops/red-box/[id]/transition` y liquidación `/api/ops/compras/settle-novelty` con `provider_novelties.notes`.
- **Rectificación, Conductor & Devoluciones (`Escenarios 615, 616, 617, 623`):** Progreso y RCA fiel en `/ops/rectificacion`, modo solo-lectura post-certificación, puente real Driver → `billing_returns` con Kardex 1x Opción A en `/api/ops/devoluciones/reconcile`, pre-marcado de cargue certificado en `/ops/driver` y escalamiento ampliado en `/ops/devoluciones`.
- **Balance Diario, Compras & Hardening E2E (`Escenarios 621, 622, 624`):** Paridad nocturna Col G/K en Balance Diario, blindaje de caja en `/ops/compras`, lock en `/ops/picking`, FIDS post-despacho y cierre P1 post-QA E2E (`2026-12-14`).
- **Paridad Sábana & Blindaje Transporte Producción (`Escenarios 625-OPS, 626-OPS, 640`):** Paridad sábana impresa en `/ops/picking`, resiliencia `sync-gps`, `/api/transport/driver-odometer` (`.ilike('plate')`), firma/POD/COD en `/ops/driver/delivery/[id]` y semáforo `/api/transport/release-status` integrado en `RoutePlanner.tsx`.
- **Comercial, Inventarios & Storefront (`Escenarios 625–639, 641`):** Unificación Camino 2, ingesta correos hasta 20 MB, desacople `Vta. Adicional`, motor `massBalanceEngine.ts`, acta inmutable de cierre, Split A/B, reimpresión obligatoria, blindaje Enter global, semáforo Pre-Corte F10 y **`Escenario 641`** (ranking semanal real 7 días en `src/lib/data.ts` + auto-expiración `resolveEffectiveStoreStatus` en `src/lib/colombianHolidays.ts`).

### 4. 🚨 Tablero de Estrellas Rojas Abiertas (`2026-12-16`)

| Tag ID | Dominio | Ubicación / Entorno | Hallazgo | Prioridad | Estado |
| :--- | :---: | :--- | :--- | :---: | :---: |
| **RED-OPS-SIZE-01** | Procesados | `src/app/ops/procesados/page.tsx` | Archivo de `1.050` líneas (supera umbral `<= 600 L` de refactor modular) | 🟡 P3 Higiene | Abierto |
| **RED-OPS-DOC-01** | Contrato | `SPEC.md` (IDs históricos repetidos, incl. `625, 626, 628, 649, 652, 653, 654, 655`) | Numeración histórica repetida en `SPEC.md` (`56+` IDs duplicados); `docs/adr/` inexistente en disco | 🟡 P3 Doc | Abierto |
| **RED-OPS-ENV-01** | Producción | Supabase Prod (`profiles`) | `0` cuentas activas con rol `CONDUCTOR` (`ops.driver`) antes de encender ruta digital | 🟠 P2 Operativa | Abierto |
| **RED-OPS-ENV-02** | Infra | `frufresco-sandbox.vercel.app` | Nube Sandbox aún en despliegue manual antiguo (`1ac275f`, 3 dic) frente a Prod (`f507dc0c`) | 🟡 P3 Infra | Abierto |

### 5. 🏁 Certificación Pericial de Cobertura (`2026-12-27`)

- **Pantallas OPS (`src/app/ops/**`):** **19 / 19 (100%)** *(incluye `src/app/ops/gastos/page.tsx`)*
- **Pantallas Totales en Disco (`src/app/**`):** **89** (`54` Admin · `19` OPS · `3` B2B · `1` Display · `12` Público/Checkout/Track)
- **Endpoints Totales (`route.ts`):** **134** en `src/app/api/**` + **1** en `src/app/auth/callback/route.ts` (**135** totales; `18/18` `/api/ops/*` y `15/15` `/api/transport/*` autenticados + `19` endpoints P0 blindados en `Escenario 668`)
- **Último escenario vinculado:** **`Escenario 694`** ([`SPEC.md`](./SPEC.md) `v1.9.694`)
- **Dictamen Cartográfico:** `🟡 ATLAS ACTUALIZADO POST-PODA D10 (2026-12-29) — 13 Estrellas Rojas activas en /admin/hr (RED-HR-01..13) + ola de deuda técnica P1`

---

## Anexo Cartográfico — Módulo de Compras, Tesorería & Puentes Financieros (D4 / `/admin/procurement/*` ↔ OPS — Escenario 643)

### 1. 📊 Diagrama de Flujo Financiero & Documental (Producto = Costo | No-Producto = Gasto)

```mermaid
flowchart LR
    CAJ_E["Tesorería Entrega Efectivo (cash_budgets)"] -->|"Acta CAJ-XXXXX + Firma Comprador"| CMP["/ops/compras (Producto = Costo)"]
    CAJ_E -->|"Saldo Compartido"| GST["/ops/gastos (No-Producto = Gasto · PUC 523550)"]
    CMP -->|"Contado + Firma Proveedor / Crédito"| RCP["/ops/recepcion (Báscula net_received_root_qty)"]
    RCP -->|"Novedades / CoQ"| RBX["Caja Roja & settle-novelty (coq_recovery)"]
    CMP -->|"Contado / Crédito"| MESA["/admin/procurement (Mesa de Liquidación & Causación)"]
    GST -->|"Contado / Crédito"| MESA
    RCP -->|"Triple Conciliación"| MESA
    RBX -->|"Deducciones CoQ"| MESA
    MESA -->|"RPC emit_procurement_settlement_batch (DSI / EQ)"| WO["Exportador WorldOffice 45-Col (FC/DSI/EQ)"]
    MESA -->|"Media Carta 2xHoja"| PRT["/admin/procurement/equivalents-print"]
    CAJ_E -->|"Cierre Físico RPC close_cash_budgets_arqueo"| ARQ["/ops/control-caja (Acta ARQ-XXXXX)"]
    ARQ -->|"Comprobante Arqueo"| PRT
```

### 2. 📋 Rutas, APIs, RPCs y Tablas Vinculadas (`Escenario 643`)

| Capa | Ruta / Artefacto | Función / Propósito | Persistencia / RPC |
| :--- | :--- | :--- | :--- |
| **UI Admin** | `src/app/admin/procurement/page.tsx` | Mesa de Liquidación & Causación (Espejo Facturación: Productos, Servicios/Gastos, Historial Lotes) | `purchases`, `cash_movements`, `inventory_movements`, `provider_novelties`, `emit_procurement_settlement_batch` |
| **UI Admin** | `src/app/admin/procurement/treasury/page.tsx` | Tesorería Compras & Control de Efectivo (`CeoProcurementCashTab` consolidado) | `cash_budgets`, `purchases`, `cash_movements`, `close_cash_budgets_arqueo` |
| **UI Admin** | `src/app/admin/procurement/equivalents-print/page.tsx` | Impresión Media Carta (2 por hoja Carta): `equivalents`, `cash-delivery` (`CAJ`), `cash-arqueo` (`ARQ`) | `procurement_settlement_documents`, `cash_budgets`, `DirectPdfSaveButton` |
| **UI OPS** | `src/app/ops/gastos/page.tsx` | Captura móvil de gastos operativos (No-Producto = Gasto, PUC `523550`, vehículo opcional, foto `vouchers`) | `cash_movements`, `fleet_vehicles`, `providers`, `cash_budgets` |
| **UI OPS** | `src/app/ops/compras/page.tsx` | Plaza: firma proveedor siempre visible por defecto + aceptación `CAJ-XXXXX` + guard sobregiro | `purchases`, `assign_cash_budget_voucher`, `provider_novelties` |
| **UI OPS** | `src/app/ops/control-caja/page.tsx` | Arqueo físico de caja menor con firma, diferencia obligatoria y acta `ARQ-XXXXX` | `close_cash_budgets_arqueo`, `cash_budgets`, `cash_movements` |
| **Lib** | `src/lib/procurement/worldOfficeProcurementExport.ts` | Motor independiente 45 cols (`Encab + Movim.Inven LOTES`, `FC/DSI/EQ`, `#accounting_id`, TZ Bogotá) | `app_settings` (`procurement_wo_*`) |
| **Lib** | `src/lib/procurement/doubleEntryCashEngine.ts` | Ecuación canónica Partida Doble (sin doble resta `[COQ_ESCALADO]`, incluye gastos y `coq_recovery`) | — |
| **API OPS** | `src/app/api/ops/compras/settle-novelty/route.ts` | Liquidación CoQ (`resolved = true`) + ingreso automático `coq_recovery` en caja abierta | `provider_novelties`, `cash_movements`, `cash_budgets` |

### 3. 🚨 Registro de Estrellas Rojas de Compras (`RED-CMP-01..09`)

| Tag ID | Hallazgo | Estado |
| :--- | :--- | :---: |
| **RED-CMP-01** | Bug P0 `is_resolved` vs `resolved` en `/api/ops/compras/settle-novelty` | ✅ Resuelto (`Escenario 643`) |
| **RED-CMP-02** | Doble resta potencial `[COQ_ESCALADO]` entre `CeoProcurementCashTab` y `doubleEntryCashEngine` | ✅ Resuelto (`Escenario 643`) |
| **RED-CMP-03** | `cash_movements` ausente de ecuación de balance y bloqueado por RLS a roles OPS | ✅ Resuelto (`Escenario 643`) |
| **RED-CMP-04** | Cierre legado `/ops/control-caja` (`status='closed'`, `closed_at` inexistente, N× duplicación) | ✅ Resuelto (`Escenario 643`) |
| **RED-CMP-05** | Exportador obsoleto 50 cols en `/admin/procurement/export` exponiendo `SKU` y omitiendo Crédito | ✅ Resuelto (`Escenario 643`) |
| **RED-CMP-06** | Falta de RBAC explícito en `/ops/layout.tsx` para `/ops/gastos` | ✅ Resuelto (`Escenario 643`) |
| **RED-CMP-07** | `guard_cash_budget_buyer_update()` permitía mutaciones amplias sin blindar `closed_verified` | ✅ Resuelto (`Escenario 643`) |
| **RED-CMP-08** | Firma del proveedor colapsada por defecto en `/ops/compras` | ✅ Resuelto (`Escenario 643`) |
| **RED-CMP-09** | Falta de cable conectado para pagos bancarios de CxP (`ap_payment_status = 'external_wo'`) | 🔌 Cable Pelado Documentado (`Escenario 643`) |

---

## Anexo Cartográfico — Estabilidad UI, Sales Funnel Real CRM & Trazabilidad de Cotizaciones (`Escenarios 651–653`)

1. **Loaders Oficiales Antigravity & Erradicación de Falsos Ceros (`Escenario 651`):**
   - Componente canónico `src/components/ui/AntigravityDotsSpinner.tsx` (matriz `2×2` con `data-loading="true"` compatible con `src/components/print/savePdfDirect.ts:305`) + `@keyframes agyPulseDot` y `.agy-dot-1..4` en `src/app/globals.css` (con visibilidad `opacity: 0.85` en `prefers-reduced-motion: reduce`).
   - Erradicación de falsos ceros iniciales en `CommercialUnifiedDashboard.tsx` (`$0`, `Boletín`, `Vencidos`), `admin/dashboard/page.tsx` (`initialLoading`), `admin/orders/loading/page.tsx` (`emailCountsLoaded || radarLoaded`), `admin/commercial/billing/page.tsx` (5 subtabs) y `admin/procurement/page.tsx`, más migración de layouts (`admin/layout.tsx`, `ops/layout.tsx`, `ClientLayout.tsx`, `admin/products/page.tsx`) y 3 spinners rotos.
2. **Sales Funnel Real del CRM (4 Niveles) & Saneamiento `Prospectos` (`Escenario 652`):**
   - `CommercialUnifiedDashboard.tsx`: `profiles` selecciona `is_active` para filtrar `activeRegisteredClientIds` (`b2b_client`, `b2c_client`, `client`, `is_active !== false`); `getDateRanges` usa `getBogotaDayRangeUtcIso` para `'today'` y `'all'`; el embudo de 4 niveles (*Prospectos Capturados → Cotizaciones Presentadas → Acuerdos Aprobados → Compradores Activos & Recurrencia*) refleja la realidad del CRM sin fallbacks al histórico ni `Math.min(100, ...)`, eliminando `4C/3A`, `fulfillmentRate: 98.4` y `SKUs` en UI.
   - `ClientsModule.tsx`: `filterStatusHeader` inicia y sincroniza en `'all'` cuando `activeTab === 'leads'`.
3. **Trazabilidad de Autoría en Cotizaciones (`Escenario 653`):**
   - Migración idempotente `supabase/migrations/20261217181500_quotes_author_traceability.sql` (`created_by`, `created_by_name`, `updated_by`, `updated_by_name`).
   - Los 7 puntos de inserción (`api/b2b/quote` como `'Sistema automático'`, más `quotes/create`, `activate-agreement`, `master-template`, `send-counter-offer` y `CommercialAgreementsModule`) y los flujos de aprobación/conversión registran autoría real, renderizada en `src/app/admin/commercial/quotes/page.tsx`.

---

## Anexo Cartográfico — Consolidado Escenarios `654`–`668` & Seguridad P0 (`2026-12-24`)

1. **Comercial, Inventarios & OCR Resiliente (`Escenarios 654–667`):**
   - **Inventarios / Balance Diario (`654, 663, 666`):** Restauración de `Inv. Bodega` (`Conteo Físico + Devoluciones Netas`) en `massBalanceEngine.ts`, `officialExcelExport.ts` y `resolveInitialInventory.ts`; tooltips portalizados en `InventoryHeaderTooltip.tsx` y erradicación de letras de Excel en Dashboard Directivo.
   - **OCR Planillas Físicas (`652, 660, 662, 667`):** Parser tolerante fila-por-fila (`parseGeminiSheetResponse`), `PHYSICAL_SHEET_RESPONSE_SCHEMA` con `totalRowsSeen`, extracción `only-nonzero` en `/api/commercial/inventory/extract-physical-sheet`, worker pool `1 pág/request` (concurrencia `2`) en `PhysicalSheetIngestModal.tsx` y retiro de `gemini-3.5-flash-lite` en `aiModelConfig.ts`.
   - **Comercial, Facturación & Pedidos (`655–659, 661, 664–665`):** Erradicación de mocks y paginación `fetchAllRows` + Cartera (`50/100` filas) en `billing/page.tsx`; directorio `/api/pqrs/collaborators`; anti-falso-positivo de prefijos inversos en `order-parser-engine.ts`; detección persistente post-facturación (`requires_invoice_adjustment`); `PostCutoffExceptionModal` en `zIndex: 10000`; sello `launch-freeze` en `ManualDispatchWizardModal.tsx` y compuerta única de promoción en `contingency-print/page.tsx`.
2. **Blindaje Zero-Trust P0 de 19 Endpoints API (`Escenario 668`):**
   - **`src/lib/auth/verifyStaffBearer.ts`:** Helpers `verifyStaffRequest` (Bearer + cookie SSR), `verifyAuthenticatedRequest` y `verifyStaffOrCronRequest`.
   - **14 Staff-Only (`verifyStaffRequest`):** `/api/orders/{aliases,email-drafts/list,reparse-draft,pricing-models}` y `/api/commercial/{billing/liquidate-open-order,billing/assign-off-agreement-prices,analyze-proposal,digest-agreement-file,cost-matrix/bulk-import,cost-matrix/sync-product,master-template,master-template/apply,send-counter-offer,send-market-bulletin}`.
   - **2 Cron + Staff (`verifyStaffOrCronRequest`):** `/api/orders/{imap-watchdog,sync-hostinger}`.
   - **2 Duales (`Staff` o `B2B`):** `/api/orders/resolve-agreement-pricing` (`verifyStaffRequest` o `verifyB2BClientAccess`, con `authHeaders` desde `useB2BDashboardData.ts`) y `/api/orders/rebalance-staging-spaces` (`verifyAuthenticatedRequest` + `lockOrderIds` exclusivo para `auth.isStaff`).
   - **1 Público B2C Anti-IDOR:** `/api/orders/last-purchase` (sanitización PostgREST y `verifyAuthenticatedRequest` cuando se consulta por `profile_id`).
3. **Deuda Activa Registrada para Siguiente Ola:**
   - **Regresión `RED-26`:** `window.confirm(...)` residual en `src/app/ops/driver/delivery/[id]/page.tsx:364` (además de `alert`/`confirm` en `ops/compras:1618,1623`, `ops/inventory:670,782`, `orders/loading` y `orders/create`).
   - **Regla §6 (`products.base_price`):** 4 usos vivos pendientes de erradicar en `PqrAuditModal.tsx`, `SpecialAgreementsModule.tsx`, `checkout/page.tsx` y `admin/master/products/page.tsx`.

---

## Anexo Cartográfico — Consolidado Escenarios `669`–`675` & Hardening Producción (`2026-12-26` – `2026-12-27`)

1. **Build Client-Safe & Hardening Vercel (`8174adf6` — complemento Escenario 668):**
   - Aislamiento de `src/lib/audit/governancePolicy.ts` (client-safe) desde `src/lib/audit/governanceAuth.ts` para `src/app/admin/audit/page.tsx`, eliminando la fuga de `next/headers` en el bundle cliente.
   - En Vercel Producción: `ENABLE_DUAL_AGENT_RECONCILER=false` (operación 100% Gemini), `CRON_SECRET` configurado y `SUPABASE_SERVICE_ROLE_KEY` migrada a Secret.
2. **Exactitud `Vta. Adicional`, Trazabilidad Multi-Edición & Anti-Duplicado (`Escenario 669` — `ef734b48`):**
   - Unidad soberana exacta en `src/app/api/inventory/daily-sales/route.ts`, `src/lib/inventory/dailySalesAggregator.ts`, `src/lib/orders/dispatchSnapshot.ts` y `src/components/InventoryDailyBalanceTab.tsx`.
   - Trazabilidad multi-edición post-corte y compuerta pre-mutación en `src/app/api/orders/update/route.ts`, `src/app/admin/orders/loading/page.tsx` y `src/app/admin/orders/[id]/page.tsx`.
   - Alerta anti-duplicado parcial por producto en `src/lib/orderDuplicates.ts` y `src/app/admin/orders/create/page.tsx`; pruebas `tests/inventory/postCutoffScenario669.test.ts`.
3. **Matching de Variantes / Maduración Consciente de Negaciones (`Escenario 670` — `031d0332`):**
   - Motor puro `src/lib/orders/variantTextMatcher.ts` integrado en `src/components/EmailDraftsModule.tsx`, `src/lib/orderUtils.ts`, `src/app/api/orders/email-drafts/approve/route.ts` y `src/app/admin/orders/loading/page.tsx`; pruebas `tests/orders/variantNegation670.test.ts`.
4. **Ingesta de Correos Zero-Loss, Dedup Fail-Open & Lease CAS (`Escenario 671` — `6577388e`):**
   - Motor puro `src/lib/orders/emailDedup.ts`, `src/lib/orders/hostingerImapSync.ts`, `src/lib/orders/hostingerImapWatchdog.ts`, `src/app/api/orders/email-ingest/route.ts`, `src/app/api/orders/sync-hostinger/route.ts` y `src/app/api/orders/imap-watchdog/route.ts` (las 3 rutas con `export const maxDuration = 180;` Plan Pro), `vercel.json` (desacople cron de `imap-watchdog` a `4,19,34,49 * * * *`), migración `supabase/migrations/20261227173500_escenario_671_hostinger_sync_cas_rpc.sql` y pruebas `tests/orders/emailDedup671.test.ts`.
5. **Cancelación Lógica Tipificada Exclusiva `POR PROCESAR` (`Escenario 672` — `f507dc0c`):**
   - Dominio puro `src/lib/orders/orderCancellation.ts`, rama pre-mutación CAS en `src/app/api/orders/update/route.ts`, guardas en `src/app/api/orders/delete/route.ts`, `src/app/api/orders/launch-freeze/route.ts` y `src/app/api/orders/reject-draft/route.ts`, doble confirmación en `src/app/admin/orders/loading/page.tsx`, bloqueo en `src/app/admin/orders/[id]/page.tsx`, unificación silenciosa en `src/components/EmailDraftsModule.tsx`, blindaje `.neq('status', 'cancelled')` en 10 consumidores vivos y pruebas `tests/orders/orderCancellation.test.ts`.
6. **Aislamiento Sucursal → Casa Matriz de `product_nicknames` (`Escenario 673` — `3b04fc98`):**
   - `parent_id` en `DRAFT_SELECT_WITH_PROFILE` (`src/lib/orders/draftInboxQuery.ts`), `resolveEffectiveClientExceptions` y `sanitizePreferredOptionsForSave` en `src/lib/procurement/nicknameOptions.ts`, aislamiento/blindaje de escritura y limpieza modal en `src/components/EmailDraftsModule.tsx`, y pruebas `tests/orders/branchExceptions673.test.ts`.
7. **Visor Interactivo de Imágenes con Zoom en Creación de Pedidos (`Escenario 674`):**
   - Nuevo componente reutilizable `src/components/ui/ImageZoomViewer.tsx` (`isImageFileLike` + zoom `50%–400%`, rueda, doble clic `200%`, arrastre, rotación `90°`, pantalla completa `Esc`) integrado en el visor lateral y flotante PIP de `src/app/admin/orders/create/page.tsx`.
8. **Blindaje Anti-Bucle Watchdog IMAP, Filtro Auto-Notificaciones, Retiro `.co vs .com` y Conteos por Fecha (`Escenario 675`):**
   - `isAlreadyAccountedForByWatchdog` e `isIgnoredAutoNotificationEmail` en `src/lib/orders/emailDedup.ts`, integración compartida en `src/app/api/orders/email-ingest/route.ts` y `src/lib/orders/hostingerImapWatchdog.ts` (captura `UIDVALIDITY`, heurística *fail-open*, separación `ignoredUids` vs `recoveredUids`, caché 7 d `ignoredAutoKeys`), conteos `America/Bogota` en `src/lib/orders/draftInboxQuery.ts`, limpieza UI + anti-race en `src/components/EmailDraftsModule.tsx`, y pruebas `tests/orders/watchdogLoop675.test.ts`.

---

## Anexo Cartográfico — Módulo de Talento Humano & Nómina (D10 / `/admin/hr` — Levantamiento Pericial Post-Poda 2026-12-29)

> **Vínculo Constitucional con el SDD:**  
> Este anexo vincula la realidad física en disco de Talento Humano (`/admin/hr`) tras la **Poda Radical (`2026-12-29`)** con el [`SPEC.md`](./SPEC.md) (`v1.9.694`: **Cap. 23** `L5548-5640`, **§42.4** `L10114-10160`, y **Escenarios `96`, `200`, `236`, `249`, `500`, `544`, `657`, `694`**).  
> **Poda ejecutada previo al levantamiento:** eliminado `src/components/InventoryPayrollModal.tsx` (`1.684` líneas duplicadas que escribían Columna N usando `manual_cost` + `SKU` sin `collaborator_id` ni validación de cupo) junto con sus montajes en `InventoryDailyBalanceTab.tsx` e `InventoryUnifiedDashboard.tsx`; podados en `src/app/admin/hr/page.tsx` los 10 imports muertos de `lucide-react`, constante muerta `SPECIALTIES`, listener muerto `scrolled`, estado muerto `payrollAssignQuery`, columna `'SKU'` del export Excel y 8 glifos Unicode `▲▼⇅` reemplazados por `ArrowUp`/`ArrowDown`/`ArrowUpDown`.

### 1. 📊 Macro-Diagrama de Valor Transaccional (4 Capas — Estado Post-Poda)

```mermaid
flowchart LR
    CHK["/checkout y /admin/orders/create"] -->|"employee_sale + fletes"| API_PUB["/api/orders/public + /api/checkout/lookup"]
    PQR["/admin/customer-service (PqrAuditModal)"] -->|"RCA_METADATA RNC"| TAB2["/admin/hr Tab 2 (Deducciones)"]
    COM["Comercial (pricing_models)"] -->|"Lista Colaboradores y Segundas"| TAB3["HrInternalStoreTab (/api/hr/employee-sales)"]
    HR_DIR["/admin/hr Tab 1 (Directorio)"] -->|"SELECT/UPDATE directo cliente"| DB_COL[("collaborators (53) + profiles")]
    TAB3 -->|"POST + cupo 30%"| LIB_Q["employeeQuota.ts"]
    TAB3 -->|"QR Bodega"| API_PK["/api/hr/pickup-deliver"]
    TAB4["HrPayslipsTab (Desprendibles 1Q/2Q)"] -->|"GET/POST/PATCH"| API_PAY["/api/hr/payslips + payrollEngine.ts"]
    TAB5["HrPayrollSettingsTab"] -->|"upsert directo cliente"| DB_SET[("app_settings (hr_payroll_*)")]
    API_PAY -->|"Snapshot 1Q/2Q"| DB_PAY[("payroll_periods + payroll_payslips")]
    TAB2 -.->|"Falta RNC en POST payslips"| API_PAY
    INV_Q["InventoryDailyBalanceTab (quickPayrollModal)"] -.->|"Escritura paralela Col N"| DB_MOV[("inventory_movements (employee_sale)")]
    DB_COL -->|"IDs activos"| OPS_OUT["Flota /ops/recogida /ops/picking /api/pqrs/collaborators"]
```

### 2. 📦 Inventario Físico Post-Poda (4 Capas + Realidad BD Supabase)

| Capa | Archivo / Artefacto | Líneas | Rol Actual & Observación Forense |
| :--- | :--- | :---: | :--- |
| **UI Admin (Monolito)** | `src/app/admin/hr/page.tsx` | 3.819 | Aloja 5 pestañas, `Directorio` (`staff`), `Deducciones Col N` (`payroll_deductions`), 3 modales e impresión QR. Sin wrapper RSC ni RBAC de módulo. |
| **UI Subtabs** | `src/components/hr/HrInternalStoreTab.tsx` | 570 | Tienda Interna + Entregas QR en bodega. Importado estáticamente; dependiente de `onNotify` inline. |
| **UI Subtabs** | `src/components/hr/HrPayslipsTab.tsx` | 431 | Tabla editable `draft`, cierre `1Q/2Q` y Golden Print `INVESTMENTS CORTES SAS`. Faltan 4 rubros editables y `@page`/`print-color-adjust`. |
| **UI Subtabs** | `src/components/hr/HrPayrollSettingsTab.tsx` | 163 | Parámetros `hr_payroll_*` con `upsert` directo desde cliente sobre `app_settings` (sin Zod ni `audit_logs`). |
| **Endpoints API** | `src/app/api/hr/employee-sales/route.ts` | 235 | `GET` catálogo + `POST` venta a nómina con cupo 30% y descuento Col N. Protegido solo por `verifyStaffBearer` (`isStaff`). |
| **Endpoints API** | `src/app/api/hr/payslips/route.ts` | 394 | `GET/POST/PATCH` desprendibles y cierre `1Q/2Q`. Omite RNC/PQR, usa `includes()` y carece de RBAC `admin.hr`. |
| **Endpoints API** | `src/app/api/hr/pickup-deliver/route.ts` | 132 | `GET` cola `warehouse_pickup` + `POST` entrega QR. Sin guarda CAS en `UPDATE`. |
| **Motores & Tests** | `src/lib/hr/payrollEngine.ts` · `employeeQuota.ts` · `tests/hr/payrollEngine.test.ts` | 173 · 169 · 77 | Fórmulas CST base + cupo mensual 30%. `4/4` tests puros en verde; `0` tests de API/RBAC/cuota. |
| **BD Real (`csqurhdykbalvlnpowcz`)** | `collaborators`, `payroll_periods`, `payroll_payslips`, `inventory_movements`, `pricing_model_prices` | — | `collaborators = 53` (`51` activos, `20` roles, **`0` con `base_salary > 0`**, **`0` con `bank_name`/`bank_account`**); `payroll_periods = 1` (`2Q` cerrada hoy en `-$761.527` con `51` `payroll_payslips` a salario `$0`); `Lista Colaboradores & Segundas` con **`0` precios**; `inventory_movements (employee_sale) = 119` (`87` legados sin `collaborator_id`). |

### 3. 🚨 Tablero de Control de Estrellas Rojas (`RED-HR-01` a `RED-HR-13`)

| Tag ID | Severidad | Tipo | Archivo & Línea | Evidencia Física & Impacto Gemba |
| :--- | :---: | :---: | :--- | :--- |
| **`RED-HR-01`** | 🔴 **P0** | Tipo E | `supabase/migrations/20260730_fix_super_admin_coordinador_rls.sql:75-85` | `FOR ALL` con `auth.uid() = id` sin proteger columnas `role`/`custom_permissions`: permite autoescalamiento a `sys_admin` desde cualquier usuario autenticado. |
| **`RED-HR-02`** | 🔴 **P0** | Tipo E | `supabase/migrations/20261205_escenario_544_hr_payroll_employees.sql:50-93`, `HrPayrollSettingsTab.tsx:65` | `payroll_periods`, `payroll_payslips` y `app_settings` sin `ENABLE ROW LEVEL SECURITY`; ajustes salariales/tope escritos directo desde el navegador sin API, Zod ni `audit_logs`. |
| **`RED-HR-03`** | 🔴 **P0** | Tipo E | `src/lib/auth/verifyStaffBearer.ts:66-109`, `src/app/admin/layout.tsx:35`, `20260708_secure_remaining_tables.sql:26-57` | `/admin/hr` y `/api/hr/*` solo validan `isStaff` (cualquier conductor/auxiliar lee salarios o cierra quincena). RLS de `collaborators` excluye `RR-HH`/`TESORERO` y habilita `LIDER DE CARTERA`. |
| **`RED-HR-04`** | 🔴 **P0** | Tipo E | `src/app/api/checkout/lookup/route.ts:185`, `src/app/api/orders/public/route.ts:285-334` | Bypass `phone: ""` o `"3"` en `lookup` filtra PII + `monthly_cap_available_cop` (infiere `base_salary`); `/api/orders/public` carga pedidos a nómina ajena sin OTP/PIN ni sesión. |
| **`RED-HR-05`** | 🔴 **P0** | Tipo D/F | `src/app/api/hr/payslips/route.ts:178-188`, `src/lib/hr/employeeQuota.ts:120-128`, `src/app/admin/hr/page.tsx:669-702` | `notesLower.includes(nameLower)` cobra el mismo movimiento a múltiples empleados con nombres/documentos subcadena incluso si existe `collaborator_id`; `handleAssignPayrollInHR` solo actualiza `notes` y omite `collaborator_id`. |
| **`RED-HR-06`** | 🔴 **P0** | Tipo B/F | `src/app/api/hr/payslips/route.ts:146-196` | `POST /api/hr/payslips` ignora cobros RNC/PQR (`customer_service_pqrs`), generando descuadre directo contra Tab 2 (`hr/page.tsx:311-370`) e incumpliendo `Escenario 544`. |
| **`RED-HR-07`** | 🔴 **P0** | Tipo D | `src/app/api/hr/payslips/route.ts:199-315`, `src/lib/hr/payrollEngine.ts:118` | Cierre `close_period` sin guardas permite liquidar con `salary_month = 0` y `net_pay < 0` (`2Q` cerrada hoy en `-$761.527`; `0/53` salarios cargados; `0` precios en Lista Colaboradores). |
| **`RED-HR-08`** | 🟠 **P1** | Tipo A/D | `src/app/admin/hr/page.tsx:216-389,810,3221-3234`, `HrInternalStoreTab.tsx:108`, `HrPayslipsTab.tsx:97` | Callbacks `onNotify` inline en `useEffect` disparan refetch en cascada/bucle ante errores; `fetchPayrollSales` hace waterfall de 5 queries (sin fecha SQL en PQRS) y `fetchData` trae `SELECT *` de todos los `profiles` B2B/B2C. |
| **`RED-HR-09`** | 🟠 **P1** | Tipo E/F | `src/app/admin/hr/page.tsx:3607-3730`, `HrPayslipsTab.tsx:356-429` | XSS almacenado en `printWin.document.write` de carnet QR + `@import` Google Fonts prohibido; Desprendibles sin `@page`, sin `print-color-adjust: exact`, heredan `minHeight: '100vh'`, duplican razón social y carecen de logo/firmas. |
| **`RED-HR-10`** | 🟠 **P1** | Tipo F | `src/app/admin/hr/page.tsx` (`3.819 L`), `HrPayslipsTab.tsx:293-325`, `HrPayrollSettingsTab.tsx:90` | Incumple `galerias-sticky`/`disenador`: subtabs no sticky, offsets `84px`/`140px` colisionan, `borderCollapse: 'collapse'` en subtablas y `payslips`, 9 `<input type="number">`, fallos de contraste WCAG (`#94A3B8` `2.56:1`, `#F8FAFC` `7.24:1`), `HrPayslipsTab` sin 4 rubros editables y `defaultValue` no controlado. |
| **`RED-HR-11`** | 🟠 **P1** | Tipo B | `src/lib/hr/payrollEngine.ts`, BD `collaborators` (18 cols) | Brechas CST/UGPP (`daysWorked` hasta 30 por quincena, sin piso/tope IBC `1-25 SMLV`, sin regla 40% Ley 1393, sin FSP, sin incapacidad EPS/ARL, sin extras tipificadas, sin tope Art. 149-151 CST) y ausencia de contrato/PILA/asistencia/préstamos/documentos. |
| **`RED-HR-12`** | 🟠 **P1** | Tipo F | `SPEC.md` (`Esc. 694`), migraciones `20260612-20260804` | Funciones `SECURITY DEFINER` de auth/RLS sin `SET search_path = ''`; contradicciones Fase I de `SPEC.md` (Cap. 23, §42.4, Esc. 544) reconciliadas en `Escenario 694` (`Escenarios 400–402` Watchdog Takt-Time pertenecen a Fase II `onFRU v2.0`). |
| **`RED-HR-13`** | 🟠 **P1** | Tipo B/F | `src/components/InventoryDailyBalanceTab.tsx:1383-1464,4865,7750` | Escritura paralela `quickPayrollModal` en Columna N usa `costMatrixMap` + texto libre sin `collaborator_id`, `payroll_amount_cop` ni validación de cupo 30%. |

### 4. 🎯 Plan Táctico de Cierre & Certificación Pericial D10

- **Contrato Integral (`SPEC.md` `Escenario 695` — Bloques 1 a 11 tipados Pre-Código):**
  - **Bloque 1 (Gobierno, RBAC, RLS, Checkout & Cable Pelado):** 4 permisos granulares `admin.hr.manager` / `admin.hr.assistant` / `admin.hr.auditor` / `admin.hr.overtime.approve` (sin herencia bidireccional en `permissionUtils.ts`, `src/lib/auth.ts`, `PermissionTreeEditor.tsx`, `opsPush.ts` ni SQL, y `emitBaseKeyWhenAllSelected: false` en `permissionMatrixModel.ts`), llave maestra `'admin'`/`'sys_admin'`, guard `/admin/hr` en layout y recarga SPA en `Navbar.tsx`, vista no-PII `collaborators_directory_public` (`p.avatar_url`, sin `document_id`) para preservar 14 consumidores operativos (+6 server-side), `app_settings` con `33` claves públicas `anon` + denylist HR `authenticated`, checkout autenticado bruto → 5% exclusivo nómina (sin upsert `isB2C` sobre `profile_id`), `reportServerErrorToBlackBox`/`captureApiFailure`, 8 funciones `SECURITY DEFINER` con `SET search_path = ''` (`is_active = true`, sin bypass `'*'` en `admin.hr.*`, `jsonb_diff`), `proc_log_audit()` ampliado a `23` tablas HR/Payroll (ramificado por `TG_OP` y con redacción de `hr_biometrics_kiosk_token%` y `hr_payroll_payer_%`), y contrato desacoplado `hr_payroll_wo_batches`/`hr_payroll_wo_entries` hacia Compras/World Office (`GET` solo lectura + `POST` `mark_exported`).
  - **Bloque 10 (Biometría Facial `/display/biometria`):** kiosco web vertical PWA con `@vladmandic/human` (`$0`), token rotativo `X-Biometrics-Kiosk-Token`, `manifest-biometria.json` + SW offline + `IndexedDB`, `hr_biometric_templates`, `hr_attendance_punches`, bucket `hr-biometrics-evidence`, y consentimiento Ley 1581.
  - **Bloque 2 (Expediente 360° & Retiro 2 Fases):** contratos exclusivos `termino_indefinido` / `aprendizaje` SENA, `hr_documents` (22 tipos) + bucket `hr-documents`, `collaborator_operational_roles` con Realtime `profiles` (`+<perm>#until:<ISO>`), y `employment_status` con Retiro Fase 1/Fase 2 sin romper pre-liquidación.
  - **Bloque 3 (Turnos, Extras, Novedades y Préstamos):** `hr_shifts` (3 modalidades: madrugada `18:00→04:00` con cruce de medianoche + `00:30→10:00`, `01:00→11:00`, `03:00→13:00`; diurno; rotativo 24/7), `hr_shift_assignments`, `hr_colombia_holidays`, `hr_overtime_records` (tope `24h` quincenales → excedente a bonificación extra; delegación excepcional solo `admin.hr.assistant`), `hr_novelties`, bono de movilidad proporcional + semáforo UGPP `40%`, y `hr_loans`/`hr_loan_installments` (`1..60` cuotas, interés variable configurable, Golden Print Art. 149 CST).
  - **Bloque 4 (Segundas vs. Columna N, QR Bodega & RNC/PQRS):** separación física estricta — pedidos web colaboradores (`payroll_deduction`) afectan Columna `N` (`inventory_movements`), mientras Tienda Interna de Segundas persiste en `hr_segundas_sales` sin tocar inventario; retiro de `quickPayrollModal` en `InventoryDailyBalanceTab.tsx` (`RED-HR-13`); erradicación de `includes()` (`RED-HR-05`) usando `collaborator_id` + `hr_payroll_cutover_date`; flujo 2 pasos en `"Entregas QR Bodega"` (`GET` inspección + `POST` CAS); bandeja `hr_rnc_deductions` (`RED-HR-06`).
  - **Bloque 5 (Motor CST/SENA/UGPP & Configuración):** catálogo `hr_payroll_*` parametrizable en `app_settings`, `days_worked` `[0,15]`, SENA `lectiva`/`practica`, `salary_modality = 'integral'` (`70%` IBC, sin prima/cesantías), `SENA 2%` / `ICBF 3%` (`>= 10 SMLV` o no exonerado), `vacation_compensated_amount` (base CCF sin EPS/AFP/ARL), IBC `1–25 SMLV`, FSP, Ley 1607, incapacidades EPS/ARL, aportes/provisiones patronales, mínimo neto protegido por periodo, guardas duras de `close_period` (`RED-HR-07`) y anulación (`voided`) del periodo `2Q` de prueba.
  - **Bloque 6 (Golden Print, 3 Planos Bancarios & World Office — `RED-HR-09`):** membrete editable (`INVESTMENTS CORTES SAS`), motor único `hrGoldenPrint.ts` (8 documentos, sin XSS ni Google Fonts), dispersión multi-banco `GET /api/hr/bank-export` (`periodId` | `settlementId` | `settlementBatchKey`; Bancolombia PAB, Davivienda, Banco de Bogotá, Excel Universal + `cesantias_funds`), matriz PUC `hr_wo_account_map` (`UNIQUE (concept_code, cost_center_scope)` + `entity_cesantias`), `hr_social_security_entities` (creada en Ola 2 con NITs + `pila_code`) y `worldOfficePayrollExport.ts` desacoplado de Compras.
  - **Bloque 7 (Saneamiento, Excel Día Cero, Cero Texto Libre & Ciclo Retiro/Reingreso):** Excel prellenado (`36` cols editables + `BANK_ACH_CATALOG` + validación `hr_social_security_entities` + `4` cols `[SOLO LECTURA — NO EDITAR]` de `profiles`), enlace 1-clic de 4 perfiles por email sin tocar permisos `COMPRADOR`, eliminación de texto libre en `InventoryWasteModal.tsx`, migración server-side `POST /api/orders/create-employee-sale` desde `/admin/orders/create`, bloqueo edición Columna N + erradicación `base_price` en `InventoryDailyBalanceTab.tsx` + `CHECK NOT VALID` + trigger anti-bypass en `inventory_movements`, asistente para normalizar los 87 movimientos históricos, anulación `2Q`, y `hr_employment_history` (`'salary_change'` para PILA `VSP`) + Retiro 2 Fases (con `settlementId` y guarda anti-lockout `admin`/`sys_admin`) + Reingreso.
  - **Bloque 8 (UI/UX Modular 5 Pestañas & Rendimiento — `RED-HR-08`, `RED-HR-10`):** desmantelamiento de `hr/page.tsx` (`3.819 L` → Shell `< 250 L`) en 5 pestañas maestras (`equipo`, `operacion`, `beneficios`, `nomina` con `?sub=prestaciones-pila` oculta para `assistant`, `config`) con sub-vistas `next/dynamic` (`<= 500 L`), `galerias-sticky`/`disenador` sin Tailwind (1600px, sticky `0px`, `<th>` WCAG AAA, inputs `5B`), `onNotify` estable y endpoint agregado `GET /api/hr/payroll-deductions`.
  - **Bloque 9 (Compuerta 1 — 6 Golden Cases & 5 Olas):** `GC-01..GC-06` automatizados en `tests/hr/goldenCases.test.ts` y ejecución incremental en 5 Olas (DDL `hr_social_security_entities` en Ola 2; `hr_settlements` antes de `hr_vacation_ledger` en Ola 5) con migraciones 14-dígitos Expand-Only y verificación Goldfish Post-Vuelo.
  - **Bloque 11 (Vacaciones, Liquidaciones Legales & Planilla PILA — Ola 5):** `hr_vacation_ledger` (`direction`, saldo consolidado vs disponible anti-carrera, `15` días/año + `opening_balance` Día Cero + tope 50% compensación Art. 189 CST + festivos `hr_colombia_holidays` 2026–2027), `hr_settlements` + `settlementEngine.ts` (Liquidación Definitiva + Indemnización Art. 64 CST con mínimo `30`/`20` días + Prima S1/S2 + Cesantías/Intereses 12% + reversión en cascada al anular), y `GET /api/hr/pila-export` (`pilaExport.ts`: Planilla Control `.xlsx` + Plano `.txt` Tipo 1 `359c` / Tipo 2 `696c` Res. 2388/2016 con redondeo IEEE-754 seguro Decreto 1990/2016).
- **Certificación D10 (Post-Poda `2026-12-29`):**
  - **Total Estrellas Rojas activas en disco:** **13** (**7** 🔴 P0 · **6** 🟠 P1).
  - **Índice de Alineación SPEC-Código D10:** **~38%** (motor `payrollEngine` y base de `Escenario 544` desplegados, con `Escenario 695` integral en diseño para Bloques 1 a 11 pre-codificación).

---

## Anexo Cartográfico — Módulo de Cartera, Facturación & Recaudos (D13 / `/admin/commercial/billing` ↔ `/ops/devoluciones` ↔ Wompi ↔ Portal B2B — Levantamiento Pericial 2026-12-30)

> **Vínculo Constitucional con el SDD:**  
> Este anexo vincula la realidad física en disco del ecosistema de **Cartera, Facturación, Recaudos y Crédito (`D13`)** con el [`SPEC.md`](./SPEC.md) (`v1.9.703`: **Escenarios `461`, `466`, `542–547`, `586`, `612`, `629`, `645`, `654`, `656`, `659`, `691`**).  
> **Nota de Topología Real:** `/ops/control-caja` (`1.530 L`) opera exclusivamente el **Arqueo de Caja de Compradores (Corabastos)** (`cash_budgets`/`cash_movements`/`purchases`), **no** cartera de clientes. El recaudo contraentrega de conductores vive en `/ops/devoluciones` (`route_stops.collected_amount`), y las tablas `billing_payments` y `cash_reconciliation` **no existen** en Supabase.

### 1. 📊 Macro-Diagrama de Valor Transaccional (4 Capas — Estado Real en Disco)

```mermaid
flowchart LR
    ORD["Pedidos & Entregas (orders + route_stops)"] -->|"Cortes FV/RM"| BIL["/admin/commercial/billing (12.145 L)"]
    BIL -->|"RPC emit_billing_invoices_batch (SIN guard auth)"| DB_INV[("billing_invoices (1.957) + billing_cuts")]
    BIL -->|"Tab Cartera: toggle binary paid (cliente directo)"| DB_INV
    BIL -->|"Tab Dossiers: profile_type='employee' bug"| DB_DOS[("client_credit_dossiers (0) — RLS ABIERTO")]
    BIL -->|"Submódulo RADIAN (updates sin check error)"| DB_INV
    RET["/ops/devoluciones + PQR"] -->|"billing_returns (481) / NC"| API_NC["/api/commercial/credit-notes/review"]
    RET -.->|"route_stops.cash_reconciled_at (NO actualiza Cartera)"| DB_INV
    WMP["Wompi Webhook + /api/payments/status"] -->|"orders.payment_status='Pagado' (sin validar monto ni sync billing_invoices)"| ORD
    B2B["Portal B2B (B2BInvoicesTab 1.979 L)"] -->|"GET /api/b2b/invoices (sin due_date/mora)"| DB_INV
    BIL -.->|"Aging bruto (NO resta NC ni abonos parciales)"| KPI["Cartera Al Día / 1-15 / 16-30 / +30d"]
```

### 2. 📦 Inventario Físico Real (4 Capas + Realidad BD Supabase)

| Capa | Archivo / Artefacto | Líneas | Rol Actual & Observación Forense |
| :--- | :--- | :---: | :--- |
| **UI Admin (Monolito)** | `src/app/admin/commercial/billing/page.tsx` | 12.145 | 4 tabs (`invoicing`, `cadena_radian`, `portfolio` [Facturas + Dossiers], `configuration`). Escrituras directas cliente→Supabase sin API ni `audit_logs`; recarga masiva `fetchAllRows` en Realtime/focus/60s. |
| **UI Impresión** | `billing/print/[id]/page.tsx` · `billing/print-credit/[id]/page.tsx` | 822 · 1.401 | Impresión de facturas/remisiones y Notas Crédito. |
| **UI Submódulos Billing** | `CadenaRadianReconciliationSubmodule.tsx` · `HistoricalBillingOrderModal.tsx` · `OverweightBillingArbitrationModal.tsx` · `InvoiceDocumentModal.tsx` | 1.637 · 1.187 · 645 · 203 | Conciliación Cadena/RADIAN (3 writes directos sin revisar `{ error }` + `alert()`), pedidos históricos, arbitraje sobrepeso y visor documental. |
| **UI Portal B2B** | `src/components/b2b/B2BInvoicesTab.tsx` | 1.979 | Componente presentacional puro (consume `/api/b2b/invoices`). No muestra `due_date` ni estado de mora/cartera. |
| **UI Recaudo OPS** | `src/app/ops/devoluciones/page.tsx` · `src/app/ops/control-caja/page.tsx` | — · 1.530 | `devoluciones` concilia `route_stops.collected_amount` sin impactar `billing_invoices`; `control-caja` solo arquea caja de compradores Corabastos (`cash_budgets`). |
| **Endpoints Billing** | `assign-off-agreement-prices` (545) · `audit-pre-cut-prices` (56) · `historical-order` (590) · `liquidate-open-order` (171) · `resolve-price-audit` (502) · `sequence-override` (273) · `credit-notes/review` (270) | 2.407 | Solo `sequence-override`, `historical-order` y `credit-notes/review` aplican RBAC granular; los otros 4 validan solo `isStaff`. `liquidate-open-order` ignora errores de `.update()`. |
| **Endpoints B2B & Pagos** | `b2b/invoices` (488) · `b2b/invoices/[id]` (277) · `payments/status` (156) · `payments/wompi/integrity` (80) · `payments/wompi/webhook` (198) | 1.199 | B2B bien aislado anti-IDOR (trunca a 1.000 pedidos y omite `due_date`). `payments/status` público por UUID; `wompi/webhook` no valida `amount_in_cents` ni `currency` ni sincroniza `billing_invoices`. |
| **Motores & Helpers** | `billingOrderUtils.ts` (489) · `creditNoteReviewUtils.ts` (145) · `b2bInvoiceStatus.ts` (589) · `historicalBillingAuth.ts` (50) · `postInvoiceAdjustmentGuard.ts` (110) | 1.383 | Reglas puras de orden canónico documental, estados B2B, whitelist histórica y guarda post-facturación. |
| **BD Real (`csqurhdykbalvlnpowcz`)** | `billing_invoices`, `billing_returns`, `client_credit_dossiers`, `billing_cuts`, `route_stops` | — | `billing_invoices = 1.957` filas (muestra inicial 1.000: `968` `pending|pending`, `32` `pending|paid`); `billing_returns = 481`; `client_credit_dossiers = 0`; tablas `billing_payments` y `cash_reconciliation` **inexistentes**. |

### 3. 🚨 Tablero de Control de Estrellas Rojas (`RED-CAR-01` a `RED-CAR-12`)

| Tag ID | Severidad | Tipo | Archivo & Línea | Evidencia Física & Impacto Gemba |
| :--- | :---: | :---: | :--- | :--- |
| **`RED-CAR-01`** | 🔴 **P0** | Tipo E | `supabase/migrations/20260611_client_credit_dossiers.sql:107-120` | `SELECT TO anon USING (true)` y `FOR ALL TO authenticated USING (true) WITH CHECK (true)`: expone PII financiera/pagarés públicamente y permite a cualquier cliente auto-aprobarse cupo/plazo de crédito. |
| **`RED-CAR-02`** | 🔴 **P0** | Tipo E | `supabase/migrations/20261215111500_escenario_629_contiguous_billing_engine.sql:24-189` | RPCs `SECURITY DEFINER` (`emit_billing_invoices_batch`, `rewind_billing_sequence_on_cut_delete`) con `GRANT EXECUTE TO authenticated` y **cero** validación de rol/staff dentro de la función: cualquier usuario autenticado puede emitir facturas o rebobinar consecutivos DIAN. |
| **`RED-CAR-03`** | 🔴 **P0** | Tipo E | `supabase/migrations/20260708_secure_remaining_tables.sql:335-351` | Policy `Allow clients to manage own returns` otorga `FOR ALL TO authenticated` sobre `billing_returns` sin restringir `status`/`calculated_amount`: un cliente puede auto-aprobar sus devoluciones/NC vía PostgREST. |
| **`RED-CAR-04`** | 🔴 **P0** | Tipo E | `src/app/api/payments/wompi/webhook/route.ts:95-106` | Al recibir `APPROVED` marca `orders.payment_status = 'Pagado'` sin verificar `transaction.amount_in_cents === Math.round(order.total * 100)` ni `currency === 'COP'`. |
| **`RED-CAR-05`** | 🟠 **P1** | Tipo E | `assign-off-agreement-prices/route.ts:29,224,244`, `liquidate-open-order/route.ts:19`, `resolve-price-audit/route.ts:42`, `20261001_fix_billing_lider_facturacion_rls.sql:70-164`, `20261229160000_...:942-984` | Endpoints críticos de precios/liquidación y RLS de `billing_invoices`/`billing_cuts`/`billing_returns` + `app_settings (billing_*)` permiten escritura a cualquier `is_staff` (sin RBAC granular); `assign-off-agreement-prices` acepta `body.assignedBy` (spoofing de auditoría). |
| **`RED-CAR-06`** | 🟠 **P1** | Tipo D | `billing/page.tsx:3611-3634`, `api/ops/devoluciones/reconcile/route.ts:78-107`, `api/payments/wompi/webhook/route.ts:169-177`, `api/payments/status/route.ts:127-134` | **Desconexión triple de recaudos y ausencia de `billing_payments`:** pago en Cartera es toggle binario cliente-directo sin API, sin abonos parciales, sin `audit_logs` y sin actualizar `orders`; recaudo en ruta (`route_stops`) no impacta `orders` ni `billing_invoices`; Wompi marca `orders` sin sincronizar `billing_invoices`. |
| **`RED-CAR-07`** | 🟠 **P1** | Tipo C | `billing/page.tsx:1750-1772,5465-5518` | El cálculo de Aging/Cartera (`alDia`, `vencido1_15`, `vencido16_30`, `vencido30Mas`, `totalPendiente`) excluye `is_credit_note = true` y suma `inv.total_final` bruto sin descontar Notas Crédito ni abonos parciales. |
| **`RED-CAR-08`** | 🟠 **P1** | Tipo D | `CadenaRadianReconciliationSubmodule.tsx:622-668`, `liquidate-open-order/route.ts:116,146`, `billing/page.tsx:3240-3416,4065-4199` | Escrituras directas cliente→Supabase sin transacción y con `{ error }` ignorado (colisiones de índice único en RADIAN reportan éxito silencioso; `liquidate-open-order` ignora errores de `.update()`; cortes/anulaciones con rollback manual en navegador). |
| **`RED-CAR-09`** | 🟠 **P1** | Tipo B | `billing/page.tsx:1592-1607` (`L1605`) | `handleSaveDossier` inserta `profile_type: 'employee'` al crear un cliente `role: 'b2b_client'` desde el modal de Ficha de Crédito. |
| **`RED-CAR-10`** | 🟡 **P2** | Tipo E | `src/app/api/payments/status/route.ts:13-62`, `src/app/api/payments/wompi/integrity/route.ts:30-35` | `GET /api/payments/status` sin autenticación expone estado, monto exacto, secuencia y fecha de entrega de cualquier orden conociendo su UUID. |
| **`RED-CAR-11`** | 🟡 **P2** | Tipo F | `billing/page.tsx` (`12.145 L`, `L1700-1820,2179-2221`) | Monolito de 12k líneas; `fetchData()` dispara `fetchAllRows` completo de 5 tablas ante cada evento WebSocket, cambio de pestaña o heartbeat cada 60s; paginación de Cartera solo en memoria. |
| **`RED-CAR-12`** | 🟡 **P2** | Tipo A/B | `billing/page.tsx:905-909,2055,3804,5533-5549` | `formatCreatedAtCompact` y `getBogotaDate` operan sobre TZ local del navegador (incumple Soberanía `America/Bogota`); `L2055` muestra texto `"SKU"` en toast y `L3804` mantiene fallback `item.products?.sku`. |

### 4. 🎯 Plan Táctico de Cierre & Certificación Pericial D13

- **Ola 1 — Blindaje de Seguridad P0 (Inmediata — `RED-CAR-01..04`):**
  1. Migración Expand-Only para `client_credit_dossiers` (revocar `anon`, restringir `authenticated` a `admin`/`sys_admin`/`LIDER DE CARTERA` + `SELECT` propio por `profile_id`), `billing_returns` (clientes solo `SELECT`/`INSERT` con `status = 'pending'`, nunca `UPDATE` de aprobación/monto), y guardas `is_staff`/`has_hierarchical_permission` + `SET search_path = ''` dentro de `emit_billing_invoices_batch` y `rewind_billing_sequence_on_cut_delete`.
  2. Validar `transaction.amount_in_cents === Math.round(order.total * 100)` y `currency === 'COP'` en `api/payments/wompi/webhook/route.ts`.
- **Ola 2 — Libro Mayor de Cartera & Conciliación Unificada (`RED-CAR-05..09`):**
  1. Crear tabla `billing_payments` (abonos parciales, método, soporte, origen `manual`/`wompi`/`route_stop`, `audit_logs`) y API `POST /api/commercial/billing/payments` con RBAC granular (`admin.commercial.billing.portfolio`) que sincronice atómicamente `billing_invoices` y `orders.payment_status`.
  2. Conectar recaudo de `route_stops` (`/api/ops/devoluciones/reconcile`) y `wompi/webhook` al mismo libro mayor de recaudos.
  3. Corregir Aging de Cartera descontando Notas Crédito (`is_credit_note = true`) y abonos acumulados; corregir `profile_type` en `handleSaveDossier`; verificar `{ error }` en `CadenaRadianReconciliationSubmodule.tsx` y `liquidate-open-order/route.ts`; endurecer RBAC granular en endpoints de precios/facturación.
- **Ola 3 — Desmantelamiento & Rendimiento (`RED-CAR-10..12`):**
  1. Separar `billing/page.tsx` (`12.145 L`) en sub-vistas `next/dynamic` por pestaña con paginación server-side para Cartera (`billing_invoices`), eliminar recarga total de 5 tablas en Realtime, y sanear `America/Bogota` + Anti-SKU.
  2. Exponer `due_date` y estado de vencimiento en `/api/b2b/invoices` y `B2BInvoicesTab.tsx`.
- **Certificación D13 (`2026-12-30`):**
  - **Total Estrellas Rojas activas en disco:** **12** (**4** 🔴 P0 · **5** 🟠 P1 · **3** 🟡 P2).
  - **Índice de Alineación SPEC-Código D13:** **~62%** (facturación 2 cortes, RADIAN, NC y portal B2B operativos, pero Cartera carece de libro mayor de abonos parciales, desconectada de Wompi/ruta y con 4 brechas críticas P0 de RLS/RPC/Webhook).
