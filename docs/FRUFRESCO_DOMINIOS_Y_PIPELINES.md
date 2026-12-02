# 🗺️ Topología de los 14 Dominios y 7 Pipelines E2E — FruFresco

> **Fuente:** Conocimiento de dominio archivado desde `cartografo-pipeline-gemba` durante la consolidación de skills globales.

---

## 1. Los 14 Dominios del Sistema (D01–D14)

| Dominio | Rutas y Alcance en Código | Entidades y Tablas Clave |
| :--- | :--- | :--- |
| **D01: Storefront B2C & Catálogo Público** | `src/app/(public)`, `/products/*`, `/checkout`, `/payments` | `products`, `orders`, `order_items`, Wompi |
| **D02: Portal Institucional B2B & Sucursales (D2)** | `src/app/b2b/*`, `/quotes/*`, Login institucional | `profiles` (Matriz vs Sucursal), `quotes` |
| **D03: Ingesta Omnicanal de Pedidos** | `/api/orders/email-ingest`, `EmailDraftsModule`, `orders/create` | `order_drafts`, IMAP, OCR Gemini, WhatsApp |
| **D04: Hub Comercial & Pricing Engine** | `/admin/commercial/cost-matrix`, `agreements`, `settings` | `commercial_cost_matrix`, `pricing_rules`, Sipsa |
| **D05: Torre de Control de Pedidos & Carga** | `/admin/orders/loading`, `create`, `contingency-print` | `orders`, `order_items`, `warehouse_spaces` |
| **D06: Abastecimiento, Compras & Recogida Corabastos** | `/ops/compras`, `/ops/recogida` (Digiturno Zorritos), `/admin/procurement`, Cuadrillas | `purchases`, `purchase_items`, `app_settings.recogida_config`, Efectivo Corabastos |
| **D07: WMS Recepción & Control de Calidad** | `/ops/recepcion`, báscula de entrada, mermas iniciales | `inventory_movements` (Entradas), tara, báscula |
| **D08: WMS Células de Alistamiento & Picking** | `/ops/picking`, `/ops/procesados`, Células 1 a 6 | Bahías de consolidación, pesaje de despacho |
| **D09: WMS Rectificación, Auditoría & Rótulos** | `/ops/rectificacion`, Rótulos QR, Kit de Contingencia | Remisiones, Rótulos térmicos, Control Canastillas |
| **D10: Kardex Industrial & Balance de Masa 24-Col** | `/admin/commercial/inventory`, `InventoryUnifiedDashboard` | Conservación de Masa: $E = S + M (D+P+F) + F_{final}$ |
| **D11: TMS Logística, Flota & Última Milla** | `/ops/driver`, `/admin/transport`, Google FleetEngine | `routes`, `route_stops`, GPS PWA, Tracking |
| **D12: Post-Venta, Devoluciones & PQRs** | `/pqrs`, `/ops/devoluciones`, Novedades de Retorno | `order_novelties`, `pqr_records`, Notas Crédito |
| **D13: Tesorería, Cartera & Control de Caja** | `/ops/control-caja`, Recaudos efectivo, Wompi | `cash_reconciliation`, carteras, estados de pago |
| **D14: Cierre Contable & Puente ERP** | Integración World Office, Remisiones Golden Print | `account_entries`, causaciones fiscales, DIAN |

---

## 2. Los 7 Grandes Pipelines Transaccionales E2E (Gemba Flows)

```mermaid
flowchart TD
    subgraph P1["Pipeline 1: Ciclo Comercial & Padrón"]
        L["Lead / Cliente"] --> P["Padrón Institucional"]
        P --> MC["Matriz de Costos / Sipsa"]
        MC --> AC["Acuerdo Consagrado (15d/30d)"]
    end

    subgraph P2["Pipeline 2: Ingesta & Cierre de Pedido"]
        I["Email / WA / OCR"] --> ST["Mesa de Auditoría / Staging"]
        ST --> DEDUP["Deduplicación Poka-Yoke"]
        DEDUP --> CONF["Orden Confirmada"]
    end

    subgraph P3["Pipeline 3: Demanda & Abastecimiento"]
        CONF --> NET["Neteo de Demanda"]
        NET --> PLAZA["Planilla Compras Corabastos (/ops/compras)"]
        PLAZA --> RECOG["Recogida en Plaza · Digiturno Zorritos (/ops/recogida)"]
        RECOG --> REC["Recepción en Bodega & Báscula (/ops/recepcion)"]
    end

    subgraph P4["Pipeline 4: WMS Alistamiento"]
        REC --> CEL["Células de Picking"]
        CEL --> RECT["Rectificación & Pesaje"]
        RECT --> DOCK["Bahías de Salida"]
    end

    subgraph P5["Pipeline 5: Despacho & Flota TMS"]
        DOCK --> MAN["Manifiesto & Rótulos QR"]
        MAN --> FURG["Carga de Furgones"]
        FURG --> STOP["Parada en Cliente & Descarga"]
    end

    subgraph P6["Pipeline 6: Retorno & Calidad"]
        STOP --> RET["Retorno a Bodega"]
        RET --> CAN["Control Canastillas"]
        RET --> NOV["Novedades & Mermas"]
    end

    subgraph P7["Pipeline 7: Cierre Fiscal & Kardex"]
        NOV --> BAL["Balance Diario 24-Col"]
        NOV --> ERP["Puente World Office ERP"]
        ERP --> FAC["Facturación & Cartera"]
    end
```
