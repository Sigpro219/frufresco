import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase';
import { extractCommercialProposalAI, parseExcelPriceProposal } from '@/lib/commercial/commercial-parser-engine';
import { findBestProductMatchDetails, sanitizeDocText } from '@/lib/orders/order-parser-engine';
import { GENERAL_INSTITUCIONAL_ID } from '@/lib/pricingUtils';
import * as XLSX from 'xlsx';
import { isSpreadsheetFile } from '@/lib/spreadsheets';
import { getBogotaDateString } from '@/lib/dateUtils';
import { verifyStaffRequest } from '@/lib/auth/verifyStaffBearer';

export const maxDuration = 60;
export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  try {
    const supabaseAdmin = createAdminClient();
    const auth = await verifyStaffRequest(req, supabaseAdmin);
    if (!auth.ok) {
      return NextResponse.json({ error: auth.error }, { status: auth.status });
    }
    const formData = await req.formData();
    
    const file = formData.get('file') as File | null;
    const clientProfileId = (formData.get('clientProfileId') as string) || null;
    const mode = (formData.get('mode') as string) || 'ai'; // 'ai' | 'standard'
    const rawTextInput = (formData.get('text') as string) || '';

    if (!file && !rawTextInput) {
      return NextResponse.json(
        { error: 'Debes proporcionar un archivo (Excel, CSV, PDF) o texto de lista de precios.' },
        { status: 400 }
      );
    }

    let rawExtractedItems: Array<{
      client_product_name: string;
      accounting_id?: string;
      client_proposed_price: number;
      unit: string;
    }> = [];

    let modelUsed: string | undefined = undefined;
    let detectedClientName = '';
    let validityStart = getBogotaDateString();
    let validityEnd = '';

    const apiKey = process.env.GOOGLE_GENERATIVE_AI_API_KEY || '';

    if (file) {
      const fileName = (file.name || '').toLowerCase();
      const fileType = (file.type || '').toLowerCase();
      const arrayBuffer = await file.arrayBuffer();
      const buffer = Buffer.from(arrayBuffer);

      const isExcelOrCsv = isSpreadsheetFile(fileName, fileType);

      const isPdf = fileName.endsWith('.pdf') || fileType.includes('pdf');

      if (isExcelOrCsv) {
        // Modo Rápido: Parser programático de Excel/CSV en <10ms
        try {
          const parsed = parseExcelPriceProposal(buffer);
          if (parsed && parsed.length > 0) {
            rawExtractedItems = parsed.map(it => ({
              client_product_name: it.client_product_name,
              accounting_id: it.accounting_id,
              client_proposed_price: it.client_proposed_price,
              unit: it.unit || 'Kg',
            }));
            modelUsed = mode === 'standard' ? 'Directo Excel' : 'Asistente IA (Pre-procesado XLSX Rápido)';
          }
        } catch (err: any) {
          console.warn('[Digest Agreement File] Standard parser error, falling back to AI:', err);
        }
      }

      // Si es PDF, o modo AI, o el parser standard retornó 0 ítems
      if (rawExtractedItems.length === 0) {
        if (isPdf) {
          const base64Data = buffer.toString('base64');
          const aiResult = await extractCommercialProposalAI(
            apiKey,
            `Lista de Precios Cliente: ${file.name}`,
            'Analiza esta lista de precios aprobada enviada por el cliente y extrae todos los productos con su precio acordado y unidad de medida.',
            base64Data,
            'application/pdf'
          );

          detectedClientName = aiResult.client_name || '';
          if (aiResult.validity_start) validityStart = aiResult.validity_start;
          if (aiResult.validity_end) validityEnd = aiResult.validity_end;
          modelUsed = aiResult._modelUsed || 'Gemini 3.8 Flash';

          rawExtractedItems = (aiResult.items || []).map(it => ({
            client_product_name: it.client_product_name || (it as any).product_name || '',
            accounting_id: it.accounting_id,
            client_proposed_price: Number(it.client_proposed_price) || 0,
            unit: it.unit || 'Kg',
          }));
        } else if (isExcelOrCsv) {
          // Extraer texto de la hoja Excel para pasarlo a Gemini Flash
          try {
            const workbook = XLSX.read(buffer, { type: 'buffer' });
            let sheetText = '';
            for (const sheetName of workbook.SheetNames) {
              const ws = workbook.Sheets[sheetName];
              const csv = XLSX.utils.sheet_to_csv(ws);
              sheetText += `\n--- HOJA: ${sheetName} ---\n${csv}`;
            }

            const aiResult = await extractCommercialProposalAI(
              apiKey,
              `Lista de Precios Excel/CSV: ${file.name}`,
              sheetText.slice(0, 100000), // safe limit for prompt
              undefined,
              'text/plain'
            );

            detectedClientName = aiResult.client_name || '';
            if (aiResult.validity_start) validityStart = aiResult.validity_start;
            if (aiResult.validity_end) validityEnd = aiResult.validity_end;
            modelUsed = aiResult._modelUsed || 'Gemini 3.8 Flash';

            rawExtractedItems = (aiResult.items || []).map(it => ({
              client_product_name: it.client_product_name || (it as any).product_name || '',
              accounting_id: it.accounting_id,
              client_proposed_price: Number(it.client_proposed_price) || 0,
              unit: it.unit || 'Kg',
            }));
          } catch (aiErr: any) {
            console.warn('[Digest Agreement File] AI Excel extraction failed, attempting fallback parser:', aiErr);
            const parsed = parseExcelPriceProposal(buffer);
            rawExtractedItems = parsed.map(it => ({
              client_product_name: it.client_product_name,
              accounting_id: it.accounting_id,
              client_proposed_price: it.client_proposed_price,
              unit: it.unit || 'Kg',
            }));
            modelUsed = 'Standard XLSX Parser (Fallback)';
          }
        }
      }
    } else if (rawTextInput.trim().length > 0) {
      // Texto libre pegado por el usuario
      const aiResult = await extractCommercialProposalAI(
        apiKey,
        'Lista de Precios Texto Libre',
        rawTextInput,
        undefined,
        'text/plain'
      );

      detectedClientName = aiResult.client_name || '';
      if (aiResult.validity_start) validityStart = aiResult.validity_start;
      if (aiResult.validity_end) validityEnd = aiResult.validity_end;
      modelUsed = aiResult._modelUsed || 'Gemini 3.8 Flash';

      rawExtractedItems = (aiResult.items || []).map(it => ({
        client_product_name: it.client_product_name || (it as any).product_name || '',
        accounting_id: it.accounting_id,
        client_proposed_price: Number(it.client_proposed_price) || 0,
        unit: it.unit || 'Kg',
      }));
    }

    if (rawExtractedItems.length === 0) {
      return NextResponse.json(
        { error: 'No se pudieron identificar productos con precio mayor a cero en el documento suministrado.' },
        { status: 422 }
      );
    }

    // 1. Obtener catálogo maestro de productos COMPLETO con paginación exhaustiva (sin límite de 1000 filas)
    const catalog: any[] = [];
    let page = 0;
    const pageSize = 1000;
    let hasMore = true;

    while (hasMore) {
      const from = page * pageSize;
      const to = from + pageSize - 1;
      const { data: batch, error: prodErr } = await supabaseAdmin
        .from('products')
        .select('id, sku, accounting_id, name, unit_of_measure, is_active, iva_rate, category')
        .range(from, to);

      if (prodErr) {
        console.error('[Digest Agreement File] Error fetching paginated products:', prodErr);
        throw prodErr;
      }

      if (batch && batch.length > 0) {
        catalog.push(...batch);
        if (batch.length < pageSize) {
          hasMore = false;
        } else {
          page++;
        }
      } else {
        hasMore = false;
      }
    }

    // 2. Obtener precios del Modelo General Institucional
    let generalPricesMap: Record<string, number> = {};
    try {
      const { data: pmpData } = await supabaseAdmin
        .from('pricing_model_prices')
        .select('product_id, price')
        .eq('model_id', GENERAL_INSTITUCIONAL_ID);

      (pmpData || []).forEach((row: any) => {
        generalPricesMap[row.product_id] = Number(row.price) || 0;
      });
    } catch (err) {
      console.warn('[Digest Agreement File] Error fetching General Institucional prices:', err);
    }

    // 3. Obtener matriz de costos
    let costMatrixMap: Record<string, number> = {};
    try {
      const { data: costs } = await supabaseAdmin
        .from('commercial_cost_matrix')
        .select('product_id, manual_cost');
      (costs || []).forEach((c: any) => {
        costMatrixMap[c.product_id] = Number(c.manual_cost) || 0;
      });
    } catch (err) {
      console.warn('[Digest Agreement File] Error fetching cost matrix:', err);
    }

    // 4. Memoria de auto-aprendizaje del cliente
    let clientLearnedMap: Record<string, string> = {};
    if (clientProfileId) {
      try {
        const { data: memories } = await supabaseAdmin
          .from('document_learning_memory')
          .select('normalized_text, matched_product_id')
          .eq('client_id', clientProfileId);

        (memories || []).forEach((m: any) => {
          if (m.normalized_text && m.matched_product_id) {
            clientLearnedMap[m.normalized_text] = m.matched_product_id;
          }
        });
      } catch (err) {
        console.warn('[Digest Agreement File] Error fetching learning memory:', err);
      }
    }

    // 5. Helper de Normalización Robusta y Pre-indexación O(1)
    const normalizeFruFresco = (str: string): string => {
      return (str || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    };

    const stripUnits = (s: string) =>
      s
        .replace(/\b\d+(?:[\.,]\d+)?\s*(?:kg|kls?|kilos?|g|gr|grs|gramos?|lbs?|libras?|unidades?|uds?|unds?|paquetes?|atados?|litros?|lt)\b/gi, '')
        .replace(/\b(?:kg|kls?|kilos?|g|gr|grs|gramos?|lbs?|libras?|unidades?|uds?|unds?|paquetes?|atados?|litros?|lt)\b/gi, '')
        .replace(/\s+/g, ' ')
        .trim();

    // Mapas O(1) para resolución instantánea sin escaneo cuadrático
    const normMap = new Map<string, any>();
    const strippedMap = new Map<string, any>();
    const accIdMap = new Map<string, any>();
    const skuMap = new Map<string, any>();

    const indexedCatalog = catalog.map((p: any) => {
      const pNorm = normalizeFruFresco(p.name);
      const pStripped = stripUnits(pNorm);
      const pAccStr = p.accounting_id !== null && p.accounting_id !== undefined ? String(p.accounting_id).trim() : '';
      const pSkuStr = (p.sku || '').toLowerCase().trim();

      if (pNorm && !normMap.has(pNorm)) normMap.set(pNorm, p);
      if (pStripped && pStripped.length >= 3 && !strippedMap.has(pStripped)) strippedMap.set(pStripped, p);
      if (pAccStr && !accIdMap.has(pAccStr)) accIdMap.set(pAccStr, p);
      if (pSkuStr && !skuMap.has(pSkuStr)) skuMap.set(pSkuStr, p);

      return {
        ...p,
        _norm: pNorm,
        _stripped: pStripped
      };
    });

    // 6. Emparejamiento Semántico y Cálculo Financiero Fila por Fila (Paridad SDD Módulo de Pedidos)
    let matchedCount = 0;
    let unmatchedCount = 0;
    let inactiveCount = 0;
    let totalMarginSum = 0;
    let totalSubtotal = 0;

    const reconciledItems = rawExtractedItems.map((rawItem) => {
      const rawName = (rawItem.client_product_name || '').trim();
      const rawPrice = Number(rawItem.client_proposed_price) || 0;
      const rawUnit = (rawItem.unit || 'Kg').trim();
      const rawAccId = (rawItem.accounting_id || '').trim();

      const normalizedName = normalizeFruFresco(rawName);
      let matchedProd: any = null;
      let matchConfidence: 'high' | 'medium' | 'low' | 'unmatched' = 'unmatched';

      // Capa 1 (Soberanía Absoluta): Coincidencia O(1) por Código Contable (#ID) o SKU explícito
      const cleanAccId = rawAccId ? rawAccId.replace(/[^0-9a-zA-Z_-]/g, '').trim() : '';
      const isExplicitNumericAccId = Boolean(cleanAccId && /^\d+$/.test(cleanAccId));
      if (cleanAccId) {
        const numericNormalizedId = isExplicitNumericAccId ? String(Number(cleanAccId)) : '';
        matchedProd =
          accIdMap.get(cleanAccId) ||
          (numericNormalizedId ? accIdMap.get(numericNormalizedId) : undefined) ||
          skuMap.get(cleanAccId.toLowerCase());
        if (matchedProd) matchConfidence = 'high';
      }

      // Capa 2: Extracción de ID embebido en el nombre del documento (ej. "Tomate #1504", "(ID: 1504)", "149 - Papa")
      if (!matchedProd && !isExplicitNumericAccId && rawName) {
        const embeddedIdMatch =
          rawName.match(/(?:#|id[:\s]*|c[oó]d(?:igo)?[:\s]*)(\d+)/i) ||
          rawName.match(/^\s*(\d{1,6})\s*[-–—:|]\s*(?=[a-zA-ZáéíóúñÁÉÍÓÚÑ])/);
        if (embeddedIdMatch && embeddedIdMatch[1]) {
          const embId = String(Number(embeddedIdMatch[1]));
          matchedProd = accIdMap.get(embeddedIdMatch[1]) || accIdMap.get(embId);
          if (matchedProd) matchConfidence = 'high';
        }
      }

      // Regla Anti-Adivinanza (Escenario 515): Si venía un accounting_id numérico explícito que NO existe en catálogo, NO adivinar por nombre
      if (!matchedProd && !isExplicitNumericAccId) {
        // Capa 3: Memoria de auto-aprendizaje histórico del cliente
        if (clientLearnedMap[normalizedName]) {
          const learnedId = clientLearnedMap[normalizedName];
          matchedProd = catalog.find((p: any) => p.id === learnedId);
          if (matchedProd) matchConfidence = 'high';
        }

        // Capa 4: Coincidencia EXACTA O(1) Normalizada (insensible a tildes, mayúsculas, signos)
        if (!matchedProd && normalizedName) {
          matchedProd = normMap.get(normalizedName);
          if (matchedProd) matchConfidence = 'high';
        }

        // Capa 5: Coincidencia O(1) sin unidades ni presentaciones (ej. "kg", "gr", "1000g", "und", "paquete")
        if (!matchedProd && normalizedName) {
          const strippedDoc = stripUnits(normalizedName);
          if (strippedDoc && strippedDoc.length >= 3) {
            matchedProd = strippedMap.get(strippedDoc);
            if (matchedProd) matchConfidence = 'high';
          }
        }

        // Capa 6: Coincidencia por Tokens (Fuzzy / Token Inclusivity) & Motor Central (umbral estricto >= 70)
        if (!matchedProd && rawName) {
          const matchDetails = findBestProductMatchDetails(rawName, indexedCatalog, [], rawAccId);
          if (matchDetails.product && matchDetails.confidenceScore >= 70) {
            matchedProd = matchDetails.product;
            matchConfidence = matchDetails.confidence === 'HIGH' ? 'high' : 'medium';
          }
        }
      }

      // Cálculo de Costos y Márgenes
      const costBasis = matchedProd
        ? (costMatrixMap[matchedProd.id] || 0)
        : 0;

      let marginPercent = 0;
      if (rawPrice > 0 && costBasis > 0) {
        marginPercent = Math.round(((rawPrice - costBasis) / rawPrice) * 100);
      }

      const isInactive = matchedProd ? matchedProd.is_active === false : false;

      if (matchedProd) {
        matchedCount++;
        totalMarginSum += marginPercent;
        if (isInactive) inactiveCount++;
      } else {
        unmatchedCount++;
      }

      totalSubtotal += rawPrice;

      return {
        accounting_id: matchedProd
          ? (matchedProd.accounting_id ? String(matchedProd.accounting_id) : matchedProd.sku)
          : (rawAccId || ''),
        client_product_name: rawName,
        product_name: matchedProd ? matchedProd.name : rawName,
        unit: rawUnit || (matchedProd?.unit_of_measure || 'Kg'),
        unit_price: rawPrice,
        cost_basis: costBasis,
        margin_percent: marginPercent,
        iva_rate: matchedProd ? (matchedProd.iva_rate || 0) : 0,
        matched_product: matchedProd || null,
        confidence: matchConfidence,
        is_inactive: isInactive
      };
    });

    const avgMargin = matchedCount > 0 ? Math.round(totalMarginSum / matchedCount) : 0;

    return NextResponse.json({
      success: true,
      detectedClientName,
      validityStart,
      validityEnd,
      modelUsed: modelUsed || 'Gemini 3.8 Flash',
      items: reconciledItems,
      stats: {
        totalItems: reconciledItems.length,
        matchedCount,
        unmatchedCount,
        inactiveCount,
        avgMargin,
        totalSubtotal
      }
    });
  } catch (error: any) {
    console.error('[Digest Agreement File] Fatal error:', error);
    return NextResponse.json(
      { error: error.message || 'Error interno al procesar el archivo de acuerdo comercial.' },
      { status: 500 }
    );
  }
}
