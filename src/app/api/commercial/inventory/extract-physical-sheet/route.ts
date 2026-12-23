import { NextResponse } from 'next/server';
import { z } from 'zod';
import { verifySessionAndRole } from '@/lib/auth';
import { createAdminClient } from '@/lib/supabase';
import { fetchGeminiExtraction } from '@/lib/orders/order-parser-engine';
import { getGeminiApiKey } from '@/lib/ai/aiModelConfig';
import { getBogotaDateString } from '@/lib/dateUtils';
import { PhysicalSheetType, RawExtractedSheetRow, hasPositiveQty, parseGeminiSheetResponse } from '@/lib/inventory/physical-sheet-parser';

const SheetTypeSchema = z.enum(['entrada', 'inv_manual', 'desperdicio', 'pedidos_desperdicio', 'donaciones', 'sobrepeso']);

function logAndBuildResult(
  fileName: string,
  balanceDate: string,
  rawResponse: unknown
): {
  fileName: string;
  sheetTitleDetected?: string;
  dateDetected?: string;
  totalRowsSeen?: number;
  items: RawExtractedSheetRow[];
  modelUsed?: string;
  warning?: string;
} {
  const metaObj = rawResponse && typeof rawResponse === 'object'
    ? (rawResponse as Record<string, unknown>)
    : null;
  const respObj = metaObj && !Array.isArray(rawResponse) ? metaObj : null;
  const modelUsed = typeof metaObj?._modelUsed === 'string' ? metaObj._modelUsed : undefined;
  const finishReason = typeof metaObj?._finishReason === 'string' ? metaObj._finishReason : undefined;

  const parsed = parseGeminiSheetResponse(rawResponse);
  const nonZeroItems = parsed.items.filter(hasPositiveQty);
  const isLegitimateBlankPage =
    nonZeroItems.length === 0 &&
    typeof parsed.totalRowsSeen === 'number' &&
    parsed.totalRowsSeen > 0 &&
    finishReason !== 'MAX_TOKENS' &&
    !parsed.shapeIssue &&
    parsed.droppedRows === 0;

  let warning: string | undefined;
  if (finishReason === 'MAX_TOKENS') {
    warning = 'truncated';
  } else if (isLegitimateBlankPage) {
    warning = undefined;
  } else if (nonZeroItems.length === 0) {
    warning = parsed.shapeIssue || (parsed.droppedRows > 0 ? `dropped_${parsed.droppedRows}_rows` : 'empty_items');
  } else if (parsed.droppedRows > 0) {
    warning = `dropped_${parsed.droppedRows}_rows`;
  }

  if (nonZeroItems.length === 0 || parsed.droppedRows > 0 || parsed.shapeIssue || finishReason === 'MAX_TOKENS') {
    console.warn('[ExtractPhysicalSheet]', {
      fileName,
      modelUsed,
      finishReason,
      totalRowsSeen: parsed.totalRowsSeen,
      rawItemsCount: parsed.items.length,
      itemsCount: nonZeroItems.length,
      isLegitimateBlankPage,
      droppedRows: parsed.droppedRows,
      shapeIssue: parsed.shapeIssue,
      rootKeys: respObj ? Object.keys(respObj).filter(k => !k.startsWith('_')) : Array.isArray(rawResponse) ? ['array'] : [typeof rawResponse],
    });
  }

  return {
    fileName,
    sheetTitleDetected: parsed.sheetTitleDetected || fileName,
    dateDetected: parsed.dateDetected || balanceDate,
    ...(typeof parsed.totalRowsSeen === 'number' ? { totalRowsSeen: parsed.totalRowsSeen } : {}),
    items: nonZeroItems,
    ...(modelUsed ? { modelUsed } : {}),
    ...(warning ? { warning } : {}),
  };
}

function buildPromptForSheetType(sheetType: PhysicalSheetType, balanceDate: string): string {
  const typeDescription =
    sheetType === 'entrada'
      ? `PLANILLA DE ENTRADAS / RECEPCIÓN DE MUELLE ("CONTROL DE LLEGADA DE PRODUCTOS" -> Columna G):
         - Estructura de columnas de izquierda a derecha (6 columnas): "ID" | "Producto" | "KG" | "Nombre Proveedor" | "Hora Llegada" | "Calidad (SI/NO)".
         - Columna 1 ("ID"): Contiene el código contable exacto (accountingId, ej. "106", "1504"). Extráelo SIEMPRE en el campo "accountingId" (solo dígitos).
         - Columna 2 ("Producto"): Nombre limpio del producto ("rawProductName").
         - Columna 3 ("KG"): Casilla inmediatamente A LA DERECHA de "Producto" en la MISMA fila. Lee de allí la cantidad recibida.
         - REGLA INNEGOCIABLE DE UNIDAD DE COMPRA DIRECTA (CERO RECÁLCULOS):
           * En esta lectura SOLO deben entrar los productos por su "unidad de compra" directa (Kg o Unidades), tal como está escrito el número en la columna "KG".
           * PROHIBIDO hacer recálculos o multiplicaciones por bultos, canastillas, arrobas o docenas. Lee el número exacto escrito en la columna "KG".
           * Si hay una suma explícita escrita con signo "+" (ej. "10 + 5" o "408 + 70"), suma los números en "quantityKg" (15 o 478) y conserva la expresión en "rawQuantityText".
         - Captura también el Precio pagado si aparece ("unitCostPaid") y el Nombre del Proveedor ("supplierName") desde "Nombre Proveedor".
         - Si un producto tiene una línea horizontal atravesada ("—", "-", raya), cero ("0") o no tiene valor en la casilla "KG", OMÍTELO del arreglo "items" (solo cuéntalo en "totalRowsSeen").`
      : sheetType === 'inv_manual'
      ? `PLANILLA DE CONTEO FÍSICO DE BODEGA EN DOS BLOQUES PARALELOS ("Inventario de bodega - fin de turno" -> Columna T):
         - Es un formato impreso de DOS TABLAS lado a lado por página, cada una con 4 columnas: "N°" | "ID" | "Producto" | "KG" (diligenciada a mano al cierre del turno).
         - REGLA ESPACIAL INVIOLABLE (CERO CRUCE DE COLUMNAS): La cantidad manuscrita de un producto SIEMPRE está en la casilla "KG" inmediatamente A LA DERECHA de su nombre en la MISMA fila. JAMÁS tomes un número o nota escrita a la IZQUIERDA del nombre del producto (eso pertenece a la columna "KG" del bloque izquierdo, NO al bloque derecho).
         - La columna "N°" (1, 2, 3...) es SOLO el consecutivo marginal de fila: IGNÓRALO.
         - La columna "ID" contiene el código contable exacto (accountingId, ej. "106", "1582"). Extráelo SIEMPRE en el campo "accountingId" (solo dígitos).
         - La columna "Producto" contiene el nombre limpio del producto ("rawProductName"). Si es un formato antiguo sin columna "ID" separada y trae "#ID" dentro del texto, extráelo igual en "accountingId" y limpia "rawProductName".
         - Si la casilla "KG" tiene una línea horizontal atravesada ("—", "-", raya), cero ("0") o está en blanco / sin valor escrito, OMITE ese renglón del arreglo "items" (solo cuéntalo en "totalRowsSeen").
         - Si una celda tiene una suma escrita a mano (ej. "408 + 70"), suma los valores (478) en "quantityKg" y guarda la expresión original en "rawQuantityText".`
      : sheetType === 'pedidos_desperdicio'
      ? `FORMATO BICOLUMNA DE PRODUCTOS SUSCEPTIBLES A DESPERDICIO DEL PEDIDO ("FORMATO DE DESPERDICIO Y MERMA" -> Columnas Q y R):
         - Es el formato impreso desde el Módulo de Pedidos con los productos susceptibles a desperdicio y DOS columnas manuscritas:
           1. Columna "DESPERDICIO" -> devuélvela en el campo "wasteQtyKg" (alimenta Columna Q).
           2. Columna "BASURA" / "BASURA-MERMA" -> devuélvela en el campo "garbageQtyKg" (alimenta Columna R).
         - Si AMBAS columnas tienen raya atravesada ("—"), cero o están vacías, OMITE el renglón de "items" (solo cuéntalo en "totalRowsSeen"). Si al menos una es > 0, inclúyelo.`
      : sheetType === 'donaciones'
      ? `PLANTILLA FÍSICA DE DONACIONES / BANCO DE ALIMENTOS (Autorizada por Supervisor de Planta -> Columna X):
         - Es un acta o plantilla de donación de alimentos autorizada por el Supervisor de Planta.
         - Extrae cada producto donado ("rawProductName") con cantidad exacta mayor a 0 en Kg o Unidades ("quantityKg"). Si tiene raya atravesada, cero o sin valor, OMÍTELO de "items" (cuéntalo en "totalRowsSeen").`
      : sheetType === 'sobrepeso'
      ? `PLANILLA O REMISIÓN FÍSICA DE PESO ADICIONAL EN ENVÍO / SOBREPESOS (Ajuste de despacho -> Peso Adic. Envío):
         - Es una planilla física, remisión anotada a mano, Excel o listado de WhatsApp con los kilos o unidades adicionales despachados por ajuste de peso en empaque/envío (ej. pidieron 50 kg y salieron 52 kg -> sobrepeso = 2 kg).
         - Extrae cada producto ("rawProductName"), su código contable exacto si aparece ("accountingId", solo dígitos, ignorando consecutivos de fila) y la cantidad exacta de sobrepeso > 0 en "quantityKg".
         - Si hay una suma escrita con "+" (ej. "2 + 1.5"), suma los números en "quantityKg" (3.5) y guarda el texto original en "rawQuantityText".
         - Si un renglón tiene raya atravesada ("—", "-"), cero o está vacío, OMÍTELO de "items" (cuéntalo en "totalRowsSeen").`
      : `FORMATO FÍSICO DE DESPERDICIO Y DESCAPOTE ("FORMATO DESPERDICIO" -> Columnas Q y R):
         - Extrae únicamente filas con cantidad mayor a 0. Si tiene raya atravesada ("—"), cero o sin valor en todas sus columnas de cantidad, OMÍTELA de "items" (cuéntala en "totalRowsSeen").
         - Si el documento tiene 2 columnas separadas para "DESPERDICIO" y "BASURA / MERMA", llena "wasteQtyKg" y "garbageQtyKg" (incluye la fila si al menos una es > 0).
         - Si es una sola columna de cantidad, llena "quantityKg" y clasifica en "wasteTypeHint": "cleaning" si es cáscara/descapote/rama/hoja/tallo, o "damage" si es avería/desperdicio.`;

  return `
Eres un auditor experto en agro-logística de FruFresco (Investments Cortés S.A.S. - Bogotá).
Analiza con precisión milimétrica esta imagen/documento correspondiente a la fecha contable ${balanceDate}.

TIPO DE DOCUMENTO A PROCESAR:
${typeDescription}

REGLAS ESTRICTAS DE EXTRACCIÓN:
1. Devuelve ÚNICAMENTE un objeto JSON válido, sin bloques markdown adicionales ni comentarios.
2. REGLA ONLY-NONZERO (CERO RENGLONES VACÍOS O RAYAS): Incluye en "items" ÚNICAMENTE los renglones que tengan una cantidad manuscrita o impresa MAYOR A 0 (en "quantityKg", "wasteQtyKg" o "garbageQtyKg"). OMITE por completo los renglones en blanco, con cero ("0") o con línea horizontal atravesada ("—", "-", raya). JAMÁS interpretes una raya horizontal como el número 1 o 11.
3. En números con coma o punto decimal (ej. "9,9", "8,50" o "184,7"), conviértelos siempre a número flotante estándar con punto (9.9, 8.5, 184.7).
4. En cantidades de peso, la letra "K" significa Kilogramos (NO significa mil): "170K" = 170, "55K" = 55.
5. PROHIBIDO hacer recálculos mayoristas: respeta el valor numérico directo escrito en la columna KG (no dupliques un mismo renglón si tiene una nota lateral; toma el valor de la columna KG).
6. Remueve el número de orden inicial y el badge "#ID" del nombre del producto (ej. "1. #106 Cebolla cabezona blanca" -> rawProductName: "Cebolla cabezona blanca", accountingId: "106"). Nunca confundas el consecutivo de fila (1, 2, 3...) con el accountingId (#ID).
7. COBERTURA TOTAL Y CONTEO: Inspecciona TODOS los bloques/columnas (izquierdo y derecho si es bicolumna) y reporta en "totalRowsSeen" el número entero aproximado de renglones impresos de producto que observaste en la hoja (incluyendo los vacíos), aunque "items" quede vacío ([]). Si la hoja realmente no tiene ninguna cantidad escrita > 0, devuelve "items": [] y el entero correcto en "totalRowsSeen".

ESTRUCTURA JSON EXACTA REQUERIDA (Omite campos que sean null para máxima velocidad):
{
  "sheetTitleDetected": "Título leído",
  "dateDetected": "YYYY-MM-DD",
  "totalRowsSeen": 120,
  "items": [
    {
      "accountingId": "106",
      "rawProductName": "Nombre del producto",
      "rawQuantityText": "Texto de la cantidad escrita",
      "quantityKg": 478
    }
  ]
}
(Nota: Solo incluye "wasteQtyKg", "garbageQtyKg", "unitCostPaid", "supplierName" o "wasteTypeHint" cuando tengan valor real en la fila).
`;
}

const PHYSICAL_SHEET_RESPONSE_SCHEMA: Record<string, unknown> = {
  type: 'OBJECT',
  properties: {
    sheetTitleDetected: { type: 'STRING', nullable: true },
    dateDetected: { type: 'STRING', nullable: true },
    totalRowsSeen: { type: 'INTEGER', nullable: true },
    items: {
      type: 'ARRAY',
      items: {
        type: 'OBJECT',
        properties: {
          accountingId: { type: 'STRING', nullable: true },
          rawProductName: { type: 'STRING' },
          rawQuantityText: { type: 'STRING', nullable: true },
          quantityKg: { type: 'NUMBER', nullable: true },
          wasteQtyKg: { type: 'NUMBER', nullable: true },
          garbageQtyKg: { type: 'NUMBER', nullable: true },
          unitCostPaid: { type: 'NUMBER', nullable: true },
          supplierName: { type: 'STRING', nullable: true },
          wasteTypeHint: { type: 'STRING', nullable: true },
        },
        required: ['rawProductName'],
      },
    },
  },
  required: ['items'],
};

const REQUEST_BUDGET_MS = 100_000;
const ATTEMPT_TIMEOUT_MS = 40_000;
const MIN_RETRY_BUDGET_MS = 15_000;

const INVENTORY_OCR_OPTIONS = {
  cascade: ['gemini-3.5-flash', 'gemini-flash-latest', 'gemini-3.1-flash-lite'] as const,
  maxOutputTokens: 16384,
  responseSchema: PHYSICAL_SHEET_RESPONSE_SCHEMA,
  moduleName: 'inventory',
  operationName: 'extract-physical-sheet',
};

type ExtractedSheetFileResult = ReturnType<typeof logAndBuildResult>;

async function extractSheetWithRetry(
  apiKey: string,
  prompt: string,
  base64Data: string | undefined,
  mimeType: string,
  fileName: string,
  balanceDate: string,
  deadlineMs: number
): Promise<ExtractedSheetFileResult> {
  let built: ExtractedSheetFileResult | null = null;
  let firstFailedWithSchemaError = false;
  let firstFailedWithRateLimit = false;

  try {
    const rawResponse = await fetchGeminiExtraction(apiKey, prompt, base64Data, mimeType, ATTEMPT_TIMEOUT_MS, {
      ...INVENTORY_OCR_OPTIONS,
      deadlineMs,
    });
    built = logAndBuildResult(fileName, balanceDate, rawResponse);
    const isVerifiedBlankPage =
      built.items.length === 0 &&
      !built.warning &&
      typeof built.totalRowsSeen === 'number' &&
      built.totalRowsSeen > 0;
    if (built.items.length > 0 || isVerifiedBlankPage) {
      return built;
    }
  } catch (firstErr: unknown) {
    const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
    if ((firstErr as { isBadFile?: boolean })?.isBadFile || /has no pages|no pages|empty page|Archivo dañado/i.test(errMsg)) {
      throw firstErr;
    }
    firstFailedWithSchemaError = Boolean(
      (firstErr as { isSchemaError?: boolean })?.isSchemaError ||
      /responseSchema|response_schema|thinkingConfig|schema/i.test(errMsg)
    );
    firstFailedWithRateLimit = /429|RESOURCE_EXHAUSTED|quota|rate limit/i.test(errMsg);
    console.warn('[ExtractPhysicalSheet] Primer intento falló, evaluando failover:', {
      fileName,
      firstFailedWithSchemaError,
      firstFailedWithRateLimit,
      error: errMsg,
    });
  }

  const remainingMs = deadlineMs - Date.now();
  if (remainingMs < MIN_RETRY_BUDGET_MS) {
    console.warn('[ExtractPhysicalSheet] Sin presupuesto de tiempo para reintento:', { fileName, remainingMs });
    return built ?? {
      fileName,
      sheetTitleDetected: fileName,
      dateDetected: balanceDate,
      items: [],
      warning: 'extraction_timeout_or_error',
    };
  }

  if (firstFailedWithRateLimit) {
    const backoffMs = 1200 + Math.floor(Math.random() * 800);
    await new Promise(resolve => setTimeout(resolve, backoffMs));
  }

  console.warn('[ExtractPhysicalSheet] Reintentando página con modelo alterno:', {
    fileName,
    firstModel: built?.modelUsed,
    warning: built?.warning,
    remainingMs: deadlineMs - Date.now(),
    omitSchema: firstFailedWithSchemaError,
    rateLimitBackoff: firstFailedWithRateLimit,
  });

  try {
    const retryTimeoutMs = Math.min(ATTEMPT_TIMEOUT_MS, Math.max(5000, deadlineMs - Date.now() - 2000));
    const retryRaw = await fetchGeminiExtraction(apiKey, prompt, base64Data, mimeType, retryTimeoutMs, {
      ...INVENTORY_OCR_OPTIONS,
      ...(firstFailedWithSchemaError ? { responseSchema: undefined } : {}),
      deadlineMs,
      cascade: ['gemini-flash-latest', 'gemini-3.1-flash-lite'] as const,
    });
    const retryBuilt = logAndBuildResult(fileName, balanceDate, retryRaw);
    const retryIsVerifiedBlank =
      retryBuilt.items.length === 0 &&
      !retryBuilt.warning &&
      typeof retryBuilt.totalRowsSeen === 'number' &&
      retryBuilt.totalRowsSeen > 0;
    if (retryBuilt.items.length > 0 || retryIsVerifiedBlank) {
      return retryBuilt;
    }
    return built ?? retryBuilt;
  } catch (retryErr: unknown) {
    const retryMsg = retryErr instanceof Error ? retryErr.message : String(retryErr);
    if ((retryErr as { isBadFile?: boolean })?.isBadFile || /has no pages|no pages|empty page|Archivo dañado/i.test(retryMsg)) {
      throw retryErr;
    }
    console.warn('[ExtractPhysicalSheet] Reintento falló:', { fileName, error: retryMsg });
    return built ?? {
      fileName,
      sheetTitleDetected: fileName,
      dateDetected: balanceDate,
      items: [],
      warning: 'extraction_failed',
    };
  }
}

export const maxDuration = 120;

export async function GET(req: Request) {
  try {
    const auth = await verifySessionAndRole(req);
    if (!auth.authorized) {
      return NextResponse.json({ error: 'No autorizado' }, { status: 401 });
    }
    const { searchParams } = new URL(req.url);
    const rawName = searchParams.get('fileName') || 'planilla.pdf';
    const cleanName = rawName.replace(/[^a-zA-Z0-9._-]/g, '_');
    const storagePath = `temp-ocr/${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${cleanName}`;

    const supabaseAdmin = createAdminClient();
    await supabaseAdmin.storage.createBucket('inventory-evidence', { public: true }).catch(() => null);

    const { data, error } = await supabaseAdmin.storage
      .from('inventory-evidence')
      .createSignedUploadUrl(storagePath);

    if (error || !data) {
      return NextResponse.json({ error: error?.message || 'No se pudo crear canal de carga' }, { status: 500 });
    }

    const { data: pubUrl } = supabaseAdmin.storage.from('inventory-evidence').getPublicUrl(storagePath);
    return NextResponse.json({
      success: true,
      path: storagePath,
      token: data.token,
      signedUrl: data.signedUrl,
      publicUrl: pubUrl.publicUrl
    });
  } catch (err: unknown) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error creando URL firmada' },
      { status: 500 }
    );
  }
}

export async function POST(req: Request) {
  try {
    const auth = await verifySessionAndRole(req);
    if (!auth.authorized) {
      return NextResponse.json(
        { error: auth.error || 'No autorizado para extraer planillas físicas con IA.' },
        { status: 401 }
      );
    }

    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY || getGeminiApiKey();
    if (!apiKey) {
      return NextResponse.json(
        { error: 'API Key de Gemini no configurada en el servidor.' },
        { status: 500 }
      );
    }

    const formData = await req.formData();
    const sheetTypeParse = SheetTypeSchema.safeParse(formData.get('sheetType') || 'inv_manual');
    if (!sheetTypeParse.success) {
      return NextResponse.json({ error: 'Tipo de planilla física inválido.' }, { status: 400 });
    }
    const sheetType: PhysicalSheetType = sheetTypeParse.data;
    const balanceDate = (formData.get('balanceDate') as string) || getBogotaDateString();
    const textInput = (formData.get('text') as string) || '';
    const fileUrl = (formData.get('fileUrl') as string) || '';
    const storagePath = (formData.get('storagePath') as string) || '';
    const remoteFileName = (formData.get('fileName') as string) || 'Planilla_Escaneada.pdf';
    const remoteMimeType = (formData.get('fileMimeType') as string) || 'application/pdf';

    // Soportar tanto 'file' (1:1 con /api/ai/extract-order) como 'files'
    const singleFile = formData.get('file') as File | null;
    const multiFiles = formData.getAll('files') as File[];
    const uploadedFiles: File[] = [
      ...(singleFile ? [singleFile] : []),
      ...multiFiles
    ];

    if (uploadedFiles.length === 0 && !fileUrl.trim() && !textInput.trim()) {
      return NextResponse.json(
        { error: 'Debes adjuntar al menos una foto/PDF de la planilla física o pegar el texto a procesar.' },
        { status: 400 }
      );
    }

    const basePrompt = buildPromptForSheetType(sheetType, balanceDate);
    const deadlineMs = Date.now() + REQUEST_BUDGET_MS;
    const resultsByFile: ExtractedSheetFileResult[] = [];

    // Si el archivo pesado (> 3.2 MB) vino vía Supabase Storage URL para evitar el límite 413 de Vercel
    if (fileUrl.trim()) {
      const remoteRes = await fetch(fileUrl.trim());
      if (storagePath.trim()) {
        void createAdminClient().storage.from('inventory-evidence').remove([storagePath.trim()]).catch(() => null);
      }
      if (!remoteRes.ok) {
        throw new Error(`No se pudo descargar el documento desde el canal seguro (${remoteRes.status}).`);
      }
      const arrayBuffer = await remoteRes.arrayBuffer();
      const base64Data = Buffer.from(arrayBuffer).toString('base64');
      resultsByFile.push(await extractSheetWithRetry(apiKey, basePrompt, base64Data, remoteMimeType, remoteFileName, balanceDate, deadlineMs));
    }

    const fileResults = await Promise.all(
      uploadedFiles.map(async file => {
        if (!file || file.size <= 0) {
          console.warn('[ExtractPhysicalSheet] Archivo vacío recibido:', { fileName: file?.name || 'unknown' });
          return {
            fileName: file?.name || 'Archivo vacío',
            sheetTitleDetected: file?.name || 'Archivo vacío',
            dateDetected: balanceDate,
            items: [] as RawExtractedSheetRow[],
            warning: 'empty_file',
          };
        }
        const ab = await file.arrayBuffer();
        const fileBytes = new Uint8Array(ab);
        const lowerName = file.name.toLowerCase();
        const isSpreadsheet = lowerName.endsWith('.xlsx') || lowerName.endsWith('.xls') || lowerName.endsWith('.csv');

        if (isSpreadsheet) {
          const XLSX = await import('xlsx');
          const workbook = XLSX.read(fileBytes, { type: 'array' });
          const sheetTexts: string[] = [];
          workbook.SheetNames.forEach(sheetName => {
            const csv = XLSX.utils.sheet_to_csv(workbook.Sheets[sheetName], { blankrows: false });
            if (csv.trim()) sheetTexts.push(`--- HOJA: ${sheetName} ---\n${csv}`);
          });
          const excelPrompt = `${basePrompt}\n\nCONTENIDO DEL ARCHIVO EXCEL (${file.name}):\n"""\n${sheetTexts.join('\n\n')}\n"""`;
          return extractSheetWithRetry(apiKey, excelPrompt, undefined, 'application/pdf', file.name, balanceDate, deadlineMs);
        }
        const base64Data = Buffer.from(fileBytes).toString('base64');
        const mimeType = file.type || (lowerName.endsWith('.pdf') ? 'application/pdf' : 'image/jpeg');
        return extractSheetWithRetry(apiKey, basePrompt, base64Data, mimeType, file.name, balanceDate, deadlineMs);
      })
    );
    resultsByFile.push(...fileResults);

    if (textInput.trim().length > 0) {
      const textPrompt = `${basePrompt}\n\nTEXTO A PROCESAR:\n"""\n${textInput.trim()}\n"""`;
      const textRes = await extractSheetWithRetry(apiKey, textPrompt, undefined, 'text/plain', 'Texto / WhatsApp', balanceDate, deadlineMs);
      resultsByFile.push({
        ...textRes,
        sheetTitleDetected: 'Transcripción de Texto / WhatsApp',
      });
    }

    return NextResponse.json({
      success: true,
      sheetType,
      balanceDate,
      filesProcessed: resultsByFile.length,
      results: resultsByFile
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Error inesperado al extraer planilla física con IA';
    const isBadFile =
      Boolean((err as { isBadFile?: boolean })?.isBadFile) ||
      /has no pages|no pages|empty page|Archivo dañado/i.test(message);
    console.error('[ExtractPhysicalSheet API Error]:', err);
    return NextResponse.json({ error: message }, { status: isBadFile ? 400 : 500 });
  }
}
