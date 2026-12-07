# Playbook QA E2E Repetible — Compras & Caja (Sandbox `localhost:3015`)

> Ejecutar con el subagente `browser` bajo la skill `/calidad` únicamente sobre **Sandbox** (`http://localhost:3015`, BD aislada `xqhjlfhjnnrmwvklppsh`).

## Credenciales Sandbox
- **Comprador (`role: 'COMPRADOR'`):** `nelsonbautiista01@gmail.com` / `SandboxQA2026!`
- **Admin QA (`role: 'sys_admin'`):** `qa_admin_sandbox@frufresco.com` / `SandboxQA2026!`

## Secuencia Canónica (5 Pasos)
1. **Acceso RBAC Comprador & Aceptación Partida Doble:**
   - Iniciar sesión como `nelsonbautiista01@gmail.com`.
   - Abrir `/ops/compras` en fecha operativa `Mañana` (sin error `Acceso Restringido (RBAC)`).
   - Si existe caja `pending_acceptance`, verificar que `SALDO` no la sume todavía y pulsar **`Acepto haber recibido $X`**.
2. **Consumo de Efectivo + Guardia de Sobregiro:**
   - Registrar compras **En Efectivo** sobre tareas activas del comprador hasta acercar el saldo a `$0`.
   - Intentar una compra donde `liveTotal > Saldo en Mano` y verificar el aviso visual de excedente/sobregiro antes de `REGISTRAR COMPRA`.
3. **Inyección de Refuerzo (`Transporte → Compras & Caja`):**
   - Iniciar sesión como `qa_admin_sandbox@frufresco.com` y abrir `/admin/transport?tab=procurement_cash`.
   - Verificar `0` errores `HTTP 400` en `profiles`, confirmar que `Gastado efectivo` refleja compras nocturnas del turno y asignar `+$1.000.000` al comprador.
   - Verificar que la tarjeta muestra el badge **`Por aceptar: $1.000.000`** separado de `Entregado hoy` / `Saldo en mano`.
4. **Aceptación de Refuerzo + Devolución ("Caso Pimentón"):**
   - Volver como Comprador a `/ops/compras`, verificar `Por aceptar: $1.000.000`, pulsar **`Acepto haber recibido $1.000.000`** y confirmar el incremento de `SALDO`.
   - Abrir una tarea finalizada, pulsar **`Devolver / Anular`** desde `Desglose de Compras` → **`SÍ, ME DEVOLVIÓ LOS $X`** y verificar que la tarea vuelve a `Por Comprar`.
5. **Auditoría Final en `/ops/control-caja`:**
   - Abrir `/ops/control-caja` como Admin en la fecha operativa del turno.
   - Verificar que `Aceptado − Efectivo = Vueltas` cuadre al centavo con `Compras & Caja`, que el modal `Recibos` muestre `cantidad × precio unitario` sin recuadros `"Sin Foto"` y con `CRÉDITO` en celeste, y que la última fila sea 100% clickeable sobre `#ops-main-footer`.
