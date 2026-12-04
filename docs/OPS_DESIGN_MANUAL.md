# Manual de Diseño & Estándar Táctico OPS (`onFRU /ops/*`)

Este documento define las reglas obligatorias de interfaz, contraste Día/Noche, arquitectura *sticky* e interacción táctil para todos los módulos de ejecución operativa bajo `/ops/*` (`compras`, `recogida`, `recepcion`, `alistar`, `tablero`, `procesados`, `devoluciones`, `rectificacion`, `driver`).

---

## 1. Soberanía de Tema Día / Noche (Cero Hexadecimales Quemados)

Toda pantalla de `/ops/*` hereda las variables CSS inyectadas desde [`src/app/ops/layout.tsx`](file:///c:/Projects/frufresco/src/app/ops/layout.tsx) (`getOpsThemeVars(isDarkMode)`).

**Regla innegociable:** Queda prohibido usar colores fijos de fondo o texto (`#FFFFFF`, `#0F2138`, `#070B12`, `#CBD5E1`, `#94A3B8`) dentro de tarjetas, filas hijo, badges o barras de control. Siempre usar tokens semánticos:

| Token CSS | Uso Canónico | Noche (`dark`) | Día (`light`) |
| :--- | :--- | :--- | :--- |
| `--ops-bg` | Fondo general de página | `#0a111c` | `#F3F4F6` |
| `--ops-surface` | Superficies y filas hijo | `#121d2d` | `#FFFFFF` |
| `--ops-hud-bg` | Barra HUD superior | `#070B12` | `#FFFFFF` |
| `--ops-chip-bg` | Botones/chips secundarios | `#111927` | `#F8FAFC` |
| `--ops-text` | Texto primario / títulos | `#F9FAFB` | `#0F172A` |
| `--ops-text-secondary` | Subtítulos y metadatos | `#CBD5E1` | `#334155` |
| `--ops-text-muted` | Texto secundario / tachado | `#8295a5` | `#64748B` |
| `--ops-border` | Bordes estructurales | `#22354c` | `#CBD5E1` |
| `--ops-text-demand` | Cifras de demanda (`Piden`) | `#BAE6FD` | `#0369A1` |
| `--ops-text-stock` | Cifras de inventario (`Bodega`) | `#34D399` | `#047857` |

---

## 2. Semáforo Táctico 3AM (Estados de Tarjeta)

El operador en plaza o bodega debe distinguir en **< 0.2 segundos** qué falta por ejecutar, qué está a medias y qué ya terminó:

1. **Por Ejecutar (`pending`):**
   - Fondo `--ops-card-pending-bg`, borde `--ops-card-pending-border`, barra izquierda `6px` `--ops-card-pending-accent`, pill `--ops-pill-pending-bg` / `--ops-pill-pending-text`.
   - Nunca usar el mismo color de `LISTO` para acciones pendientes.
2. **En Ejecución / Parcial (`partial`):**
   - Fondo `--ops-card-partial-bg`, borde `--ops-card-partial-border`, barra izquierda `6px` `--ops-card-partial-accent`, pill `--ops-pill-partial-bg` / `--ops-pill-partial-text`.
3. **Listo / Cubierto (`completed` / `isCovered`):**
   - **Siempre ordenado al fondo de la lista** (en todos los modos de ordenamiento).
   - Fondo `--ops-card-done-bg`, borde `--ops-card-done-border`, `opacity: 0.55`, y título con `text-decoration: line-through` cuando ya fue ejecutado (`LISTO`).
4. **Excepción Crítica (`hasRejection`):**
   - Fondo `--ops-card-danger-bg`, borde `--ops-card-danger-border`, barra izquierda `#EF4444` arriba del todo.

---

## 3. Arquitectura Sticky Única (Máximo 2 Niveles)

1. **Un solo contenedor sticky padre:** Para evitar que `position: sticky` quede atrapado dentro de un `<div>` sin recorrido de scroll, el HUD (`OpsMobileHudBar` con `sticky={false}`) y la sub-barra de control (`Foco` + ordenamiento) deben convivir dentro de un **único wrapper `.ops-*-sticky-shell`**:
   - Móvil (`< 768px`, donde `#ops-main-header` está oculto): `top: 0`.
   - Desktop (`>= 768px`, debajo de `#ops-main-header`): `top: 63px`.
2. **Poda SpaceX en cabecera:** Prohibido duplicar contadores que ya existan en `OpsMobileHudBar` (ej. no repetir `Por Comprar: N` si la barra de progreso ya muestra `Pendiente X% (N)`).
3. Los selectores de múltiples filas (compradores, sublistas) hacen scroll natural debajo del contenedor sticky para no devorar la pantalla en móvil (`390px`).

---

## 4. Ergonomía Táctil & Cero Emojis

- **Targets táctiles:** Todo botón operativo en campo debe medir mínimo `44px` de alto/ancho (`36px` mínimo en controles secundarios compactos).
- **Tipografía numérica:** Toda cifra de peso, dinero, porcentaje o conteo usa `fontVariantNumeric: 'tabular-nums'`.
- **Iconografía exclusiva `lucide-react`:** Cero emojis unicode en interfaces, badges o modales.
- **Soberanía horaria `America/Bogota`:** Toda fecha operativa y rango diario usa `@/lib/dateUtils`.
