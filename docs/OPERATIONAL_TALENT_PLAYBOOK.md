# Playbook Vivo de Reglas del Talento Humano (`onFRU /ops/*`)

> **Documento vivo (Anexo Operativo de [`SPEC.md`](file:///c:/Projects/frufresco/SPEC.md))**
> Su propósito es registrar, desde cada módulo operativo, **quién hace qué en el Gemba**, **qué puede ver o tiene prohibido ver (RBAC)**, **cómo se relevan los equipos** y **qué SLA se mide**, para que el mapeo de permisos y flujos sea determinístico y sin ambigüedades.

---

## 1. Tabla Maestra de Mapeo Rápido (Módulo × Rol × Permiso RBAC)

| Módulo / Ruta | Actores en Piso | Permisos RBAC (`OpsLayout` / `authContext`) | Dispositivo Objetivo | Estado de Definición |
| :--- | :--- | :--- | :--- | :--- |
| `/ops/compras` | Compradores de plaza, Supervisor de Compras | `ops.compras` \| `admin.orders` | Móvil en plaza | 🟡 Por detallar |
| `/ops/recogida` y `/display/recogida` | Supervisor de Recogida, Operadores de Recogida (Bodega/Conductores), Tablet Planta | Supervisor: `ops.recogida.dispatch`<br>Operador: `ops.recogida`<br>Planta: `/display/recogida` (Kiosco token `recogida_display_token` o sesión staff) | Móvil / Tablet fija en planta | 🟢 Implementado y Certificado (Escenario 562) |
| `/ops/recepcion` | Recibidor / Basculero en bodega | `ops.recepcion` \| `admin.orders` | Tablet / Móvil báscula | 🟢 Mapeado (Ficha 2.5 · Escenario 569) |
| `/ops/picking` | Alistadores por célula de color | `ops.picking.terminal` \| `ops.picking` \| `admin.orders` | Móvil / Terminal | 🟡 Por detallar |
| `/ops/picking/dashboard` (`?view=fids` / `?view=kpis`) | Operadores de piso (lectura TV), Supervisor de Picking (configuración/relevo) | `ops.picking.dashboard` \| `ops.picking` \| `admin.orders` (TV en modo Kiosco) | 2 TVs 60" (16:9) + Tablet Supervisor | 🟢 Definido en Escenario 563 |
| `/ops/procesados` | Auxiliar de Procesados / Cuarto frío | `ops.recepcion` \| `ops.picking` \| `admin.orders` | Tablet / Móvil | 🟡 Por detallar |
| `/ops/devoluciones` | Auxiliar de Retornos / Calidad | `ops.recepcion` \| `ops.picking` \| `admin.orders` \| `admin.transport.edit` | Móvil / Tablet | 🟡 Por detallar |
| `/ops/rectificacion` | Verificador de Cargue LIFO / Despachador | `ops.recepcion` \| `ops.picking` \| `ops.picking.terminal` \| `admin.orders` \| `admin.transport.edit` | Tablet en muelle | 🟡 Por detallar |
| `/ops/driver` | Conductores de ruta | `ops.driver` \| `admin.transport.view` | Móvil conductor | 🟡 Por detallar |
| `/admin/hr` | Jefe de Talento Humano, Auxiliar de Talento Humano, Revisor de Talento Humano | `admin.hr.manager` \| `admin.hr.assistant` \| `admin.hr.auditor` (cierre nómina exclusivo `admin.hr.manager` o `admin`/`sys_admin`; aprobación excepcional de horas extras delegable temporalmente solo a `admin.hr.assistant` vía `admin.hr.overtime.approve#until:<ISO>`) | Desktop / Web (5 pestañas: `Equipo`, `Operación Diaria`, `Beneficios & Descuentos`, `Nómina & Pagos`, `Gobierno & Config`) | 🟡 Contrato Completo (`Escenario 695` · Bloques 1–11 · Pendiente Certificación Goldfish B11 / Ejecución) |
| `/display/biometria` | Colaboradores (marcación facial) / Kiosco Planta | Token `X-Biometrics-Kiosk-Token` (`hr_biometrics_kiosk_token_hash`) o sesión `admin.hr.manager` \| `admin.hr.assistant` | Celular vertical fijo (PWA Offline) | 🟡 Contrato Completo (`Escenario 695` · Bloque 10 · Pendiente Certificación Goldfish / Ejecución) |

---

## 2. Fichas Operativas por Módulo

### 2.1. Picking — Tablero Dual-Screen (`/ops/picking/dashboard`)
- **Referencia Contractual:** [`SPEC.md` — Escenario 563](file:///c:/Projects/frufresco/SPEC.md#L20748)
- **Actores en Piso:**
  - **Operadores de Célula (Alistadores):** Trabajan por equipos identificados por **Color** (`azul`, `verde`, `naranja`, `morado`, `cian`, `rosa`). Un mismo color puede tener asignadas **1 o varias de las 13 células canónicas** desde el arranque del turno (ej. `Azul = Aguacates + Batavia`).
  - **Supervisor de Picking / Jefe de Bodega:** Monitorea **TV 2 (KPIs)**, configura la asignación `Color → Células` antes o durante el turno y confirma relevos en 1 clic.
- **Qué hace en el módulo:**
  - **TV 1 (`?view=fids`):** Lectura táctica en vivo (puestos/clientes agrupados por camión ordenados por hora de salida × productos por célula). Todo pedido o producto al `100%` desaparece de la vista activa para mantener el foco.
  - **TV 2 (`?view=kpis`):** Monitoreo fijo de cola de camiones con cuenta regresiva, pulso `%` por Equipo de Color, alertas de relevo y bloqueos reales por stock o calidad.
- **Qué ve / Qué NO debe ver (RBAC):**
  - En ambos TVs: vista Kiosco limpia sin barra de navegación de otros módulos ni precios comerciales.
  - Escritura de `picking_cell_teams_config` y confirmación de relevo restringida a perfiles con `ops.picking.dashboard || ops.picking || admin.orders` (modo `?kiosk=1` bloquea edición en TV pasivo).
- **Reglas de Relevo / Escalamiento:**
  - Cuando un Equipo (Color) completa al **`100%` todas sus células primarias activas** del turno, pasa a estado `FREE_FOR_RELAY`.
  - El sistema sugiere apoyar a la célula activa pendiente con menor `%` de avance (desempatando por mayor demanda pendiente y camión más próximo a salir).
  - Al confirmar el supervisor, la célula apoyada exhibe doble insignia de color (Equipo titular + Equipo de apoyo) en TV 1 y TV 2 en tiempo real.
  - Células activas sin color asignado se marcan como `Sin Equipo Asignado` (alerta de asignación pendiente para el supervisor).
- **SLA / KPIs:**
  - Avance `%` por camión vs hora de salida (`departure_time` Bogotá).
  - Avance `%` por Equipo de Color y por célula.
  - Quiebres reales de stock (`current_stock <= 0` o `< demanda pendiente`) y rechazos de calidad activos.

---

### 2.2. Picking — Terminal de Alistamiento (`/ops/picking`)
- **Actores en Piso:** *(Por diligenciar con reglas del Gemba)*
- **Qué hace en el módulo:** Alistamiento y pesaje/conteo por producto y puesto.
- **Qué ve / Qué NO debe ver (RBAC):** `ops.picking.terminal` \| `ops.picking` \| `admin.orders`.
- **Reglas de Relevo / Escalamiento:** *(Por definir coordinación con relevo de color en TV 2)*
- **SLA / KPIs:** *(Por definir)*

---

### 2.3. Recogida (`/ops/recogida` + `/display/recogida`)
- **Referencia Contractual:** [`SPEC.md` — Escenario 562](file:///c:/Projects/frufresco/SPEC.md#L20715) y [Escenario 570](file:///c:/Projects/frufresco/SPEC.md#L20941) (🟢 Implementado y Certificado)
- **Actores en Piso:**
  - **Supervisor de Recogida (`ops.recogida.dispatch`):** Coordina en tiempo real qué compras pendientes se agrupan y quién sale a recogerlas.
  - **Operador de Recogida en Plaza (`CONDUCTOR`, `AUX DE BODEGA`, `AUX DE RUTA`, `COORDINADOR DE OPERACIONES`, `LIDER DE INVENTARIO` u otro rol con `ops.recogida`):** Ejecuta en riel único los viajes que le asignan, sin decidir ni tomar rutas por cuenta propia.
  - **Tablet Informativa en Planta (`/display/recogida`):** Pantalla pasiva en bodega para visibilidad del equipo de planta (sin operador interactivo).
- **Flujo de Movimiento Humano (Paso a Paso en el Gemba):**
  1. **Ingreso desde Compras:** Cada compra registrada en `/ops/compras` (`status = 'pending_pickup'`) aparece automáticamente en la bandeja del Supervisor y en la columna *Disponibles* de la Tablet de Planta.
  2. **Agrupación por Cercanía y Asignación (Supervisor):** El Supervisor filtra compras si lo necesita, usa **Sugerir Grupos por Bodega** o **arrastra y suelta (Drag & Drop)** estilo carpetas (o toque `+ Grupo` en móvil) para formar lotes de 2–3 pedidos con colores por bodega (`resolveBodegaAndPuesto`). Luego usa el **buscador filtrado exclusivamente a colaboradores de bodega** (excluye cartera, facturación, tesorería, compras y admins) y pulsa **ASIGNAR GRUPO**.
  3. **Activación de Turno y Alerta Forzosa (Operador):** Al iniciar turno en `/ops/recogida`, el operador pulsa **Activar Turno** (desbloquea audio + Push). Al recibir un `pickup_dispatch`, salta modal fullscreen con alarma sonora continua y vibración sin botón de silenciar; solo se libera al aceptar (`status = 'accepted'`).
  4. **Recogida y Entrega a Bodega (Operador):** El operador ejecuta su lista en `Mi Viaje`, reporta cantidades cargadas (`picked_up_quantity`) o rechazos, y no puede entregar en bodega si deja algún ítem pendiente sin resolver. Al entregar, pasa a `delivered_awaiting_reception`.
  5. **Visibilidad en Planta (`/display/recogida`):** La tablet muestra en vivo 3 columnas (*Disponibles* → *En Ruta con operador y SLA* → *Entregados / Recepción*).
- **Qué ve / Qué NO debe ver (RBAC):**
  - **Supervisor (`ops.recogida.dispatch`):** Ve compras pendientes, buscador de colaboradores de bodega, monitor SLA en vivo y botón **Tablet Planta** (genera/copia enlace con token).
  - **Operador (`ops.recogida`):** Solo ve `Mi Viaje` e historial propio; tiene bloqueada la pestaña `Cola` / auto-toma libre y no puede asignar ni reasignar despachos.
  - **Comprador (`ops.compras`):** Aislado de `verifyRecogidaDispatcher`; no puede asignar ni reasignar recogidas.
  - **Tablet Planta (`/display/recogida`):** Proyección mínima de solo lectura; prohibido mostrar precios comerciales, teléfonos/PII de proveedores o botones de edición.
- **Reglas de Relevo / Reasignación:**
  - Si un operador tarda (`>45s` sin aceptar) o requiere relevo estando ya en `'assigned'` o `'accepted'`, el Supervisor reasigna el despacho a otro colaborador de bodega.
  - El despacho vuelve a `'assigned'` (`accepted_at = null`) para disparar la alerta forzosa al nuevo operador, pero **conserva `assigned_at` original** (para no reiniciar el SLA) y **preserva cualquier ítem ya marcado como cargado** (`pickup_loaded_at`).
- **SLA / KPIs:**
  - Cronómetro continuo `assigned_at → received_closed_at` (cierre automático en `/ops/recepcion` al recibir todos los ítems, o cierre inmediato como `cancelled` con `received_closed_at` si todos los ítems fueron rechazados en plaza).
  - Alerta visual `Sin respuesta` cuando un despacho supera `45s` en `'assigned'`.

---

### 2.4. Compras (`/ops/compras`)
- **Actores en Piso:** *(Por diligenciar)*
- **Qué ve / Qué NO debe ver (RBAC):** `ops.compras` \| `admin.orders`. *(Pendiente aislar totalmente de `ops.recogida.dispatch`)*.
- **Reglas de Relevo / Escalamiento:** *(Por diligenciar)*
- **SLA / KPIs:** *(Por diligenciar)*

---

### 2.5. Recepción (`/ops/recepcion` + `/ops/recepcion/supervisor`)
- **Referencia Contractual:** [`SPEC.md` — Escenario 569](file:///c:/Projects/frufresco/SPEC.md#L20912-L20939)
- **Actores en Piso:**
  - **Receptor de Bodega (`ops.recepcion`):** Ejecuta el conteo a ciegas en báscula al llegar el zorrito desde plaza, valida calidad (Verde / Amarillo Cuarentena / Rojo Rechazo con foto) y cierra el ingreso real a inventario (`in_process` o `available`).
  - **Supervisor de Recepción / Planta (`/ops/recepcion/supervisor`):** Resuelve cuarentenas (`received_review`), aprueba o descarta excedentes de báscula (`weight_discrepancies`) y autoriza donaciones al Banco de Alimentos (`Columna X`).
- **Flujo de Movimiento Humano (Paso a Paso en el Gemba):**
  1. **Ingreso desde Recogida:** Cuando el recogedor entrega en bodega (`picked_up` / `partial_pickup`), la línea aparece en `/ops/recepcion` sin mostrar la cantidad esperada (conteo a ciegas en báscula).
  2. **Conteo, Masa Padre y Cierre de Despacho:** El receptor pesa el producto, el sistema convierte automáticamente unidades hijo hacia el `parent_id` padre (`computeTargetMass`), y **solo cierra `pickup_dispatches` (`received_closed`) cuando todos los ítems vivos pasan a estado terminal** (`received_ok`, `received_review`, `received_rejected`; nunca `received_partial`).
  3. **Escalamiento a Supervisor:** Cualquier novedad amarilla (`received_review`) o excedente (`weight_discrepancies`) entra en `in_process` hasta que el Supervisor la libera a `available` o la rechaza/descarta (`handle_inventory_movement`) reabriendo compra si aplica.
- **Qué ve / Qué NO debe ver (RBAC):**
  - **Receptor (`ops.recepcion`):** Ve conteo a ciegas y categorías permitidas (`ops.recepcion.category:*`), sin precios de compra ni autorizaciones de donación.
  - **Supervisor (`supervisor`, `plant_supervisor`, `ops_supervisor`, `inventory_manager`, `admin`, `sys_admin`, `super_admin`, `director`):** Único autorizado para liberar cuarentenas, aprobar excedentes y firmar donaciones en Columna `X`.
- **SLA / KPIs:**
  - Cierre real del cronómetro de Recogida (`pickup_dispatches.received_closed_at`) al confirmar ingreso físico completo en bodega.
  - Cero saldo colgado en `in_process` por conversión asimétrica `parent_id` / UOM.

---

### 2.6. Procesados (`/ops/procesados`), Retornos (`/ops/devoluciones`), Rectificación (`/ops/rectificacion`) y Transporte (`/ops/driver`)
- **Estado:** Plantilla reservada para documentar reglas de talento humano conforme se audite cada módulo en piso.

---

## 3. Gobernanza Multi-Rol, Backup en OPS y Sincronización en Doble Vía (`/admin/hr` ↔ `/ops/*`)

> **Estado:** 🟡 **Por implementar** (arquitectura acordada para la Fase 2 tras cerrar el mapeo de flujo humano de todos los módulos en Sección 2).
> **Decisión Arquitectónica (CTO + Gerencia):** No se crea un sistema aislado paralelo; se evoluciona el módulo existente de **Talento Humano (`/admin/hr`)** como fuente primaria de asignación **multi-rol**, con un **Backup operativo controlado en Supervisor OPS (`/ops/*`)** conectado sobre una única fuente de verdad en tiempo real.

### 3.1. Principio de Multi-Rol (Más de un rol por colaborador)
- Un colaborador conserva su **cargo contractual principal** (para nómina/desprendibles en `/admin/hr`), pero puede tener **múltiples roles operativos activos** simultáneamente (ej. `AUX DE BODEGA` + `CONDUCTOR`, o `AUX DE BODEGA` + apoyo en `ALISTAMIENTO`).
- La evaluación de permisos (`authContext.tsx` en cliente y `verifySessionAndPermission` en servidor) calcula la **unión aditiva** de los permisos de todos sus roles activos (respetando siempre las denegaciones explícitas `-`).

### 3.2. Dos Puntos de Control, Una Sola Fuente de Verdad
| Canal | Rol Responsable | Cuándo Actúa | Alcance |
| :--- | :--- | :--- | :--- |
| **Primario:** Talento Humano (`/admin/hr` — Pestaña de Roles Operativos) | `admin.hr.manager` \| `admin.hr.assistant` | Jornada regular, ingresos, traslados y planeación semanal | Asigna o retira múltiples roles (permanentes o por vigencia de turno) a cualquier colaborador |
| **Backup:** Panel de Relevo en Supervisor OPS (`/ops/*`) | Supervisor de OPS (`ops.roles.delegate` / `admin` / `sys_admin`) | Ausencia de Talento Humano (madrugadas en plaza, festivos o relevos urgentes en piso) | Habilita o releva roles operativos de piso con expiración automática (turno / `24h` / `72h`); **no** modifica salarios ni datos contractuales de nómina |

### 3.3. Comunicación en Doble Vía en Tiempo Real (Zero-Refresh · `Escenario 695`)
1. **Fuente Única Compartida:** Ambos módulos leen y escriben sobre `public.collaborator_operational_roles` (`source: 'hr' | 'ops_backup'`, `granted_by`, `granted_at`, `expires_at`, `revoked_at`, `reason`), sincronizando hacia `public.profiles.custom_permissions` mediante el formato temporal nativo `+<perm>#until:<ISO>` de `src/lib/auth/permissionUtils.ts` y dejando rastro inmutable en `audit_logs`.
2. **HR → OPS (Tiempo Real):** Con `ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;`, cuando Talento Humano agrega, retira o ejecuta Retiro Fase 1, Supabase Realtime (`postgres_changes` sobre `profiles`) empuja el cambio en `< 1 s`:
   - El buscador de colaboradores en bodega (`/ops/recogida` sobre la vista no-PII `collaborators_directory_public`) y demás selectores de `/ops/*` reflejan el estado vigente sin recargar.
   - `AuthContext` en el móvil del colaborador refresca permisos activos o ejecuta `signOut()` inmediato si `is_active === false`.
3. **OPS Backup → HR (Tiempo Real):** Con `ALTER PUBLICATION supabase_realtime ADD TABLE public.collaborator_operational_roles;`, cuando el Supervisor de OPS otorga un rol temporal en `/ops/*`, `/admin/hr` refleja el rol activo en tiempo real con trazabilidad visible (`Modificado por Backup OPS · <Supervisor> · <Hora> · Expira <expires_at>`) para revisión de Talento Humano.
