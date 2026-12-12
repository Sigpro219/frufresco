# Playbook E2E Ciclo Completo — Dos Modalidades (Sandbox `localhost:3015`)

Este paquete fija de forma repetible el protocolo **Paso 0 → Parte 1 → Parte 2 (Quintiles) → Parte 3 → Conciliación de Masa** en dos modalidades complementarias:

---

## Modalidad A — Sin Gasto de Tokens (`$0` LLM, Playwright + Node)

Ideal para regresión rápida antes de hacer push a `main` / `liard`.

- **Ver los píxeles moverse en vivo en Chrome (`--headed` + `--slowmo=120`):**
  ```bash
  npm run test:e2e:cycle:watch
  ```
- **Modo rápido silencioso (`--headless`, ideal CI/pre-push):**
  ```bash
  npm run test:e2e:cycle
  ```
- **Scripts individuales:**
  - `npm run test:e2e:paso0` — Ejecuta únicamente el **Paso 0 (Corte Limpio en Sandbox)** (`sync-sandbox-today.mjs` + limpieza operativa + alineación 1:1 de `inventory_stocks` + GPS).
  - `npm run test:e2e:mass` — Ejecuta únicamente la **Conciliación Final de Balance de Masas** (`inventory_stocks` vs `inventory_movements`, `in_process`, duplicados `order_item`).

---

## Modalidad B — Con Gasto de Tokens (Agente Browser + `/calidad` Exploratorio)

Ideal cuando se estrena un módulo, se corrigen bugs `P0` o se quiere auditoría adversarial que **improvise variaciones y salte muros** sin detenerse.

### Cómo invocarla
1. Levantar Sandbox: `npm run dev:sandbox` (`http://localhost:3015`).
2. Ejecutar **Paso 0** determinista (`$0` tokens):
   ```bash
   npm run test:e2e:paso0
   ```
3. Pedir al agente (idealmente con `/goal`):
   > *"Ejecuta la Modalidad B de `tests/e2e/full-cycle/PLAYBOOK_CON_TOKENS.md` hasta el final sin detenerte ante muros; usa `01-q24-bulk-engine.mjs` para Q2–Q4 y cierra con `npm run test:e2e:mass`."*

### Secuencia Canónica de la Modalidad B
1. **Parte 1 (Apertura, Dinero y Demanda):**
   - `/admin/orders/loading`: validar compuerta de cierre de inventario y lanzar tanda a `para_compra`.
   - `/admin/transport?tab=procurement_cash`: asignar efectivo moderado a compradores.
   - `/admin/transport?tab=planner`: `Auto-Asignar` y `Confirmar Lanzamiento de Despacho` (`7/7` rutas).
2. **Parte 2 (Abastecimiento por Quintiles):**
   - **Q1 (Browser ~20%):** Login como comprador, aceptar caja, probar guardia de sobregiro, compras parciales/efectivo/crédito/escasez, recogida parcial + rechazo con foto, recepción parcial + rechazo a proveedor (`G2`), contraste inmediato en `/ops/picking/dashboard`.
   - **Q2–Q4 (`$0` tokens):** `node tests/e2e/full-cycle/01-q24-bulk-engine.mjs --mode=procurement --keep-tail=16`
   - **Q5 (Browser ~20%):** Agotamiento real de efectivo, cierre a `0` pendientes en Compras/Recogida/Recepción (incluyendo *"Pesa únicamente el adicional"* y `G2`), contraste final en `/ops/picking/dashboard`.
3. **Parte 3A (Picking, Caja Roja y Rectificación):**
   - **Q1 (Browser ~20%):** Picking normal + Botón Rojo (`Rechazo` → Caja Roja) + reversa de 1 lote + contraste en vivo en Tablero Aeropuerto.
   - **Q2–Q4 (`$0` tokens):** `node tests/e2e/full-cycle/01-q24-bulk-engine.mjs --mode=picking --keep-tail=60`
     - *Regla inmutable:* `01-q24-bulk-engine.mjs` solo actualiza `order_items.picked_quantity` y deja que el trigger nativo de Postgres escriba `Salida automática picking` (nunca insertar duplicado en `inventory_movements`).
   - **Q5 (Browser ~20%):** Parciales, cierre `[SIN_STOCK_BODEGA]` / `0 Kg` hasta `100%`, verificación Tablero Aeropuerto y certificación de rutas en `/ops/rectificacion` (`Col K`, `Col L`, reimpresión de remisión).
4. **Parte 3B (Transporte, Retornos y Caja Roja):**
   - `/ops/driver`: odómetro, entregas totales, devoluciones parciales con POD foto+firma y control de caja.
   - `/ops/devoluciones`: contraste **`Col O` vs `Col O2`**, Reingreso físico (`available`), `Col Q` (Avería) y `Recaudo de Ruta`.
   - `/admin/customer-service` (`Calidad Interna - Caja Roja`): cerrar lotes abiertos cubriendo **los 5 destinos** (`Liberar OK`, `Merma Q`, `Basura R`, `Donación X`, `Devolver a Proveedor G2`).
5. **Conciliación Final:**
   - Correr `npm run test:e2e:mass` + revisar `/admin/commercial/inventory` (`Balance Diario (24 Col)`, filtro `Con Mov.`) y entregar informe `P0`/`P1`/`P2` + tabla de Balance de Masas.
