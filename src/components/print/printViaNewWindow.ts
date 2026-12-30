'use client';

import { PaperSize } from './types';

export interface PrintViaNewWindowOptions {
    /** Elemento DOM o ref.current a imprimir */
    element?: HTMLElement | null;
    /** O contenido HTML crudo si no se pasa elemento */
    content?: string;
    /** Título de la ventana emergente y nombre sugerido al guardar en PDF */
    title?: string;
    /** Tamaño del papel: 'letter' (defecto) o 'a4' */
    paperSize?: PaperSize;
    /** Orientación: 'portrait' (defecto) o 'landscape' */
    orientation?: 'portrait' | 'landscape';
    /** Margen @page CSS (por defecto milimétrico según orientación) */
    margin?: string;
    /** Estilos CSS adicionales específicos para la ventana de impresión */
    extraStyles?: string;
    /** Cerrar automáticamente la ventana después de imprimir (defecto: false) */
    autoClose?: boolean;
    /** Delay en ms antes de disparar window.print() (defecto: 500ms) */
    printDelay?: number;
    /** Ventana emergente pre-abierta antes de operaciones async para evitar bloqueo de pop-ups */
    targetWindow?: Window | null;
}

/**
 * Mecanismo Estándar de Impresión Limpia (Golden Print via New Window)
 * 
 * Extrae el HTML del documento y lo renderiza en una ventana completamente limpia
 * sin la contaminación del DOM de la aplicación (sin navbars, sin sidebars, sin modales,
 * sin widgets flotantes de chat/soporte y sin restricciones de h-screen/overflow).
 */
export function printViaNewWindow(options: PrintViaNewWindowOptions): Window | null {
    if (typeof window === 'undefined') return null;

    // 1. Extraer contenido HTML
    let htmlContent = options.content || '';
    if (!htmlContent && options.element) {
        htmlContent = options.element.innerHTML;
    }

    if (!htmlContent) {
        if (options.targetWindow && !options.targetWindow.closed) {
            options.targetWindow.close();
        }
        console.warn('printViaNewWindow: No se proporcionó contenido ni elemento para imprimir.');
        return null;
    }

    const paperSize = options.paperSize || 'letter';
    const orientation = options.orientation || 'portrait';
    const title = options.title || 'Documento Oficial - FruFresco';
    const printDelay = options.printDelay ?? 500;
    const autoClose = options.autoClose ?? false;

    // Márgenes por defecto optimizados (0.6cm a 1.0cm)
    const margin = options.margin || (orientation === 'landscape' ? '0.8cm 1.0cm' : paperSize === 'letter' ? '0.6cm 0.8cm' : '0.8cm 1.0cm');

    // 2. Abrir ventana limpia (o reutilizar ventana pre-abierta síncronamente)
    if (options.targetWindow === null) {
        return null;
    }
    const printWindow =
        options.targetWindow && !options.targetWindow.closed
            ? options.targetWindow
            : window.open('', '_blank');
    if (!printWindow) {
        alert('Por favor permite las ventanas emergentes (pop-ups) en tu navegador para generar el documento de impresión.');
        return null;
    }

    // 3. Ensamblar documento HTML estricto sin dependencias externas pesadas
    const html = `<!DOCTYPE html>
<html lang="es">
<head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <base href="${typeof window !== 'undefined' ? window.location.origin : ''}/">
    <title>${title}</title>
    <style>
        /* ========================================================= */
        /* GOLDEN PRINT VIA NEW WINDOW - ISOLATED DOCUMENT STYLES   */
        /* ========================================================= */
        @page {
            size: ${paperSize === 'oficio' ? 'legal' : paperSize} ${orientation};
            margin: ${margin};
        }
        *, *::before, *::after {
            box-sizing: border-box !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
        }
        html, body {
            background-color: #FFFFFF !important;
            margin: 0 !important;
            padding: 0 !important;
            color: #0F172A;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
            font-size: 9pt;
            line-height: 1.3;
            -webkit-font-smoothing: antialiased;
        }
        
        /* Limpieza y posicionamiento del contenedor para ajustarse naturalmente a la hoja sin desbordar */
        .letterhead-container {
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            border: none !important;
            box-shadow: none !important;
            min-height: auto !important;
            height: auto !important;
            overflow: visible !important;
            position: relative !important;
            background: transparent !important;
            display: flex !important;
            flex-direction: column !important;
            justify-content: flex-start !important;
            box-sizing: border-box !important;
        }

        .letterhead-container main {
            flex-grow: 0 !important;
            display: block !important;
        }

        /* Tipografía legible para el encabezado corporativo */
        .letterhead-header {
            width: 100% !important;
            box-sizing: border-box !important;
            padding-bottom: 4px !important;
            margin-bottom: 5px !important;
        }

        .letterhead-company-name {
            font-size: 11pt !important;
            font-weight: 900 !important;
            letter-spacing: 0.02em !important;
            line-height: 1.15 !important;
        }

        .letterhead-company-nit {
            font-size: 7.5pt !important;
            font-weight: 700 !important;
            color: #1E293B !important;
        }

        .letterhead-company-info {
            font-size: 7pt !important;
            color: #475569 !important;
            line-height: 1.25 !important;
            text-align: right !important;
            white-space: nowrap !important;
            flex-shrink: 0 !important;
        }

        .letterhead-meta-strip {
            font-size: 7.5pt !important;
            padding: 3px 6px !important;
            margin-bottom: 5px !important;
            width: 100% !important;
            box-sizing: border-box !important;
        }

        /* Footer nítido y legible al fondo */
        .letterhead-footer {
            margin-top: auto !important;
            border-top: 1px solid #CBD5E1 !important;
            padding-top: 6px !important;
            font-size: 8pt !important;
            color: #334155 !important;
            text-align: center !important;
            line-height: 1.35 !important;
        }

        .letterhead-top-stripe {
            display: none !important;
        }

        /* Tablas de alta legibilidad en papel (respeta densidad inline de cada documento) */
        table {
            width: 100% !important;
            border-collapse: collapse !important;
            page-break-inside: auto !important;
            font-size: 7.5pt;
            margin-bottom: 4px;
        }
        thead {
            display: table-header-group !important;
        }
        tfoot {
            display: table-row-group !important;
        }
        tr {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
        }
        th {
            font-size: 7pt;
            font-weight: 800 !important;
            padding: 2px 4px;
            vertical-align: middle !important;
            text-transform: uppercase !important;
        }
        td {
            font-size: 7.2pt;
            padding: 1px 4px;
            vertical-align: middle !important;
            line-height: 1.12;
        }
        td.num-cell, td.text-right, .tabular-nums {
            font-variant-numeric: tabular-nums !important;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, monospace, sans-serif !important;
            text-align: right !important;
        }

        /* Reglas de corte y Poka-Yoke */
        .page-break,
        .letterhead-container.page-break {
            page-break-after: always !important;
            break-after: page !important;
        }
        .print-doc-wrapper > .page-break:last-child,
        .print-doc-wrapper > .order-remission-group:last-of-type .page-break:last-of-type,
        body > .order-remission-group:last-of-type .page-break:last-of-type {
            page-break-after: avoid !important;
            break-after: avoid !important;
        }
        .print-sheet {
            page-break-after: always !important;
            break-after: page !important;
            border: none !important;
            box-shadow: none !important;
            margin: 0 !important;
            padding: 0 !important;
            width: 100% !important;
            box-sizing: border-box !important;
        }
        .print-sheet:last-child {
            page-break-after: avoid !important;
            break-after: avoid !important;
        }
        .avoid-break {
            page-break-inside: avoid !important;
            break-inside: avoid !important;
        }
        .no-print {
            display: none !important;
        }

        /* Quitar cualquier widget flotante o botón que haya quedado */
        button, .chat-widget, [class*="chat"], [class*="floating"] {
            display: none !important;
        }

        ${options.extraStyles || ''}
    </style>
</head>
<body>
    ${htmlContent}
    <script>
        (function() {
            var printed = false;
            function doPrint() {
                if (printed) return;
                printed = true;
                try {
                    window.focus();
                    window.print();
                    ${autoClose ? 'setTimeout(function() { window.close(); }, 300);' : ''}
                } catch (err) {
                    console.error('Error al imprimir:', err);
                }
            }

            if (document.readyState === 'complete') {
                setTimeout(doPrint, 150);
            } else {
                window.addEventListener('load', function() {
                    setTimeout(doPrint, 100);
                });
                // Red de seguridad infalible: jamas esperar mas de 400ms incluso si recursos cuelgan
                setTimeout(doPrint, ${Math.max(printDelay, 400)});
            }
        })();
    </script>
</body>
</html>`;

    printWindow.document.open();
    printWindow.document.write(html);
    printWindow.document.close();

    return printWindow;
}

export default printViaNewWindow;
