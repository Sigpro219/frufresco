import { NextResponse } from 'next/server';
import { createClient } from '@supabase/supabase-js';
import * as XLSX from 'xlsx';
import { fetchGeminiExtraction, findBestProductMatchDetails, extractPurchaseOrderFromText } from '@/lib/orders/order-parser-engine';
import { resolveCanonicalConversion } from '@/lib/orders/unitConversionEngine';
import { isSpreadsheetFile, parseSpreadsheetWorkbook } from '@/lib/spreadsheets';
import { buildBogotaCalendarContext, hasExplicitNumericDate, resolveExplicitRelativeDeliveryDate, stripQuotedEmailHistory } from '@/lib/orders/bogotaDateParser';
import { getBogotaDateString } from '@/lib/dateUtils';
import { normalizeAliasKey, normalizeAliasesMap } from '@/lib/orders/productAliasUtils';
import { verifyStaffRequest } from '@/lib/auth/verifyStaffBearer';

const getSupabaseAdmin = () => {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) throw new Error("Missing Supabase configuration");
  return createClient(url, key);
};

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function POST(req: Request) {
  try {
    const supabase = getSupabaseAdmin();
    const auth = await verifyStaffRequest(req, supabase);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }

    const body = await req.json();
    const { draftId, attachmentUrl: reqAttUrl, attachmentName: reqAttName, attachments: reqAtts } = body;
    if (!draftId) {
      return NextResponse.json({ error: "draftId is required" }, { status: 400 });
    }
    const { data: draft, error: fetchErr } = await supabase
      .from('order_drafts')
      .select('*')
      .eq('id', draftId)
      .single();

    if (fetchErr || !draft) {
      return NextResponse.json({ error: "Borrador no encontrado" }, { status: 404 });
    }

    const rawItems = draft.extracted_items || [];
    let metadata: any = {};
    if (Array.isArray(rawItems)) {
      metadata = rawItems.find((it: any) => it && (it.isMetadata || it.attachmentUrl || it.attachments || it.clientInDocument)) || rawItems[0] || {};
    } else if (rawItems && typeof rawItems === 'object') {
      metadata = rawItems;
    }
    metadata.isMetadata = true;

    const attachmentUrl = reqAttUrl || metadata.attachments?.[0]?.url || metadata.attachmentUrl || draft.document_url || null;
    const attachmentName = reqAttName || metadata.attachments?.[0]?.name || metadata.attachmentName || 'documento.xlsx';
    const emailBodyText = draft.email_body || metadata.emailHtml || metadata.rawText || metadata.debug_payload?.plain || metadata.debug_payload?.html || '';
    const emailSubject = draft.email_subject || '';

    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY || process.env.GEMINI_API_KEY;
    if (!apiKey) {
      return NextResponse.json({ error: "No se encuentra configurada la clave de API de Gemini en el servidor" }, { status: 500 });
    }

    let extractedData: {
      clientName?: string;
      nit?: string;
      address?: string;
      deliveryDate?: string;
      purchaseOrder?: string;
      items: Array<{ 
        name: string; 
        quantity: number; 
        unit?: string; 
        observations?: string; 
        source_attachment_name?: string; 
        purchase_order?: string; 
        attachment_index?: number;
      }>;
    } = { items: [] };

    let parsedSuccessfully = false;

    const attachmentsList: Array<{ url: string; name: string }> = [];
    if (Array.isArray(reqAtts) && reqAtts.length > 0) {
      reqAtts.forEach((att: any) => {
        if (att && att.url) attachmentsList.push({ url: att.url, name: att.name || 'documento.xlsx' });
      });
    } else if (metadata.attachments && Array.isArray(metadata.attachments) && metadata.attachments.length > 0) {
      metadata.attachments.forEach((att: any) => {
        if (att && att.url) attachmentsList.push({ url: att.url, name: att.name || 'documento.xlsx' });
      });
    } else if (attachmentUrl) {
      attachmentsList.push({ url: attachmentUrl, name: attachmentName });
    }

    if (attachmentsList.length === 0 && Array.isArray(rawItems)) {
      rawItems.forEach((it: any) => {
        if (it?.attachmentUrl && !attachmentsList.some(a => a.url === it.attachmentUrl)) {
          attachmentsList.push({ url: it.attachmentUrl, name: it.attachmentName || 'documento.xlsx' });
        }
      });
    }

    // 1. Process each attachment with Gemini Multimodal / Structured LLM Engine
    for (let attIdx = 0; attIdx < attachmentsList.length; attIdx++) {
      const att = attachmentsList[attIdx];
      try {
        const fileRes = await fetch(att.url);
        if (!fileRes.ok) continue;

        const fileBuf = await fileRes.arrayBuffer();
        const ext = (att.name || '').split('.').pop()?.toLowerCase() || '';

        if (isSpreadsheetFile(att.name)) {
          const workbook = XLSX.read(fileBuf, { type: 'array' });
          let csvContent = "";
          workbook.SheetNames.forEach(sheetName => {
            csvContent += `\n--- Hoja: ${sheetName} ---\n`;
            csvContent += XLSX.utils.sheet_to_csv(workbook.Sheets[sheetName]);
          });

          const prompt = `Eres un asistente experto en logística para FruFresco.
${buildBogotaCalendarContext()}
Analiza este archivo Excel adjunto ("${att.name}") y extrae la orden de compra de alimentos (Fruver y abarrotes).

TAREA:
1. Identifica el nombre o razón social del CLIENTE comprador principal en "clientName" (frecuentemente en encabezado o sucursal matriz).
2. Identifica si hay un número de NIT o Cédula en "nit".
3. Identifica la DIRECCIÓN de entrega o envío en "address".
4. Identifica la FECHA DE ENTREGA principal en "deliveryDate".
5. Identifica el NÚMERO DE ORDEN DE COMPRA (OC / OP / SOLPED / Pedido) en "purchaseOrder".
6. Extrae todos los productos solicitados en "items":
   - "name": Nombre comercial del producto en español limpio (ej. "AGUACATE", "AJO", "APIO", "BANANO CRIOLLO", "CEBOLLA CABEZONA BLANCA", "CILANTRO"). NUNCA uses códigos numéricos (como columnas PLU, ID, CÓDIGO o EAN) como el nombre del producto; extrae SIEMPRE la descripción o nombre en español del alimento.
   - "quantity": Cantidad numérica mayor a cero (ej. 4, 0.5, 70, 6). Si hay columnas para una sede o destino específico (ej. "JARDIN RICAURTE"), toma la cantidad indicada para ese destino.
   - "unit": Unidad de medida o presentación exacta (ej. "KG", "UND", "UNIDAD", "KILO", "BOLSA", "LBS", etc.).
   - "observations": Cualquier nota de especificación, calidad, corte, madurez, código PLU/código del cliente o entrega diferida.

REGLAS CRÍTICAS:
- Devuelve ÚNICAMENTE un objeto JSON puro. Sin texto extra, sin bloques de código markdown.
- Las cantidades deben ser números.
- Ignora filas de totales, resúmenes o productos con cantidad 0 o vacía.

FORMATO DE RESPUESTA ESPERADO:
{
  "clientName": "...",
  "nit": "...",
  "address": "...",
  "deliveryDate": "...",
  "purchaseOrder": "...",
  "items": [
    { "name": "AGUACATE", "quantity": 4, "unit": "KILO", "observations": "PLU 33" }
  ]
}

CONTENIDO DEL ARCHIVO EXCEL EN FORMATO CSV:
${csvContent}`;

          const { extractedItems: progItems } = parseSpreadsheetWorkbook(workbook, XLSX);
          const gJson = await fetchGeminiExtraction(apiKey, prompt);

          if (gJson) {
            if (!extractedData.clientName && gJson.clientName) extractedData.clientName = gJson.clientName;
            if (!extractedData.nit && gJson.nit) extractedData.nit = gJson.nit;
            if (!extractedData.address && gJson.address) extractedData.address = gJson.address;
            if (!extractedData.deliveryDate && gJson.deliveryDate) extractedData.deliveryDate = gJson.deliveryDate;
            if (!extractedData.purchaseOrder && gJson.purchaseOrder) extractedData.purchaseOrder = gJson.purchaseOrder;
          }

          // SOBERANÍA DEL MOTOR TABULAR DETERMINISTA (Escenario 433 SDD):
          // Si el parser tabular matemático extrajo ítems con cantidad (> 0), esa es la fuente canónica e inmutable.
          if (progItems && progItems.length > 0) {
            progItems.forEach((it: any) => {
              extractedData.items.push({
                name: it.originalName,
                quantity: it.quantity,
                unit: it.unit || '',
                observations: it.observations || '',
                source_attachment_name: att.name,
                purchase_order: gJson?.purchaseOrder || undefined,
                attachment_index: attIdx
              });
              parsedSuccessfully = true;
            });
          } else if (gJson && Array.isArray(gJson.items) && gJson.items.length > 0) {
            gJson.items.forEach((it: any) => {
              if (it && it.name && !isNaN(Number(it.quantity)) && Number(it.quantity) > 0) {
                extractedData.items.push({
                  name: String(it.name).trim(),
                  quantity: Number(it.quantity),
                  unit: it.unit || 'Kg',
                  observations: it.observations || '',
                  source_attachment_name: att.name,
                  purchase_order: gJson.purchaseOrder || undefined,
                  attachment_index: attIdx
                });
                parsedSuccessfully = true;
              }
            });
          }
        } else if (ext === 'pdf' || ['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
          const base64 = Buffer.from(fileBuf).toString('base64');
          const mimeType = ext === 'pdf' ? 'application/pdf' : `image/${ext === 'jpg' ? 'jpeg' : ext}`;

          const prompt = `Eres un asistente experto en digitalización de órdenes de compra B2B de alimentos para FruFresco.
${buildBogotaCalendarContext()}
Analiza este documento adjunto ("${att.name}") y extrae la orden de compra en formato JSON estricto:
- clientName: Razón social del cliente o empresa compradora matriz.
- nit: NIT o documento de identificación fiscal.
- address: Dirección de entrega completa.
- deliveryDate: Fecha de entrega solicitada (formato YYYY-MM-DD o DD/MM/YYYY).
- purchaseOrder: Número de orden de compra (OC, OCC, OP, SOLPED, Pedido N°) si está presente en la cabecera o recuadro de 'Orden de Compra'.
- items: Lista de productos ordenados. Ignora filas con cantidad 0 o vacías.
Cada item debe tener:
  * name: Nombre comercial del producto limpio en español. NUNCA uses códigos PLU o IDs como nombre.
  * quantity: Número decimal o entero mayor a cero.
  * unit: Unidad de medida (Kg, Uds, Atado, Bandeja, etc.).
  * observations: Notas, especificaciones (madurez, corte, calibre) si existen.

Responde ÚNICAMENTE en JSON válido:
{
  "clientName": "...",
  "nit": "...",
  "address": "...",
  "deliveryDate": "...",
  "purchaseOrder": "...",
  "items": [
    { "name": "...", "quantity": 10, "unit": "Kg", "observations": "..." }
  ]
}`;

          const gJson = await fetchGeminiExtraction(apiKey, prompt, base64, mimeType);
          if (gJson && Array.isArray(gJson.items) && gJson.items.length > 0) {
            if (!extractedData.clientName && gJson.clientName) extractedData.clientName = gJson.clientName;
            if (!extractedData.nit && gJson.nit) extractedData.nit = gJson.nit;
            if (!extractedData.address && gJson.address) extractedData.address = gJson.address;
            if (!extractedData.deliveryDate && gJson.deliveryDate) extractedData.deliveryDate = gJson.deliveryDate;
            if (!extractedData.purchaseOrder && gJson.purchaseOrder) extractedData.purchaseOrder = gJson.purchaseOrder;

            gJson.items.forEach((it: any) => {
              if (it && it.name && !isNaN(Number(it.quantity)) && Number(it.quantity) > 0) {
                extractedData.items.push({
                  name: String(it.name).trim(),
                  quantity: Number(it.quantity),
                  unit: it.unit || 'Kg',
                  observations: it.observations || '',
                  source_attachment_name: att.name,
                  purchase_order: gJson.purchaseOrder || undefined,
                  attachment_index: attIdx
                });
                parsedSuccessfully = true;
              }
            });
          }
        }
      } catch (attErr) {
        console.warn(`[reparse-draft] Error procesando adjunto ${att.name}:`, attErr);
      }
    }

    // 2. Fallback con texto del correo o cuerpo si no hubo adjunto o falló
    if (!parsedSuccessfully) {
      if (!emailBodyText && !emailSubject) {
        return NextResponse.json({ 
          error: "Este borrador no tiene archivos adjuntos ni texto en el cuerpo para procesar con IA." 
        }, { status: 400 });
      }

      const textPrompt = `Eres un experto en digitalización de órdenes de compra B2B de alimentos para FruFresco.
${buildBogotaCalendarContext()}

ASUNTO DEL CORREO: "${emailSubject}"

CUERPO / TEXTO DEL PEDIDO:
"""
${emailBodyText}
"""

Extrae la información en formato JSON estricto:
- clientName: Razón social o nombre comercial del cliente comprador. Revisa firmas y pie de página.
- nit: NIT o documento fiscal si está presente.
- address: Dirección física de entrega limpia.
- deliveryDate: Fecha de entrega solicitada (formato YYYY-MM-DD o DD/MM/YYYY).
- purchaseOrder: Número de orden de compra o pedido si existe.
- items: Lista de productos solicitados con cantidad mayor a cero.
Cada item debe tener:
  * name: Nombre comercial del producto limpio en español.
  * quantity: Número decimal o entero mayor a cero.
  * unit: Unidad de medida (Kg, Uds, Atado, Bandeja, etc.).
  * observations: Notas o especificaciones de calidad si existen.

Responde ÚNICAMENTE en JSON válido con el siguiente esquema:
{
  "clientName": "...",
  "nit": "...",
  "address": "...",
  "deliveryDate": "...",
  "purchaseOrder": "...",
  "items": [
    { "name": "...", "quantity": 10, "unit": "Kg", "observations": "..." }
  ]
}`;

      const textJson = await fetchGeminiExtraction(apiKey, textPrompt);
      if (textJson && Array.isArray(textJson.items)) {
        extractedData = textJson;
        parsedSuccessfully = true;
      }
    }

    // Load active products catalog (paginated >1000) & product_conversions for automatic accounting_id/SKU matching
    const productCatalog: any[] = [];
    const pageSize = 1000;
    let page = 0;
    let hasMore = true;
    while (hasMore) {
      const from = page * pageSize;
      const to = from + pageSize - 1;
      const { data: chunk } = await supabase
        .from('products')
        .select('id, name, category, accounting_id, sku, unit_of_measure, weight_kg, options_config')
        .eq('is_active', true)
        .range(from, to);
      if (chunk && chunk.length > 0) {
        productCatalog.push(...chunk);
        hasMore = chunk.length === pageSize;
        page++;
      } else {
        hasMore = false;
      }
    }
    const { data: allConversions } = await supabase
      .from('product_conversions')
      .select('product_id, from_unit, to_unit, conversion_factor');
    const conversionsList = allConversions || [];

    // Load client exceptions / nicknames memory if profile is assigned
    let learnedMemory: any[] = [];
    if (draft.profile_id) {
      try {
        const [nicknamesRes, docMemRes] = await Promise.all([
          supabase
            .from('product_nicknames')
            .select('*')
            .eq('customer_id', draft.profile_id),
          supabase
            .from('document_learning_memory')
            .select('*')
            .eq('client_id', draft.profile_id)
        ]);
        if (nicknamesRes.data) learnedMemory.push(...nicknamesRes.data);
        if (docMemRes.data) learnedMemory.push(...docMemRes.data);
      } catch (memErr) {
        console.warn('[reparse-draft] Error cargando memoria histórica:', memErr);
      }
    }

    const productCatalogById = new Map((productCatalog || []).map((p: any) => [p.id, p]));
    let activeAliases: Record<string, string> = {};
    try {
      const { data: aliasSetting } = await supabase
        .from('app_settings')
        .select('value')
        .eq('key', 'ai_product_aliases')
        .maybeSingle();
      if (aliasSetting?.value) {
        const rawAliases = typeof aliasSetting.value === 'string'
          ? JSON.parse(aliasSetting.value)
          : aliasSetting.value;
        activeAliases = normalizeAliasesMap(rawAliases);
      }
    } catch (aliasErr) {
      console.warn('[reparse-draft] Error cargando ai_product_aliases:', aliasErr);
    }

    let cleanItems = (extractedData.items || []).filter(it => it.quantity > 0).map(it => {
      const itName = it.name.trim();
      const explicitAccId = (it as any).plu || (it as any).accounting_id || (it as any).code || null;
      const baseMatch = findBestProductMatchDetails(itName, productCatalog, learnedMemory, explicitAccId);
      const aliasTargetId =
        !explicitAccId && baseMatch.matchSource !== 'MEMORY' && !/Identificador contable/i.test(baseMatch.matchReason)
          ? activeAliases[normalizeAliasKey(itName)]
          : null;
      const aliasProd = aliasTargetId ? productCatalogById.get(aliasTargetId) : null;
      const matchResult = aliasProd
        ? {
            product: aliasProd,
            confidence: 'HIGH' as const,
            confidenceScore: 100,
            matchSource: 'MEMORY' as const,
            matchReason: 'Alias global confirmado',
          }
        : baseMatch;
      const matchedProd = matchResult.product;
      const rawDocUnit = it.unit && String(it.unit).trim() !== '' ? String(it.unit).trim() : null;
      const prodConversions = matchedProd
        ? conversionsList.filter((c: any) => c.product_id === matchedProd.id)
        : [];

      const conv = resolveCanonicalConversion({
        rawName: itName,
        rawDocumentUnit: rawDocUnit,
        currentUnit: rawDocUnit || undefined,
        observations: it.observations || '',
        quantity: Number(it.quantity),
        product: matchedProd,
        productConversions: prodConversions,
      });

      return {
        originalName: itName,
        name: matchedProd ? matchedProd.name : itName,
        rawDocumentUnit: conv.rawDocumentUnit,
        originalQuantity: conv.originalQty,
        originalUnit: conv.originalUnit,
        quantity: conv.billingQty,
        conversion_factor: 1,
        unit: conv.billingUnit,
        _conversionApplied: true,
        needsUnitReview: Boolean(conv.needsUnitReview),
        unitReviewReason: conv.unitReviewReason || null,
        reviewPackWeightKg: conv.reviewPackWeightKg ?? null,
        unitReviewConfirmed: false,
        matched_product_id: matchedProd ? matchedProd.id : null,
        confidenceScore: matchResult.confidenceScore,
        confidence: matchResult.confidence,
        matchSource: matchResult.matchSource,
        matchReason: matchResult.matchReason,
        observations: it.observations || '',
        searchQuery: itName,
        skuQuery: matchedProd ? matchedProd.id : '',
        isConfirmed: !!matchedProd,
        source_attachment_name: (it as any).source_attachment_name,
        purchase_order: (it as any).purchase_order,
        attachment_index: (it as any).attachment_index
      };
    });

    // Deduplicador Anti-Espejo en reparse-draft:
    if (attachmentsList.length > 1) {
      const itemsPerAtt: { [key: number]: any[] } = {};
      cleanItems.forEach(it => {
        const idx = (it as any).attachment_index ?? 0;
        if (!itemsPerAtt[idx]) itemsPerAtt[idx] = [];
        itemsPerAtt[idx].push(it);
      });
      const indices = Object.keys(itemsPerAtt);
      if (indices.length > 1) {
        const firstList = itemsPerAtt[Number(indices[0])] || [];
        const isMirror = firstList.length > 0 && indices.slice(1).every(idx => {
          const currentList = itemsPerAtt[Number(idx)] || [];
          if (currentList.length !== firstList.length) return false;
          return currentList.every((ci, i) => {
            const fi = firstList[i];
            return fi && String(fi.name).toLowerCase().trim() === String(ci.name).toLowerCase().trim() && Number(fi.quantity) === Number(ci.quantity);
          });
        });
        if (isMirror) {
          console.log(`[reparse-draft] Anti-Espejo activado: ${indices.length} adjuntos generaron la misma lista de ${firstList.length} productos. Se preserva una sola copia.`);
          cleanItems = firstList;
        }
      }
    }

    // Update metadata
    metadata.isMetadata = true;
    if (extractedData.clientName) metadata.clientInDocument = extractedData.clientName;
    if (extractedData.nit) metadata.nit = extractedData.nit;
    if (extractedData.address) metadata.address = extractedData.address;

    const refDate = draft.created_at ? new Date(draft.created_at) : new Date();
    const todayBogotaStr = getBogotaDateString(refDate);
    const cleanBody = stripQuotedEmailHistory(String(draft.email_body || ''));
    const combinedText = `${draft.email_subject || ''}\n${cleanBody}`;
    const hasNumeric = hasExplicitNumericDate(draft.email_subject || '') || hasExplicitNumericDate(cleanBody);
    const relMatch = hasNumeric ? null : resolveExplicitRelativeDeliveryDate(combinedText, refDate);
    const explicitSameDay = Boolean(relMatch?.isSameDay) || /\b(para\s+hoy|entrega\s+hoy|mismo\s+d[ií]a|hoy\s+mismo|despacho\s+hoy)\b/i.test(combinedText);
    if (relMatch && (!relMatch.isSameDay || explicitSameDay)) {
      metadata.deliveryDate = relMatch.date;
      metadata.deliveryDateSourcePhrase = relMatch.matchedPhrase;
    } else if (extractedData.deliveryDate && /^\d{4}-\d{2}-\d{2}$/.test(String(extractedData.deliveryDate).trim())) {
      const cleanD = String(extractedData.deliveryDate).trim();
      if (cleanD > todayBogotaStr || (cleanD === todayBogotaStr && explicitSameDay)) {
        metadata.deliveryDate = cleanD;
      }
    }
    
    const resolvedPo = extractedData.purchaseOrder
      || (cleanItems.find(it => it.purchase_order)?.purchase_order)
      || extractPurchaseOrderFromText(draft.email_subject || '')
      || extractPurchaseOrderFromText(draft.email_body || '')
      || null;

    if (resolvedPo) {
      metadata.purchaseOrder = resolvedPo;
      metadata.purchase_order = resolvedPo;
      metadata.poNumber = resolvedPo;
    }

    if (attachmentsList.length > 0) {
      metadata.attachments = attachmentsList.map((att: any, attIdx: number) => ({
        ...att,
        items: cleanItems.filter(ci => ci.attachment_index === attIdx || ci.source_attachment_name === att.name)
      }));
      metadata.attachmentUrl = attachmentsList[0].url;
      metadata.attachmentName = attachmentsList[0].name;
    }

    const finalExtracted = [metadata, ...cleanItems];
    await supabase.from('order_drafts').update({
      client_detected_name: metadata.clientInDocument || draft.client_detected_name,
      extracted_items: finalExtracted
    }).eq('id', draftId);

    return NextResponse.json({
      success: true,
      clientName: metadata.clientInDocument,
      nit: metadata.nit,
      address: metadata.address,
      deliveryDate: metadata.deliveryDate || null,
      items: cleanItems
    });

  } catch (error: any) {
    console.error("[reparse-draft error]:", error);
    return NextResponse.json({ error: error.message || "Failed to re-parse draft" }, { status: 500 });
  }
}
