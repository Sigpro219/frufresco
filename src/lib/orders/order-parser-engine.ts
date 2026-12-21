import { GoogleGenerativeAI } from '@google/generative-ai';
import {
  executeWithObsolescenceGuard,
  PRIMARY_AI_MODEL,
  CANONICAL_MODEL_CASCADE,
  getGeminiApiKey,
} from '@/lib/ai/aiModelConfig';
import { isValidPurchaseOrderCode } from '@/lib/orderDuplicates';
import { stemSpanishToken } from '@/lib/orders/ordersCopilotTools';

/**
 * Sanitizador de Texto Inteligente para OCR/PDF/Email
 * Normaliza caracteres homóglifos (ej. Beta 'Β' a 'B'), colapsa espacios por kerning y remueve tildes.
 */
export function sanitizeDocText(text: string): string {
  if (!text) return '';
  // Reparar mojibake frecuente UTF-8 interpretado como Latin1 (ej. "BRETAÃ'A" -> "BRETANA")
  let fixed = text
    .replace(/Ã[±'\u2018\u2019`]/g, 'n')
    .replace(/Ã\x81|Ã¡/g, 'a')
    .replace(/Ã\x89|Ã©/g, 'e')
    .replace(/Ã\x8d|Ã­/g, 'i')
    .replace(/Ã\x93|Ã³/g, 'o')
    .replace(/Ã\x9a|Ãº|Ã¼|Ã\x9c/g, 'u');
  let str = fixed.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  // Normalizar la Beta griega 'Β' (914) y 'β' (946) a 'B' / 'b' latina
  str = str.replace(/\u0392/g, 'B').replace(/\u03B2/g, 'b');
  let lower = str.toLowerCase().trim();
  // Arreglo de palabras fragmentadas comunes por kerning de impresoras PDF
  lower = lower.replace(/\ba\s+gua\s+cates?\b/gi, 'aguacate');
  lower = lower.replace(/\barra\s+cacha\b/gi, 'arracacha');
  lower = lower.replace(/\bc\s+e\s+b\s+o\s+l\s+l\s+a\b/gi, 'cebolla');
  lower = lower.replace(/\bt\s+o\s+m\s+a\s+t\s+e\b/gi, 'tomate');
  lower = lower.replace(/\bp\s+a\s+p\s+a\b/gi, 'papa');
  lower = lower.replace(/\bl\s+i\s+m\s+o\s+n\b/gi, 'limon');
  lower = lower.replace(/\bn\s+a\s+r\s+a\s+n\s+j\s+a\b/gi, 'naranja');
  lower = lower.replace(/\bp\s+l\s+a\s+t\s+a\s+n\s+o\b/gi, 'platano');
  lower = lower.replace(/\bc\s+o\s+l\s+s\s+u\s+b\s+s\s+i\s+d\s+i\s+o\b/gi, 'colsubsidio');
  return lower.replace(/\s+/g, ' ');
}

/**
 * Extractor IA con Gobernanza Central y Centinela de Obsolescencia Poka-Yoke
 */
export interface FetchGeminiExtractionOptions {
  cascade?: readonly string[];
  maxOutputTokens?: number;
  responseSchema?: Record<string, unknown>;
  deadlineMs?: number;
  moduleName?: string;
  operationName?: string;
}

export function buildGeminiGenerationConfig(
  modelName: string,
  options?: FetchGeminiExtractionOptions
): Record<string, unknown> {
  return {
    temperature: 0.1,
    responseMimeType: 'application/json',
    ...(options?.maxOutputTokens ? { maxOutputTokens: options.maxOutputTokens } : {}),
    ...(options?.responseSchema ? { responseSchema: options.responseSchema } : {}),
    ...(!modelName.includes('lite') && (modelName.includes('3.5-flash') || modelName.includes('flash-latest'))
      ? { thinkingConfig: { thinkingBudget: 0 } }
      : {}),
  };
}

export async function fetchGeminiExtraction(
  apiKey: string,
  prompt: string,
  base64Data?: string,
  mimeType: string = 'application/pdf',
  timeoutMs: number = 90000,
  options?: FetchGeminiExtractionOptions
): Promise<any> {
  const resolvedApiKey = apiKey?.trim() || getGeminiApiKey();

  const parts: any[] = [];
  if (base64Data && base64Data.trim().length > 0) {
    parts.push({
      inline_data: {
        mime_type: mimeType,
        data: base64Data.trim()
      }
    });
  }
  parts.push({ text: prompt });

  let successfulModelUsed = PRIMARY_AI_MODEL;

  const extractionResult = await executeWithObsolescenceGuard(
    async (modelName: string, keyToUse: string, signal?: AbortSignal) => {
      successfulModelUsed = modelName;
      console.log(`[OrderParserEngine] Extrayendo con modelo central: ${modelName}...`);

      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${keyToUse}`;

      const response = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: buildGeminiGenerationConfig(modelName, options),
        }),
        signal: signal
      });

      const data = await response.json().catch(() => ({}));

      if (!response.ok) {
        const errorMsg = data?.error?.message || response.statusText || 'Error desconocido';
        console.warn(`[OrderParserEngine] Respuesta ${response.status} con modelo ${modelName}:`, errorMsg);

        // Si el error es de cliente (el archivo no tiene páginas, documento inválido, etc.)
        // NO tiene sentido reintentar con otros modelos: el archivo es el que tiene el problema.
        if (errorMsg.includes('has no pages') || errorMsg.includes('no pages') || errorMsg.includes('empty page')) {
          const badFileErr = new Error('Archivo dañado o no compatible. El documento PDF no contiene páginas legibles o está vacío. Por favor verifique que sea un documento PDF original completo.');
          (badFileErr as any).isBadFile = true;
          throw badFileErr;
        }

        if (response.status === 400) {
          const isSchemaOrConfigErr =
            /responseSchema|response_schema|thinkingConfig|thinking_config|Unknown name|JSON schema/i.test(errorMsg);
          if (isSchemaOrConfigErr) {
            const schemaErr = new Error(`[Gemini 400] ${errorMsg}`);
            (schemaErr as any).status = 400;
            (schemaErr as any).statusCode = 400;
            (schemaErr as any).isSchemaError = true;
            throw schemaErr;
          }
          if (
            errorMsg.includes('corrupted') ||
            errorMsg.includes('failed to parse') ||
            errorMsg.includes('Invalid base64 payload') ||
            errorMsg.includes('Unable to process input image')
          ) {
            const badReqErr = new Error('Archivo dañado o no compatible. No fue posible interpretar la estructura del documento.');
            (badReqErr as any).status = 400;
            (badReqErr as any).statusCode = 400;
            (badReqErr as any).isBadFile = true;
            throw badReqErr;
          }
        }

        const apiErr = new Error(`[Gemini ${response.status}] ${errorMsg}`);
        (apiErr as any).status = response.status;
        (apiErr as any).statusCode = response.status;
        throw apiErr;
      }

      const partsArr = Array.isArray(data.candidates?.[0]?.content?.parts)
        ? data.candidates[0].content.parts
        : [];
      const nonThoughtPart = partsArr.find((p: any) => p && !p.thought && typeof p.text === 'string');
      const text = (nonThoughtPart?.text ?? partsArr[0]?.text)?.trim();
      if (!text) {
        throw new Error(`El modelo ${modelName} no devolvió texto en la respuesta.`);
      }
      const finishReason = data.candidates?.[0]?.finishReason;
      if (finishReason === 'MAX_TOKENS') {
        console.warn(`[OrderParserEngine] Respuesta truncada por MAX_TOKENS con modelo ${modelName} (${options?.operationName || 'order-parser-extraction'})`);
      }

      console.log(`[OrderParserEngine] Extracción exitosa con modelo ${modelName}`);
      return { rawText: text, modelUsed: modelName, finishReason };
    },
    {
      apiKey: resolvedApiKey,
      moduleName: options?.moduleName || 'orders',
      operationName: options?.operationName || 'order-parser-extraction',
      timeoutMs,
      deadlineMs: options?.deadlineMs,
      cascadeOnTimeout: true,
      cascade: options?.cascade
        ? [...options.cascade]
        : [...CANONICAL_MODEL_CASCADE],
    }
  );

  const resultText = extractionResult.rawText;

  // Sanitizar el bloque JSON de la respuesta de forma ultra-robusta
  let parsedJson: any = null;
  const match = resultText.match(/```(?:json)?\s*([\s\S]*?)\s*```/i);
  if (match && match[1]) {
    try {
      parsedJson = JSON.parse(match[1].trim());
    } catch (e) {
      // Fallback below
    }
  }

  if (!parsedJson) {
    const firstBracket = resultText.indexOf('[');
    const lastBracket = resultText.lastIndexOf(']');
    const firstBrace = resultText.indexOf('{');
    const lastBrace = resultText.lastIndexOf('}');
    if (firstBracket !== -1 && lastBracket > firstBracket && (firstBrace === -1 || firstBracket < firstBrace)) {
      try {
        parsedJson = JSON.parse(resultText.slice(firstBracket, lastBracket + 1).trim());
      } catch (e) {
        // Fallback below
      }
    }
    if (!parsedJson && firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      try {
        parsedJson = JSON.parse(resultText.slice(firstBrace, lastBrace + 1).trim());
      } catch (e) {
        // Fallback below
      }
    }
  }

  if (!parsedJson) {
    const cleanJson = resultText.replace(/^```json/i, '').replace(/^```/i, '').replace(/```$/i, '').trim();
    try {
      parsedJson = JSON.parse(cleanJson);
    } catch (parseErr: any) {
      if (parseErr && typeof parseErr === 'object') {
        parseErr.isJsonParseError = true;
        parseErr.isTruncatedJson = extractionResult.finishReason === 'MAX_TOKENS';
      }
      throw parseErr;
    }
  }

  if (parsedJson && typeof parsedJson === 'object') {
    parsedJson._modelUsed = extractionResult.modelUsed || successfulModelUsed;
    if (extractionResult.finishReason) {
      parsedJson._finishReason = extractionResult.finishReason;
    }
    if (extractionResult._obsolescenceWarning) {
      parsedJson._obsolescenceWarning = extractionResult._obsolescenceWarning;
    }
  }
  return parsedJson;
}

/**
 * Resolutor Multicanal de Perfil de Cliente
 * Capa 1: NIT -> Capa 2: Emails / Aliases -> Capa 3: Razón Social -> Capa 4: Texto de Firma
 */
export function resolveClientProfile(
  clientInfo: { nit?: string; email?: string; name?: string; address?: string; signatureText?: string; phone?: string; branchCode?: string },
  profiles: any[]
): any | null {
  if (!profiles || profiles.length === 0) return null;

  const cleanNit = (clientInfo.nit || '').replace(/[^0-9]/g, '');
  const cleanPhone = (clientInfo.phone || '').replace(/[^0-9]/g, '');
  const cleanName = sanitizeDocText(clientInfo.name || '');
  const cleanAddress = sanitizeDocText(clientInfo.address || '');
  const cleanBranchCode = sanitizeDocText(clientInfo.branchCode || '');
  const sigText = sanitizeDocText(clientInfo.signatureText || '');
  const fullSearchContext = `${cleanName} ${cleanAddress} ${cleanBranchCode} ${sigText}`.toLowerCase();

  const stopWords = [
    'caja', 'compensacion', 'familiar', 'colsubsidio', 'sas', 's.a.s', 's.a.', 'ltda',
    'sociedad', 'sede', 'sucursal', 'restaurante', 'restaurantes', 'empresa', 'cliente',
    'colegio', 'fundacion', 'hotel', 'clinica', 'hospital', 'club', 'centro', 'instituto',
    'inversiones', 'investments', 'servicios', 'alimenticios', 'alimentos', 'corporacion',
    'asociacion', 'grupo', 'comercial', 'distribuidora', 'gran', 'san', 'santa', 'del', 'las', 'los'
  ];
  const nameKeywords = cleanName
    .split(/\s+/)
    .map(w => w.replace(/[^a-z0-9]/g, ''))
    .filter(w => w.length > 2 && !stopWords.includes(w));
  
  const addressNumbers = cleanAddress.match(/\b\d+[\w-]*\b/g) || [];

  const scoreCandidateBranch = (p: any): number => {
    let score = 0;
    const compName = sanitizeDocText(p.company_name || '');
    const contactName = sanitizeDocText(p.contact_name || '');
    const pAddress = sanitizeDocText(p.address || '');

    // 0. Coincidencia exacta por código de centro SAP / sucursal (ej. CAA9, 351) con frontera de palabra
    if (cleanBranchCode) {
      const sapCode = sanitizeDocText(p.logistics_data?.sap_center_code || '');
      const branchIdNorm = sanitizeDocText(p.branch_id || '');
      const addrCompNorm = sanitizeDocText(p.address_complement || '');
      const hasWordMatch = (haystack: string, needle: string): boolean => {
        if (!haystack || !needle) return false;
        if (haystack === needle) return true;
        if (needle.length < 3) return false;
        const escaped = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        return new RegExp(`\\b${escaped}\\b`, 'i').test(haystack);
      };
      if (sapCode && (sapCode === cleanBranchCode || hasWordMatch(cleanBranchCode, sapCode))) score += 100;
      if (branchIdNorm && (branchIdNorm === cleanBranchCode || hasWordMatch(cleanBranchCode, branchIdNorm))) score += 80;
      if (addrCompNorm && hasWordMatch(addrCompNorm, cleanBranchCode)) score += 70;
      if (cleanBranchCode.length >= 3 && hasWordMatch(compName, cleanBranchCode)) score += 60;
    }

    // 1. Coincidencia de Dirección exacta o parcial
    if (cleanAddress && pAddress) {
      if (cleanAddress.includes(pAddress) || pAddress.includes(cleanAddress)) score += 50;
      // Coincidencia de números de nomenclatura (calle, carrera, número)
      if (addressNumbers.length > 0) {
        let numMatches = 0;
        addressNumbers.forEach(n => {
          if (pAddress.includes(n)) numMatches++;
        });
        score += numMatches * 15;
      }
    }

    // 2. Coincidencia de palabras clave del nombre de la sede (ej. "CESD", "53", "Galerias", "Bellavista", "Piscilago")
    nameKeywords.forEach(kw => {
      if (compName.includes(kw)) score += 20;
      if (contactName.includes(kw)) score += 15;
      if (pAddress.includes(kw)) score += 10;
    });

    // 3. Coincidencia en contexto completo (ej. documento menciona palabras de compName)
    const branchSpecificWords = compName.split(/\s+/).filter(w => w.length > 3 && !stopWords.includes(w));
    branchSpecificWords.forEach(w => {
      if (fullSearchContext.includes(w)) score += 10;
    });

    return score;
  };

  // Capa 0: Coincidencia exacta por código de centro SAP (ej. CAA9) o branch_id (>= 3 chars) cuando es unívoco
  if (cleanBranchCode && cleanBranchCode.length >= 3) {
    const sapCandidates = profiles.filter(p => {
      const sapCode = sanitizeDocText(p.logistics_data?.sap_center_code || '');
      return sapCode && sapCode === cleanBranchCode;
    });
    if (sapCandidates.length === 1) return sapCandidates[0];
    const branchIdCandidates = profiles.filter(p => {
      const bId = sanitizeDocText(p.branch_id || '');
      return bId && bId === cleanBranchCode;
    });
    if (branchIdCandidates.length === 1) return branchIdCandidates[0];
  }

  // Capa 1: Coincidencia por NIT (con Desambiguación Multisede)
  if (cleanNit && cleanNit.length >= 6) {
    const nitCandidates = profiles.filter(p => {
      const pNit = (p.nit || '').replace(/[^0-9]/g, '');
      return pNit && (pNit.includes(cleanNit) || cleanNit.includes(pNit));
    });

    if (nitCandidates.length === 1) {
      return nitCandidates[0];
    } else if (nitCandidates.length > 1) {
      // Ordenar candidatos por puntuación de sede (dirección + nombre)
      const scored = nitCandidates.map(p => ({ profile: p, score: scoreCandidateBranch(p) }));
      scored.sort((a, b) => b.score - a.score);
      if (scored[0].score > 0) {
        return scored[0].profile;
      }
      // Si ninguna sede específica coincidió con la dirección/nombre, preferir matriz o primera
      const parentMatrix = nitCandidates.find(p => !p.parent_id);
      return parentMatrix || nitCandidates[0];
    }
  }

  // Capa 1.5: Coincidencia por Teléfono / Celular (Especialmente clave para Hogares B2C)
  if (cleanPhone && cleanPhone.length >= 7) {
    const phoneCandidates = profiles.filter(p => {
      const pPhone = (p.phone || p.contact_phone || '').replace(/[^0-9]/g, '');
      return pPhone && (pPhone.includes(cleanPhone) || cleanPhone.includes(pPhone));
    });
    if (phoneCandidates.length === 1) return phoneCandidates[0];
    if (phoneCandidates.length > 1) {
      const scored = phoneCandidates.map(p => ({ profile: p, score: scoreCandidateBranch(p) }));
      scored.sort((a, b) => b.score - a.score);
      return scored[0].profile;
    }
  }

  // Capa 2: Coincidencia por Correo Electrónico
  const srcEmail = (clientInfo.email || '').toLowerCase().trim();
  if (srcEmail && srcEmail.includes('@')) {
    const emailCandidates = profiles.filter(p => {
      const primaryEmail = (p.email || '').toLowerCase().trim();
      const altEmails = Array.isArray(p.alternate_emails) 
        ? p.alternate_emails.map((e: string) => e.toLowerCase().trim())
        : [];
      return primaryEmail === srcEmail || altEmails.includes(srcEmail);
    });
    if (emailCandidates.length === 1) return emailCandidates[0];
    if (emailCandidates.length > 1) {
      const scored = emailCandidates.map(p => ({ profile: p, score: scoreCandidateBranch(p) }));
      scored.sort((a, b) => b.score - a.score);
      return scored[0].profile;
    }
  }

  // Capa 3: Coincidencia por Razón Social / Nombre Comercial / Sede Específica / Contacto (sin falso match por palabra genérica)
  if (cleanName && cleanName.length >= 3) {
    const nameCandidates = profiles.filter(p => {
      const compName = sanitizeDocText(p.company_name || '');
      const contactName = sanitizeDocText(p.contact_name || '');
      if (compName && (compName.includes(cleanName) || (compName.length >= 5 && cleanName.includes(compName)))) {
        return true;
      }
      if (contactName && (contactName.includes(cleanName) || (contactName.length >= 5 && cleanName.includes(contactName)))) {
        return true;
      }
      if (nameKeywords.length > 0) {
        const compHits = nameKeywords.filter(kw => compName.includes(kw)).length;
        const contactHits = nameKeywords.filter(kw => contactName.includes(kw)).length;
        const requiredHits = nameKeywords.length >= 2 ? Math.min(2, nameKeywords.length) : 1;
        return compHits >= requiredHits || contactHits >= requiredHits;
      }
      return false;
    });

    if (nameCandidates.length === 1) {
      return nameCandidates[0];
    } else if (nameCandidates.length > 1) {
      const scored = nameCandidates.map(p => ({ profile: p, score: scoreCandidateBranch(p) }));
      scored.sort((a, b) => b.score - a.score);
      if (scored[0].score >= 20) {
        return scored[0].profile;
      }
    }
  }

  // Capa 4: Coincidencia por Texto de Firma o Contexto General
  if (sigText && sigText.length >= 5) {
    const sigCandidates = profiles.filter(p => {
      const compName = sanitizeDocText(p.company_name || '');
      return compName && compName.length >= 4 && sigText.includes(compName);
    });
    if (sigCandidates.length > 0) {
      const scored = sigCandidates.map(p => ({ profile: p, score: scoreCandidateBranch(p) }));
      scored.sort((a, b) => b.score - a.score);
      return scored[0].profile;
    }
  }

  // Capa 5: Coincidencia por Dirección de Entrega en el Documento
  if (cleanAddress && cleanAddress.length >= 5) {
    const matchedByAddress = profiles.find(p => {
      const pAddress = sanitizeDocText(p.address || '');
      return pAddress && pAddress.length >= 5 && (pAddress.includes(cleanAddress) || cleanAddress.includes(pAddress));
    });
    if (matchedByAddress) return matchedByAddress;
  }

  return null;
}

export interface ProductMatchResult {
  product: any | null;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  confidenceScore: number;
  matchSource: 'MEMORY' | 'EXACT' | 'TOKEN' | 'NONE';
  matchReason: string;
}

/**
 * Buscador Detallado de Productos con Nivel de Confianza
 */
export function findBestProductMatchDetails(
  rawName: string,
  products: any[],
  learnedMemory: any[] = [],
  explicitAccountingId?: string | number | null
): ProductMatchResult {
  const cleanInput = sanitizeDocText(rawName);
  const rawAccInput = explicitAccountingId !== undefined && explicitAccountingId !== null
    ? String(explicitAccountingId).trim().replace(/^#/, '')
    : '';
  if ((!cleanInput && !rawAccInput) || !products || products.length === 0) {
    return { product: null, confidence: 'LOW', confidenceScore: 0, matchSource: 'NONE', matchReason: 'Sin datos de entrada' };
  }

  // Prioridad 0A (Soberanía Absoluta accounting_id explícito): antes de memoria histórica o nombre
  if (rawAccInput) {
    const isNumericAcc = /^\d+$/.test(rawAccInput);
    const numAcc = isNumericAcc ? Number(rawAccInput) : NaN;
    const lowerAcc = rawAccInput.toLowerCase();
    const matchedByExplicit = products.find((p) => {
      if (p.accounting_id !== undefined && p.accounting_id !== null && String(p.accounting_id).trim() !== '') {
        const pAccStr = String(p.accounting_id).trim().replace(/^#/, '');
        if (isNumericAcc && /^\d+$/.test(pAccStr) && Number(pAccStr) === numAcc) return true;
        if (pAccStr.toLowerCase() === lowerAcc) return true;
      }
      if (p.sku && String(p.sku).trim().toLowerCase() === lowerAcc) return true;
      return false;
    });
    if (matchedByExplicit) {
      return {
        product: matchedByExplicit,
        confidence: 'HIGH',
        confidenceScore: 100,
        matchSource: 'EXACT',
        matchReason: `Identificador contable explícito (#${matchedByExplicit.accounting_id ?? rawAccInput})`
      };
    }
    // Regla Anti-Adivinanza: si vino un accounting_id numérico explícito y no existe en catálogo, no adivinar por nombre
    if (isNumericAcc) {
      return {
        product: null,
        confidence: 'LOW',
        confidenceScore: 0,
        matchSource: 'NONE',
        matchReason: `Identificador contable explícito (#${rawAccInput}) no encontrado en catálogo`
      };
    }
  }

  if (!cleanInput) {
    return { product: null, confidence: 'LOW', confidenceScore: 0, matchSource: 'NONE', matchReason: 'Sin datos de entrada' };
  }

  // Limpiar gramajes y unidades como '1000 gr', '500g', '1 kg', 'und', 'paquete'
  const strippedInput = cleanInput
    .replace(/\b\d+(?:[\.,]\d+)?\s*(?:kg|kls?|kilos?|g|gr|grs|gramos?|lbs?|libras?|unidades?|uds?|unds?|paquetes?|atados?|litros?|lt)\b/gi, '')
    .replace(/\b(?:kg|kls?|kilos?|g|gr|grs|gramos?|lbs?|libras?|unidades?|uds?|unds?|paquetes?|atados?|litros?|lt)\b/gi, '')
    .trim();

  // Prioridad 0B (SPEC.md Escenario 429 & 515): Coincidencia Mandatoria por accounting_id en texto
  // Solo acepta prefijo explícito (#, ID:, COD:), cadena solo numérica o separador estructural (-, –, —, :, |) seguido de letra.
  // PROHIBIDO espacio simple para que cantidades ("15 calabacin") jamás se interpreten como accounting_id.
  const idMatch = rawName.match(/(?:#|\b(?:id|cod|codigo|código|idproducto)\s*[:#]?\s*)(\d{1,6})\b/i)
    || rawName.match(/^\s*(\d{1,6})\s*$/)
    || rawName.match(/^\s*(\d{1,6})\s*[-–—:|]\s*(?=[a-zA-ZáéíóúñÁÉÍÓÚÑ])/);
  if (idMatch && idMatch[1]) {
    const candidateAccId = Number(idMatch[1]);
    const matchedByAcc = products.find(p => Number(p.accounting_id) === candidateAccId);
    if (matchedByAcc) {
      return {
        product: matchedByAcc,
        confidence: 'HIGH',
        confidenceScore: 100,
        matchSource: 'EXACT',
        matchReason: `Identificador contable exacto (#${candidateAccId})`
      };
    }
  }

  // Prioridad 1: Memoria Histórica Aprendida para este Cliente
  if (Array.isArray(learnedMemory) && learnedMemory.length > 0) {
    const memMatch = learnedMemory.find(m => {
      if (!m) return false;
      const memText = sanitizeDocText(m.normalized_text || m.nickname || m.raw_pdf_text || m.alias || '');
      if (!memText) return false;
      // Escenario 439 SDD: Poka-Yoke Anti-Contaminación en Memoria Histórica
      // Coincidencia estricta exacta o sin unidades (evita que 'huevos' se trague 'huevos tipo aa')
      return (
        memText === cleanInput || 
        (strippedInput && memText === strippedInput)
      );
    });
    if (memMatch) {
      const targetProdId = memMatch.matched_product_id || memMatch.product_id;
      const matchedProd = products.find(p => p.id === targetProdId);
      if (matchedProd) {
        return {
          product: matchedProd,
          confidence: 'HIGH',
          confidenceScore: 100,
          matchSource: 'MEMORY',
          matchReason: 'Aprendido de órdenes anteriores'
        };
      }
    }
  }

  // Prioridad 2: Coincidencia EXACTA con nombre de catálogo (con o sin unidades)
  let exactMatch = products.find(p => {
    const cleanPName = sanitizeDocText(p.name);
    return cleanInput === cleanPName || (strippedInput && strippedInput === cleanPName);
  });
  if (exactMatch) {
    return {
      product: exactMatch,
      confidence: 'HIGH',
      confidenceScore: 100,
      matchSource: 'EXACT',
      matchReason: 'Coincidencia exacta de catálogo'
    };
  }

  // Prioridad 3: Coincidencia por tokens / palabras individuales (Priorizar el producto base más corto)
  // Por ejemplo: 'espinaca' debe coincidir con 'Espinaca' y NO con 'Espinaca sin raiz'
  // Poka-Yoke Anti-Desviación: Preservar tokens clasificadores críticos (a, aa, aaa, b, c, r12)
  const isGradeQualifier = (t: string) => /^(a|aa|aaa|b|c|r12)$/i.test(t);
  const rawTokens = (strippedInput || cleanInput).toLowerCase().split(/\s+/).filter(Boolean);
  const queryTokens = rawTokens.filter(t => t.length > 2 || isGradeQualifier(t));

  if (queryTokens.length > 0) {
    const normalizedTarget = (strippedInput || cleanInput).toLowerCase();
    const queryHasAA = /\b(?:tipo\s+)?aa\b/i.test(normalizedTarget);
    const queryHasAAA = /\b(?:tipo\s+)?aaa\b/i.test(normalizedTarget);
    const queryHasA = /\b(?:tipo\s+)?a\b/i.test(normalizedTarget) && !queryHasAA && !queryHasAAA;

    const scoredCandidates: Array<{ product: any; worstTier: number; lenDiff: number }> = [];
    const targetQuery = strippedInput || cleanInput;

    for (const p of products) {
      const pClean = sanitizeDocText(p.name).toLowerCase();

      // Guardrail Estricto de Calibre / Grado (AA vs A vs AAA)
      if (queryHasAA && !/\b(?:tipo\s+)?aa\b/i.test(pClean)) continue;
      if (queryHasAAA && !/\b(?:tipo\s+)?aaa\b/i.test(pClean)) continue;
      if (queryHasA && (/\b(?:tipo\s+)?aa\b/i.test(pClean) || /\b(?:tipo\s+)?aaa\b/i.test(pClean))) continue;

      const pTokens = pClean.split(/\s+/).filter(t => t.length > 2 || isGradeQualifier(t));
      let allMatched = true;
      let worstTier = 0;

      for (const qt of queryTokens) {
        if (isGradeQualifier(qt)) {
          if (!pTokens.some(pt => pt === qt)) {
            allMatched = false;
            break;
          }
          continue;
        }
        if (pTokens.some(pt => pt === qt)) {
          continue;
        }
        const qtStem = stemSpanishToken(qt);
        if (
          pTokens.some(
            pt => pt + 's' === qt || qt + 's' === pt || stemSpanishToken(pt) === qtStem
          )
        ) {
          worstTier = Math.max(worstTier, 1);
          continue;
        }
        // Prefijo unidireccional seguro (qt >= 5 chars): impide "papaya" -> "papa", "papa" -> "papaya", "ajo" -> "ajonjoli"
        if (qt.length >= 5 && pTokens.some(pt => pt.startsWith(qt))) {
          worstTier = Math.max(worstTier, 2);
          continue;
        }
        allMatched = false;
        break;
      }

      if (allMatched) {
        scoredCandidates.push({
          product: p,
          worstTier,
          lenDiff: Math.abs(pClean.length - targetQuery.length),
        });
      }
    }

    if (scoredCandidates.length > 0) {
      scoredCandidates.sort((a, b) => {
        if (a.worstTier !== b.worstTier) return a.worstTier - b.worstTier;
        return a.lenDiff - b.lenDiff;
      });

      const bestEntry = scoredCandidates[0];
      const best = bestEntry.product;
      const isPrefixMatch = bestEntry.worstTier >= 2;
      const isVeryClose = !isPrefixMatch && sanitizeDocText(best.name).length <= targetQuery.length + 4;
      return {
        product: best,
        confidence: isVeryClose ? 'HIGH' : 'MEDIUM',
        confidenceScore: isVeryClose ? 95 : 75,
        matchSource: 'TOKEN',
        matchReason: isVeryClose
          ? 'Coincidencia base de catálogo'
          : isPrefixMatch
            ? 'Sugerencia por prefijo'
            : 'Sugerencia por palabra clave'
      };
    }
  }

  return {
    product: null,
    confidence: 'LOW',
    confidenceScore: 0,
    matchSource: 'NONE',
    matchReason: 'No se encontró coincidencia automática'
  };
}

/**
 * Buscador Inteligente de Productos con Memoria Histórica (Compatibilidad)
 */
export function findBestProductMatch(
  rawName: string,
  products: any[],
  learnedMemory: any[] = [],
  explicitAccountingId?: string | number | null
): any | null {
  return findBestProductMatchDetails(rawName, products, learnedMemory, explicitAccountingId).product;
}

/**
 * Guardar Coincidencia Confirmada en la Memoria Histórica del Cliente
 */
export async function recordLearningMemory(
  supabaseClient: any,
  clientId: string,
  rawText: string,
  matchedProductId: string,
  matchedUnit?: string
) {
  if (!supabaseClient || !clientId || !rawText || !matchedProductId) return;
  const normText = sanitizeDocText(rawText);
  if (!normText) return;

  try {
    await supabaseClient.from('document_learning_memory').upsert({
      client_id: clientId,
      raw_pdf_text: rawText,
      normalized_text: normText,
      matched_product_id: matchedProductId,
      matched_unit: matchedUnit || 'Kg',
      last_confirmed_at: new Date().toISOString()
    }, { onConflict: 'client_id,normalized_text' });
  } catch (e) {
    console.log('[OrderParserEngine] Error guardando memoria:', e);
  }
}

/**
 * Extractor Heurístico y Regex de Orden de Compra (OC / OCC / PO / SOLPED)
 * Permite capturar números de OC desde el asunto del correo, cabeceras o texto libre.
 */
export function extractPurchaseOrderFromText(text: string): string | null {
  if (!text || typeof text !== 'string') return null;
  const clean = text.trim();
  if (!clean) return null;

  const patterns = [
    /\b(OC[0-9]{4,15})\b/gi,
    /\b(?:OCC|OC|PO|SOLPED)[\s_-]*([0-9]{4,15})\b/gi,
    /\b(?:orden\s+de\s+compra|orden\s+compra|orden\s+de\s+pedido|o\.c\.|o\/c|occ|oc|p\.o\.|po|solped|pedido)\s*(?:n[°o\.]*|num(?:ero)?|#)?\s*[:=\s-]*([A-Za-z0-9\-_]{4,25})\b/gi
  ];

  const forbidden = /^(bogota|colombia|frufresco|alimentos|corabastos|para|del|los|las|por|con|gracias|verdura|hoy|manana|mañana|lunes|martes|miercoles|miércoles|jueves|viernes|sabado|sábado|domingo|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)$/i;

  for (const rx of patterns) {
    for (const match of clean.matchAll(rx)) {
      const candidate = match[1]?.trim();
      if (candidate && !forbidden.test(candidate) && isValidPurchaseOrderCode(candidate)) {
        return candidate;
      }
    }
  }
  return null;
}

